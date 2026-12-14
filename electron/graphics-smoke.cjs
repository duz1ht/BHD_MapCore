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
    // Read the cloud layer alone. A matching clear color could hide a missing sky pass.
    const fogKV={attrib:general.kv.attrib,fog_color:general.kv.fog_color,fog_level:general.kv.fog_level};
    const pose={z:cam.pos.z,pitch:cam.pitch,yaw:cam.yaw};
    const sample=document.createElement('canvas');sample.width=sample.height=1;
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    const cloudPixel=color=>{
      general.kv.fog_color=String(color);
      view.phase=0;view.lastTime=0;
      const {P,V}=currentPV();
      backend.beginFrame(new T.Color(0x00ff00));
      try{drawMissionEnvironment(P,V);}finally{backend.endFrame();}
      const src=backend.renderer.domElement;
      ctx.drawImage(src,Math.floor(src.width/2),Math.floor(src.height/2),1,1,0,0,1,1);
      return ctx.getImageData(0,0,1,1).data;
    };
    try{
      // SDM_01K uses Day5. This ray crosses partially fogged clouds, above the horizon.
      cam.pos.z=10;cam.pitch=.3;cam.yaw=0;
      general.kv.attrib=String(Number(fogKV.attrib)|GENERAL_ATTRIB_BITS.fogColorOverride);
      const red=cloudPixel(0xff0000),blue=cloudPixel(0x0000ff);
      check(view.fog.end===1000&&red[0]>blue[0]+25&&blue[2]>red[2]+25,'Fog Color at 1000 m must tint clouds');
      renderUiState.showFog=false;
      const off=cloudPixel(0xff0000);
      check(view.uniforms.fogParams.value.x===0&&off[2]>red[2],'View > Fog must disable sky fog');
      renderUiState.showFog=true;
      general.kv.attrib=String(Number(general.kv.attrib)|GENERAL_ATTRIB_BITS.fogDistanceOverride);
      general.kv.fog_level=String(numberToFixed16(200));
      const dense=cloudPixel(0);
      check(dense[0]<3&&dense[1]<3&&dense[2]<3,'Black fog at 200 m must cover distant clouds');
    }finally{
      Object.assign(general.kv,fogKV);cam.pos.z=pose.z;cam.pitch=pose.pitch;cam.yaw=pose.yaw;
      renderUiState.showFog=true;renderFrame();
    }
    const envHorizon=view.state.horizon;
    check(view.uniforms.horizon.value.distanceTo(new T.Vector3(envHorizon.r,envHorizon.g,envHorizon.b).divideScalar(255))<1e-6,'Restore ENV horizon after disabling Fog Color');
    renderUiState.showSky=false;renderFrame();check(!view.enabled,'Sky toggle');
    renderUiState.showSky=true;renderFrame();check(view.enabled,'Sky reenabled');
    // Render native materials on a flat white surface, with one draw for two instances.
    // Under the black Night1 ENV only the instance near the native light should be visible.
    const lightScene=new T.Scene();
    const lightCamera=new T.OrthographicCamera(-2,2,1,-1,.1,20);
    lightCamera.position.z=3;
    const shadeMaterial=BHDNativeLoader.cloneMaterial((()=>{
      let source;
      for(const template of state.glb.templateByGraphic.values()){
        template.traverse(o=>{
          if(source||!o.isMesh)return;
          const features=BHDNativeLoader.materialFeatures(o.material);
          if(features?.tag===2&&!features.detail)source=o.material;
        });
        if(source)return source;
      }
      throw Error('Missing lit 3DI material');
    })());
    shadeMaterial.map=null;shadeMaterial.color.setHex(0xffffff);shadeMaterial.alphaTest=0;
    const shadeGeometry=new T.PlaneGeometry(1.25,1.25);
    shadeGeometry.setAttribute('bhdUv2',shadeGeometry.getAttribute('uv'));
    const lamp=await BHDNativeLoader.load(T,loadBinaryResource,BHDNativeLoader.entryFor('lpost02'),[0]);
    check(lamp.userData.localLights.length===1,'Read Lpost02 from native light data');
    // Retain the fixture color but place its light above the left surface.
    const authored=lamp.userData.localLights[0];
    const fixture=new T.Group();fixture.userData.localLights=[{...authored,position:[-1,0,1],radius:1.6}];
    const identity=new T.Matrix4();
    const object=(slot,x,template=new T.Group())=>({slot,position:new T.Vector3(x,0,0),template,matrix:identity,scale:1});
    const surfaces=backend.createInstanceMesh(shadeGeometry,shadeMaterial,2);
    surfaces.setMatrixAt(0,new T.Matrix4().makeTranslation(-1,0,0));
    surfaces.setMatrixAt(1,new T.Matrix4().makeTranslation(1,0,0));
    backend.completeInstanceMesh(surfaces);
    lightScene.add(surfaces);
    const lightSlot=BHDSceneLighting.capacity-2;
    BHDSceneLighting.bind(surfaces,lightSlot);
    BHDSceneLighting.rebuild(T,[object(lightSlot,-1),object(lightSlot+1,1),object(0,-1,fixture)],()=>1);
    const lightSample=(environment,x)=>{
      BHDNativeLoader.setEnvironmentLighting(environment);
      backend.beginFrame(new T.Color(0));
      try{backend.renderPass(lightScene,lightCamera);}finally{backend.endFrame();}
      const src=backend.renderer.domElement;
      ctx.drawImage(src,Math.floor(src.width*x),Math.floor(src.height*.5),1,1,0,0,1,1);
      return ctx.getImageData(0,0,1,1).data[0];
    };
    const night=GENERAL_ENV_DATA.get('night1').objectLighting;
    const litLamp=lightSample(night,.25),outsideLamp=lightSample(night,.75);
    const debugSlot=Array.from(BHDSceneLighting.texture(T).image.data.slice(lightSlot*36,lightSlot*36+12));
    BHDSceneLighting.bind(surfaces,0);
    const night3=GENERAL_ENV_DATA.get('night3').objectLighting;
    const night3Pixel=lightSample(night3,.25);
    check(litLamp>40&&outsideLamp<3,'3DI lamp range and per-instance lighting '+JSON.stringify({litLamp,outsideLamp,night3Pixel,debugSlot}));
    check(night3Pixel>80&&night3Pixel<150,'Night3 must keep native sky and sun without vertex_rgb '+night3Pixel);
    backend.releaseInstanceMesh(surfaces);shadeGeometry.dispose();shadeMaterial.dispose();
    lamp.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
    missionObjectLightingDirty=true;renderFrame();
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
    const ray=new gp.THREE.Raycaster(new gp.THREE.Vector3(gp.camera.position.x,gp.camera.position.y,gp.terrainTop+1),new gp.THREE.Vector3(0,0,-1));
    const ground=ray.intersectObject(gp.terrain,true)[0]?.point.z??gp.target.z;
    const start=gp.camera.position.clone();
    check(Math.abs(start.z-Math.max(gp.target.z+59.34,ground+30))<1e-6,'Terrain preview uses the new default height');
    check(Math.abs(Math.hypot(start.x-gp.center.x,start.y-gp.center.y)-356.66)<1e-6,'Terrain preview uses the new default distance');
    check(Math.abs(Math.atan2(start.y-gp.target.y,start.x-gp.target.x)+.099)<1e-6,'Terrain preview uses the new default heading');
    gp.distance=gp.maxDistance;gp.elevation=1;
    renderGeneralInfoPreview();
    const skyCeiling=Math.max(gp.initialCameraZ,BHDEnvironment.skyCameraCeiling(getEnvironmentFog(giEnvironment.value)));
    check(gp.camera.position.z<=skyCeiling,'Preview Sky Clamp');
    resetGeneralInfoPreviewCamera();
    check(gp.camera.position.distanceTo(start)<1e-6,'Reset restores the default terrain preview position');
    await gp.environment.pending;renderGeneralInfoPreview();
    check(gp.environment.ready,'Preview sky');
    const originalFogColor=giFogColor.value;
    giFogColorEnabled.click();giFogColor.value='#123456';
    giFogColor.dispatchEvent(new Event('input'));
    check(gp.environment.fog.end===1000&&gp.scene.background.getHex()===0x123456,'Preview background must follow Fog Color');
    check(gp.environment.uniforms.horizon.value.distanceTo(new T.Vector3(18,52,86).divideScalar(255))<1e-6,'Preview clouds must follow Fog Color');
    check(currentMissionEnvironment().fog.color!==0x123456,'Preview must leave the mission untouched');
    giFogColorEnabled.click();
    check(giFogColor.value===originalFogColor&&gp.scene.background.getHex()===BHDEnvironment.hex(gp.environment.state.horizon),'Restore preview ENV horizon');
    await flush(gp.backend);
    summary.terrainPreview=gp.backend.renderInfo();
    check(summary.terrainPreview.calls>0,'No terrain preview draws');
    const environmentPanel=document.getElementById('giEnvironmentPanel');
    const canvas=document.getElementById('giTerrainViewport');
    const grid=document.getElementById('giTilePreviewGrid');
    const viewportWidth=canvas.clientWidth;
    const terrainScene=gp.scene,terrainObject=gp.terrain,sky=gp.environment,camera=gp.camera;
    gp.distance*=.8;
    renderGeneralInfoPreview();
    const position=camera.position.clone();
    const chooseTiles=value=>{
      giTiles.value=value;
      giTiles.dispatchEvent(new Event('change',{bubbles:true}));
    };
    chooseTiles('trntile1');
    chooseTiles('trntile2');
    check(gp.scene===terrainScene&&gp.terrain===terrainObject&&gp.environment===sky,'Switching Mission Tiles cleared the Terrain Preview');
    await wait(()=>gp.atlasKey==='trntile2'&&grid.children.length>0,'new tileset thumbnails');
    check(gp.camera===camera&&camera.position.distanceTo(position)<1e-6,'Switching Mission Tiles reset the preview camera');
    check(environmentPanel.scrollWidth===environmentPanel.clientWidth&&canvas.clientWidth===viewportWidth,'Environment panel overflows horizontally with tiles');
    chooseTiles('');
    await wait(()=>gp.atlasKey===''&&grid.children.length===0,'clear tileset thumbnails');
    check(gp.scene===terrainScene&&gp.camera===camera&&camera.position.distanceTo(position)<1e-6,'Removing Mission Tiles changed the terrain or camera');
    check(environmentPanel.scrollWidth===environmentPanel.clientWidth&&canvas.clientWidth===viewportWidth,'Environment panel overflows or resizes without tiles');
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
