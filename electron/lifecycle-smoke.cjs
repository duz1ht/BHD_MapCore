const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {once} = require('node:events');

module.exports=async function testLifecycle(win,phase,app){
  const js=source=>win.webContents.executeJavaScript(source);
  const stateFile=path.join(app.getPath('userData'),'window-state.json');
  if(phase==='write'){
    await js(`(async()=>{
      await editorBoot;
      setTheme('night');setSidebarOpen(false);storeGraphicsPreference('webgl2');updateNativeTextureQuality('high');
      setTilePaletteView('instances');
      await menuHandlers['file.new']();
      if(!hasUnsavedMission())throw Error('New mission must be dirty');
      const check=(c,m)=>{if(!c)throw Error(m);};
      const choose=async(action,button)=>{
        const result=confirmLeaveMission(action);
        document.getElementById(button).click();
        return result;
      };
      check(!await choose('open','newMapConfirmCancel'),'Cancel open');
      check(await choose('new','newMapConfirmDiscard'),'Discard new');
      const root=BHDPlatform.automaticRoot;
      await loadMisFile(await BHDPlatform.readRelativeFile(root,'resources/BHD/map_examples/SDM_01K.bms'));
      check(!hasUnsavedMission(),'Loaded mission dirty');
      const record=state.mapTiles.records[0], flags=record.flags;
      record.flags=flags^1;check(hasUnsavedMission(),'TIL edit not detected');record.flags=flags;
      check(!hasUnsavedMission(),'TIL undo still dirty');
      const general=state.sectionBlocks.find(s=>s.kind==='general_information');
      general.kv.water_level='123';check(hasUnsavedMission(),'Mission edit not detected');
      const originalSave=saveCurrentMapImpl;
      saveCurrentMapImpl=async()=>false;
      check(!await choose('close','newMapConfirmSave'),'Failed save allowed closure');
      saveCurrentMapImpl=async()=>true;
      check(await choose('close','newMapConfirmSave'),'Successful save blocked closure');
      check(!hasUnsavedMission(),'Successful save still dirty');
      saveCurrentMapImpl=originalSave;
      general.kv.water_level='124';
      const ref=await BHDPlatform.readRelativeFile(root,'resources/BHD/3d_items/glb/1_person.glb');
      await importReferenceGlb(ref);
      check(hasUnsavedMission(),'Reference not dirty');
      setTilePaletteView('instances');
      return true;
    })()`);
    win.setBounds({x:100,y:100,width:1180,height:780});
    win.close();
    await js(`new Promise((resolve,reject)=>{const start=performance.now();const timer=setInterval(()=>{
      if(document.getElementById('newMapConfirmOverlay').classList.contains('open')){clearInterval(timer);document.getElementById('newMapConfirmCancel').click();resolve(true);}
      else if(performance.now()-start>5000){clearInterval(timer);reject(Error('No close confirmation'));}
    },25);})`);
    await new Promise(r=>setTimeout(r,100));
    assert.equal(win.isDestroyed(),false);
    const closed=once(win,'closed');
    win.close();
    await js(`new Promise((resolve,reject)=>{const start=performance.now();const timer=setInterval(()=>{
      if(document.getElementById('newMapConfirmOverlay').classList.contains('open')){clearInterval(timer);document.getElementById('newMapConfirmDiscard').click();resolve(true);}
      else if(performance.now()-start>5000){clearInterval(timer);reject(Error('No discard confirmation'));}
    },25);})`);
    await closed;
    assert.equal(JSON.parse(fs.readFileSync(stateFile)).bounds.width,1180);
    console.log('Lifecycle write: PASS (dirty, cancel, save success/failure, discard, actual close, window state)');
  }else if(phase==='read'){
    const result=await js(`({theme:document.body.dataset.theme,sidebar:localStorage.getItem('dz.sidebarOpen'),graphics:graphicsPreference,quality:localStorage.getItem('dz.nativeTextureQuality'),tiles:state.tilePaletteView})`);
    assert.deepEqual(result,{theme:'night',sidebar:'0',graphics:'webgl2',quality:'high',tiles:'instances'});
    assert.equal(win.getNormalBounds().width,1180);
    assert.equal(win.getNormalBounds().height,780);
    console.log('Lifecycle read: PASS',JSON.stringify(result),JSON.stringify(win.getNormalBounds()));
    const closed=once(win,'closed');win.close();await closed;
  }else throw Error('Unknown lifecycle phase');
  app.exit(0);
};
