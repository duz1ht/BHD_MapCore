const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createMissionFiles} = require('../electron/mission-files.cjs');

test('mission file handles are scoped to user-selected paths and support overwrite and cancellation', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-mission-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const original = path.join(dir,'original.mis'), target = path.join(dir,'copy.bms');
  await fs.writeFile(original,'original');
  let cancel = false;
  let openPath = original, savePath = target, lastOptions;
  const dialog = {
    async showOpenDialog(parent, options) { lastOptions=options; return {canceled:cancel,filePaths:[openPath]}; },
    async showSaveDialog(parent, options) { lastOptions=options; return {canceled:cancel,filePath:savePath}; }
  };
  const service = createMissionFiles(dialog);
  const opened = await service.open(null);
  assert.equal(opened.name,'original.mis');
  assert.deepEqual(lastOptions.filters[0].extensions,['mis','bms']);
  assert.equal(opened.path,undefined);
  assert.equal(Buffer.from((await service.read(opened.id)).bytes).toString(),'original');
  const saved = await service.save(null,'bms','copy.bms',opened.id);
  assert.equal(lastOptions.defaultPath,target);
  assert.deepEqual(lastOptions.filters[0].extensions,['bms']);
  await service.write(saved.id,new Uint8Array([66,77,83,17]));
  await service.write(saved.id,new Uint8Array([66,77,83,17,5]));
  assert.deepEqual(await fs.readFile(target),Buffer.from([66,77,83,17,5]));
  assert.equal(await fs.readFile(original,'utf8'),'original');
  assert.deepEqual((await fs.readdir(dir)).sort(),['copy.bms','original.mis']);
  await assert.rejects(service.read(original));
  await assert.rejects(service.write('fake',new Uint8Array(1)));
  await assert.rejects(createMissionFiles(dialog).read(opened.id));
  await assert.rejects(service.write(saved.id,'not bytes'));
  await assert.rejects(service.save(null,'exe','copy.exe'));
  await assert.rejects(service.save(null,'mis','../copy.mis'));
  await assert.rejects(service.save(null,'mis','copy.mis',opened.id));
  cancel=true;
  assert.equal(await service.open(null),null);
  assert.equal(await service.save(null,'bms','copy.bms'),null);
});

test('native companions are scoped to mission directory; project save and failure preserve file consistency', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-companion-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const mission = path.join(dir,'map.mis'), til = path.join(dir,'map.til'), sidecar=path.join(dir,'map.txt');
  const glb=path.join(dir,'reference.glb');
  await fs.writeFile(mission,'old');
  await fs.writeFile(til,'old til');
  const json=Buffer.from(JSON.stringify({asset:{version:'2.0'},buffers:[{uri:'mesh.bin',byteLength:6}]}));
  const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(20+json.length,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);
  await fs.writeFile(glb,Buffer.concat([header,json]));
  await fs.writeFile(path.join(dir,'mesh.bin'),'binary');
  const dialog={async showOpenDialog(_parent,opts){return {canceled:false,filePaths:[opts.filters[0].extensions[0]==='glb'?glb:mission]};}};
  const service=createMissionFiles(dialog), h=await service.open(null), g=await service.openAsset(null,'glb',h.id);
  assert.equal((await service.findCompanion(h.id,'til')).name,'map.til');
  assert.equal(await service.findCompanion(h.id,'txt'),null);
  assert.equal(await service.referenceLocation(h.id,g.id),'reference.glb');
  assert.equal(Buffer.from((await service.readDependency(g.id,'mesh.bin')).bytes).toString(),'binary');
  await assert.rejects(service.readDependency(g.id,'../mesh.bin'));
  await assert.rejects(service.readDependency(g.id,'map.mis'));
  await fs.writeFile(path.join(dir,'private.bin'),'not declared');
  await assert.rejects(service.readDependency(g.id,'private.bin'),/not declared/);
  await assert.rejects(service.findCompanion(h.id,'exe'));
  await assert.rejects(service.write(g.id,new Uint8Array(1)));
  const record={format:'BHD MapCore Reference GLB',version:1,map:'map.mis',glb:'reference.glb',sourcePath:'reference.glb',transform:{x:1,y:2,z:3,heading:4,pitch:5}};
  const bytes=x=>new Uint8Array(Buffer.from(x));
  await service.writeProject(h.id,bytes('new'),bytes('new til'),bytes(JSON.stringify(record)));
  assert.equal(await fs.readFile(mission,'utf8'),'new');
  assert.equal(await fs.readFile(til,'utf8'),'new til');
  assert.equal((await service.findReference(h.id)).name,'reference.glb');
  assert.equal(JSON.parse(await fs.readFile(sidecar,'utf8')).transform.x,1);
  await fs.writeFile(sidecar,'unrelated text');
  await assert.rejects(service.writeProject(h.id,bytes('bad'),bytes('bad til'),bytes(JSON.stringify(record))));
  assert.equal(await fs.readFile(mission,'utf8'),'new');
  assert.equal(await fs.readFile(til,'utf8'),'new til');
  assert.equal(await fs.readFile(sidecar,'utf8'),'unrelated text');
  await fs.writeFile(sidecar,JSON.stringify({...record,sourcePath:'external:reference.glb'}));
  assert.equal(await service.findReference(h.id),null);
  await service.writeProject(h.id,bytes('final'),null,null,true);
  await assert.rejects(fs.stat(sidecar),{code:'ENOENT'});
  assert.ok(!(await fs.readdir(dir)).some(x=>x.startsWith('.mapcore-')));
});

