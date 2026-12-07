// Static map-object renderer adapted from BHD_Replay native-loader.js.
// Shares the editor's Three.js instance and resource reader (HTTP and file://).
globalThis.BHDNativeLoader = (() => {
  const base = "resources/BHD/native/";
  const catalog = globalThis.BHDNativeCatalog;
  const {parse,decodeTga,decodePcx,decodeDds} = globalThis.BHDNativeParser;
  const textureFiles = new Map(catalog.textureFiles.map(f=>[f.toLowerCase(),f]));
  const textures = new Map(), detailTextures = new Map(), detailMaterials = new WeakMap();
  const filteredMaterials = new WeakMap(), loadedTextures = new Set();
  const qualityPresets = Object.freeze({low:[1,0],medium:[4,0],high:[8,0],ultra:[16,0],sharp:[16,-.5]});
  let quality="ultra", maxAnisotropy=1;
  const mipBias={value:0};
  const litMaterials=new WeakMap();
  // Fail explicitly on an unexpected shader chunk instead of silently
  // dropping native lighting/detail/filtering after a Three.js update.
  function inject(source,anchor,replacement){
    if(!source.includes(anchor))throw Error("3DI shader incompatible: "+anchor);
    return source.replace(anchor,replacement);
  }
  let lightingUniforms=null,activeEnvironment=null;
  // Static equivalent of Replay's environment snapshot. The fixed sun
  // direction is reconstructed from FUN_004f9ed0 (angle 0x9ffff600).
  const sunAngle=0x9ffff600/4294967296*Math.PI*2;
  const sunDirection=[Math.sin(sunAngle)*0xfc1c/65536,0x2c74/65536,-Math.cos(sunAngle)*0xfc1c/65536];
  function getLightingUniforms(T){
    if(!lightingUniforms){
      lightingUniforms={bhdEnvEnabled:{value:0},bhdSun:{value:new T.Vector3()},bhdSky:{value:new T.Vector3()},bhdGround:{value:new T.Vector3()},bhdVertex:{value:new T.Vector3(1,1,1)},bhdSunDir:{value:new T.Vector3(...sunDirection).normalize()},bhdUp:{value:new T.Vector3(0,0,1)}};
      updateLightingUniforms();
    }
    return lightingUniforms;
  }
  function updateLightingUniforms(){
    if(!lightingUniforms)return;
    const u=lightingUniforms,s=activeEnvironment;
    u.bhdEnvEnabled.value=s?1:0;
    if(!s)return;
    for(const [name,key,divisor] of [["bhdSun","sun",255],["bhdSky","sky",255],["bhdGround","ground",255],["bhdVertex","vertex",128]]){
      const c=s[key];u[name].value.set(c.r/divisor,c.g/divisor,c.b/divisor);
    }
  }
  function setEnvironmentLighting(environment){
    if(activeEnvironment===environment)return;
    activeEnvironment=environment||null;updateLightingUniforms();
  }
  function applyNativeLighting(T,material,tag){
    if(!material||litMaterials.has(material))return material;
    const previous=material.onBeforeCompile,programKey=material.customProgramCacheKey();
    litMaterials.set(material,{T,tag});
    material.onBeforeCompile=function(shader,renderer){
      previous.call(this,shader,renderer);
      Object.assign(shader.uniforms,getLightingUniforms(T));
      const head="uniform float bhdEnvEnabled; uniform vec3 bhdSun,bhdSky,bhdGround,bhdVertex,bhdSunDir,bhdUp; varying vec3 bhdLight;\n";
      shader.vertexShader=head+shader.vertexShader;
      // Replay / FUN_004fc4a0: mean ambient plus opposed sky/ground
      // directional terms and sunlight; evaluated at each transformed vertex.
      shader.vertexShader=inject(shader.vertexShader,"#include <project_vertex>","#include <project_vertex>\nvec3 bn=normalize(transformedNormal); vec3 bs=normalize((viewMatrix*vec4(bhdSunDir,0.0)).xyz); vec3 bu=normalize((viewMatrix*vec4(bhdUp,0.0)).xyz); vec3 ba=(bhdSky+bhdGround)*0.5; float bz=dot(bn,bu); vec3 ambient=ba+(bhdSky-ba)*max(bz,0.0)+(bhdGround-ba)*max(-bz,0.0); bhdLight=clamp((ambient+bhdSun*max(dot(bn,bs),0.0))*bhdVertex,0.0,1.0);");
      shader.fragmentShader=head+shader.fragmentShader;
      // r152 uses output_fragment / encodings_fragment; newer Three uses
      // opaque_fragment / colorspace_fragment. Keep the fallback Phong path
      // when no valid ENV is available.
      const output=shader.fragmentShader.includes("#include <opaque_fragment>")?"#include <opaque_fragment>":"#include <output_fragment>";
      const encoding=shader.fragmentShader.includes("#include <colorspace_fragment>")?"#include <colorspace_fragment>":"#include <encodings_fragment>";
      shader.fragmentShader=inject(shader.fragmentShader,output,"if(bhdEnvEnabled>0.5) outgoingLight=diffuseColor.rgb;\n"+output);
      shader.fragmentShader=inject(shader.fragmentShader,"#include <tonemapping_fragment>","if(bhdEnvEnabled<0.5){\n#include <tonemapping_fragment>\n}");
      // Match Replay's encoded RGB stage; tag 1 bypasses diffuse lighting,
      // tag 2 uses MODULATE2X, other tags use MODULATE.
      const multiplier=tag===1?"vec3(1.0)":tag===2?"bhdLight*2.0":"bhdLight";
      shader.fragmentShader=inject(shader.fragmentShader,encoding,encoding+"\nif(bhdEnvEnabled>0.5) gl_FragColor.rgb=clamp(gl_FragColor.rgb*("+multiplier+"),0.0,1.0);");
    };
    material.customProgramCacheKey=()=>programKey+"|bhd-native-light-v2-"+tag;
    material.needsUpdate=true;return material;
  }
  function applyQuality(t){
    const a=Math.max(1,Math.min(qualityPresets[quality][0],maxAnisotropy));
    if(t.anisotropy!==a){t.anisotropy=a;t.needsUpdate=true;}
    return t;
  }
  function trackTexture(t){loadedTextures.add(t);return applyQuality(t);}
  function textureQualityInfo(){
    return {mode:quality,max:maxAnisotropy,anisotropy:Math.min(qualityPresets[quality][0],maxAnisotropy),bias:mipBias.value,textures:loadedTextures.size};
  }
  function setTextureQuality(mode,hardwareMax=maxAnisotropy){
    quality=Object.hasOwn(qualityPresets,mode)?mode:"ultra";
    maxAnisotropy=Math.max(1,Number(hardwareMax)||1);
    mipBias.value=qualityPresets[quality][1];
    for(const t of loadedTextures)applyQuality(t);
    return textureQualityInfo();
  }
  function applyFiltering(T,material){
    if(!material?.map||filteredMaterials.has(material))return material;
    const previous=material.onBeforeCompile,programKey=material.customProgramCacheKey();
    filteredMaterials.set(material,T);
    material.onBeforeCompile=function(shader,renderer){
      previous.call(this,shader,renderer);
      shader.uniforms.bhdMipBias=mipBias;
      shader.fragmentShader="uniform float bhdMipBias;\n"+shader.fragmentShader;
      // Preserve the Three.js version's original map chunk, including sRGB/video handling.
      const chunk=T.ShaderChunk.map_fragment.replace(/texture2D\(\s*map\s*,\s*(vMapUv|vUv)\s*\)/g,"texture2D(map, $1, bhdMipBias)");
      if(!chunk.includes("bhdMipBias"))throw Error("3DI shader incompatible: map texture sampling");
      shader.fragmentShader=inject(shader.fragmentShader,"#include <map_fragment>",chunk);
    };
    material.customProgramCacheKey=()=>programKey+"|bhd-native-filter-v2";
    material.needsUpdate=true;
    return material;
  }
  const keyFor = name => String(name||"").trim().replace(/\.(?:3di|glb)$/i,"").toLowerCase();
  const entryFor = name => catalog.models[keyFor(name)]||null;
  const fallbackFor = name => catalog.fallback[keyFor(name)]||null;
  function textureFile(entry,name){
    const n=String(name||"").toLowerCase();if(!n)return null;
    const stem=n.replace(/\.[^.]+$/,"");
    return entry.textures[n]||[n,stem+".dds",stem+".tga",stem+".pcx"].map(f=>textureFiles.get(f)).find(Boolean)||null;
  }
  async function texture(T,read,file){
    if(!textures.has(file)){
      const job=(async()=>{
        const buffer=await read(base+"textures/"+file);if(!buffer)throw Error("Missing texture "+file);
        const ext=file.split(".").pop().toLowerCase(),d=ext==="dds"?decodeDds(buffer):ext==="tga"?decodeTga(buffer):decodePcx(buffer);
        const t=new T.DataTexture(d.rgba,d.width,d.height,T.RGBAFormat,T.UnsignedByteType);
        t.flipY=true;t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;
        t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;trackTexture(t);t.needsUpdate=true;return t;
      })();
      textures.set(file,job);job.catch(()=>{if(textures.get(file)===job)textures.delete(file);});
    }
    return textures.get(file);
  }
  async function detailTexture(T,read,file){
    if(!detailTextures.has(file)){
      const job=texture(T,read,file).then(source=>{
        // D3D stage 1 multiplies encoded RGB, not linearized sRGB.
        const t=source.clone();t.colorSpace=T.NoColorSpace;trackTexture(t);t.needsUpdate=true;return t;
      });
      detailTextures.set(file,job);job.catch(()=>{if(detailTextures.get(file)===job)detailTextures.delete(file);});
    }
    return detailTextures.get(file);
  }
  function applyDetail(material,detail){
    if(!material||!detail||detailMaterials.has(material))return material;
    const previous=material.onBeforeCompile,programKey=material.customProgramCacheKey();
    detailMaterials.set(material,detail);
    material.onBeforeCompile=function(shader,renderer){
      previous.call(this,shader,renderer);
      shader.uniforms.bhdDetailMap={value:detail};
      shader.vertexShader="attribute vec2 bhdUv2; varying vec2 vBhdUv2;\n"+shader.vertexShader;
      shader.vertexShader=inject(shader.vertexShader,"#include <uv_vertex>","#include <uv_vertex>\nvBhdUv2 = bhdUv2;");
      shader.fragmentShader="uniform sampler2D bhdDetailMap; varying vec2 vBhdUv2;\n"+shader.fragmentShader;
      // Same MODULATE2X stage as Replay: after output encoding and before fog.
      // Preserve base alpha, blending, and the editor's current lighting.
      shader.fragmentShader=inject(shader.fragmentShader,"#include <fog_fragment>","gl_FragColor.rgb = clamp(gl_FragColor.rgb * texture2D(bhdDetailMap, vBhdUv2, bhdMipBias).rgb * 2.0, 0.0, 1.0);\n#include <fog_fragment>");
    };
    material.customProgramCacheKey=()=>programKey+"|bhd-native-detail-v2";
    material.needsUpdate=true;
    return material;
  }
  function copyDetail(source,target){
    const T=filteredMaterials.get(source);
    if(T)applyFiltering(T,target);
    return applyDetail(target,detailMaterials.get(source));
  }
  function cloneMaterial(material){
    if(!material?.clone)return material;
    const target=material.clone(),lit=litMaterials.get(material);
    if(lit)applyNativeLighting(lit.T,target,lit.tag);
    return copyDetail(material,target);
  }
  async function makeMaterial(T,read,entry,model,m){
    const name=model.textures[m.tex]?.name,file=textureFile(entry,name);
    if(name&&!file)throw Error("Missing referenced texture "+name);
    const map=file?await texture(T,read,file):null;
    const cut=(m.flags&6)!==0,blend=m.blendMode===2||m.blendMode===3||m.blendMode===4;
    // Phong remains the fallback if no original ENV lighting is available.
    const material=new T.MeshPhongMaterial({name:m.name,map,color:map?0xffffff:0xcccccc,
      emissive:0x050505,shininess:24,side:T.DoubleSide,transparent:blend,depthWrite:!blend,
      alphaTest:cut?Math.max(1/255,m.alphaCutoff/255):0,
      blending:m.blendMode===3||m.blendMode===4?T.AdditiveBlending:T.NormalBlending});
    applyNativeLighting(T,material,map?(m.textureTags?.[0]??2):0);
    applyFiltering(T,material);
    const secondaryName=model.textures[m.secondary?.tex]?.name?.toLowerCase();
    const secondaryFile=entry.textures[secondaryName];
    if(map&&secondaryFile&&m.effect===0&&!(m.flags&0x200)){
      try{applyDetail(material,await detailTexture(T,read,secondaryFile));}
      catch(err){console.warn("3DI secondary texture",entry.file,secondaryFile,err?.message||err);}
    }
    return material;
  }
  async function makeLevel(T,read,entry,model){
    const n=model.vertices.length;
    if(!n||!model.triangles.length)throw Error("Empty 3DI geometry");
    const positions=new Float32Array(n*3),normals=new Float32Array(n*3),uv=new Float32Array(n*2),uv2=new Float32Array(n*2);
    // Same GLB export basis as BHD_Replay; the editor's existing correction
    // and heading/scale are applied later to both formats. Reflection reverses winding.
    for(let i=0;i<n;i++){
      const v=model.vertices[i],a=model.normals[i];
      if(![v.x,v.y,v.z,v.u,v.v,...a].every(Number.isFinite))throw Error("Invalid 3DI vertex");
      positions.set([-v.y,-v.x,v.z],i*3);normals.set([-a[1],-a[0],a[2]],i*3);uv.set([v.u,v.v],i*2);uv2.set([v.u2,v.v2],i*2);
    }
    const byMat=new Map();
    for(const t of model.triangles){
      if(t.vi.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error("Invalid 3DI index");
      const mat=model.materials[t.mat]?t.mat:-1;
      if(!byMat.has(mat))byMat.set(mat,[]);
      byMat.get(mat).push(t.vi[0],t.vi[2],t.vi[1]);
    }
    const group=new T.Group();
    group.name="LOD"+model.lod;
    await Promise.all([...byMat].map(async ([id,indices])=>{
      const material=id<0?new T.MeshPhongMaterial({color:0x999999,side:T.DoubleSide}):await makeMaterial(T,read,entry,model,model.materials[id]);
      // Compact each material's geometry, preserving correct bounds and
      // allowing the editor's instancing path for opaque meshes.
      const remap=new Map(),p=[],a=[],u=[],u2=[],ix=[];
      for(const old of indices){
        let next=remap.get(old);
        if(next===undefined){next=remap.size;remap.set(old,next);p.push(...positions.subarray(old*3,old*3+3));a.push(...normals.subarray(old*3,old*3+3));u.push(...uv.subarray(old*2,old*2+2));u2.push(...uv2.subarray(old*2,old*2+2));}
        ix.push(next);
      }
      const geo=new T.BufferGeometry();
      geo.setAttribute("position",new T.Float32BufferAttribute(p,3));geo.setAttribute("normal",new T.Float32BufferAttribute(a,3));geo.setAttribute("uv",new T.Float32BufferAttribute(u,2));geo.setAttribute("bhdUv2",new T.Float32BufferAttribute(u2,2));
      geo.setIndex(ix);geo.computeBoundingBox();geo.computeBoundingSphere();
      group.add(new T.Mesh(geo,material));
    }));
    return group;
  }
  async function load(T,read,entry,levels=[0,1],distance=level=>level*280){
    const buffer=await read("resources/BHD/3d_items/3di/"+entry.file);if(!buffer)throw Error("Missing 3DI "+entry.file);
    const main=parse(buffer,0),root=new T.Group(),built=[];
    for(const level of [...new Set([0,...levels])].sort((a,b)=>a-b)){
      if(level>=main.lodCount)continue;
      try{built.push([level,await makeLevel(T,read,entry,level===0?main:parse(buffer,level))]);}
      catch(err){if(level===0)throw err;console.warn("3DI alternate LOD",entry.file,level,err);}
    }
    if(built.length>1){const lod=new T.LOD();for(const [level,obj] of built)lod.addLevel(obj,distance(level));root.add(lod);}
    else root.add(built[0][1]);
    root.userData.source="3di";root.userData.nativeFile=entry.file;return root;
  }
  // One authoritative set of material metadata/uniforms for both backends.
  function materialFeatures(material){
    const lit=litMaterials.get(material),filtered=filteredMaterials.has(material),detail=detailMaterials.get(material);
    return lit||filtered||detail?{tag:lit?.tag??null,filtered,detail:detail||null}:null;
  }
  function materialUniforms(T){return {...getLightingUniforms(T),bhdMipBias:mipBias};}
  return {entryFor,fallbackFor,load,keyFor,cloneMaterial,copyDetail,setTextureQuality,textureQualityInfo,setEnvironmentLighting,materialFeatures,materialUniforms};
})();
