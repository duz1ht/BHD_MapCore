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
  let lightingUniforms=null,activeEnvironment=null,environmentBrightness=1;
  // Static equivalent of Replay's environment snapshot. The fixed sun
  // direction is reconstructed from FUN_004f9ed0 (angle 0x9ffff600).
  const sunAngle=0x9ffff600/4294967296*Math.PI*2;
  // D3D uses Y-up; MapCore world uses Z-up (x,z,y).
  const sunDirection=[Math.sin(sunAngle)*0xfc1c/65536,-Math.cos(sunAngle)*0xfc1c/65536,0x2c74/65536];
  function getLightingUniforms(T){
    if(!lightingUniforms){
      lightingUniforms={bhdEnvEnabled:{value:0},bhdSun:{value:new T.Vector3()},bhdSky:{value:new T.Vector3()},bhdGround:{value:new T.Vector3()},bhdCeiling:{value:new T.Vector3()},bhdFloor:{value:new T.Vector3()},bhdSunDir:{value:new T.Vector3(...sunDirection).normalize()},bhdUp:{value:new T.Vector3(0,0,1)}};
      updateLightingUniforms();
    }
    return lightingUniforms;
  }
  function updateLightingUniforms(){
    if(!lightingUniforms)return;
    const u=lightingUniforms,s=activeEnvironment;
    u.bhdEnvEnabled.value=s?1:0;
    if(!s)return;
    for(const [name,key,divisor] of [["bhdSun","sun",255],["bhdSky","sky",255],["bhdGround","ground",255],["bhdCeiling","ceiling",255],["bhdFloor","floor",255]]){
      const c=s[key]||s.sky,scale=environmentBrightness/divisor;
      u[name].value.set(c.r*scale,c.g*scale,c.b*scale);
    }
  }
  function setEnvironmentLighting(environment,brightness=1){
    if(activeEnvironment===environment&&environmentBrightness===brightness)return;
    activeEnvironment=environment||null;environmentBrightness=brightness;updateLightingUniforms();
  }
  function applyNativeLighting(T,material,tag){
    if(!material||litMaterials.has(material))return material;
    const previous=material.onBeforeCompile,programKey=material.customProgramCacheKey();
    const slot={value:0};
    litMaterials.set(material,{T,tag,slot});
    material.onBeforeCompile=function(shader,renderer){
      previous.call(this,shader,renderer);
      Object.assign(shader.uniforms,getLightingUniforms(T));
      const head="uniform float bhdEnvEnabled; uniform vec3 bhdSun,bhdSky,bhdGround,bhdCeiling,bhdFloor,bhdSunDir,bhdUp; varying vec3 bhdLight;\n";
      shader.uniforms.bhdSlot=slot;
      shader.uniforms.bhdLighting={value:BHDSceneLighting.texture(T)};
      shader.vertexShader=head+"uniform float bhdSlot; uniform highp sampler2D bhdLighting;\n"+shader.vertexShader;
      // Replay / FUN_004fc4a0: mean ambient plus opposed sky/ground
      // directional terms and sunlight; evaluated at each transformed vertex.
      // FUN_00518770 forces white, irrespective of the ENV vertex_rgb.
      shader.vertexShader=inject(shader.vertexShader,"#include <project_vertex>",`#include <project_vertex>
        int slot=int(bhdSlot);
        #ifdef USE_INSTANCING
          if(slot>0)slot+=gl_InstanceID;
        #endif
        ivec2 base=ivec2((slot%128)*9,slot/128);
        vec4 exposure=texelFetch(bhdLighting,base,0);
        vec3 bn=normalize(transformedNormal);
        vec3 bs=normalize((viewMatrix*vec4(bhdSunDir,0.)).xyz);
        vec3 bu=normalize((viewMatrix*vec4(bhdUp,0.)).xyz);
        vec3 sky=mix(bhdSky,bhdCeiling,exposure.y);
        vec3 ground=mix(bhdGround,bhdFloor,exposure.y);
        vec3 lit=mix(ground,sky,.5+.5*dot(bn,bu))+bhdSun*max(dot(bn,bs),0.)*exposure.x;
        for(int i=0;i<4;i++){
          if(float(i)>=exposure.z)break;
          vec4 lamp=texelFetch(bhdLighting,base+ivec2(1+i*2,0),0);
          vec3 delta=(viewMatrix*vec4(lamp.xyz,1.)).xyz-mvPosition.xyz;
          float d=length(delta);
          if(d<lamp.w){
            vec3 color=texelFetch(bhdLighting,base+ivec2(2+i*2,0),0).rgb;
            lit+=color*max(dot(bn,delta/max(d,.0001)),0.)/(1.+15.*d*d/(lamp.w*lamp.w));
          }
        }
        bhdLight=clamp(lit,0.,1.);`);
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
    material.customProgramCacheKey=()=>programKey+"|bhd-native-light-v3-"+tag;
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
        t.userData.resourceFile=base+"textures/"+file;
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
  // Rigid GPM vertices are in model space. Keep each part at its authored
  // pivot, with mesh vertices relative to that pivot. At rest the sum of
  // the parent transforms reconstructs the original model exactly.
  function buildLevelGeometry(T,model){
    const n=model.vertices.length;
    if(!n||!model.triangles.length)throw Error("Empty 3DI geometry");
    const group=new T.Group(),nodes=[],meshes=[];
    group.name="LOD"+model.lod;
    const rigid=model.format==="GPM"&&model.bones.length>0;
    if(rigid){
      // -1/0xffffffff and self-parent are roots. Permit valid forward
      // references; break only cyclic or out-of-range links.
      const parents=model.bones.map((b,i)=>Number.isInteger(b.parent)&&b.parent>=0&&b.parent<model.bones.length&&b.parent!==i?b.parent:-1);
      for(let i=0;i<parents.length;i++){
        const seen=new Set([i]);let p=parents[i];
        while(p>=0){if(seen.has(p)){parents[i]=-1;break;}seen.add(p);p=parents[p];}
      }
      for(const [i,b] of model.bones.entries()){
        const node=new T.Group(),authoredPivot=[-b.pivot[0],b.pivot[1],b.pivot[2]];
        // Two original tunnel assets contain garbage float pivots (~3e32).
        // Preserve the authored value for diagnostics but use origin for unsafe pivots.
        const pivot=authoredPivot.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e6)?authoredPivot:[0,0,0];
        if(!pivot.every(Number.isFinite))throw Error("Invalid 3DI pivot");
        node.name="native-part-"+i;
        node.userData={partIndex:i,pivot,parentIndex:parents[i],authoredParent:b.parent};
        if(pivot!==authoredPivot)node.userData.invalidAuthoredPivot=authoredPivot;
        nodes.push(node);
      }
      for(const [i,node] of nodes.entries()){
        const parent=nodes[parents[i]]||group;
        node.position.fromArray(node.userData.pivot);
        if(parent!==group)node.position.sub(new T.Vector3().fromArray(parent.userData.pivot));
        parent.add(node);
      }
    }
    group.userData={nativeFormat:model.format,lod:model.lod,procedures:model.procedures,userPoints:model.userPoints,controls:model.controls,alignments:model.alignments};
    const buckets=new Map();
    for(const t of model.triangles){
      if(t.vi.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error("Invalid 3DI index");
      const part=rigid?t.group:-1,mat=model.materials[t.mat]?t.mat:-1;
      if(rigid&&!nodes[part])throw Error("Invalid 3DI subobject index");
      const key=part+":"+mat;
      if(!buckets.has(key))buckets.set(key,{part,mat,indices:[]});
      buckets.get(key).indices.push(t.vi[0],t.vi[2],t.vi[1]);
    }
    for(const {part,mat,indices} of buckets.values()){
      const node=nodes[part]||group,pivot=node.userData.pivot||[0,0,0];
      const remap=new Map(),p=[],a=[],u=[],u2=[],ix=[];
      for(const old of indices){
        let next=remap.get(old);
        if(next===undefined){
          next=remap.size;remap.set(old,next);
          const v=model.vertices[old],normal=model.normals[old];
          if(![v.x,v.y,v.z,v.u,v.v,...normal].every(Number.isFinite))throw Error("Invalid 3DI vertex");
          // Same reflected import basis and reversed winding as the old
          // flat renderer. Only the position is made pivot-relative.
          p.push(-v.y-pivot[0],-v.x-pivot[1],v.z-pivot[2]);
          a.push(-normal[1],-normal[0],normal[2]);u.push(v.u,v.v);u2.push(v.u2,v.v2);
        }
        ix.push(next);
      }
      const geo=new T.BufferGeometry();
      geo.setAttribute("position",new T.Float32BufferAttribute(p,3));geo.setAttribute("normal",new T.Float32BufferAttribute(a,3));geo.setAttribute("uv",new T.Float32BufferAttribute(u,2));geo.setAttribute("bhdUv2",new T.Float32BufferAttribute(u2,2));
      geo.setIndex(ix);geo.computeBoundingBox();geo.computeBoundingSphere();
      const mesh=new T.Mesh(geo,null);node.add(mesh);meshes.push({mesh,mat});
    }
    return {group,meshes};
  }
  // Native FUN_004fc3f0 evaluates signed fixed-point channels. Controls
  // are local to the model on disk (FUN_00510e10 remaps them by name).
  // FUN_00536b20 builds the smooth-noise table by filtering 256
  // MSVCRT rand() samples. Use a deterministic seed for editor previews;
  // the live game RNG state is unavailable.
  const noiseCurve=(()=>{
    let seed=1;
    let a=Array.from({length:256},()=>{seed=(Math.imul(seed,214013)+2531011)>>>0;return (seed>>>16)&4095;});
    for(let i=0;i<256;i+=2)a[i]=(a[(i+255)&255]+a[(i+1)&255])>>1;
    const smooth=a=>a.map((v,i)=>a[(i+255)&255]+2*v+a[(i+1)&255]);
    return smooth(smooth(a)).map(v=>v>>8);
  })();
  function channelValue(ch,controls,seconds){
    if(!(ch.type&0xf0))return 0;
    const base=ch.lo*256,span=ch.hi-ch.lo;
    if(ch.type===0x18)return base;
    if(ch.type===0x71){
      const value=Number(controls?.[ch.index]??0);
      const fixed=Math.round(Math.max(0,Math.min(1,Number.isFinite(value)?value:0))*65536);
      return base+Math.floor(fixed*span/256);
    }
    if(!span)return base;
    // FUN_00536dc0: the ramp is a byte lookup; the sine table is
    // reconstructed from FUN_00536b20 (quantized to an unsigned byte).
    const rawPhase=(Math.floor(seconds*256)*ch.rate+ch.index*256)&65535,phase=rawPhase>>>8;
    const curve=ch.type&15;
    if(curve===4)return base+phase*span;
    if(curve===2)return base+Math.trunc((Math.sin(phase*Math.PI/128)+1)*127.5)*span;
    if(curve===7){const a=noiseCurve[phase],b=noiseCurve[(phase+1)&255],v=a*256+(b-a)*(rawPhase&255);return base+Math.floor(v*span/256);}
    // Other runtime waveform tables are not yet reconstructed.
    return null;
  }
  function validAlignment(T,mat){
    if(!mat||mat.length!==16||!mat.every(Number.isFinite))return null;
    if([3,7,11,12,13,14].some(i=>Math.abs(mat[i])>.001)||Math.abs(mat[15]-1)>.001)return null;
    const a=new T.Matrix4().fromArray(mat);
    return Math.abs(Math.abs(a.determinant())-1)<.005?a:null;
  }
  const proceduralLevels=new WeakMap();
  function levelPlan(T,level){
    if(proceduralLevels.has(level))return proceduralLevels.get(level);
    const data=level.userData,nodes=[];
    level.traverse(o=>{if(o.userData.partIndex!==undefined)nodes[o.userData.partIndex]=o;});
    const parts=nodes.map((node,i)=>{
      const record=data.procedures[i],pivot=new T.Vector3().fromArray(node.userData.pivot);
      let supported=!!record&&record.bone===i&&(record.flags&1)!==0&&(record.flags&~0x3d)===0&&!node.userData.invalidAuthoredPivot;
      const align=record?.align|0,alignment=align>0?validAlignment(T,data.alignments?.[align]):null;
      if(align>0&&!alignment)supported=false;
      return {node,record,pivot,parent:node.userData.parentIndex,supported,alignment};
    });
    const plan={parts,reflection:new T.Matrix4().makeScale(-1,1,1),controls:data.controls||[]};
    proceduralLevels.set(level,plan);return plan;
  }
  function applyLevelProcedures(T,level,values={},seconds=0){
    const plan=levelPlan(T,level),{parts,reflection}=plan;
    const controls=plan.controls.map((name,i)=>(name?values[name]:undefined)??values[i]??0);
    const globals=[],affines=[],local=new T.Matrix4();
    let applied=0,unsupported=0;
    const solve=i=>{
      if(globals[i])return globals[i];
      const p=parts[i],parent=p.parent>=0?solve(p.parent):null,rec=p.record;
      const parentAffine=p.parent>=0?affines[p.parent]:null;
      const pos=p.pivot.clone();if(parentAffine)pos.applyMatrix4(parentAffine);
      let matrix=null;
      if(p.supported){
        const angle=rec.channels.map(c=>channelValue(c,controls,seconds));
        const scale=[1,1,1];
        if(rec.flags&16){const ch=rec.scaleChannels[0];if(ch.type)scale.fill(channelValue(ch,controls,seconds)/65536);}
        else if(rec.flags&32){for(let j=0;j<3;j++){const ch=rec.scaleChannels[j];if(ch.type){const v=channelValue(ch,controls,seconds);scale[j]=v===null?NaN:v/65536;}}}
        if(angle.every(a=>a!==null&&Number.isFinite(a))&&scale.every(v=>Number.isFinite(v)&&Math.abs(v)>1e-8)){
          const r=new T.Matrix4(),a=angle.map(v=>v*Math.PI*2/4194304);
          if(rec.flags&4){
            const rotations=[new T.Matrix4().makeRotationY(a[0]),new T.Matrix4().makeRotationX(a[1]),new T.Matrix4().makeRotationZ(a[2])];
            for(const j of (rec.flags&8?[0,1,2]:[2,1,0]))r.multiply(rotations[j]);
          }
          if(p.alignment&&(rec.flags&4))r.premultiply(p.alignment.clone().invert()).multiply(p.alignment);
          r.multiply(new T.Matrix4().makeScale(...scale));
          r.premultiply(reflection).multiply(reflection);
          matrix=r.setPosition(pos);applied++;
        }
      }
      if(!matrix&&rec?.flags===0){
        // Native unrotated record keeps its base rotation but follows the parent pivot.
        matrix=new T.Matrix4().makeTranslation(pos.x,pos.y,pos.z);
      }
      if(!matrix){
        if(rec?.flags&1)unsupported++;
        // Keep unsupported and non-procedural parts in their rest hierarchy.
        local.makeTranslation(p.pivot.x-(parts[p.parent]?.pivot.x||0),p.pivot.y-(parts[p.parent]?.pivot.y||0),p.pivot.z-(parts[p.parent]?.pivot.z||0));
        matrix=parent?parent.clone().multiply(local):local.clone();
      }
      globals[i]=matrix;
      affines[i]=matrix.clone().multiply(new T.Matrix4().makeTranslation(-p.pivot.x,-p.pivot.y,-p.pivot.z));
      p.node.matrixAutoUpdate=false;
      p.node.matrix.copy(parent?parent.clone().invert().multiply(matrix):matrix);
      p.node.matrix.decompose(p.node.position,p.node.quaternion,p.node.scale);
      p.node.matrixWorldNeedsUpdate=true;
      return matrix;
    };
    for(let i=0;i<parts.length;i++)solve(i);
    return {applied,unsupported};
  }
  function applyProcedures(T,root,values={},seconds=0){
    let applied=0,unsupported=0;
    root?.traverse(level=>{
      if(level.userData.nativeFormat!=="GPM"||!level.userData.procedures?.some(r=>r.flags&1))return;
      const result=applyLevelProcedures(T,level,values,seconds);
      applied+=result.applied;unsupported+=result.unsupported;
    });
    return {applied,unsupported};
  }
  function hasTimeProcedures(root){
    let timed=false;root?.traverse(level=>{for(const r of level.userData.procedures||[])if(r.flags&1)for(const c of [...r.channels,...r.scaleChannels])if(c.hi!==c.lo&&(c.type&0xf0)&&[2,4,7].includes(c.type&15)&&c.type!==0x71)timed=true;});return timed;
  }
  function proceduralControls(root){
    const names=new Set();
    root?.traverse(level=>{
      if(level.userData.nativeFormat!=="GPM")return;
      for(const r of level.userData.procedures||[])if((r.flags&1)&&!(r.flags&~0x3d))for(const c of [...(r.flags&4?r.channels:[]),...(r.flags&16?r.scaleChannels.slice(0,1):r.flags&32?r.scaleChannels:[])]){
        const name=level.userData.controls?.[c.index];
        if(c.type===0x71&&name)names.add(name);
      }
    });
    return [...names];
  }
  async function makeLevel(T,read,entry,model){
    const {group,meshes}=buildLevelGeometry(T,model);
    const mats=new Map();
    for(const {mat} of meshes)if(!mats.has(mat))mats.set(mat,mat<0?Promise.resolve(new T.MeshPhongMaterial({color:0x999999,side:T.DoubleSide})):makeMaterial(T,read,entry,model,model.materials[mat]));
    await Promise.all(meshes.map(async({mesh,mat})=>{mesh.material=await mats.get(mat);}));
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
    const files=new Set();
    root.traverse(object=>{
      if(!object.isMesh)return;
      for(const material of [object.material].flat()){
        for(const texture of [material.map,detailMaterials.get(material)]){
          if(texture?.userData.resourceFile)files.add(texture.userData.resourceFile);
        }
      }
    });
    root.userData.localLights=main.localLights;
    root.userData.interiorVolumes=main.interiorVolumes;
    root.userData.modelRadius=BHDNativeParser.readModelRadius(buffer);
    root.userData.modelDependencies=[...files];
    root.userData.source="3di";root.userData.nativeFile=entry.file;root.userData.nativeFormat=main.format;root.userData.userPoints=main.userPoints;root.userData.proceduralControls=proceduralControls(root);root.userData.proceduralTime=hasTimeProcedures(root);root.userData.proceduralResult=applyProcedures(T,root);return root;
  }
  // One authoritative set of material metadata/uniforms for both backends.
  function materialFeatures(material){
    const lit=litMaterials.get(material),filtered=filteredMaterials.has(material),detail=detailMaterials.get(material);
    return lit||filtered||detail?{tag:lit?.tag??null,slot:lit?.slot,filtered,detail:detail||null}:null;
  }
  function materialUniforms(T){return {...getLightingUniforms(T),bhdMipBias:mipBias};}
  return {entryFor,fallbackFor,load,buildLevelGeometry,applyProcedures,proceduralControls,channelValue,keyFor,environmentTexture:(T,read,name)=>{const file=textureFiles.get(String(name).toLowerCase());if(!file)throw Error("Missing sky texture "+name);return detailTexture(T,read,file);},cloneMaterial,copyDetail,setTextureQuality,textureQualityInfo,setEnvironmentLighting,materialFeatures,materialUniforms};
})();
