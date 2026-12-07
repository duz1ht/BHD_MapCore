// Graphics backend boundary. Scene graphs and model ownership remain with the editor.
globalThis.BHDRendererBackend = (() => {
  const VERSION="0.187.0", CORE=`https://esm.sh/three@${VERSION}`, GLTF=`${CORE}/examples/jsm/loaders/GLTFLoader.js`;
  let modulesPromise=null;
  const profiles=Object.freeze({
    main:{alpha:false,autoClear:false,toneMapping:"aces",exposure:1.2},
    itemPreview:{alpha:true,autoClear:true,toneMapping:"aces",exposure:1.15},
    terrainPreview:{alpha:false,autoClear:true,toneMapping:"none",exposure:1}
  });
  function loadModules(){
    if(!modulesPromise)modulesPromise=Promise.all([import(CORE),import(GLTF)]).then(([THREE,addon])=>{
      if(String(THREE.REVISION)!=="187")throw Error("Unexpected Three.js revision: "+THREE.REVISION);
      // Preserve existing DFBHD fog curves for the WebGL material pipeline.
      THREE.ShaderChunk.fog_fragment=`
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float fogFactor = 1.0 - exp(-fogDensity * vFogDepth);
          #else
            float fogFactor = clamp((vFogDepth - fogNear) / (fogFar - fogNear), 0.0, 1.0);
          #endif
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
        #endif
      `;
      return {THREE,GLTFLoader:addon.GLTFLoader};
    }).catch(err=>{modulesPromise=null;throw err;});
    return modulesPromise;
  }
  class WebGL2Backend {
    constructor(THREE,canvas,profile,pixelRatio,skipConstruction=false){
      this.kind="webgl2";this.profile=profile;this.THREE=THREE;
      const config=profiles[profile];
      if(!config)throw Error("Unknown renderer profile: "+profile);
      if(skipConstruction){this.disposed=false;return;}
      const r=new THREE.WebGLRenderer({canvas,antialias:true,alpha:config.alpha});
      this.renderer=r;this.disposed=false;
      r.autoClear=config.autoClear;
      r.outputColorSpace=THREE.SRGBColorSpace;
      r.toneMapping=config.toneMapping==="aces"?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
      r.toneMappingExposure=config.exposure;
      if(pixelRatio!==undefined)r.setPixelRatio(pixelRatio);
    }
    createBasicMaterial(options){return new this.THREE.MeshBasicMaterial(options);}
    createMarkerGroup(color,size){
      const T=this.THREE,material=new T.ShaderMaterial({
        uniforms:{uColor:{value:new T.Vector4(...color)},uPointSize:{value:size}},
        vertexShader:`uniform float uPointSize; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPointSize; }`,
        fragmentShader:`uniform vec4 uColor; void main(){ vec2 c = gl_PointCoord - vec2(0.5); if(dot(c,c) > 0.25) discard; gl_FragColor = uColor; }`,
        transparent:true,fog:false,depthWrite:true
      });
      const geometry=new T.BufferGeometry();
      geometry.setAttribute("position",new T.BufferAttribute(new Float32Array(0),3));geometry.setDrawRange(0,0);
      const points=new T.Points(geometry,material);points.frustumCulled=false;return points;
    }
    markerAttribute(object){return object.geometry.getAttribute("position");}
    setMarkerAttribute(object,array){
      const attr=new this.THREE.BufferAttribute(array,3);attr.setUsage(this.THREE.DynamicDrawUsage);object.geometry.setAttribute("position",attr);return attr;
    }
    setMarkerCount(object,count){object.geometry.setDrawRange(0,count);}
    createInstanceMesh(geometry,material,count){
      const mesh=new this.THREE.InstancedMesh(geometry,material,count);
      mesh.instanceMatrix.setUsage(this.THREE.DynamicDrawUsage);
      return mesh;
    }
    updateInstanceMatrix(mesh,index,matrix){
      mesh.setMatrixAt(index,matrix);
      mesh.instanceMatrix.addUpdateRange(index*16,16);
      mesh.instanceMatrix.needsUpdate=true;
      mesh.boundingSphere=null;mesh.boundingBox=null;
    }
    releaseInstanceMesh(mesh){mesh.dispose();}
    completeInstanceMesh(mesh){
      mesh.instanceMatrix.needsUpdate=true;
      mesh.computeBoundingSphere();mesh.computeBoundingBox();
    }
    configureTerrainOverlay(){return false;}
    updateTerrainOverlay(){return false;}
    setSceneFog(scene,fog){scene.fogNode=null;scene.fog=fog;}
    getCapabilities(){
      const c=this.renderer.capabilities;
      return {maxTextureSize:c.maxTextureSize,maxAnisotropy:c.getMaxAnisotropy()};
    }
    resize(width,height){this.renderer.setSize(width,height,false);}
    clear(){this.renderer.clear();}
    beginFrame(color,alpha=1){this.renderer.setClearColor(color,alpha);this.renderer.clear(true,true,true);}
    endFrame(){}
    beginPass(clearDepth=false){if(clearDepth)this.renderer.clearDepth();this.renderer.resetState();}
    submit(scene,camera){this.renderer.render(scene,camera);}
    endPass(){this.renderer.resetState();}
    renderPass(scene,camera,clearDepth=false){
      this.beginPass(clearDepth);
      try{this.submit(scene,camera);}finally{this.endPass();}
    }
    renderPreview(scene,camera){this.submit(scene,camera);}
    createMainCamera(){
      const camera=new this.THREE.PerspectiveCamera(60,1,.01,20000);
      camera.matrixAutoUpdate=false;camera.matrixWorldAutoUpdate=false;return camera;
    }
    setCameraMatrices(camera,P,V){
      camera.projectionMatrix.fromArray(P);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.matrixWorldInverse.fromArray(V);
      camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
    }
    renderInfo(){
      const i=this.renderer.info.render;
      return {calls:i.calls||0,triangles:i.triangles||0,lines:i.lines||0,points:i.points||0};
    }
    diagnostics(){
      const r=this.renderer;
      return {kind:this.kind,profile:this.profile,revision:this.THREE.REVISION,capabilities:this.getCapabilities(),render:this.renderInfo(),memory:{...r.info.memory},disposed:this.disposed};
    }
    dispose(){
      if(this.disposed)return;
      this.disposed=true;this.renderer.dispose();
    }
  }
  class ExperimentalWebGPUBackend extends WebGL2Backend {
    // Reuse the operation contract, not the WebGL constructor.
    constructor(THREE,renderer,profile,onFailure,GPU,TSL){
      super(THREE,renderer.domElement,profile,undefined,true);
      this.kind="webgpu";this.renderer=renderer;this.lastRender={calls:0,triangles:0,lines:0,points:0};
      this.failed=false;this.onFailure=onFailure;
      this.GPU=GPU;this.TSL=TSL;this.terrainBindings=new WeakMap();this.fogBindings=new WeakMap();
      this.nativeVariants=new Map();this.nativeUniforms=null;
      // Retain a single multisampled HDR target across editor layers.
      // Only the main viewport uses the explicit final presentation.
      this.frameTarget=null;this.presentation=null;this.frameOpen=false;
      if(profile==="main"){
        const T=THREE;
        this.frameTarget=new T.RenderTarget(1,1,{type:T.HalfFloatType,format:T.RGBAFormat,colorSpace:T.LinearSRGBColorSpace,depthBuffer:true,stencilBuffer:false,generateMipmaps:false,minFilter:T.LinearFilter,magFilter:T.LinearFilter,samples:renderer.samples});
        this.presentation=new GPU.RenderPipeline(renderer,TSL.texture(this.frameTarget.texture,TSL.screenUV));
      }
      this.emptyOverlay=new THREE.DataTexture(new Uint8Array([0,0,0,0]),1,1);
      this.emptyOverlay.colorSpace=THREE.SRGBColorSpace;this.emptyOverlay.flipY=true;
      this.emptyOverlay.minFilter=this.emptyOverlay.magFilter=THREE.LinearFilter;
      this.emptyOverlay.needsUpdate=true;
    }
    createBasicMaterial(options){return new this.GPU.MeshBasicNodeMaterial(options);}
    createMarkerGroup(color,size){
      const T=this.THREE,N=this.TSL,geometry=new T.InstancedBufferGeometry();
      // WebGPU point primitives are limited to one pixel. Expand each anchor
      // into a screen-aligned quad in clip space, retaining its depth.
      geometry.setAttribute("position",new T.Float32BufferAttribute([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],3));
      geometry.setIndex([0,1,2,0,2,3]);geometry.instanceCount=0;
      geometry.setAttribute("bhdAnchor",new T.InstancedBufferAttribute(new Float32Array(0),3));
      const material=new this.GPU.MeshBasicNodeMaterial({transparent:true,fog:false,depthWrite:true,depthTest:true,toneMapped:false,side:T.DoubleSide,forceSinglePass:true});
      const clip=N.cameraProjectionMatrix.mul(N.modelViewMatrix.mul(N.vec4(N.attribute("bhdAnchor","vec3"),1)));
      const offset=N.positionGeometry.xy.mul(size*2).div(N.viewportSize).mul(clip.w);
      material.vertexNode=clip.add(N.vec4(offset,0,0));
      const uv=N.varying(N.positionGeometry.xy);
      material.fragmentNode=N.Fn(()=>{
        N.If(uv.dot(uv).greaterThan(.25),()=>N.Discard());
        return N.vec4(N.sRGBTransferEOTF(N.vec3(color[0],color[1],color[2])),color[3]);
      })();
      const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;mesh.raycast=()=>null;
      return mesh;
    }
    markerAttribute(object){return object.geometry.getAttribute("bhdAnchor");}
    setMarkerAttribute(object,array){
      // Release previous GPU attribute buffers when capacity grows.
      const previous=object.geometry,geometry=new this.THREE.InstancedBufferGeometry();
      geometry.setAttribute("position",previous.getAttribute("position").clone());geometry.setIndex(previous.index.clone());geometry.instanceCount=previous.instanceCount;
      const attr=new this.THREE.InstancedBufferAttribute(array,3);attr.setUsage(this.THREE.DynamicDrawUsage);
      geometry.setAttribute("bhdAnchor",attr);object.geometry=geometry;previous.dispose();return attr;
    }
    setMarkerCount(object,count){object.geometry.instanceCount=count;}
    nativeMaterial(source){
      const features=BHDNativeLoader.materialFeatures(source);
      if(!features)return source;
      const N=this.TSL,T=this.THREE;
      if(!this.nativeUniforms){
        const values=BHDNativeLoader.materialUniforms(T);
        this.nativeUniforms=Object.fromEntries(Object.entries(values).map(([key,ref])=>[key,N.uniform(ref.value).onRenderUpdate(()=>ref.value)]));
      }
      const u=this.nativeUniforms;
      let entry=this.nativeVariants.get(source);
      // The source stays owned by the editor; only GPU-side variants are cached.
      if(!entry||entry.version!==source.version||entry.map!==source.map){
        if(entry){source.removeEventListener("dispose",entry.release);entry.material.dispose();}
        const m=source.isMeshPhongMaterial?new this.GPU.MeshPhongNodeMaterial():new this.GPU.MeshBasicNodeMaterial();
        for(const key of ["name","map","side","transparent","opacity","alphaTest","depthTest","depthWrite","depthFunc","blending","blendSrc","blendDst","blendEquation","blendSrcAlpha","blendDstAlpha","blendEquationAlpha","colorWrite","vertexColors","fog","toneMapped","wireframe","flatShading","shininess","emissiveIntensity","premultipliedAlpha","forceSinglePass","visible","polygonOffset","polygonOffsetFactor","polygonOffsetUnits"]){
          if(source[key]!==undefined&&key in m)m[key]=source[key];
        }
        for(const key of ["color","emissive","specular"])if(source[key]&&m[key])m[key].copy(source[key]);
        if(source.map&&features.filtered)m.colorNode=N.vec4(N.materialReference("color","color"),1).mul(N.texture(source.map).bias(u.bhdMipBias));
        const tag=features.tag;
        if(tag!==null){
          const normal=N.transformNormalToView(N.normalLocal).normalize();
          const sun=N.cameraViewMatrix.mul(N.vec4(u.bhdSunDir,0)).xyz.normalize();
          const up=N.cameraViewMatrix.mul(N.vec4(u.bhdUp,0)).xyz.normalize();
          const avg=u.bhdSky.add(u.bhdGround).mul(.5),z=normal.dot(up);
          const ambient=avg.add(u.bhdSky.sub(avg).mul(z.max(0))).add(u.bhdGround.sub(avg).mul(z.negate().max(0)));
          const light=ambient.add(u.bhdSun.mul(normal.dot(sun).max(0))).mul(u.bhdVertex).clamp(0,1);
          m.bhdLightNode=tag===1?N.vec3(1):N.varying(light).mul(tag===2?2:1);
        }
        if(features.detail)m.bhdDetailNode=N.texture(features.detail,N.attribute("bhdUv2","vec2")).bias(u.bhdMipBias).rgb.mul(2);
        const original=m.setupOutput;
        m.setupOutput=function(builder,result){
          let encoded=N.sRGBTransferOETF(result.rgb.max(0));
          if(this.bhdLightNode){
            const native=N.sRGBTransferOETF(N.diffuseColor.rgb.max(0)).mul(this.bhdLightNode).clamp(0,1);
            encoded=u.bhdEnvEnabled.greaterThan(.5).select(native,encoded);
          }
          if(this.bhdDetailNode)encoded=encoded.mul(this.bhdDetailNode).clamp(0,1);
          return original.call(this,builder,N.vec4(N.sRGBTransferEOTF(encoded),result.a));
        };
        const cacheKey=m.customProgramCacheKey.bind(m);
        m.customProgramCacheKey=()=>cacheKey()+"|bhd-native-tsl-v1:"+tag+":"+Boolean(features.detail);
        const release=()=>{m.dispose();this.nativeVariants.delete(source);source.removeEventListener("dispose",release);};
        entry={material:m,version:source.version,map:source.map,release};this.nativeVariants.set(source,entry);
        source.addEventListener("dispose",release);
      }
      const m=entry.material;
      // Tint, opacity and selection can be changed without bumping version.
      for(const key of ["color","emissive","specular"])if(source[key]&&m[key])m[key].copy(source[key]);
      for(const key of ["opacity","alphaTest","transparent","depthWrite","depthTest","visible","fog","side","blending","toneMapped"])if(source[key]!==undefined&&m[key]!==source[key]){m[key]=source[key];m.needsUpdate=true;}
      return m;
    }
    configureTerrainOverlay(material,binding){
      const N=this.TSL,T=this.THREE;
      const bounds=N.uniform(new T.Vector4(0,0,1,1)),enabled=N.uniform(0);
      const uv=N.positionWorld.xy.sub(bounds.xy).div(bounds.zw);
      const tex=N.texture(this.emptyOverlay,uv);
      const inside=uv.x.greaterThanEqual(0).and(uv.x.lessThanEqual(1)).and(uv.y.greaterThanEqual(0)).and(uv.y.lessThanEqual(1));
      const weight=tex.a.mul(enabled).mul(inside.select(1,0));
      const base=N.materialColor;
      material.colorNode=N.vec4(N.mix(base.rgb,tex.rgb,weight),base.a);
      this.terrainBindings.set(material,{bounds,enabled,tex});
      this.updateTerrainOverlay(material,binding);return true;
    }
    updateTerrainOverlay(material,binding){
      const u=this.terrainBindings.get(material);if(!u)return false;
      u.bounds.value.set(binding.left,binding.bottom,binding.width,binding.height);
      u.enabled.value=binding.enabled?1:0;u.tex.value=binding.texture||this.emptyOverlay;return true;
    }
    setSceneFog(scene,fog){
      scene.fog=null;
      if(!fog){scene.fogNode=null;return;}
      const N=this.TSL,T=this.THREE;
      let u=this.fogBindings.get(scene);
      if(!u){
        const color=N.uniform(new T.Color()),near=N.uniform(0),far=N.uniform(1),density=N.uniform(0),exponential=N.uniform(0);
        const depth=N.positionView.z.negate();
        const linear=depth.sub(near).div(far.sub(near).max(0.00001)).clamp(0,1);
        const exp=N.float(1).sub(density.mul(depth).negate().exp());
        const factor=exponential.greaterThan(0.5).select(exp,linear);
        // The original shader blends fog in encoded RGB, not linear RGB.
        // Return to linear space for Three's final output conversion.
        const encoded=N.mix(N.sRGBTransferOETF(N.output.rgb.max(0)),N.sRGBTransferOETF(color),factor.clamp(0,1));
        u={color,near,far,density,exponential,node:N.vec4(N.sRGBTransferEOTF(encoded),N.output.a)};
        this.fogBindings.set(scene,u);
      }
      u.color.value.copy(fog.color);u.exponential.value=fog.isFogExp2?1:0;
      if(fog.isFogExp2)u.density.value=fog.density;else{u.near.value=fog.near;u.far.value=fog.far;}
      scene.fogNode=u.node;
    }
    resize(width,height){
      super.resize(width,height);
      if(this.frameTarget){const size=this.renderer.getDrawingBufferSize(new this.THREE.Vector2());this.frameTarget.setSize(size.x,size.y);}
    }
    dispose(){if(this.disposed)return;this.presentation?.dispose();this.frameTarget?.dispose();for(const entry of [...this.nativeVariants.values()])entry.release();this.emptyOverlay.dispose();super.dispose();}
    getCapabilities(){return {maxTextureSize:this.renderer.backend.device.limits.maxTextureDimension2D,maxAnisotropy:this.renderer.getMaxAnisotropy()};}
    createMainCamera(){const c=super.createMainCamera();c.coordinateSystem=this.THREE.WebGPUCoordinateSystem;return c;}
    setCameraMatrices(camera,P,V){
      super.setCameraMatrices(camera,P,V);
      // OpenGL NDC z [-1,1] -> WebGPU [0,1]; preserve x/y and w.
      const e=camera.projectionMatrix.elements;
      for(let i=0;i<16;i+=4)e[i+2]=(e[i+2]+e[i+3])*0.5;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    fail(message){
      if(this.failed||this.disposed)return;
      this.failed=true;console.error(message);this.onFailure(message);
    }
    beginFrame(color,alpha=1){
      if(this.failed)return;
      try{
        this.renderer.info.reset();
        if(this.frameTarget){
          const size=this.renderer.getDrawingBufferSize(new this.THREE.Vector2());this.frameTarget.setSize(size.x,size.y);
          this.renderer.setRenderTarget(this.frameTarget);this.frameOpen=true;
        }
        super.beginFrame(color,alpha);
      }catch(err){this.fail("WebGPU clear failed: "+err.message);}
    }
    endFrame(){
      if(!this.frameOpen)return;
      this.frameOpen=false;
      this.renderer.setRenderTarget(null);
      if(this.failed)return;
      try{this.presentation.render();}catch(err){this.fail("WebGPU presentation failed: "+err.message);}
    }
    beginPass(clearDepth=false){
      if(this.failed||!clearDepth)return;
      try{this.renderer.clearDepth();}catch(err){this.fail("WebGPU depth clear failed: "+err.message);}
    }
    endPass(){}
    submit(scene,camera){
      if(this.failed)return;
      const hidden=[],replaced=[],resolved=new Map();
      const resolve=source=>{if(!resolved.has(source))resolved.set(source,this.nativeMaterial(source));return resolved.get(source);};
      // GLSL ShaderMaterial cannot be rendered by the node renderer.
      // Native source materials are resolved once per pass, including batches.
      // Other built-in materials use Three's own node conversion.
      try{
      scene.traverseVisible(o=>{
        if(o.material&&[].concat(o.material).some(m=>m?.isShaderMaterial||m?.isRawShaderMaterial)){hidden.push(o);o.visible=false;return;}
        if(o.material){const original=o.material;const next=Array.isArray(original)?original.map(resolve):resolve(original);
          if(Array.isArray(original)?next.some((m,i)=>m!==original[i]):next!==original){replaced.push([o,original]);o.material=next;}
        }
      });
      const info=this.renderer.info.render;
      const before={drawCalls:info.drawCalls,triangles:info.triangles,lines:info.lines,points:info.points};
        this.renderer.render(scene,camera);
        this.lastRender={calls:info.drawCalls-before.drawCalls,triangles:info.triangles-before.triangles,lines:info.lines-before.lines,points:info.points-before.points};
      }catch(err){this.fail("WebGPU render failed: "+err.message);}finally{for(const [o,original] of replaced)o.material=original;for(const o of hidden)o.visible=true;}
    }
    renderInfo(){return {...this.lastRender};}
    diagnostics(){return {...super.diagnostics(),failed:this.failed,adapterInfo:this.renderer.backend.device.adapterInfo?{vendor:this.renderer.backend.device.adapterInfo.vendor,architecture:this.renderer.backend.device.adapterInfo.architecture,device:this.renderer.backend.device.adapterInfo.device,description:this.renderer.backend.device.adapterInfo.description,isFallbackAdapter:this.renderer.backend.device.adapterInfo.isFallbackAdapter}:null,nativeVariants:this.nativeVariants.size,singlePresentation:!!this.frameTarget,limitations:["Native encoded output precedes global WebGPU tone mapping"]};}
  }
  async function create({canvas,profile="main",pixelRatio,kind="webgl2",onFailure=()=>{}}){
    const {THREE,GLTFLoader}=await loadModules();
    if(kind==="webgl2")return {backend:new WebGL2Backend(THREE,canvas,profile,pixelRatio),THREE,GLTFLoader};
    if(kind!=="webgpu")throw Error("Unsupported graphics backend: "+kind);
    if(!globalThis.isSecureContext||!navigator.gpu)throw Error("WebGPU requires a secure context and compatible browser");
    const config=profiles[profile], [GPU,TSL]=await Promise.all([import(CORE+"/webgpu"),import(CORE+"/tsl")]);
    const {WebGPURenderer}=GPU;
    if(!config)throw Error("Unknown renderer profile");
    const r=new WebGPURenderer({canvas,antialias:true,alpha:config.alpha});
    try{
      await r.init();
      if(!r.backend.isWebGPUBackend)throw Error("Native WebGPU unavailable (Three.js attempted WebGL fallback)");
      r.autoClear=config.autoClear;r.outputColorSpace=THREE.SRGBColorSpace;
      r.toneMapping=config.toneMapping==="aces"?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;r.toneMappingExposure=config.exposure;
      // Our editor manages its own render loop. Counters are cumulative
      // within each frame, and submit() reports per-pass deltas.
      r.info.autoReset=false;
      if(pixelRatio!==undefined)r.setPixelRatio(pixelRatio);
      const backend=new ExperimentalWebGPUBackend(THREE,r,profile,onFailure,GPU,TSL);
      r.onDeviceLost=info=>backend.fail("WebGPU device lost: "+(info.message||info.reason||"unknown"));
      r.backend.device.lost.then(info=>backend.fail("WebGPU device lost: "+(info.message||info.reason||"unknown")));
      r.onError=err=>backend.fail("WebGPU error: "+(err.message||String(err)));
      return {backend,THREE,GLTFLoader};
    }catch(err){try{r.dispose();}catch(_){}throw err;}
  }
  const normalizePreference=value=>["automatic","webgl2","webgpu"].includes(value)?value:"automatic";
  // Stage 11: WebGL2 won on every reference map. Capability alone is not
  // evidence that WebGPU is a better default.
  const recommendedBackend="webgl2";
  const resolvePreference=value=>normalizePreference(value)==="automatic"?recommendedBackend:normalizePreference(value);
  return Object.freeze({version:VERSION,loadModules,create,normalizePreference,resolvePreference,recommendedBackend});
})();
