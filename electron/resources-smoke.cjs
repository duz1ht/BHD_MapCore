// Real resource and mission smoke test through the production protocol.
module.exports = async function testResources(win) {
  return win.webContents.executeJavaScript(`(async () => {
    await editorBoot;
    const root = BHDPlatform.automaticRoot;
    const read = relative => BHDPlatform.readRelativeFile(root, relative);
    const dir = await BHDPlatform.directoryAt(root, ['resources','BHD','map_examples','aip']);
    const aip = [];
    for await (const [name, handle] of BHDPlatform.entries(dir)) {
      if(handle.kind === 'file' && /\\.aip$/i.test(name)) aip.push(name);
    }
    const files = {};
    for (const relative of [
      'resources/BHD/editor_icons/mapcore-logo.png',
      'resources/BHD/items_lists/items.def',
      'resources/BHD/items_lists/otheritems.def',
      'resources/BHD/map_examples/SPBHD_03.bms',
      'resources/BHD/map_examples/SDM_01K.til',
      'resources/BHD/map_examples/CTFM_01b.wac',
      'resources/BHD/map_examples/tsbhd_01.ain',
      'resources/BHD/map_examples/aip/h_bhawmp.aip',
      'resources/BHD/3d_items/3di/aagn03.3di',
      'resources/BHD/3d_items/glb/1_person.glb',
      'resources/BHD/native/textures/50cal.tga'
    ]) {
      const file = await read(relative);
      if(!file.size) throw Error('Empty resource: '+relative);
      files[file.name] = file.size;
    }
    const blocked = [];
    for (const url of ['/package.json','/electron/main.cjs','/resources/BHD/%2e%2e/%2e%2e/package.json','/resources/BHD/%2fpackage.json']) {
      blocked.push(!(await fetch(url)).ok);
    }
    let blockedList = false;
    try { await window.mapcoreDesktop.listResources('resources/BHD/../../'); }
    catch (_) { blockedList = true; }
    const menu = getMenuTree();
    const folderMenuAbsent = !JSON.stringify(menu).includes('file.setEditorFolder');
    const catalogs = {items:state.defsSorted.length, strings:state.gameStrings.size, weapons:state.weaponDefs.size,
      terrainNames:state.generalTerrainNames.length, aip:aip.length, environments:GENERAL_ENV_DATA.size};
    const check=(c,m)=>{if(!c)throw Error(m);};
    const logo=document.querySelector('.editorBrandLogo');
    await logo.decode();
    check(logo.naturalWidth>0 && logo.naturalWidth===logo.naturalHeight,'Official logo not loaded');
    const logoCanvas=document.createElement('canvas');logoCanvas.width=logo.naturalWidth;logoCanvas.height=logo.naturalHeight;
    const logoContext=logoCanvas.getContext('2d');logoContext.drawImage(logo,0,0);
    check(logoContext.getImageData(0,0,1,1).data[3]===0,'Official logo must have a transparent background');
    check(document.querySelector('link[rel="icon"]').href===logo.src,'Favicon must use official logo');
    check(document.getElementById('editorVersion').textContent==='v'+await BHDPlatform.appVersion,'Incorrect app version');
    console.log('Official logo loaded');
    check(state.defsSorted.length===921,'Item catalog count changed');
    check(state.soundGraphicFromOtherItems==='1_speaker' && state.soundGraphicScaleFromOtherItems===4,'Supplemental sound definition missing');
    for(const [id,graphic] of [['106003','1_person'],['106004','1_person'],['106005','1_waypoint'],['106013','1_areatrigger']])check(state.defsById.get(id)?.graphic===graphic,'Missing supplemental definition '+id);
    const mission = await read('resources/BHD/map_examples/SDM_01K.bms');
    await loadMisFile(mission);
    await syncGlbItems();
    while(state.glb.syncPromise)await new Promise(r=>setTimeout(r,20));
    renderFrame();
    const sky=state.glb.environment;
    check(sky,'Missing environment renderer');
    await sky.pending;renderFrame();
    check(sky.ready&&sky.dome.geometry.getAttribute('position').count===289,'Native sky failed to load');
    check(!sky.missing.some(name=>name.endsWith('.pcx')),'Missing native sky texture');
    const skyInfo={ready:sky.ready,vertices:sky.dome.geometry.getAttribute('position').count,missing:sky.missing};
    // Compare the real pose and batch functions against the original MED
    // raw-vertex equations (FUN_0044be60, FUN_004465d0).
    const T=state.glb.THREE,rad=Math.PI/180;
    const correction=new T.Object3D();applyGlbModelCorrection(correction,1);correction.updateMatrix();
    const pose=new T.Object3D(),standalone=new T.Object3D();
    let facingCount=0,pitchedCount=0,maxError=0;
    const examples=await BHDPlatform.directoryAt(root,['resources','BHD','map_examples']);
    for await(const [name,handle] of BHDPlatform.entries(examples)){
      if(handle.kind!=='file'||!name.toLowerCase().endsWith('.bms'))continue;
      const mission=parseBms(await (await read('resources/BHD/map_examples/'+name)).arrayBuffer());
      for(const raw of mission.entities.flat()){
        const view=bmsView(raw),h=view.getInt16(52,true),p=view.getInt16(54,true),a=-h*rad,b=p*rad,c=Math.cos(a),s=Math.sin(a),cp=Math.cos(b),sp=Math.sin(b);
        const item={id:-1,x:0,y:0,z:0,heading:h,pitch:p,kv:{}};
        applyItemPoseTransform(pose,item);
        applyItemModelTransform(standalone,h,p,1);
        const batch=composeGlbItemInstanceMatrix(item,correction.matrix);
        for(const [x,y,z] of [[1,0,0],[0,1,0],[0,0,1]]){
          const expected=new T.Vector3(c*x+s*sp*y-s*cp*z,s*x+cp*c*z-sp*c*y,cp*y+sp*z);
          const v=new T.Vector3(-x,y,z);
          for(const actual of [v.clone().applyQuaternion(correction.quaternion).applyQuaternion(pose.quaternion),v.clone().applyQuaternion(standalone.quaternion),v.clone().transformDirection(batch)]){
            maxError=Math.max(maxError,actual.distanceTo(expected));
          }
        }
        facingCount++;if(p!==0)pitchedCount++;
      }
    }
    check(facingCount>5394&&pitchedCount>341&&maxError<1e-6,'Native orientation regression: '+JSON.stringify({facingCount,pitchedCount,maxError}));
    // The planar direction arrow must be the horizontal projection of
    // the forward axis, independent of a positive or negative pitch.
    let arrowCases=0,arrowError=0;
    for(let heading=-360;heading<=720;heading+=5)for(const pitch of [-80,-45,0,45,80]){
      const item={id:-1,heading,pitch};applyAuthoredItemRotation(pose,item);
      const forward=new T.Vector3(0,1,0).applyQuaternion(pose.quaternion);
      forward.z=0;forward.normalize();
      const arrow=new T.Vector3(1,0,0).applyAxisAngle(new T.Vector3(0,0,1),getItemArrowHeadingRadians(heading));
      arrowError=Math.max(arrowError,forward.distanceTo(arrow));arrowCases++;
    }
    check(arrowError<1e-6,'Direction arrow mismatch: '+arrowError);
    const orientation={facingCount,pitchedCount,maxError,arrowCases,arrowError};
    // Actual renderer pose, gizmo basis and signed rotation must agree.
    let gizmoCases=0,gizmoError=0;
    const asVector=v=>new T.Vector3(v.x,v.y,v.z),unit=[new T.Vector3(1,0,0),new T.Vector3(0,1,0),new T.Vector3(0,0,1)];
    const initial=new T.Object3D(),changed=new T.Object3D();
    for(const id of [-1,'__reference_glb__'])for(const heading of [0,45,90,135,180,270,359])for(const pitch of [-90,-45,0,25,90]){
      const item={id,heading,pitch,kv:{}};applyAuthoredItemRotation(initial,item);
      for(const space of ['local','global']){
        const basis=itemTransformBasis(item,space,'translate');
        for(const [i,key] of ['x','y','z'].entries()){
          const expected=unit[i].clone();if(space==='local')expected.applyQuaternion(initial.quaternion);
          gizmoError=Math.max(gizmoError,expected.distanceTo(asVector(basis[key])));
        }
        const rotation=itemTransformBasis(item,space,'rotate');
        for(const [mode,key] of [['rotX','x'],['rotZ','z']])for(const delta of [-90,-15,15,90]){
          const value=gizmoRotationValueDegrees(mode,delta,item);
          check(gizmoRotationGeometryDegrees(mode,value,item)===delta,'Gizmo angle roundtrip');
          const next={...item};next[mode==='rotX'?'pitch':'heading']+=value;
          applyAuthoredItemRotation(changed,next);
          const q=new T.Quaternion().setFromAxisAngle(asVector(rotation[key]),delta*rad).multiply(initial.quaternion);
          for(const v of unit)gizmoError=Math.max(gizmoError,v.clone().applyQuaternion(q).distanceTo(v.clone().applyQuaternion(changed.quaternion)));
          gizmoCases++;
        }
      }
    }
    const tile={id:-2,heading:90,pitch:30,kv:{name:'maptile'}};
    for(const mode of ['translate','rotate'])for(const space of ['local','global']){
      const b=itemTransformBasis(tile,space,mode);
      for(const [i,key] of ['x','y','z'].entries())check(asVector(b[key]).equals(unit[i]),'Tile basis must remain planar');
    }
    check(gizmoError<1e-6,'Gizmo orientation mismatch: '+gizmoError);
    const gizmo={cases:gizmoCases,maxError:gizmoError};

    // Exercise the production resource loader, all LODs and cloned part nodes.
    const hierarchyTemplate=await BHDNativeLoader.load(T,loadBinaryResource,BHDNativeLoader.entryFor('brdg02xa'),[0,1,2,3]);
    const levels=[];
    hierarchyTemplate.traverse(node=>{
      if(node.userData.nativeFormat!=='GPM'||node.userData.lod===undefined)return;
      const parts=[];node.traverse(p=>{if(p.userData.partIndex!==undefined)parts[p.userData.partIndex]=p;});
      check(parts.length>0,'Missing hierarchy in loaded LOD');
      for(const part of parts)check(part.userData.parentIndex===(part.parent.userData.partIndex??-1),'Native parent mismatch');
      levels.push({lod:node.userData.lod,parts:parts.length});
    });
    check(levels.some(l=>l.lod===0&&l.parts===29),'Bridge subobjects missing');
    const clone=hierarchyTemplate.clone(true),part=clone.getObjectByName('native-part-1');
    check(part&&part!==hierarchyTemplate.getObjectByName('native-part-1'),'Cloned hierarchy shared transform');
    const hierarchy={levels};
    hierarchyTemplate.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
    // Production loading, clone, LOD switching and reset of procedural poses.
    const procedural=[];
    for(const graphic of ['mwalg','fhum50','fblkhawk','minigun','brdg02xa']){
      const model=await BHDNativeLoader.load(T,loadBinaryResource,BHDNativeLoader.entryFor(graphic),[0,1,2,3]);
      const copy=model.clone(true),names=model.userData.proceduralControls;
      check(names.length>0,'Missing procedural controls '+graphic);
      const matrices=o=>{o.updateMatrixWorld(true);const out=[];o.traverse(n=>{if(n.userData.partIndex!==undefined)out.push(...n.matrixWorld.elements);});return out;};
      const before=matrices(model),rest=matrices(copy);
      const values=Object.fromEntries(names.map(n=>[n,.37]));
      const evaluated=BHDNativeLoader.applyProcedures(T,copy,values,1.25);
      const moved=matrices(copy);check(evaluated.applied>0&&moved.some((v,i)=>Math.abs(v-rest[i])>1e-5),graphic+' did not animate');
      check(moved.every(Number.isFinite),graphic+' non-finite transform');
      check(matrices(model).every((v,i)=>Math.abs(v-before[i])<1e-10),graphic+' shared clone state');
      BHDNativeLoader.applyProcedures(T,copy,{},0);
      check(matrices(copy).every((v,i)=>Math.abs(v-rest[i])<1e-9),graphic+' reset');
      const lod=model.children.find(n=>n.isLOD);
      if(lod){const camera=new T.PerspectiveCamera();for(const [i,l] of lod.levels.entries()){
        camera.position.set(l.distance+1,0,0);camera.updateMatrixWorld(true);lod.update(camera);
        check(lod.getCurrentLevel()===i,graphic+' LOD selection '+i);
      }}
      procedural.push({graphic,levels:lod?.levels.length??1,applied:evaluated.applied,unsupported:evaluated.unsupported});
      model.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
    }
    const helperCounts={};
    for(const graphic of ['1_person','1_speaker']){
      const template=state.glb.templateByGraphic.get(graphic);
      check(template?.userData.source==='glb'&&!template.userData.missingGraphic,'Missing actual GLB template '+graphic);
      const entries=getRenderableGlbEntries().entries.filter(e=>e.graphic===graphic);
      check(entries.length>0,'Missing map helper '+graphic);
      check(entries.every(e=>state.glb.itemInstances.has(e.it.id)||state.glb.batchedItemLookup.has(e.it.id)),'Missing GLB instances '+graphic);
      helperCounts[graphic]=entries.length;
    }
    const map = {name:state.filename, items:state.items.length, terrain:state.terrainLoad.phase, tilRecords:state.mapTiles.records.length};
    // Real mission + actual Player Aboard button. These two helicopters
    // have no initial waypoint list. In preview-only mode the unique
    // entry list is inferred from their authored arrival/redirect events.
    await loadMisFile(await read('resources/BHD/map_examples/CTFM_01b.bms'));
    await cycleSimulationSource('wac');
    check(vehicleSourceModes.wac.mode==='all','No selected vehicle: All WAC');
    await toggleVehicleSimulation();
    check(vehicleSimulation,'Vehicle simulation startup');
    const selectedHelicopter=ssn=>[...vehicleSimulation.vehicles.values()].find(v=>v.ssn===ssn);
    let a=selectedHelicopter(2613),b=selectedHelicopter(2612);
    check(a&&b&&a.routeId===null&&b.routeId===null,'CTFM departure fixture');
    const defaultAipSpeed=40/3.6;
    check(Math.abs(a.speed-defaultAipSpeed)<1e-8&&Math.abs(b.speed-defaultAipSpeed)<1e-8,'Shared AIP');
    selectById(a.id);updateVehicleSimulationControls();
    await cycleSimulationSource('aip');
    check(simulationAipBtn.dataset.mode==='this'&&Math.abs(selectedHelicopter(2613).speed-30/3.6)<1e-8&&Math.abs(selectedHelicopter(2612).speed-defaultAipSpeed)<1e-8,'This AIP shared profile isolation');
    selectById(b.id);updateVehicleSimulationControls();
    check(vehicleSourceModes.aip.id===a.id,'This AIP target must remain pinned');
    await cycleSimulationSource('aip');
    check(simulationAipBtn.dataset.mode==='all'&&[2612,2613].every(ssn=>Math.abs(selectedHelicopter(ssn).speed-30/3.6)<1e-8),'All AIP');
    await cycleSimulationSource('aip');
    check(simulationAipBtn.dataset.mode==='on'&&[2612,2613].every(ssn=>Math.abs(selectedHelicopter(ssn).speed-defaultAipSpeed)<1e-8),'Restore shared AIP');

    a=selectedHelicopter(2613);b=selectedHelicopter(2612);
    selectById(a.id);updateVehicleSimulationControls();
    check(!playerAboardBtn.disabled,'Player Aboard disabled');
    playerAboardBtn.click();
    check(a.playerAboard&&a.routeId===1&&a.boardingPreview,'Boarding preview route 1');
    const altitude=a.pose.z;for(let i=0;i<40;i++)advancePreviewVehicle(vehicleSimulation,a,.05);
    check(a.pose.z>altitude,'Player Aboard did not take off');
    selectById(b.id);updateVehicleSimulationControls();playerAboardBtn.click();
    check(!a.playerAboard&&b.playerAboard&&b.routeId===2&&b.boardingPreview,'Occupancy transfer and route 2');
    stopVehicleSimulation();
    await toggleVehicleSimulation();
    const ambiguous=selectedHelicopter(2613);
    vehicleSimulation.events.clear();
    selectById(ambiguous.id);updateVehicleSimulationControls();playerAboardBtn.click();
    check(ambiguous.routeId===null&&!boardingPreviewRoute.hidden,'Ambiguous departure must ask for route');
    boardingPreviewRoute.value='1';boardingPreviewRoute.dispatchEvent(new Event('change'));
    check(ambiguous.routeId===1&&boardingPreviewRoute.hidden,'Manual route selection');
    stopVehicleSimulation();
    const script=['if ssnride(2613) then','set(v1,1)','endif','if chain(5) and eq(v1,1) then','ssntowp(2613,1)','endif'].join('\\n');
    await loadVehicleBoardingScript(new File([script],'boarding-test.wac'));
    vehicleSourceModes.wac={mode:'on',id:null};
    await toggleVehicleSimulation();
    const v=selectedHelicopter(2613);
    selectById(v.id);updateVehicleSimulationControls();playerAboardBtn.click();
    const start=vehicleSimulation.elapsed;
    check(v.playerAboard&&v.routeId===null,'WAC departure before delay');
    vehicleSimulation.elapsed=start+4.99;evaluateVehicleBoardingScript(vehicleSimulation);
    check(v.routeId===null,'WAC departure too early');
    vehicleSimulation.elapsed=start+5;evaluateVehicleBoardingScript(vehicleSimulation);
    check(v.routeId===1&&v.pointIndex>=0,'WAC departure command not applied');
    // Exercise the original CTFM landing and 30-second patrol events.
    // Start at the authored landing waypoint rather than replaying the
    // entire inbound route; retain real terrain, AIP and event records.
    const sim=vehicleSimulation,heli=[...sim.vehicles.values()].find(x=>x.helicopter&&x.group===3);
    check(heli,'Missing landing helicopter');
    const landingRoute=sim.routes.get(4),pad=landingRoute.points[0];
    check(pad.number===0,'Landing waypoint fixture');
    Object.assign(heli,{routeId:4,pointIndex:0,arrived:true});
    const surface=previewHelicopterSurface(pad.x,pad.y)+heli.helicopter.clearance;
    Object.assign(heli.pose,{x:pad.x,y:pad.y,z:surface+12});
    Object.assign(heli.navigation,{vx:0,vy:0,vz:0,accumulator:0});
    heli.visited.add('4:0');
    evaluateVehicleEvents(sim);
    check(heli.helicopter.landing,'Original landing event did not fire');
    const due=sim.events.get(5).due;
    check(Math.abs(due-sim.elapsed-30)<1e-6,'Original patrol delay');
    for(let i=0;i<400;i++){sim.elapsed+=.05;advancePreviewVehicle(sim,heli,.05);evaluateVehicleEvents(sim);}
    check(heli.helicopter.parked&&Math.abs(heli.pose.z-surface)<1e-6,'Original terrain touchdown');
    applyVehicleEventAction(sim,[0,19,heli.ssn,2,0,-1,0]);
    check(heli.helicopter.parked&&heli.routeId===2,'Redirect bypassed landing wait');
    sim.elapsed=due-.01;evaluateVehicleEvents(sim);
    check(heli.helicopter.parked,'Patrol resumed before delay');
    sim.elapsed=due;evaluateVehicleEvents(sim);
    check(!heli.helicopter.parked&&heli.routeId===2,'Original patrol transition');
    const boarding={mission:state.filename,exclusiveOccupancy:true,withoutScript:'inferred entry route',delayedWacDeparture:true,landingAndPatrol:true};
    stopVehicleSimulation();
    // Full original inbound routes without WAC or teleporting to the pad.
    await loadMisFile(await read('resources/BHD/map_examples/CTFM_01b.bms'));
    await cycleSimulationSource('wac');
    const originalMissionText=state.rawText;
    const cycles=[];
    for(const [ssn,lists,landingEvent,patrolEvent] of [[2613,[1,5,6],11,12],[2612,[2,3,4],4,5]]){
      await toggleVehicleSimulation();
      const sim=vehicleSimulation,h=selectedHelicopter(ssn),item=getItemByIdFast(h.id);
      const original={x:item.x,y:item.y,z:item.z,heading:item.heading,pitch:item.pitch};
      selectById(h.id);updateVehicleSimulationControls();playerAboardBtn.click();
      // The engine route command starts at the nearest authored point.
      check(h.boardingPreview&&h.routeId===lists[0],"Correct entry route without WAC "+ssn);
      const initialIndex=h.pointIndex,visits=new Set(),seenLists=new Set();
      let landed=false,landingAt=null,parkedAt=null,patrolAt=null,minClearance=Infinity;
      for(let i=0;i<24000;i++){
        sim.elapsed+=.05;advancePreviewVehicle(sim,h,.05);evaluateVehicleEvents(sim);evaluateVehicleBoardingScript(sim);
        seenLists.add(h.routeId);for(const key of h.visited)visits.add(key);
        minClearance=Math.min(minClearance,h.pose.z-previewHelicopterSurface(h.pose.x,h.pose.y));
        if(h.helicopter.landing&&landingAt===null)landingAt=sim.elapsed;
        if(h.helicopter.parked&&!landed){landed=true;parkedAt=sim.elapsed;}
        if(sim.events.get(patrolEvent).firedAt!==null){patrolAt=sim.events.get(patrolEvent).firedAt;break;}
      }
      check(lists.every(id=>seenLists.has(id)),'Original route transition '+ssn+' '+JSON.stringify([...seenLists]));
      check(visits.size===(ssn===2613?24:25),'Unexpected waypoint coverage '+ssn+' '+visits.size);
      check(minClearance>=h.helicopter.clearance-1e-6,'Terrain clearance '+ssn);
      check(landed&&landingAt!==null&&patrolAt!==null,'Original full cycle '+ssn+' '+JSON.stringify({landingAt,parkedAt,patrolAt,pose:h.pose,visited:[...visits],route:h.routeId,point:h.pointIndex}));
      check(Math.abs(patrolAt-landingAt-30)<.051,'Original 30 second delay '+ssn);
      check(h.playerAboard&&!h.helicopter.parked,'Occupancy and Patrol '+ssn);
      check(state.rawText===originalMissionText&&Object.keys(original).every(k=>item[k]===original[k]),'Preview changed authored mission');
      cycles.push({ssn,lists:[...seenLists],initialIndex,visited:visits.size,landingAt,parkedAt,patrolAt,minClearance});
      stopVehicleSimulation();
      check(!getVehiclePreviewPose(item)&&playerAboardBtn.disabled,'Stop must restore authored pose');
    }
    boarding.cycles=cycles;
    await loadMisFile(await read('resources/BHD/map_examples/TKHM_01h.bms'));
    await toggleVehicleSimulation();
    const tkhm=selectedHelicopter(2239);
    check(tkhm&&vehicleSimulation.boardingScriptLoaded,'TKHM WAC not auto loaded');
    selectById(tkhm.id);updateVehicleSimulationControls();playerAboardBtn.click();
    check(tkhm.routeId===null,'TKHM WAC should wait');
    const tk=vehicleSimulation;
    for(let i=0;i<702;i++){tk.elapsed+=.05;advancePreviewVehicle(tk,tkhm,.05);evaluateVehicleEvents(tk);evaluateVehicleBoardingScript(tk);}
    check(tkhm.routeId===1&&Math.abs(tkhm.speed-5)<1e-8,'TKHM authentic WAC departure '+JSON.stringify({route:tkhm.routeId,speed:tkhm.speed,locations:[...tk.locations],pose:tkhm.pose,rules:tk.boardingRules.filter(r=>!r.global).map(r=>({index:r.index,firedAt:r.firedAt,conditions:r.conditions}))}));
    await cycleSimulationSource('wac');
    const excluded=selectedHelicopter(2239);
    check(vehicleSourceModes.wac.mode==='this'&&excluded.playerAboard&&excluded.routeId===1&&excluded.boardingPreview,'This WAC exclusion and preview');
    await cycleSimulationSource('aip');
    const noAip=selectedHelicopter(2239);
    check(vehicleSourceModes.aip.mode==='this'&&Math.abs(noAip.speed-30/3.6)<1e-8,'This AIP default');
    await cycleSimulationSource('aip');
    check(vehicleSourceModes.aip.mode==='all','All AIP');
    await cycleSimulationSource('aip');
    check(vehicleSourceModes.aip.mode==='on','AIP restored');
    await cycleSimulationSource('wac');
    check(vehicleSourceModes.wac.mode==='all','All WAC');
    await cycleSimulationSource('wac');
    check(vehicleSourceModes.wac.mode==='on','WAC restored');
    check(state.filename==='TKHM_01h.bms','Mission retained');
    stopVehicleSimulation();
    const sourceIconChecks=[];
    for(const [name,button] of [['aip',simulationAipBtn],['wac',simulationWacBtn]]){
      selectById(tkhm.id);
      for(const mode of ['on','this','all']){
        check(button.dataset.mode===mode,'Source icon mode '+name+' '+mode);
        const image=button.querySelector('img'),label=button.querySelector('span');
        await image.decode();
        const expected='simulation_'+(mode==='on'?'check':'cross')+'.svg';
        check(image.getAttribute('src').endsWith(expected)&&image.naturalWidth>0&&image.naturalHeight>0,'SVG source icon '+name+' '+mode);
        check(image.getBoundingClientRect().width===14&&getComputedStyle(image).display!=='none','SVG icon visibility '+name+' '+mode);
        check(label.textContent===(mode==='on'?'':mode==='this'?'This ':'All ')+name.toUpperCase(),'Source label '+name+' '+mode);
        sourceIconChecks.push(name+':'+mode);
        await cycleSimulationSource(name);
      }
    }
    boarding.sourceIcons=sourceIconChecks;
    const disabledSource=(button,name)=>{
      check(button.disabled&&button.dataset.mode==='unavailable','Unavailable '+name);
      check(button.querySelector('img').hidden&&getComputedStyle(button.querySelector('img')).display==='none','Unavailable icon '+name);
      check(button.querySelector('span').textContent===name,'Unavailable label '+name);
      check(button.title.length>0,'Unavailable tooltip '+name);
    };
    // Use the same actual mission without a matching filename; GAME.WAC alone
    // must not mark unrelated vehicles as controlled.
    const source=await read('resources/BHD/map_examples/CTFM_01b.bms');
    await loadMisFile(new File([source],'CTFM_Without_WAC.bms'));
    disabledSource(simulationWacBtn,'WAC');
    check(!simulationAipBtn.disabled&&simulationAipBtn.dataset.mode==='on','AIP available before simulation');
    const vehicles=state.items.filter(item=>getItemShowCategory(item)==='vehicle');
    const first=vehicles.find(item=>Number(item.kv.id)===2613),second=vehicles.find(item=>Number(item.kv.id)===2612);
    check(first&&second,'Availability fixture');
    await loadVehicleBoardingScript(new File(['if never then\\nssntowp(999999,1)\\nendif'],'unrelated.wac'));
    disabledSource(simulationWacBtn,'WAC');
    await loadVehicleBoardingScript(new File(['if never then\\nssntowp(2613,1)\\nendif'],'single.wac'));
    check(!simulationWacBtn.disabled&&simulationWacBtn.dataset.mode==='on','Manual WAC enables button immediately');
    selectById(second.id);updateVehicleSimulationControls();
    await cycleSimulationSource('wac');
    check(simulationWacBtn.dataset.mode==='all','Unrelated vehicle skips This WAC');
    await cycleSimulationSource('wac');
    selectById(first.id);updateVehicleSimulationControls();
    await cycleSimulationSource('wac');
    check(simulationWacBtn.dataset.mode==='this'&&vehicleSourceModes.wac.id===first.id,'Applicable vehicle supports This WAC');
    first.kv.ai_textfile='missing_aip';markItemsChanged({structure:false});
    await refreshVehicleSourceAvailability();
    check(!simulationAipBtn.disabled,'Other AIPs keep button enabled');
    await cycleSimulationSource('aip');
    check(simulationAipBtn.dataset.mode==='all','Missing selected AIP skips This AIP');
    await cycleSimulationSource('aip');
    for(const item of vehicles)item.kv.ai_textfile='missing_aip';
    markItemsChanged({structure:false});await refreshVehicleSourceAvailability();
    disabledSource(simulationAipBtn,'AIP');
    await cycleSimulationSource('aip');disabledSource(simulationAipBtn,'AIP');
    first.kv.ai_textfile='h_bhawmp';markItemsChanged({structure:false});await refreshVehicleSourceAvailability();
    check(!simulationAipBtn.disabled&&simulationAipBtn.dataset.mode==='on','AIP reassignment restores availability');
    await loadVehicleBoardingScript(new File(['if never then\\nset(v1,5)\\nendif'],'variables-only.wac'));
    disabledSource(simulationWacBtn,'WAC');
    check(vehicleSourceModes.wac.mode==='on','Unavailable WAC clears old exclusion');
    boarding.sourceAvailability=true;
    boarding.sourceModes=true;
    await loadMisFile(await read('resources/BHD/map_examples/SPBHD_00.bms'));
    const simulationSpeed=renderUiState.vehicleSimulationSpeed;
    renderUiState.vehicleSimulationSpeed=1;
    const trackCrossing=(ids,x,y,waypoints)=>{
      const pair=ids.map(id=>[...vehicleSimulation.vehicles.values()].find(v=>v.ssn===id));
      let closest=null;
      const passed=[false,false];
      return {ids,pair,measure(){
        const distances=pair.map(v=>Math.hypot(v.pose.x-x,v.pose.y-y));
        for(let i=0;i<pair.length;i++)if(distances[i]<12)passed[i]=true;
        if(distances.every(d=>d<25)){
          const distance=Math.hypot(pair[0].pose.x-pair[1].pose.x,pair[0].pose.y-pair[1].pose.y);
          closest=Math.min(closest??Infinity,distance);
        }
      },result(){
        return {ids,closest,passed,reached:pair.map((v,i)=>v.visited.has(waypoints[i]))};
      }};
    };
    const trackGroundRoutes=async speed=>{
      await toggleVehicleSimulation();
      const crossings=[
        trackCrossing([4986,4992],1313,711,['3:2','4:10']),
        trackCrossing([4901,4985],1002,327,['1:7','2:12']),
      ];
      check(Math.abs(crossings[0].pair[0].drive.contactRadius-289583/65536)<1e-8,'Original ETek2 contact radius');
      renderUiState.vehicleSimulationSpeed=speed;
      for(let step=0;step<300/(speed*VEHICLE_SIMULATION_STEP);step++){
        tickVehicleSimulation(VEHICLE_SIMULATION_STEP);
        for(const crossing of crossings)crossing.measure();
      }
      stopVehicleSimulation();
      const results=crossings.map(crossing=>crossing.result());
      check(results.every(crossing=>[...crossing.passed,...crossing.reached].every(Boolean)),
        'SPBHD_00 routes must clear both crossings at '+speed+'x: '+JSON.stringify(results));
      return results;
    };
    const normalRoutes=await trackGroundRoutes(1);
    const fastRoutes=await trackGroundRoutes(10);
    check(normalRoutes[0].closest>2&&normalRoutes[0].closest<6,'First crossing must include a close pass');

    // Recreate the controlled retail approach to the second crossing using the authored waypoint lists.
    await toggleVehicleSimulation();
    renderUiState.vehicleSimulationSpeed=1;
    const controlled=trackCrossing([4901,4985],1002,327,['1:7','2:12']);
    const starts=[[979,323,29.5,81,7],[1020,318,30.47,-57,12]];
    for(const [i,v] of controlled.pair.entries()){
      const [x,y,z,heading,number]=starts[i];
      Object.assign(v.pose,{x,y,z,heading});
      v.groundOffset=z-rawToWorld(getItemTerrainRawZ(worldToRaw(x),worldToRaw(y)));
      v.pointIndex=vehicleSimulation.routes.get(v.routeId).points.findIndex(point=>point.number===number);
    }
    for(let step=0;step<20/VEHICLE_SIMULATION_STEP;step++){
      tickVehicleSimulation(VEHICLE_SIMULATION_STEP);
      controlled.measure();
    }
    const secondContact=controlled.result();
    check(secondContact.closest>2&&secondContact.closest<6&&[...secondContact.passed,...secondContact.reached].every(Boolean),
      'Both vehicles must clear the controlled second crossing: '+JSON.stringify(secondContact));
    renderUiState.vehicleSimulationSpeed=simulationSpeed;
    stopVehicleSimulation();
    const groundCrossings={normalRoutes,fastRoutes,secondContact};
    return {origin:location.origin, secure:isSecureContext, folderMenuAbsent, catalogs, files, blocked, blockedList, map, helperCounts,skyInfo,orientation,gizmo,hierarchy,procedural,boarding,groundCrossings};
  })()`);
};
