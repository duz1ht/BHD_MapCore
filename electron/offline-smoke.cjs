// Runs in the isolated editor renderer with external HTTP(S) requests blocked.
module.exports = async function testOffline(win) {
  return win.webContents.executeJavaScript(`(async () => {
    renderLoopRunning=false;cancelAnimationFrame(renderLoopRafId);cancelAnimationFrame(pendingSingleRenderRaf);requestRender=()=>{};
    const {THREE:T, GLTFLoader} = await BHDRendererBackend.loadModules();
    const [GPU, TSL] = await BHDThreeVendor.loadGPU();
    if(T.REVISION !== '187' || GPU.REVISION !== '187' ||
       GPU.Vector3 !== T.Vector3 || GPU.BufferGeometry !== T.BufferGeometry ||
       typeof TSL.texture !== 'function') throw Error('Three.js module identity mismatch');
    const gltf = await new GLTFLoader().parseAsync(JSON.stringify({
      asset:{version:'2.0'}, scenes:[{}], scene:0
    }), '');
    if(!gltf.scene) throw Error('GLTF parsing failed');
    const models=[];
    for(const name of ['1_person','1_speaker','1_waypoint','1_areatrigger','1_pointer1','deltaMD','E50TriD','RCOM1']){
      const file=await BHDPlatform.readRelativeFile(BHDPlatform.automaticRoot,'resources/BHD/3d_items/glb/'+name+'.glb');
      const parsed=await new GLTFLoader().parseAsync(await file.arrayBuffer(),'');
      let meshes=0,textures=0;parsed.scene.traverse(obj=>{if(obj.isMesh){meshes++;for(const m of Array.isArray(obj.material)?obj.material:[obj.material])if(m?.map)textures++;}});
      if(!meshes)throw Error('No GLB meshes: '+name);
      models.push({name,meshes,textures,scene:parsed.scene});
    }
    const results = {};
    for(const kind of ['webgl2','webgpu']){
      const canvas = document.createElement('canvas');
      let backend, geometry, material;
      try {
        ({backend} = await BHDRendererBackend.create({canvas,kind,profile:'itemPreview'}));
        backend.resize(64,64);
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(60,1,.1,100);
        camera.position.z = 3;
        geometry = new T.BoxGeometry();
        material = backend.createBasicMaterial({color:0xff0000});
        scene.add(new T.Mesh(geometry,material));
        backend.renderPreview(scene,camera);
        if(kind === 'webgpu') await backend.renderer.backend.device.queue.onSubmittedWorkDone();
        else backend.renderer.getContext().finish();
        const info = backend.renderInfo();
        if(backend.failed || !info.calls || !info.triangles) throw Error('No successful draw calls: '+JSON.stringify(info));
        const modelDraws={};
        for(const model of models){
          const view=new T.Scene();view.add(new T.AmbientLight(0xffffff,2));
          const object=model.scene.clone(true);view.add(object);
          const bounds=new T.Box3().setFromObject(object),center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
          object.position.sub(center);const radius=Math.max(size.x,size.y,size.z,.01);
          camera.position.set(radius,radius,radius*2);camera.lookAt(0,0,0);camera.near=radius/1000;camera.far=radius*100;camera.updateProjectionMatrix();
          backend.renderPreview(view,camera);
          if(kind==='webgpu')await backend.renderer.backend.device.queue.onSubmittedWorkDone();else backend.renderer.getContext().finish();
          const draw=backend.renderInfo();if(backend.failed||!draw.calls||!draw.triangles)throw Error('GLB did not render: '+model.name);
          modelDraws[model.name]={triangles:draw.triangles,textures:model.textures};
        }
        results[kind] = {pass:true, ...info,modelDraws};
      } catch(error) {
        results[kind] = {pass:false,error:String(error)};
      } finally {
        geometry?.dispose(); material?.dispose(); backend?.dispose();
      }
    }
    if(state.glb.initPromise)await state.glb.initPromise;
    const active=state.glb.backend;
    if(active&&!active.failed){
      if(active.kind==='webgpu')await active.renderer.backend.device.queue.onSubmittedWorkDone();
      else active.renderer.getContext().finish();
      active.dispose();
    }
    return {revision:T.REVISION, gltf:true, sharedCore:true, ...results};
  })()`);
};