test('a failed replacement rolls back previously installed files', async t=>{
  const {replaceFiles}=require('../electron/mission-files.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-rollback-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const a=path.join(dir,'a.til'),b=path.join(dir,'b.mis');
  await fs.writeFile(a,'before A');await fs.writeFile(b,'before B');
  const rename=fs.rename;
  const mock=t.mock.method(fs,'rename',async (src,dst)=>{
    if(dst===b && src.endsWith('.tmp')) throw Object.assign(Error('simulated disk failure'),{code:'EACCES'});
    return rename(src,dst);
  });
  try{
    await assert.rejects(replaceFiles([[a,Buffer.from('after A')],[b,Buffer.from('after B')]]),/simulated disk failure/);
  }finally{mock.mock.restore();}
  assert.equal(await fs.readFile(a,'utf8'),'before A');
  assert.equal(await fs.readFile(b,'utf8'),'before B');
  assert.deepEqual((await fs.readdir(dir)).sort(),['a.til','b.mis']);
});

test('recent missions persist successful opens, validate entries, and restore the last open directory',async t=>{
  const {createMissionHistory}=require('../electron/mission-files.cjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-history-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dirA=path.join(root,'first'),dirB=path.join(root,'second'),profile=path.join(root,'profile');
  await fs.mkdir(dirA);await fs.mkdir(dirB);
  const a=path.join(dirA,'map.mis'),b=path.join(dirB,'map.bms');
  await fs.writeFile(a,'begin general_information\r\n  name "First Map"\r\nend general_information\r\nbegin item 0\r\n  name "Not the map"\r\nend item\r\n');
  const header=Buffer.alloc(616);header.write('BMS\x11');header.write('Second Map',4,'latin1');await fs.writeFile(b,header);
  let selected=a,lastOptions;
  const dialog={async showOpenDialog(parent,opts){lastOptions=opts;return {canceled:!selected,filePaths:selected?[selected]:[]};}};
  let history=await createMissionHistory(profile),service=createMissionFiles(dialog,history);
  const opened=await service.open(null);assert.equal(lastOptions.defaultPath,undefined);
  assert.deepEqual(await service.listRecent(),[]);
  await service.recordOpened(opened.id);
  selected=b;const second=await service.open(null);assert.equal(lastOptions.defaultPath,dirA);
  await service.recordOpened(second.id);
  await service.recordOpened(opened.id);
  assert.deepEqual((await service.listRecent()).map(x=>x.name),['map.mis','map.bms']);
  await assert.rejects(service.openRecent(a));await assert.rejects(service.recordOpened(a));
  history=await createMissionHistory(profile);service=createMissionFiles(dialog,history);
  const list=await service.listRecent();assert.deepEqual(list.map(x=>x.directory),[dirA,dirB]);
  assert.deepEqual(list.map(x=>x.missionName),['First Map','Second Map']);
  await fs.writeFile(a,'begin general_information\n  name "Renamed Map"\nend general_information\n');
  assert.equal((await service.listRecent())[0].missionName,'Renamed Map');
  await fs.writeFile(a,'begin general_information\n  name ""\nend general_information\n');
  assert.equal((await service.listRecent())[0].missionName,'');
  assert.equal((await service.openRecent(list[1].id)).name,'map.bms');
  selected=null;assert.equal(await service.open(null),null);assert.equal(lastOptions.defaultPath,dirA);
  await fs.unlink(a);assert.deepEqual((await service.listRecent()).map(x=>x.name),['map.bms']);
  await assert.rejects(service.openRecent(list[0].id));
  await fs.rmdir(dirA);await service.open(null);assert.equal(lastOptions.defaultPath,undefined);
});

test('matching WAC companion is read-only and scoped to the selected mission', async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-wac-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const mission=path.join(dir,'map.mis'),wac=path.join(dir,'map.wac');
 await fs.writeFile(mission,'mission');await fs.writeFile(wac,'if never then');
 const service=createMissionFiles({async showOpenDialog(){return {canceled:false,filePaths:[mission]};}});
 const h=await service.open(null),script=await service.findCompanion(h.id,'wac');
 assert.equal(script.name,'map.wac');assert.equal(Buffer.from((await service.read(script.id)).bytes).toString(),'if never then');
 await assert.rejects(service.write(script.id,new Uint8Array(0)));
 await assert.rejects(service.findCompanion(h.id,'../other.wac'));
 await fs.unlink(wac);assert.equal(await service.findCompanion(h.id,'wac'),null);
});
