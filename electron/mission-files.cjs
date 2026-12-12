const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const {requireEditor}=require('./security.cjs');
const MAX_MISSION=64*1024*1024, MAX_ASSET=512*1024*1024, MAX_SIDECAR=1024*1024;
function validBytes(bytes,max){if(!(bytes instanceof Uint8Array)||bytes.byteLength>max)throw Error('Invalid or oversized file data');}
async function readLimited(file,max){const handle=await fs.open(file,'r');try{const stat=await handle.stat();if(!stat.isFile()||stat.size>max)throw Error('Invalid or oversized file');const bytes=await handle.readFile();if(bytes.length>max)throw Error('Oversized file');return {bytes:new Uint8Array(bytes),lastModified:stat.mtimeMs};}finally{await handle.close();}}

const formats = ['mis', 'bms'];
const filters = {
  mis: { name: 'DFBHD MIS Mission', extensions: ['mis'] },
  bms: { name: 'DFBHD Binary Mission', extensions: ['bms'] },
  til: { name: 'Terrain Tile Files', extensions: ['til'] },
  glb: { name: 'Reference GLB', extensions: ['glb'] }
};
const formatOf = file => path.extname(file).slice(1).toLowerCase();
const companionPath = (file, extension) => path.join(path.dirname(file), path.basename(file, path.extname(file)) + '.' + extension);
const validName = name => typeof name === 'string' && name.length>0 && name.length<=255 && name === path.basename(name) &&
  !/[\\/:*?"<>|\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9???]|lpt[1-9???])(?:\.|$)/i.test(name);
const referenceRecord = value => value?.version === 1 &&
  ['BHD MapMis Editor Reference GLB', 'BHD MapCore Reference GLB'].includes(value.format) &&
  validName(value.glb) && formatOf(value.glb) === 'glb' &&
  value.transform && ['x','y','z','heading','pitch'].every(key => Number.isFinite(value.transform[key]));

// Read only the GLB JSON chunk, not the geometry, when authorizing dependencies.
async function declaredDependencies(file){
  const handle=await fs.open(file,'r');
  try{
    const header=Buffer.alloc(20);
    if((await handle.read(header,0,20,0)).bytesRead!==20 || header.readUInt32LE(0)!==0x46546c67 || header.readUInt32LE(4)!==2 || header.readUInt32LE(16)!==0x4e4f534a)throw Error('Invalid GLB header');
    const length=header.readUInt32LE(12), stat=await handle.stat();
    if(length>16*1024*1024||length+20>stat.size)throw Error('Invalid GLB JSON chunk');
    const json=Buffer.alloc(length);
    if((await handle.read(json,0,length,20)).bytesRead!==length)throw Error('Truncated GLB JSON');
    const model=JSON.parse(json.toString('utf8').replace(/\0+$/g,'').trim());
    const allowed=new Set();
    for(const entry of [...(model.buffers||[]),...(model.images||[])]){
      if(typeof entry?.uri!=='string')continue;
      let uri;
      try{uri=decodeURIComponent(entry.uri.trim()).split(/[?#]/,1)[0].replace(/\\/g,'/');}catch(_){continue;}
      if(!uri||/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(uri))continue;
      const parts=[];
      let valid=true;
      for(const part of uri.split('/')){
        if(!part||part==='.')continue;
        if(part==='..'){if(!parts.length){valid=false;break;}parts.pop();}
        else if(validName(part))parts.push(part);else{valid=false;break;}
      }
      if(valid&&parts.length)allowed.add(parts.join('/'));
    }
    return allowed;
  }finally{await handle.close();}
}

async function verifyParent(file){if(path.relative(path.dirname(file),await fs.realpath(path.dirname(file)))!=='')throw Error('File directory changed');}

async function regularFile(file, optional = false) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Not a regular file: ' + path.basename(file));
    return stat;
  } catch (err) {
    if (optional && err.code === 'ENOENT') return null;
    throw err;
  }
}

// Stage all bytes before changing any target; roll back completed replacements on error.
async function replaceFiles(entries) {
  const staged = [];
  try {
    for (const [file, bytes] of entries) {
      if (bytes !== null && !(bytes instanceof Uint8Array)) throw Error('Invalid file data');
      await verifyParent(file);
      const existing = await regularFile(file, true);
      if (bytes === null && !existing) continue;
      const temporary = path.join(path.dirname(file), '.mapcore-' + randomUUID() + '.tmp');
      const record = {file, temporary, backup: temporary + '.bak', existing, remove:bytes === null, installed:false, backedUp:false};
      staged.push(record);
      if (!record.remove) await fs.writeFile(temporary, bytes, {flag:'wx'});
      if (existing) {
        await fs.copyFile(file, record.backup, require('node:fs').constants.COPYFILE_EXCL);
        record.backedUp = true;
      }
    }
    for (const record of staged) {
      if (record.remove) await fs.unlink(record.file);
      else await fs.rename(record.temporary, record.file);
      record.installed = true;
    }
  } catch (error) {
    const failures = [];
    for (const record of staged.slice().reverse()) {
      if (!record.installed) continue;
      try {
        if (record.backedUp) await fs.rename(record.backup, record.file);
        else await fs.rm(record.file);
        record.backedUp = false;
      } catch (err) {
        record.keepBackup = true;
        failures.push(path.basename(record.backup));
      }
    }
    if (failures.length) throw Error(error.message + '; rollback incomplete; recovery backups: ' + failures.join(', '));
    throw error;
  } finally {
    for (const record of staged) {
      await fs.rm(record.temporary, {force:true}).catch(()=>{});
      if (!record.keepBackup) await fs.rm(record.backup, {force:true}).catch(()=>{});
    }
  }
}

// Paths remain in the main process. The renderer can reopen only opaque recent IDs.
const RECENT_LIMIT=15;
function cleanMissionTitle(value){
  return String(value??'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,255);
}
async function readRecentMissionTitle(file){
  if(formatOf(file)==='bms'){
    const handle=await fs.open(file,'r');
    try{
      const header=Buffer.alloc(616);
      if((await handle.read(header,0,header.length,0)).bytesRead!==header.length||header.subarray(0,4).toString('hex')!=='424d5311')return '';
      const name=header.subarray(4,36),end=name.indexOf(0);
      return cleanMissionTitle(new TextDecoder('windows-1252').decode(end<0?name:name.subarray(0,end)));
    }finally{await handle.close();}
  }
  const {bytes}=await readLimited(file,MAX_MISSION);
  let text=new TextDecoder('utf-8').decode(bytes);
  if(text.includes('\uFFFD'))text=new TextDecoder('windows-1252').decode(bytes);
  const general=text.match(/^[ \t]*begin[ \t]+general_information[ \t]*\r?\n([\s\S]*?)^[ \t]*end[ \t]+general_information\b/im);
  const name=general?.[1].match(/^[ \t]*name[ \t]+([^\r\n]*)/im)?.[1]?.trim()??'';
  return cleanMissionTitle(name.replace(/^"(.*)"$/,'$1').replace(/\\"/g,'"').replace(/\\\\/g,'\\'));
}
async function createMissionHistory(directory){
  const file=directory?path.join(directory,'mission-history.json'):null;
  const key=value=>process.platform==='win32'?value.toLowerCase():value;
  const valid=value=>typeof value==='string'&&path.isAbsolute(value)&&formats.includes(formatOf(value))&&validName(path.basename(value));
  let entries=[],lastDirectory=null,pending=Promise.resolve();
  if(file){
    try{
      const saved=JSON.parse(await fs.readFile(file,'utf8'));
      if(typeof saved.lastDirectory==='string'&&path.isAbsolute(saved.lastDirectory))lastDirectory=saved.lastDirectory;
      const seen=new Set();
      for(const value of Array.isArray(saved.recent)?saved.recent.slice(0,RECENT_LIMIT):[]){
        if(valid(value)&&!seen.has(key(value))){seen.add(key(value));entries.push({id:randomUUID(),file:value});}
      }
    }catch(err){if(err.code!=='ENOENT')console.warn('Mission history read failed:',err.message);}
  }
  function persist(){
    if(!file)return Promise.resolve();
    const bytes=JSON.stringify({lastDirectory,recent:entries.map(e=>e.file)},null,2);
    pending=pending.catch(()=>{}).then(async()=>{
      await fs.mkdir(directory,{recursive:true});
      const temp=file+'.'+randomUUID()+'.tmp';
      try{await fs.writeFile(temp,bytes,{flag:'wx'});await fs.rename(temp,file);}
      finally{await fs.rm(temp,{force:true}).catch(()=>{});}
    }).catch(err=>console.warn('Mission history save failed:',err.message));
    return pending;
  }
  async function available(entry){
    try{await verifyParent(entry.file);await regularFile(entry.file);return true;}
    catch(_){return false;}
  }
  return {
    async defaultPath(){
      if(lastDirectory){try{if((await fs.stat(lastDirectory)).isDirectory())return lastDirectory;}catch(_){}}
      return undefined;
    },
    async record(value){
      if(!valid(value))throw Error('Invalid recent mission');
      await verifyParent(value);await regularFile(value);
      const existing=entries.find(e=>key(e.file)===key(value));
      entries=[{id:existing?.id||randomUUID(),file:value},...entries.filter(e=>key(e.file)!==key(value))].slice(0,RECENT_LIMIT);
      lastDirectory=path.dirname(value);
      await persist();
    },
    async list(){
      const snapshot=entries.slice(),checks=await Promise.all(snapshot.map(available));
      const result=[];
      for(const [i,entry] of snapshot.entries()){
        if(!checks[i]||!entries.includes(entry))continue;
        let missionName='';
        try{
          const stat=await regularFile(entry.file);
          const stamp=stat.mtimeMs+':'+stat.ctimeMs+':'+stat.size;
          if(entry.titleStamp!==stamp){
            entry.missionName=await readRecentMissionTitle(entry.file);
            entry.titleStamp=stamp;
          }
          missionName=entry.missionName||'';
        }catch(_){}
        if(entries.includes(entry))result.push({id:entry.id,name:path.basename(entry.file),missionName,directory:path.dirname(entry.file)});
      }
      return result;
    },
    async resolve(id){
      const entry=entries.find(e=>e.id===id);
      if(!entry||!await available(entry))throw Error('Recent mission no longer available');
      return entry.file;
    }
  };
}

function createMissionFiles(dialog,history) {
  const handles = new Map();
  function resolve(id, allowed) {
    if(typeof id!=='string'||! /^[0-9a-f-]{36}$/i.test(id))throw Error('Unknown or invalid file handle');
    const file = handles.get(id);
    if (!file || (allowed && !allowed.includes(formatOf(file)))) throw Error('Unknown or invalid file handle');
    return file;
  }
  function grant(file, allowed) {
    if (!path.isAbsolute(file) || !allowed.includes(formatOf(file))) throw Error('Invalid selected file type');
    if(!validName(path.basename(file)))throw Error('Invalid file name');
    if(handles.size>=4096)throw Error('Too many file handles; reopen the editor');
    const id = randomUUID();
    handles.set(id, file);
    return {id, name:path.basename(file), kind:'file', nativeMission:true};
  }
  async function open(parent) {
    const result = await dialog.showOpenDialog(parent, {
      title:'Open Mission', properties:['openFile'],
      defaultPath:await history?.defaultPath(),
      filters:[{name:'DFBHD Mission Files',extensions:formats}]
    });
    if (result.canceled || !result.filePaths.length) return null;
    return openPath(result.filePaths[0]);
  }
  async function openPath(selected) {
    if(typeof selected!=='string'||!path.isAbsolute(selected)||!formats.includes(formatOf(selected)))throw Error('Select a valid MIS or BMS file');
    if(!validName(path.basename(selected)))throw Error('Invalid file name');
    await regularFile(selected);
    const file=await fs.realpath(selected);
    await regularFile(file);
    return grant(file,formats);
  }
  async function save(parent, format, suggestedName, previousId) {
    if (!formats.includes(format) || !validName(suggestedName) || formatOf(suggestedName) !== format)
      throw Error('Invalid mission filename or format');
    const previous = previousId ? resolve(previousId, formats) : null;
    const result = await dialog.showSaveDialog(parent, {
      title:'Save Mission', defaultPath:previous ? path.join(path.dirname(previous),suggestedName) : suggestedName,
      filters:[filters[format]]
    });
    if (result.canceled || !result.filePath) return null;
    if (formatOf(result.filePath) !== format) throw Error('The destination must end in .' + format);
    const directory = await fs.realpath(path.dirname(result.filePath));
    return grant(path.join(directory,path.basename(result.filePath)),formats);
  }
  async function openAsset(parent, type, missionId) {
    if (!['til','glb'].includes(type)) throw Error('Invalid asset type');
    const mission = missionId ? resolve(missionId,formats) : null;
    const result = await dialog.showOpenDialog(parent,{
      title:type === 'til' ? 'Open companion TIL' : 'Import Reference GLB',
      properties:['openFile'], filters:[filters[type]],
      ...(mission ? {defaultPath:type==='til' ? companionPath(mission,'til') : path.dirname(mission)} : {})
    });
    if (result.canceled || !result.filePaths.length) return null;
    const file = await fs.realpath(result.filePaths[0]);
    await regularFile(file);
    return grant(file,[type]);
  }
  async function read(id) {
    const file = resolve(id);
    await verifyParent(file);
    await regularFile(file);
    return readLimited(file,['txt','wac'].includes(formatOf(file))?MAX_SIDECAR:formats.includes(formatOf(file))||formatOf(file)==='til'?MAX_MISSION:MAX_ASSET);
  }
  async function findCompanion(id, type) {
    const mission = resolve(id, formats);
    await verifyParent(mission);
    if (!['til','txt','wac'].includes(type)) throw Error('Invalid companion type');
    const file = companionPath(mission,type);
    if (!await regularFile(file,true)) return null;
    if (type === 'txt') {
      try { if (!referenceRecord(JSON.parse(Buffer.from((await readLimited(file,MAX_SIDECAR)).bytes).toString('utf8')))) return null; }
      catch (_) { return null; }
    }
    return grant(file,[type]);
  }
  async function findReference(id) {
    const mission = resolve(id,formats);
    await verifyParent(mission);
    const sidecar = companionPath(mission,'txt');
    if (!await regularFile(sidecar,true)) return null;
    let record;
    try { record = JSON.parse(Buffer.from((await readLimited(sidecar,MAX_SIDECAR)).bytes).toString('utf8')); } catch (_) {return null;}
    if (!referenceRecord(record)) return null;
    // Only a sibling GLB, never an arbitrary path from an untrusted sidecar.
    if (record.sourcePath !== record.glb) return null;
    const file = path.join(path.dirname(mission),record.glb);
    if (!await regularFile(file,true)) return null;
    return grant(file,['glb']);
  }
  async function readDependency(id, relative) {
    const glb = resolve(id,['glb']);
    if (typeof relative !== 'string' || relative.length > 4096 ||
        relative.split('/').some(part => !validName(part) || !part || part === '.' || part === '..') ||
        !['bin','png','jpg','jpeg','webp','ktx2','avif','bmp','dds','tga'].includes(formatOf(relative)))
      throw Error('Invalid reference dependency');
    await verifyParent(glb);
    await regularFile(glb);
    if(!(await declaredDependencies(glb)).has(relative))throw Error('Reference dependency not declared by GLB');
    const root = await fs.realpath(path.dirname(glb));
    const file = path.join(root,...relative.split('/'));
    const actual = await fs.realpath(file);
    const rel = path.relative(root,actual);
    if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..'+path.sep))
      throw Error('Reference dependency escapes its directory');
    await regularFile(file);
    return {...await readLimited(actual,MAX_ASSET),name:path.basename(actual)};
  }
  async function referenceLocation(missionId, glbId) {
    const mission = resolve(missionId,formats), glb = resolve(glbId,['glb']);
    return path.relative(path.dirname(mission),path.dirname(glb)) === '' ? path.basename(glb) : null;
  }
  async function write(id, bytes) {
    validBytes(bytes,MAX_MISSION);
    return replaceFiles([[resolve(id,formats),bytes]]);
  }
  async function writeProject(id, bytes, til, sidecar, removeReference = false) {
    validBytes(bytes,MAX_MISSION);
    const mission = resolve(id,formats);
    if(til!=null)validBytes(til,MAX_MISSION);
    if(sidecar!=null)validBytes(sidecar,MAX_SIDECAR);
    if(typeof removeReference!=='boolean')throw Error('Invalid removal flag');
    const entries = [];
    if (til != null) entries.push([companionPath(mission,'til'),til]);
    if (sidecar != null) {
      if (!(sidecar instanceof Uint8Array) || !referenceRecord(JSON.parse(Buffer.from(sidecar).toString('utf8'))))
        throw Error('Invalid reference sidecar');
      const file = companionPath(mission,'txt');
      if (await regularFile(file,true)) {
        let old;
        try {old=JSON.parse(Buffer.from((await readLimited(file,MAX_SIDECAR)).bytes).toString('utf8'));} catch (_) {}
        if (!referenceRecord(old)) throw Error('Refusing to overwrite unrelated text file: '+path.basename(file));
      }
      entries.push([file,sidecar]);
    } else if (removeReference === true) {
      const file = companionPath(mission,'txt');
      if (await regularFile(file,true)) {
        let old;
        try {old=JSON.parse(Buffer.from((await readLimited(file,MAX_SIDECAR)).bytes).toString('utf8'));} catch (_) {}
        if (referenceRecord(old)) entries.push([file,null]);
      }
    }
    entries.push([mission,bytes]);
    await replaceFiles(entries);
  }
  return {open,openPath,save,read,write,openAsset,findCompanion,findReference,readDependency,referenceLocation,writeProject,
    listRecent:()=>history.list(),
    openRecent:async id=>openPath(await history.resolve(id)),
    recordOpened:async id=>history.record(resolve(id,formats))
  };
}

function registerMissionIPC(ipcMain, BrowserWindow, dialog, editorURL,isEditor,history) {
  const windows = new WeakMap();
  function forWindow(parent) {
    if (!windows.has(parent)) windows.set(parent,createMissionFiles(dialog,history));
    return windows.get(parent);
  }
  function service(event) {
    requireEditor(event,editorURL,isEditor);
    const parent = BrowserWindow.fromWebContents(event.sender);
    if (!parent) throw Error('Missing editor window');
    return {parent,files:forWindow(parent)};
  }
  const busy=new WeakSet();
  async function exclusive(files,fn){if(busy.has(files))throw Error('Another file operation is in progress');busy.add(files);try{return await fn();}finally{busy.delete(files);}}
  for (const method of ['open','save','openAsset']) {
    ipcMain.handle('mission:'+method,(event,...args)=>{
      const {parent,files}=service(event);return exclusive(files,()=>files[method](parent,...args));
    });
  }
  ipcMain.handle('mission:dropped',async(event,selected)=>service(event).files.openPath(selected));
  ipcMain.handle('mission:listRecent',event=>service(event).files.listRecent());
  ipcMain.handle('mission:openRecent',(event,id)=>{const {files}=service(event);return exclusive(files,()=>files.openRecent(id));});
  ipcMain.handle('mission:recordOpened',(event,id)=>service(event).files.recordOpened(id));
  for (const method of ['read','write','findCompanion','findReference','readDependency','referenceLocation','writeProject']) {
    ipcMain.handle('mission:'+method,(event,...args)=>{const {files}=service(event);return ['write','writeProject'].includes(method)?exclusive(files,()=>files[method](...args)):files[method](...args);});
  }
  return {openPath:(win,selected)=>forWindow(win).openPath(selected)};
}

module.exports = {createMissionFiles,createMissionHistory,registerMissionIPC,replaceFiles};
