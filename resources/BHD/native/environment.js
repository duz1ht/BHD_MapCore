/* Static ENV renderer adapted from BHD_Replay/animation/native-environment.js.
 * Native dome geometry and encoded RGB stages. The editor has no live game
 * memory: cloud phase advances locally and fog comes from the mission. */
globalThis.BHDEnvironment=(()=>{
  const SKY_VERTICAL_FOLLOW_FACTOR=0.25;
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const rgb=(raw,fallback)=>{const m=String(raw||"").match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);return m?{r:clamp(+m[1],0,255),g:clamp(+m[2],0,255),b:clamp(+m[3],0,255)}:fallback;};
  const white={r:255,g:255,b:255},neutral={r:128,g:128,b:128};
  const array=(c,dim=1)=>[c.r*dim/255,c.g*dim/255,c.b*dim/255];
  const hex=c=>(c.r<<16)|(c.g<<8)|c.b;
  // FUN_004f5570 / environment update: horizon fades into world fog
  // from half to one quarter of the configured maximum visibility.
  // The editor uses the game's high-distance reference (1024 m).
  function skyHorizon(env,fog,maxVisibility=1024){
    if(!fog||!env?.horizon)return env?.horizon;
    const world={r:(fog.color>>>16)&255,g:(fog.color>>>8)&255,b:fog.color&255};
    // An explicit mission color replaces both ENV fog colors. Distance still
    // controls how much of that color reaches each point on the cloud dome.
    if(fog.colorOverride)return world;
    const t=clamp((fog.end-maxVisibility*.25)/(maxVisibility*.25),0,1);
    return Object.fromEntries(["r","g","b"].map(k=>[k,Math.round(world[k]+(env.horizon[k]-world[k])*t)]));
  }
  // FUN_005aadf0 / FUN_005aabf0(0): the short-range state uses linear
  // range vertex fog, or exponential table fog when supported. Implement
  // the latter per fragment on modern GPUs, rather than interpolating EXP.
  function skyFogState(fog){
    return {mode:!fog?0:fog.density?1:3,range:!!fog&&!fog.density,
      start:fog?.start||0,end:fog?.end||1,density:fog?.density||0};
  }
  function parse(raw){
    const data={};
    for(const line of String(raw||"").split(/\r?\n/)){
      const m=line.split(";")[0].trim().match(/^([a-z0-9_]+)\s+(.+)$/i);
      if(m)data[m[1].toLowerCase()]=m[2].trim().replace(/^"|"$/g,"");
    }
    const num=(key,def)=>Number.isFinite(Number(data[key]))?Number(data[key]):def;
    const asset=(key,extension)=>new RegExp("^[a-z0-9_-]+\\."+extension+"$","i").test(data[key]||"")?data[key].toLowerCase():"";
    const sun=rgb(data.sun_rgb,null),sky=rgb(data.sky_rgb,null),ground=rgb(data.ground_rgb,null);
    const ceiling=rgb(data.ceiling_rgb,neutral),floor=rgb(data.floor_rgb,neutral);
    return {name:data.enviro_name||"",timeOfDay:data.timeofday||"",objectLighting:sun&&sky&&ground?{sun,sky,ground,ceiling,floor}:null,
      fogLevel:num("fog_level",1024),fogType:num("fog_type",1),fogRgb:rgb(data.fog_rgb,{r:192,g:192,b:255}),
      horizon:rgb(data.skyfog_rgb,rgb(data.fog_rgb,{r:192,g:192,b:255})),cloud:rgb(data.cloud_rgb,neutral),
      terrain:rgb(data.terrain_rgb,white),water:rgb(data.water_rgb,{r:48,g:48,b:96}),ceiling,floor,lightning:rgb(data.lightning_rgb,neutral),
      skyMap:asset("sky_map1","pcx"),skyMap2:asset("sky_map2","pcx"),height:clamp(num("sky_height",100),1,10000),speed:num("sky_speed",0),
      sunModel:asset("sun_3di","3di"),glareModel:asset("glare_3di","3di"),starModel:asset("star_3di","3di")};
  }
  function geometry(T,height){
    const pos=[],uv=[],uv2=[],idx=[],den=3840-Math.sqrt(13107200);
    for(let i=0;i<=16;i++)for(let j=0;j<=16;j++){
      const r=i*80,a=j*Math.PI/8,x=Math.sin(a)*r,y=Math.cos(a)*r;
      pos.push(y,-x,(Math.sqrt(14745600-r*r)-Math.sqrt(13107200))*height/den);
      uv.push(x/480,y/480);uv2.push(x/1024,y/1024);
      if(i<16&&j<16){const k=i*17+j;idx.push(k,k+18,k+17,k,k+1,k+18);}
    }
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(pos,3));g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));g.setAttribute("bhdSkyUv2",new T.Float32BufferAttribute(uv2,2));g.setIndex(idx);return g;
  }
  function skyMaterial(backend,first,second){
    const T=backend.THREE;
    const u={cloud1:{value:first},cloud2:{value:second||first},second:{value:second?1:0},tint:{value:new T.Vector3()},horizon:{value:new T.Vector3()},fogParams:{value:new T.Vector4()},offset1:{value:new T.Vector2()},offset2:{value:new T.Vector2()}};
    let m;
    if(backend.kind==="webgpu"){
      const N=backend.TSL;
      m=backend.createBasicMaterial({side:T.DoubleSide,depthTest:false,depthWrite:false,fog:false,toneMapped:false});
      const n=Object.fromEntries(Object.entries(u).filter(([k])=>!k.startsWith("cloud")).map(([k,v])=>[k,N.uniform(v.value).onRenderUpdate(()=>v.value)]));
      const p=n.fogParams;
      const view=N.modelViewMatrix.mul(N.vec4(N.positionLocal,1)).xyz;
      const linear=N.varying(view.length().sub(p.y).div(p.z.sub(p.y).max(.001)).clamp(0,1));
      const depth=N.varying(view.z.negate());
      const exponential=N.float(1).sub(p.w.mul(depth.max(0)).negate().exp());
      const f=p.x.equal(1).select(exponential,p.x.equal(3).select(linear,0));
      const a=N.texture(first,N.uv().add(n.offset1)).rgb.mul(n.tint).mul(2).clamp(0,1);
      const b=N.texture(second||first,N.attribute("bhdSkyUv2","vec2").add(n.offset2)).rgb.mul(2);
      const c=n.second.greaterThan(.5).select(a.mul(b).clamp(0,1),a);
      m.colorNode=N.vec4(N.sRGBTransferEOTF(N.mix(c,n.horizon,f.clamp(0,1))),1);
    }else{
      m=new T.ShaderMaterial({uniforms:u,side:T.DoubleSide,depthTest:false,depthWrite:false,toneMapped:false,fog:false,
        vertexShader:"attribute vec2 bhdSkyUv2;uniform vec4 fogParams;varying vec2 v1,v2;varying float linearFog,viewDepth;void main(){v1=uv;v2=bhdSkyUv2;vec4 p=modelViewMatrix*vec4(position,1.);linearFog=clamp((length(p.xyz)-fogParams.y)/max(.001,fogParams.z-fogParams.y),0.,1.);viewDepth=-p.z;gl_Position=projectionMatrix*p;}",
        fragmentShader:"uniform sampler2D cloud1,cloud2;uniform float second;uniform vec3 tint,horizon;uniform vec2 offset1,offset2;varying vec2 v1,v2;uniform vec4 fogParams;varying float linearFog,viewDepth;void main(){float f=fogParams.x==1.?1.-exp(-fogParams.w*max(0.,viewDepth)):fogParams.x==3.?linearFog:0.;vec3 c=clamp(texture2D(cloud1,v1+offset1).rgb*tint*2.,0.,1.);if(second>.5)c=clamp(c*texture2D(cloud2,v2+offset2).rgb*2.,0.,1.);gl_FragColor=vec4(mix(c,horizon,clamp(f,0.,1.)),1.);}"});
    }
    return {material:m,uniforms:u};
  }
  function disposeObject(root){
    root?.removeFromParent();
    root?.traverse(o=>{if(o.isMesh){o.geometry.dispose();for(const m of [].concat(o.material))m.dispose();}});
    // Texture cache belongs to BHDNativeLoader, not the sky.
  }
  class EnvironmentView{
    constructor(backend,read,onChange=()=>{},log=()=>{}){
      this.backend=backend;this.T=backend.THREE;this.read=read;this.onChange=onChange;this.log=log;
      this.scene=new this.T.Scene();this.key=null;this.generation=0;this.dome=null;this.celestial=[];this.skyFiles=[];this.ready=false;this.enabled=false;this.missing=[];this.phase=0;this.lastTime=0;
      const a=0x9ffff600/4294967296*Math.PI*2;
      // Convert the original D3D Y-up direction to MapCore Z-up.
      this.direction=new this.T.Vector3(Math.sin(a)*0xfc1c/65536,-Math.cos(a)*0xfc1c/65536,0x2c74/65536).normalize();
    }
    clear(){
      this.generation++;disposeObject(this.dome);this.dome=null;this.skyFiles=[];
      this.celestial.forEach(disposeObject);this.celestial=[];this.ready=false;this.missing=[];this.key=null;
    }
    dispose(){this.clear();this.scene.removeFromParent();this.enabled=false;this.state=null;}
    update(env,fog,enabled=true){
      this.enabled=!!env&&enabled;this.state=env;this.fog=fog;
      const key=env?[env.skyMap,env.skyMap2,env.height,env.sunModel,env.glareModel,env.starModel].join(":"):"";
      if(key!==this.key){
        this.clear();this.key=key;this.phase=0;this.lastTime=0;
        if(env){const token=this.generation;this.pending=this.load(env,token).catch(err=>{if(token===this.generation)this.log("Sky: "+err.message);});}
      }
      if(!this.enabled)return;
      if(this.uniforms&&this.dome){
        const u=this.uniforms,sf=skyFogState(fog);
        u.tint.value.set(...array(env.cloud,this.dim));u.horizon.value.set(...array(skyHorizon(env,fog),this.dim));
        u.fogParams.value.set(sf.mode,sf.start,sf.end,sf.density);
      }
    }
    async load(env,token){
      const T=this.T;
      const missing=name=>{if(token===this.generation){this.missing.push(name);this.log("Environment asset unavailable: "+name);}};
      const texture=async name=>{if(!name)return null;try{return await BHDNativeLoader.environmentTexture(T,this.read,name);}catch(_){missing(name);return null;}};
      const [first,second]=await Promise.all([texture(env.skyMap),texture(env.skyMap2)]);
      if(token!==this.generation)return;
      if(first){
        this.skyFiles=[first,second].map(texture=>texture?.userData.resourceFile).filter(Boolean);
        const {material,uniforms}=skyMaterial(this.backend,first,second);
        this.uniforms=uniforms;this.dome=new T.Mesh(geometry(T,env.height),material);this.dome.frustumCulled=false;this.dome.renderOrder=-10000;
        this.scene.add(this.dome);this.ready=true;this.update(this.state,this.fog,this.enabled);this.onChange();
      }
      for(const [i,name] of [env.sunModel,env.glareModel,env.starModel].entries()){
        if(!name)continue;
        const entry=BHDNativeLoader.entryFor(name);
        if(!entry){missing(name);continue;}
        try{
          const g=await BHDNativeLoader.load(T,this.read,entry,[0]);
          if(token!==this.generation){disposeObject(g);return;}
          g.traverse(o=>{
            if(!o.isMesh)return;
            const old=o.material;
            const mats=[].concat(old).map(m=>this.backend.createBasicMaterial({map:m.map,color:0xffffff,side:T.DoubleSide,transparent:false,depthWrite:false,depthTest:false,fog:false,toneMapped:false,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,blendEquation:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor}));
            for(const m of mats){
              const transmission={value:1};
              m.userData.skyTransmission=transmission;
              if(this.backend.kind==="webgpu"){
                const N=this.backend.TSL,t=N.uniform(1).onRenderUpdate(()=>transmission.value);
                const original=m.setupOutput;
                m.setupOutput=function(builder,result){
                  return original.call(this,builder,N.vec4(N.sRGBTransferEOTF(N.sRGBTransferOETF(result.rgb.max(0)).mul(t)),result.a));
                };
              }else{
                m.onBeforeCompile=shader=>{
                  shader.uniforms.skyTransmission=transmission;
                  shader.fragmentShader="uniform float skyTransmission;\n"+shader.fragmentShader.replace("#include <colorspace_fragment>","#include <colorspace_fragment>\ngl_FragColor.rgb*=skyTransmission;");
                };
                m.customProgramCacheKey=()=>"bhd-sky-transmission";
              }
            }
            o.material=Array.isArray(old)?mats:mats[0];[].concat(old).forEach(m=>m.dispose());o.frustumCulled=false;o.renderOrder=-9999+i;
          });
          g.userData.celestialKind=i;this.scene.add(g);this.celestial.push(g);
        }catch(err){missing(name);}
      }
      this.onChange();
    }
    follow(position,now=performance.now()){
      if(!this.enabled)return;
      const env=this.state,u=this.uniforms;
      const dt=this.lastTime?clamp((now-this.lastTime)/1000,0,.1):0;this.lastTime=now;
      // Local animation estimate; Replay gets the exact fixed-point phase from the game.
      this.phase=(this.phase+dt*env.speed/48000)%8;
      if(this.dome){this.dome.position.set(position.x,position.y,position.z*SKY_VERTICAL_FOLLOW_FACTOR);u.offset1.value.set(this.phase,this.phase);u.offset2.value.set(this.phase/2,-this.phase/4);}
      for(const g of this.celestial){
        g.position.copy(position).addScaledVector(this.direction,64);
        g.quaternion.setFromUnitVectors(new this.T.Vector3(0,0,1),this.direction.clone().negate());
        const f=this.fog;
        const transmission=!f?1:f.density?Math.exp(-f.density*64):1-clamp((64-f.start)/Math.max(.001,f.end-f.start),0,1);
        g.traverse(o=>{if(o.isMesh)for(const m of [].concat(o.material))m.userData.skyTransmission.value=transmission*(g.userData.celestialKind===1?(this.glare??.2):1);});
      }
    }
    render(camera){if(this.enabled&&this.ready)this.backend.renderPass(this.scene,camera);}
  }
  function skyCameraCeiling(env){
    return env?.skyMap?env.height/(1-SKY_VERTICAL_FOLLOW_FACTOR):Infinity;
  }
  return {parse,geometry,EnvironmentView,hex,skyCameraCeiling,skyHorizon,skyFogState};
})();
