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
  await fs.writeFile(path.join(dir,'SDM_01K.wac'),'// Mission companion WAC\n');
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
        const hint=document.getElementById('loadedMapFilesHint');
        const dialog=document.getElementById('filesInUseDialog');
        const listed=()=>Array.from(dialog.querySelectorAll('li'),row=>row.textContent);
        check(hint.textContent==='No map loaded.','Empty viewport status');
        const view=document.querySelector('.menuRoot[data-menu="view"]');
        view.querySelector('.menuRootBtn').click();
        Array.from(view.querySelectorAll('.menuItemBtn')).find(button=>button.textContent==='Files in Use').click();
        check(dialog.open&&document.getElementById('filesInUseEmpty').textContent==='No map loaded.','Empty Files in Use dialog');
        dialog.close();
        await menuHandlers['file.open']();
        check(document.title.endsWith(' | BHD MapCore')&&document.getElementById('windowDragTitle').textContent===document.title,'Map window title');
        check(hint.textContent.includes('BMS: SDM_01K.bms')&&hint.textContent.includes('TIL: SDM_01K.til')&&hint.textContent.includes('WAC: SDM_01K.wac'),'Viewport companion filenames');
        menuHandlers['view.filesInUse']();
        check(['SDM_01K.bms','SDM_01K.til','SDM_01K.wac'].every(file=>listed().includes(file)),'Loaded companions missing from Files in Use');
        check(listed().some(file=>file.toLowerCase().endsWith('.trn')),'Loaded terrain missing from Files in Use');
        dialog.close();
        check(state.mapTiles.records.length===161 && state.currentTilFileHandle?.nativeMission,'Sibling TIL not loaded');
        check(document.getElementById('misRealtimeTitle').textContent==='Latest Changes','Activity title');
        check(state.realtimeLog.length===0,'Opening companion files created activity');
        const inspector=document.getElementById('sidebarInspectors'),splitter=document.getElementById('inspectorSplitter');
        const changePanel=document.getElementById('misRealtimePanel'),selectedToggle=selectedInfoPanelEl.querySelector('.inspectorToggle'),changeToggle=changePanel.querySelector('.inspectorToggle');
        check(selectedInfoBodyEl.querySelector('.inspectorEmpty')&&misRealtimeConsoleEl.querySelector('.inspectorEmpty'),'Inspector empty states');
        check(getComputedStyle(selectedInfoBodyEl).overflowY==='auto'&&getComputedStyle(misRealtimeConsoleEl).overflowY==='auto','Independent inspector scrolling');
        check(getComputedStyle(changePanel).borderTopWidth==='0px'&&getComputedStyle(misRealtimeConsoleEl).borderTopWidth==='0px','Flat inspector surfaces');
        check(!document.getElementById('latestChangesModes')&&!document.querySelector('[data-change-view]'),'Activity only');
        check(!document.getElementById('defStatus')&&!document.getElementById('search'),'Removed sidebar status and search');
        const oldHeight=Number(splitter.getAttribute('aria-valuenow'));
        splitter.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
        check(Number(splitter.getAttribute('aria-valuenow'))===Math.min(640,oldHeight+16),'Keyboard splitter');
        selectedToggle.click();
        check(selectedToggle.getAttribute('aria-expanded')==='false'&&getComputedStyle(selectedInfoBodyEl).display==='none','Collapse selected panel');
        check(JSON.parse(localStorage.getItem('dz.sidebarInspectors.v1')).collapsed[0]===true,'Persist collapsed state');
        selectedToggle.click();
        changeToggle.click();
        check(getComputedStyle(misRealtimeConsoleEl).display==='none','Collapse changes panel');
        changeToggle.click();
        splitter.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
        check(Number(splitter.getAttribute('aria-valuenow'))===oldHeight,'Restore splitter height');

        const changedItem=state.items.find(it=>it.kv.position&&!isMapTileItem(it));
        selectById(changedItem.id);
        check(selectedInfoBodyEl.querySelector('.inspectorObjectName')&&selectedInfoBodyEl.querySelectorAll('.inspectorProperty').length>=15,'Structured object inspector');
        check(selectedInfoBodyEl.querySelector('[data-edit-selected]'),'Explicit item edit action');
        selectById(null);
        const oldX=changedItem.x;
        beginUndoTransaction();
        changedItem.x+=1024;refreshLiveMisWindow();
        changedItem.x+=1024;refreshLiveMisWindow();
        check(state.realtimeLog.length===0,'Intermediate drag activity');
        endUndoTransaction();refreshLiveMisWindow();
        check(state.realtimeLog.length===1&&state.realtimeLog[0].kind==='Moved','Grouped movement activity '+JSON.stringify(state.realtimeLog));
        const activity=document.querySelector('.changeEntry');
        check(activity&&activity.textContent.includes(getGroupMemberDisplayName(changedItem)),'Activity object name');
        activity.querySelector('summary').click();
        check(activity.open&&activity.querySelector('.diffAdded'),'Expandable raw details');
        changedItem.x=oldX;refreshLiveMisWindow();
        const tile=state.mapTiles.records[0],oldFlags=tile.flags;
        tile.flags^=1;state.mapTiles.dirty=true;refreshLiveMisWindow();
        check(state.realtimeLog[0].source==='til','TIL-only activity');
        const filter=document.getElementById('latestChangesFilter');
        filter.value='til';filter.dispatchEvent(new Event('change'));
        check(document.querySelectorAll('.changeEntry').length===1,'Activity source filter');
        tile.flags=oldFlags;state.mapTiles.dirty=false;refreshLiveMisWindow();
        filter.value='all';filter.dispatchEvent(new Event('change'));
        misRealtimeClearBtn.click();
        check(!state.realtimeLog.length&&!document.querySelector('.changeEntry'),'Clear activity');

        await menuHandlers['tools.importReferenceGlb']();
        check(state.referenceGlb?.fileName==='Reference Model.glb','External GLB failed');
        menuHandlers['view.filesInUse']();
        check(['Reference Model.glb','mesh data.bin'].every(file=>listed().includes(file)),'Reference dependencies missing');
        dialog.close();
        Object.assign(state.referenceGlb.item,{x:123,y:456,z:789,heading:100,pitch:200});
        syncReferenceGlbTransform();
        check(await menuHandlers['file.saveAsMis'](),'Save project copy failed');
        await menuHandlers['file.open']();
        check(state.filename==='Copy.mis' && state.mapTiles.records.length===161,'Reopen copy failed');
        check(hint.textContent.includes('MIS: Copy.mis')&&!hint.textContent.includes('SDM_01K.wac'),'Previous mission files remained in viewport');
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
        const response=await BHDPlatform.fetchResource('resources/BHD/map_examples/CTFM_01b.bms');
        await loadMisFile(new File([await response.arrayBuffer()],'CTFM_01b.bms'));
        menuHandlers['view.filesInUse']();
        const aipFiles=listed().filter(file=>file.toLowerCase().endsWith('.aip'));
        check(aipFiles.length>0&&Array.from(hint.children).some(row=>row.textContent==='AIP: '+aipFiles.length),'Distinct AIP count');
        check(aipFiles.every(file=>!hint.textContent.includes(file)),'AIP names should only be listed in Files in Use');
        dialog.close();
        return {tiles,aipFiles:aipFiles.length,emptyTil:true,externalGLB:true,automaticRestore:true,manualRestore:true,removeSidecar:true};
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
