const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {nativeImage,nativeTheme}=require('electron');
const {createExternalMissionQueue,missionArgument}=require('./desktop-ux.cjs');

module.exports=async function testDesktop(win,access,appRoot){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-desktop-'));
  const original=path.join(appRoot,'resources','BHD','map_examples');
  const first=path.join(dir,'First Map.bms'), second=path.join(dir,'Second Map.bms');
  const js=source=>win.webContents.executeJavaScript(source);
  const wait=async(source,label)=>{
    const start=Date.now();
    while(!await js(source)){if(Date.now()-start>15000)throw Error('Timeout: '+label);await new Promise(r=>setTimeout(r,50));}
  };
  try{
    assert.equal(await js("document.getElementById('editorVersion').textContent"),'v'+require('electron').app.getVersion());
    const shortcutBounds=await js(`(()=>{openKeyboardShortcuts();const bounds=[];for(const tab of keyboardShortcutsTabs){tab.click();const r=document.getElementById('keyboardShortcutsWindow').getBoundingClientRect();bounds.push([r.x,r.y,r.width,r.height]);}closeKeyboardShortcuts();return bounds;})()`);
    assert.ok(shortcutBounds.every(b=>JSON.stringify(b)===JSON.stringify(shortcutBounds[0])),'Keyboard Shortcuts bounds changed between tabs');
    console.log('Version and fixed Keyboard Shortcuts window: PASS');
    if(process.platform==='win32'){
      const geometry=async()=>js(`(()=>{
        const overlay=navigator.windowControlsOverlay, area=overlay.getTitlebarAreaRect();
        const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
        const selectors=['#globalMenuWrap','.globalMenuContent','#menuBar','#windowDragTitle','#editorSettingsBtn'];
        return {visible:overlay.visible,area:{x:area.x,y:area.y,width:area.width,height:area.height},
          regions:selectors.map(s=>rect(document.querySelector(s))),
          drag:getComputedStyle(document.getElementById('windowDragTitle')).webkitAppRegion,
          menu:getComputedStyle(document.getElementById('menuBar')).webkitAppRegion,
          settings:getComputedStyle(document.querySelector('.globalSettingsActions')).webkitAppRegion};
      })()`);
      const original=win.getBounds();
      try{
        for(const width of [1024,1440]){
          win.setSize(width,800);
          await new Promise(r=>setTimeout(r,100));
          const g=await geometry();
          assert.ok(g.visible&&g.area.width>0&&g.area.height>=30,JSON.stringify(g));
          assert.ok(g.regions[0].height<=g.area.height+2,JSON.stringify(g));
          assert.ok(g.regions[4].right<=g.area.x+g.area.width,JSON.stringify(g));
          assert.ok(g.regions[3].width>20,JSON.stringify(g));
          assert.equal(g.drag,'drag');assert.equal(g.menu,'no-drag');assert.equal(g.settings,'no-drag');
        }
        win.maximize();await new Promise(r=>setTimeout(r,150));
        const g=await geometry();assert.ok(g.visible&&g.regions[4].right<=g.area.x+g.area.width,JSON.stringify(g));
        win.unmaximize();await new Promise(r=>setTimeout(r,100));
        assert.equal(await js("window.mapcoreDesktop.setTitleBarTheme('invalid').then(()=>false,()=>true)"),true);
        await js("window.mapcoreDesktop.setTitleBarTheme('day')");
        await js("window.mapcoreDesktop.setTitleBarTheme('night')");
        console.log('Native title bar overlay: PASS',JSON.stringify(g));
      }finally{win.setBounds(original);}
    }

    // Test the settings panel against the real viewport stacking order and system appearance.
    await js("document.getElementById('editorSettingsBtn').click()");
    assert.equal(await js("document.querySelector('#editorSettingsPanel').classList.contains('open')"),true);
    const overlap=await js(`(()=>{const panel=document.getElementById('editorSettingsPanel'),toolbar=document.getElementById('canvasViewToolbar');const a=panel.getBoundingClientRect(),b=toolbar.getBoundingClientRect();const x=Math.max(a.left,b.left),y=Math.max(a.top,b.top),right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom);return right>x&&bottom>y&&panel.contains(document.elementFromPoint((x+right)/2,(y+bottom)/2));})()`);
    assert.equal(overlap,true,'Editor Settings must cover overlapping viewport toolbar');
    assert.deepEqual(await js("Array.from(document.querySelectorAll('#themeToggle button'),b=>b.textContent)"),['Auto','Day','Night']);
    assert.equal(await js("JSON.stringify(getMenuTree()).includes('UI Style')"),false);
    const choose=theme=>js("document.querySelector('#themeToggle [data-theme-preference="+theme+"]') .click()");
    const check=async(preference,effective)=>assert.deepEqual(await js(`({stored:localStorage.getItem('dz-theme'),selected:document.querySelector('#themeToggle [aria-pressed=true]').dataset.themePreference,effective:document.body.dataset.theme})`),{stored:preference,selected:preference,effective});
    await choose('auto');
    await check('auto',nativeTheme.shouldUseDarkColors?'night':'day');
    win.webContents.debugger.attach('1.3');
    const system=async value=>{await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});await wait("matchMedia('(prefers-color-scheme: dark)').matches==="+String(value==='dark'),'system appearance');};
    await system('dark');await wait("document.body.dataset.theme==='night'",'auto dark');await check('auto','night');
    await choose('day');await check('day','day');
    await system('light');await system('dark');await check('day','day');
    await choose('night');await system('light');await check('night','night');
    await choose('auto');await check('auto','day');
    await system('dark');await wait("document.body.dataset.theme==='night'",'auto update');await check('auto','night');
    await js("localStorage.setItem('dz-theme','default');initTheme()");await check('day','day');
    await js("localStorage.setItem('dz-theme','forest');initTheme()");await check('auto','night');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});win.webContents.debugger.detach();
    await js("document.getElementById('editorSettingsBtn').click()");
    console.log('Editor settings: PASS (stacking, choices, system updates, manual overrides, legacy preferences)');
    for(const file of [first,second]){
      await fs.copyFile(path.join(original,'SDM_01K.bms'),file);
      await fs.copyFile(path.join(original,'SDM_01K.til'),file.replace(/\.bms$/,'.til'));
    }
    assert.equal(nativeImage.createFromPath(path.join(__dirname,'mapcore.ico')).isEmpty(),false);
    const queued=createExternalMissionQueue((window,file)=>access.openPath(window,file));
    queued.enqueue(missionArgument(['electron','.','First Map.bms'],dir,false));
    queued.attach(win);
    await wait("state.filename==='First Map.bms' && !missionLoadPending && !externalMissionPending",'launch file');
    assert.equal(await js('state.mapTiles.records.length'),161);
    assert.equal(win.getTitle(),'First Map.bms | BHD MapCore');
    // Use Chromium's actual hit testing rather than invoking the toggle directly.
    win.webContents.debugger.attach('1.3');
    const click=async id=>{
      const point=await js(`(()=>{const el=document.getElementById(${JSON.stringify(id)}),r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:el.contains(document.elementFromPoint(x,y))};})()`);
      assert.equal(point.hit,true,id+' is covered');
      for(const type of ['mousePressed','mouseReleased'])await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',clickCount:1});
    };
    const mode=async(open,placing,pressed)=>assert.deepEqual(await js(`({open:insertOverlay.classList.contains('open'),placing:state.insertModeActive,pressed:document.getElementById('insertModeBtn').getAttribute('aria-pressed')==='true',active:document.getElementById('insertModeBtn').classList.contains('active')})`),{open,placing,pressed,active:pressed});
    await mode(false,false,false);
    await click('insertModeBtn');await mode(true,false,true);
    await click('insertModeBtn');await mode(false,false,false);
    await click('insertModeBtn');await click('insertOkBtn');await mode(false,true,true);
    const selectedStyle=async id=>{
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:10,y:100});
      return js(`(async()=>{await new Promise(r=>setTimeout(r,350));const b=document.getElementById(${JSON.stringify(id)});if(!b.classList.contains('active'))throw Error('Not selected: '+b.id);const previous=b.style.transition;b.style.transition='none';try{const s=getComputedStyle(b);return [s.backgroundColor,s.borderColor,s.boxShadow,getComputedStyle(b.querySelector('img')).filter];}finally{b.style.transition=previous;}})()`);
    };
    const insertStyle=await selectedStyle('insertModeBtn');
    await click('insertModeBtn');await mode(false,false,false);
    await click('tileEditModeBtn');assert.deepEqual(await selectedStyle('tileEditModeBtn'),insertStyle);
    await click('tileEditModeBtn');
    await click('editorSettingsBtn');assert.deepEqual(await selectedStyle('editorSettingsBtn'),insertStyle);
    await click('editorSettingsBtn');
    await click('insertModeBtn');await click('insertOkBtn');await mode(false,true,true);
    console.log('Global mode button selected styles: PASS');
    await click('insertModeBtn');await mode(false,false,false);
    await click('insertModeBtn');await click('insertCancelBtn');await mode(false,false,false);
    await click('insertModeBtn');await click('insertOkBtn');await mode(false,true,true);
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");await mode(false,false,false);
    await click('insertModeBtn');await click('tileEditModeBtn');await mode(false,false,false);
    await click('tileEditModeBtn');
    win.webContents.debugger.detach();
    console.log('Insert Mode: PASS (real clicks, dialog toggle, confirmed placement toggle, cancel, Escape, tile mode)');

    // Trusted pointer input through actual gizmo hit testing, followed
    // by undo/redo. Use an oblique camera so both rings are accessible.
    win.webContents.debugger.attach('1.3');
    const fixture=await js(`(async()=>{
      await syncGlbItems();while(state.glb.syncPromise)await new Promise(r=>setTimeout(r,25));
      const item=state.items.find(i=>!isMapTileItem(i)&&BHDNativeLoader.entryFor(getCatalogDefForItem(i)?.graphic)&&(state.glb.itemInstances.has(i.id)||state.glb.batchedItemLookup.has(i.id)));
      if(!item)throw Error('Missing native gizmo fixture');
      item.heading=135;item.pitch=35;commitGizmoUpdates([item]);captureUndoState();
      selectById(item.id);await syncGlbItems();while(state.glb.syncPromise)await new Promise(r=>setTimeout(r,25));
      setTopView(false);state.transformMode='rotate';state.transformSpace='local';state.transformPivot='individual';
      state.rotationSnapEnabled=true;state.rotationSnapMode='relative';state.rotationSnap=15;
      const p=getItemInteractionAnchor(item);cam.pos=vec3(p.x+18,p.y-24,p.z+20);cam.yaw=Math.atan2(-18,24);cam.pitch=Math.atan2(-20,30);
      renderFrame();updateItemGizmo();
      return {id:item.id,heading:item.heading,pitch:item.pitch,x:item.x,y:item.y,z:item.z};
    })()`);
    const mouse=(type,p,buttons)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:type==='mouseMoved'?'none':'left',buttons,clickCount:1});
    for(const mode of ['rotZ','rotX']){
      const points=await js(`(()=>{
        renderFrame();updateItemGizmo();
        const mode=${JSON.stringify(mode)},T=state.glb.THREE,root=state.glb.gizmoHandles.get(mode),rect=cv.getBoundingClientRect();
        root.updateWorldMatrix(true,false);
        const radius=mode==='rotZ'?.9:.76;
        const point=a=>{const v=root.localToWorld(new T.Vector3(radius*Math.cos(a),radius*Math.sin(a),0));const p=worldToScreen(v.x,v.y,v.z);return {x:Math.round(p.sx+rect.left),y:Math.round(p.sy+rect.top)};};
        for(let i=0;i<72;i++){const a=i*Math.PI/36,p=point(a),q=point(a+Math.PI/6);
          if(document.elementFromPoint(p.x,p.y)===cv&&pickGizmoModeAt(p.x,p.y)===mode)return {p,q};
        }throw Error('No clickable ring '+mode);
      })()`);
      await mouse('mousePressed',points.p,1);
      assert.equal(await js('state.gizmoDrag?.mode'),mode,'Gizmo ring hit');
      await mouse('mouseMoved',points.q,1);
      await mouse('mouseReleased',points.q,0);
      await wait('!state.gizmoDrag','gizmo release');
    }
    const current=()=>js(`(()=>{const i=getItemByIdFast(${fixture.id});return {id:i.id,heading:i.heading,pitch:i.pitch,x:i.x,y:i.y,z:i.z};})()`);
    const rotated={...fixture,heading:105,pitch:65};
    assert.deepEqual(await current(),rotated,'Gizmo heading/pitch signs or snapping');
    await js('undoLastChange()');assert.deepEqual(await current(),{...fixture,heading:105},'Undo pitch');
    await js('undoLastChange()');assert.deepEqual(await current(),fixture,'Undo heading');
    await js('redoLastChange();redoLastChange()');assert.deepEqual(await current(),rotated,'Redo orientation');
    win.webContents.debugger.detach();
    console.log('Gizmo: PASS (trusted Heading and Pitch drags, snapping, undo, redo)');

    // A trusted drag event from Chromium, carrying a real on-disk path.
    win.webContents.debugger.attach('1.3');
    const drag=async files=>{
      const data={items:[],files,dragOperationsMask:1};
      for(const type of ['dragEnter','dragOver','drop'])await win.webContents.debugger.sendCommand('Input.dispatchDragEvent',{type,x:300,y:300,data});
    };
    await js("state.sectionBlocks.find(s=>s.kind==='general_information').kv.water_level='123'");
    await drag([second]);
    await wait("document.getElementById('newMapConfirmOverlay').classList.contains('open')",'drop confirmation');
    await js("document.getElementById('newMapConfirmCancel').click()");
    await wait('!externalMissionPending','cancel drop');
    assert.equal(await js('state.filename'),'First Map.bms');
    await drag([second]);
    await wait("document.getElementById('newMapConfirmOverlay').classList.contains('open')",'drop discard confirmation');
    await js("document.getElementById('newMapConfirmDiscard').click()");
    await wait("state.filename==='Second Map.bms' && !missionLoadPending && !externalMissionPending",'drop load');
    assert.equal(await js('state.mapTiles.records.length'),161);
    assert.equal(win.getTitle(),'Second Map.bms | BHD MapCore');
    await drag([first,second]);
    await wait("statusEl.textContent.includes('Drop one MIS or BMS')",'multiple file rejection');
    await js("window.dispatchEvent(new DragEvent('drop',{dataTransfer:new DataTransfer()}))");
    assert.equal(await js('state.filename'),'Second Map.bms');
    win.webContents.debugger.detach();
    const shortcuts=await js(`(()=>{const keys=[['o',false,'file.open'],['s',false,'file.save'],['s',true,'file.saveAs'],['w',false,'file.exit']];const calls=[];for(const [key,shift,command] of keys){const previous=menuHandlers[command];try{menuHandlers[command]=()=>calls.push(command);document.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:true,shiftKey:shift,bubbles:true,cancelable:true}));}finally{menuHandlers[command]=previous;}}return calls;})()`);
    assert.deepEqual(shortcuts,['file.open','file.save','file.saveAs','file.exit']);
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,bubbles:true,cancelable:true}))");
    await wait("!state.filename && !!state.rawText && document.title==='Untitled | BHD MapCore'",'Ctrl+N');
    assert.equal(await js('hasUnsavedMission()'),true);
    return {gizmoDrag:true,insertMode:true,settings:true,icon:true,launch:true,drop:true,cancel:true,discard:true,til:161,multipleRejected:true,shortcutNew:true,shortcuts,title:true};
  }finally{if(win.webContents.debugger.isAttached())win.webContents.debugger.detach();await fs.rm(dir,{recursive:true,force:true});}
};
