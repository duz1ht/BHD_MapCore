const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

async function createCompanionSmoke(resourceRoot) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-companion-smoke-'));
  const sub=path.join(dir,'other');await fs.mkdir(sub);
  const original=path.join(dir,'SDM_01K.bms'), til=path.join(dir,'SDM_01K.til');
  const reference=path.join(dir,'Reference Model.glb');
  const copy=path.join(dir,'Copy.mis'), moved=path.join(sub,'Moved.mis');
  await fs.copyFile(path.join(resourceRoot,'map_examples','SDM_01K.bms'),original);
  await fs.copyFile(path.join(resourceRoot,'map_examples','SDM_01K.til'),til);
  const originalBytes=await fs.readFile(original), tilBytes=await fs.readFile(til);
  // Actual GLB JSON chunk using an external, relative triangle buffer.
  const positions=Buffer.alloc(36);
  [0,0,0,1,0,0,0,1,0].forEach((n,i)=>positions.writeFloatLE(n,i*4));
  await fs.writeFile(path.join(dir,'mesh data.bin'),positions);
  const json=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{uri:'mesh%20data.bin',byteLength:36}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:36,target:34962}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}]});
  const padded=Buffer.from(json.padEnd(Math.ceil(Buffer.byteLength(json)/4)*4,' '));
  const glb=Buffer.alloc(20+padded.length);
  glb.writeUInt32LE(0x46546c67,0);glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);
  glb.writeUInt32LE(padded.length,12);glb.writeUInt32LE(0x4e4f534a,16);padded.copy(glb,20);
  await fs.writeFile(reference,glb);
  const opens=[original,reference,copy,moved,reference],saves=[copy,moved];
  let openCount=0,saveCount=0;
  const dialog={
    async showOpenDialog(){const file=opens[openCount++];return {canceled:!file,filePaths:file?[file]:[]};},
    async showSaveDialog(){const file=saves[saveCount++];return {canceled:!file,filePath:file};}
  };
  async function run(win){
    try{
      const result=await win.webContents.executeJavaScript(`(async()=>{
        await editorBoot;
        const check=(c,m)=>{if(!c)throw Error(m+'; '+statusEl.textContent);};
        await menuHandlers['file.open']();
        check(state.mapTiles.records.length===161 && state.currentTilFileHandle?.nativeMission,'Sibling TIL not loaded');
        await menuHandlers['tools.importReferenceGlb']();
        check(state.referenceGlb?.fileName==='Reference Model.glb','External GLB failed');
        Object.assign(state.referenceGlb.item,{x:123,y:456,z:789,heading:100,pitch:200});
        syncReferenceGlbTransform();
        check(await menuHandlers['file.saveAsMis'](),'Save project copy failed');
        await menuHandlers['file.open']();
        check(state.filename==='Copy.mis' && state.mapTiles.records.length===161,'Reopen copy failed');
        check(state.referenceGlb?.item.x===123 && state.referenceGlb?.item.y===456,'Reference auto-restore failed');
        check(await menuHandlers['file.saveAsMis'](),'Save project to new directory failed');
        await menuHandlers['file.open']();
        check(state.filename==='Moved.mis' && state.mapTiles.records.length===161,'Moved TIL failed');
        check(!state.referenceGlb && state.referenceGlbRestore?.glb==='Reference Model.glb','External restore prompt missing');
        await menuHandlers['tools.importReferenceGlb']();
        check(state.referenceGlb?.item.x===123,'Manual restore failed');
        check(await saveCurrentMap(),'Overwrite moved project failed');
        selectReferenceGlb(true);deleteSelectedItem();
        check(await saveCurrentMap(),'Save removed reference failed');
        const tiles=state.mapTiles.records.length;
        state.items=state.items.filter(item=>!isMapTileItem(item));state.mapTiles.records=[];state.mapTiles.dirty=true;
        check(await saveCurrentMap(),'Save empty TIL failed');
        return {tiles,emptyTil:true,externalGLB:true,automaticRestore:true,manualRestore:true,removeSidecar:true};
      })()`);
      assert.equal(openCount,5);assert.equal(saveCount,2);
      assert.equal((await fs.readFile(path.join(dir,'Copy.til'))).length,tilBytes.length);
      assert.equal((await fs.readFile(path.join(sub,'Moved.til'))).length,16);
      assert.equal(JSON.parse(await fs.readFile(path.join(dir,'Copy.txt'),'utf8')).sourcePath,'Reference Model.glb');
      await assert.rejects(fs.stat(path.join(sub,'Moved.txt')),{code:'ENOENT'});
      assert.deepEqual(await fs.readFile(original),originalBytes);assert.deepEqual(await fs.readFile(til),tilBytes);
      assert.deepEqual(await fs.readFile(reference),glb);
      return {...result,openCount,saveCount,originalsUnchanged:true};
    }finally{await fs.rm(dir,{recursive:true,force:true});}
  }
  return {dialog,run};
}
module.exports={createCompanionSmoke};
