// Run the production editor in a disposable Electron session, with real GPU draws.
module.exports = async function testGraphics(win, kind) {
  const startupFallback = kind === 'startup-fallback';
  if(startupFallback){
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(navigator,'gpu',{value:undefined});"});
  }
  await win.webContents.executeJavaScript(`localStorage.setItem('dz.graphicsBackend', ${JSON.stringify(startupFallback?'webgpu':kind)})`);
  await win.loadURL('app://mapcore/index.html');
  if(startupFallback){
    return win.webContents.executeJavaScript(`(async()=>{await editorBoot;await ensureGlbRendererReady();
      if(state.glb.backend?.kind!=='webgl2'||!graphicsFailure.includes('WebGPU unavailable')||document.getElementById('experimentalGpuCanvas'))throw Error('Startup fallback failed: '+JSON.stringify({failure:graphicsFailure,kind:state.glb.backend?.kind,preference:graphicsPreference,gpu:typeof navigator.gpu,stored:localStorage.getItem('dz.graphicsBackend')}));
      return {startupFallback:true,backend:state.glb.backend.kind,reason:graphicsFailure};
    })()`);
  }
  return win.webContents.executeJavaScript(`(async()=>{
    await editorBoot;
    renderLoopRunning=false;cancelAnimationFrame(renderLoopRafId);cancelAnimationFrame(pendingSingleRenderRaf);
    pendingSingleRenderRaf=0;requestRender=()=>{};
    const check=(c,m)=>{if(!c)throw Error(m+'; '+graphicsFailure);};
    const wait=async(fn,label)=>{const until=performance.now()+45000;while(!fn()){if(performance.now()>until)throw Error('Timeout: '+label);await new Promise(r=>setTimeout(r,30));}};
    const flush=async(b)=>{if(b.kind==='webgpu')await b.renderer.backend.device.queue.onSubmittedWorkDone();else b.renderer.getContext().finish();};
    check(await ensureGlbRendererReady(),'Renderer initialization');
    check(state.glb.backend.kind===${JSON.stringify(kind)},'Wrong backend');
    const backend=state.glb.backend;
    const root=BHDPlatform.automaticRoot;
    const read=relative=>BHDPlatform.readRelativeFile(root,relative);
    await loadMisFile(await read('resources/BHD/map_examples/FBM_03a.bms'));
    await wait(()=>!state.glb.syncPromise,'second terrain synchronization');
    await syncGlbItems();
    renderFrame();await flush(backend);
    check(state.filename==='FBM_03a.bms' && state.terrainLoad.phase==='ready' && state.threeTerrain.visibleTileMap.size>0 && state.renderDiagnostics.glbRenderInfo.calls>0 && !backend.failed,'Second map render');
    const secondMap={name:state.filename,items:state.items.length,tiles:state.mapTiles.records.length,terrain:loadedTrnName};
    await loadMisFile(await read('resources/BHD/map_examples/SDM_01K.bms'));
    await wait(()=>!state.glb.syncPromise,'model synchronization');
    await syncGlbItems();
    await wait(()=>!state.glb.syncPromise,'model synchronization');
    check(state.items.length===652 && state.mapTiles.records.length===161 && state.terrainLoad.phase==='ready','Map data');
    renderUiState.showFog=true;
    topViewLocked=false;
    const general=state.sectionBlocks.find(s=>s.kind==='general_information');
    general.kv.water_level='50';
    const item=state.items.find(i=>state.glb.itemInstances.has(i.id)||state.glb.batchedItemLookup.has(i.id));
    check(item,'No renderable item');
    selectById(item.id);
    await wait(()=>!state.glb.syncPromise,'selection sync');
    await syncGlbItems();
    await wait(()=>!state.glb.syncPromise,'selection sync complete');
    // Inspect actual gizmo meshes and interaction axes for a tilted item.
    const T=state.glb.THREE,instance=state.glb.itemInstances.get(item.id);
    check(instance,'Selected item must have an individual instance');
    const saved={heading:item.heading,pitch:item.pitch,space:state.transformSpace,mode:state.transformMode};
    let gizmoChecks=0;
    try{
      item.heading=135;item.pitch=35;applyItemPoseTransform(instance,item);
      const axes=[new T.Vector3(1,0,0),new T.Vector3(0,1,0),new T.Vector3(0,0,1)];
      for(const space of ['local','global'])for(const mode of ['translate','rotate']){
        state.transformSpace=space;state.transformMode=mode;updateItemGizmo();
        const group=state.glb.gizmoGroup,visual=state.gizmoVisual;
        check(group.visible&&visual,'Gizmo invisible');
        group.updateMatrixWorld(true);
        if(mode==='translate'){
          for(const [i,key] of ['X','Y','Z'].entries()){
            const expected=axes[i].clone();if(space==='local')expected.applyQuaternion(instance.quaternion);
            const handle=visual.handles['move'+key].axis;
            check(expected.distanceTo(new T.Vector3(handle.x,handle.y,handle.z))<1e-6,'Translation interaction axis '+key);
            check(expected.distanceTo(axes[i].clone().applyQuaternion(group.quaternion))<1e-6,'Translation visual axis '+key);
            gizmoChecks++;
          }
        }else{
          for(const [key,expected] of [['rotX',axes[0].clone().applyQuaternion(instance.quaternion)],['rotZ',axes[2]]]){
            const root=state.glb.gizmoHandles.get(key),handle=visual.handles[key].axis;
            const normal=axes[2].clone().applyQuaternion(root.getWorldQuaternion(new T.Quaternion()));
            check(root.visible&&expected.distanceTo(normal)<1e-6,'Rotation visual axis '+key);
            check(expected.distanceTo(new T.Vector3(handle.x,handle.y,handle.z))<1e-6,'Rotation interaction axis '+key);
            gizmoChecks++;
          }
        }
      }
    }finally{
      item.heading=saved.heading;item.pitch=saved.pitch;state.transformSpace=saved.space;state.transformMode=saved.mode;
      applyItemPoseTransform(instance,item);updateItemGizmo();
    }
    captureUndoState();
    for(let i=0;i<3;i++){renderFrame();await flush(backend);}
    check(state.threeTerrain.detail?.isTexture&&state.threeTerrain.detailScale>0,'Original TRN detail map missing');
    const terrainMaterial=state.threeTerrain.material;
    check(terrainMaterial.toneMapped===false&&terrainMaterial.userData.bhdTerrain.u.native.value===1,'Native terrain pipeline not enabled');
    const chunks=[...state.mapTiles.overlayChunks.values()].filter(c=>c.texture);
    check(chunks.length>0&&chunks.every(c=>c.texture.isDataTexture&&c.texture.generateMipmaps&&c.texture.colorSpace===state.glb.THREE.NoColorSpace),'Premultiplied tile cache missing');
    const tileInfo={detail:trnInfo.detailmap,detailScale:state.threeTerrain.detailScale,resolutions:chunks.map(c=>c.textureResolution),painted:state.mapTiles.paintedTiles};
    // Validate every bundled ENV and actual sky rendering in this backend.
    const previousSunset=general.kv.sunset,skyResults=[];
    const view=state.glb.environment;
    for(const [name,env] of GENERAL_ENV_DATA){
      general.kv.sunset=name;renderFrame();
      await view.pending;
      check(view.ready&&view.dome.geometry.getAttribute('position').count===289,'Sky '+name);
      check(!view.missing.some(x=>x.endsWith('.pcx')),'Missing sky texture '+name);
      renderFrame();await flush(backend);
      check(!backend.failed,'Sky rendering '+name);
      skyResults.push({name,maps:env.skyMap2?2:1,missing:view.missing.slice(),celestial:view.celestial.length});
    }
    check(skyResults.length===20,'ENV count');
    general.kv.sunset=previousSunset;renderFrame();await view.pending;
    renderUiState.showSky=false;renderFrame();check(!view.enabled,'Sky toggle');
    renderUiState.showSky=true;renderFrame();check(view.enabled,'Sky reenabled');
    const native=[...state.glb.templateByGraphic.values()].filter(t=>t?.userData?.nativeFile);
    const summary={kind:backend.kind,gizmoChecks,skyResults,tileInfo,secondMap,terrain:state.threeTerrain.visibleTileMap.size,water:state.threeOverlays.waterMap.size,
      chunks:state.mapTiles.overlayChunks.size,instances:state.glb.itemInstances.size,batched:state.glb.batchedItemLookup.size,
      nativeModels:native.length,fog:!!updateThreeMissionFog(),gizmo:!!state.glb.gizmoGroup?.visible,
      drawInfo:state.renderDiagnostics.glbRenderInfo,nativeVariants:backend.nativeVariants?.size||0,adapter:backend.diagnostics().adapterInfo||null};
    check(summary.terrain>0 && summary.water>0 && summary.chunks>0,'Terrain/water/TIL rendering');
    check(summary.instances>0 && summary.batched>0 && summary.nativeModels>0 && summary.fog && summary.gizmo,'Native models, instancing, fog or gizmo');
    check(summary.drawInfo?.calls>0 && !backend.failed,'Main scene draw failed');
    if(backend.kind==='webgpu')check(summary.nativeVariants>0,'Native TSL material not used');
    summary.viewModes=[];
    for(const mode of ['wireframe','xray','category_colors','default']){
      setGlbViewMode(mode);await wait(()=>!state.glb.syncPromise,'view mode '+mode);
      renderFrame();await flush(backend);
      check(!backend.failed && state.renderDiagnostics.glbRenderInfo.calls>0,'View mode '+mode);
      summary.viewModes.push(mode);
    }
    setTopView(true);renderFrame();await flush(backend);
    check(topViewLocked && state.threeTerrain.visibleTileMap.size>0 && !backend.failed,'Top view');
    setTopView(false);summary.topView=true;
    const def=state.defsSorted.find(d=>d.graphic&&BHDNativeLoader.entryFor(d.graphic));
    check(def,'No native definition');
    state.insertDefinitionId=def.id;
    await renderInsertGlbPreview();
    const ip=state.insertGlbPreview;
    check(ip.backend?.kind===backend.kind && ip.object && !ip.backend.failed,'Item preview');
    await flush(ip.backend);
    summary.itemPreview=ip.backend.renderInfo();
    check(summary.itemPreview.calls>0,'No item preview draws');
    // Exercise the actual Insert Item procedural preview in each backend.
    const gateDef=state.defsSorted.find(d=>String(d.graphic).toLowerCase()==='mwalg');
    check(gateDef,'Missing gate definition');
    const previousDefinition=state.insertDefinitionId;
    state.insertDefinitionId=gateDef.id;
    await renderInsertGlbPreview();
    const panel=document.getElementById('insertProceduralPreview');
    const slider=panel.querySelector('input[aria-label="DOOR_00"]');
    check(!panel.hidden&&slider&&ip.object,'Native door preview missing');
    const gate=ip.object.getObjectByName('native-part-1');
    const rest=gate.matrix.clone();
    slider.value='100';slider.dispatchEvent(new Event('input'));
    check(!gate.matrix.equals(rest),'Door slider did not rotate part');
    await flush(ip.backend);
    check(!ip.backend.failed&&ip.backend.renderInfo().calls>0,'Procedural preview render');
    panel.querySelector('button').click();
    check(gate.matrix.elements.every((v,i)=>Math.abs(v-rest.elements[i])<1e-6),'Procedural preview reset');
    state.insertDefinitionId=previousDefinition;await renderInsertGlbPreview();
    summary.proceduralPreview=true;
    openSectionEditor('general_information');
    selectGeneralInfoTab('environment');
    await refreshGeneralInfoPreview();
    const gp=giPreviewState();
    check(gp.backend?.kind===backend.kind && gp.terrain && !gp.backend.failed,'Terrain preview');
    renderGeneralInfoPreview();
    await gp.environment.pending;renderGeneralInfoPreview();
    check(gp.environment.ready,'Preview sky');
    await flush(gp.backend);
    summary.terrainPreview=gp.backend.renderInfo();
    check(summary.terrainPreview.calls>0,'No terrain preview draws');
    closeSectionEditor();
    const reference=await read('resources/BHD/3d_items/glb/1_person.glb');
    await importReferenceGlb(reference);
    check(state.referenceGlb,'Reference model');
    selectReferenceGlb(false);selectById(item.id);
    await wait(()=>!state.glb.syncPromise,'reference selection sync');
    await syncGlbItems();
    check(state.undoStack.length>0 && state.selectedId===item.id,'Recovery fixture missing undo or selection');
    const before={raw:state.rawText,items:state.items,records:state.mapTiles.records,undo:state.undoStack,ref:state.referenceGlb,selected:state.selectedId};
    if(backend.kind==='webgpu'){
      backend.renderer.backend.device.destroy();
      await wait(()=>state.glb.backend?.kind==='webgl2'&&!graphicsRecovery,'WebGPU device-loss fallback');
      const next=state.glb.backend;
      check(!graphicsStartupFailed && state.rawText===before.raw && state.items===before.items && state.mapTiles.records===before.records &&
        state.undoStack===before.undo && state.referenceGlb===before.ref && state.selectedId===before.selected,'Recovery lost editor state');
      renderFrame();await flush(next);
      check(state.renderDiagnostics.glbRenderInfo.calls>0,'Recovery draw');
      summary.recovery={backend:next.kind,retained:true,draws:state.renderDiagnostics.glbRenderInfo.calls,reason:graphicsFailure};
      await renderInsertGlbPreview();
      check(ip.backend?.kind==='webgl2' && ip.object,'Item preview fallback');
      await flush(ip.backend);
      check(ip.backend.renderInfo().calls>0,'Recovered item preview draw');
      summary.recovery.itemPreview=true;
    }else{
      const extension=backend.renderer.getContext().getExtension('WEBGL_lose_context');
      check(extension,'WEBGL_lose_context unavailable');
      extension.loseContext();
      await wait(()=>graphicsContextLost,'WebGL context loss');
      extension.restoreContext();
      await wait(()=>!graphicsContextLost,'WebGL context restoration');
      renderFrame();await flush(backend);
      check(state.rawText===before.raw && state.referenceGlb===before.ref && state.undoStack===before.undo && state.renderDiagnostics.glbRenderInfo.calls>0,'WebGL recovery');
      summary.contextRestored=true;
    }
    releaseInsertPreviewObject(ip);
    if(ip.backend){await flush(ip.backend);ip.backend.dispose();}
    const active=state.glb.backend;await flush(active);active.dispose();
    return summary;
  })()`);
};
