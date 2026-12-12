// Static terrain pipeline adapted from BHD_Replay terrain.js/native-lighting.js.
globalThis.BHDTerrainRendering=(()=>{
  // DFBHD FUN_0053ce80: native TIL orientation, using bottom-origin UVs.
  function tileOrientation(u,v,flags){
    if(flags&4){const a=u;u=v;v=1-a;}
    if(flags&1)u=1-u;if(flags&2)v=1-v;return [u,v];
  }
  // MED mission flags exchange native orientations 4 and 7.
  function swapFileRotation(flags){
    const o=flags&7;return (flags&~7)|(o===4?7:o===7?4:o);
  }
  function fileFlags(record){
    return record.legacyFileFlags!==undefined?record.flags:swapFileRotation(record.flags);
  }
  // Rasterize straight RGBA in encoded space, accumulate premultiplied coverage.
  function rasterTiles(entries,img,left,top,width,height,res){
    const out=new Uint8Array(res*res*4),density=res/width,dy=res/height,cols=Math.floor(img.w/64),src=img.pixels;
    for(const {record:r,footprint:p} of entries){
      const xStart=(p.left-left)*density,yStart=(top-p.top)*dy,span=p.size*density,spanY=p.size*dy;
      const ox=r.tileIndex%cols*64,oy=Math.floor(r.tileIndex/cols)*64;
      const x0=Math.max(0,Math.ceil(xStart-.5)),x1=Math.min(res,Math.ceil(xStart+span-.5));
      const y0=Math.max(0,Math.ceil(yStart-.5)),y1=Math.min(res,Math.ceil(yStart+spanY-.5));
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        const [u,v]=tileOrientation((x+.5-xStart)/span,1-(y+.5-yStart)/spanY,fileFlags(r)&7);
        const sx=Math.max(0,Math.min(63,u*64-.5)),sy=Math.max(0,Math.min(63,(1-v)*64-.5));
        const a=Math.floor(sx),b=Math.floor(sy),c=Math.min(63,a+1),d=Math.min(63,b+1),fx=sx-a,fy=sy-b;
        const p00=((oy+b)*img.w+ox+a)*4,p10=((oy+b)*img.w+ox+c)*4,p01=((oy+d)*img.w+ox+a)*4,p11=((oy+d)*img.w+ox+c)*4;
        const sample=k=>((src[p00+k]*(1-fx)+src[p10+k]*fx)*(1-fy)+(src[p01+k]*(1-fx)+src[p11+k]*fx)*fy);
        const alpha=sample(3)/255;if(alpha<=0)continue;
        const k=(y*res+x)*4,inv=1-alpha;
        for(let ch=0;ch<3;ch++)out[k+ch]=Math.round(sample(ch)*alpha+out[k+ch]*inv);
        out[k+3]=Math.round(alpha*255+out[k+3]*inv);
      }
    }
    return out;
  }
  function light(env,brightness=1){
    const l=env?.objectLighting;
    return ['r','g','b'].map(k=>l?Math.min(1,brightness*(l.sky[k]+.707*l.sun[k])/255):.5);
  }
  function detailInfo(text){
    const get=key=>String(text).split(/\r?\n/).map(s=>s.split(';')[0]).join('\n').match(new RegExp('^\\s*'+key+'\\s+"?([^\\s"]+)','im'))?.[1];
    const density=Number(get('polytrn_detaildensity')||128);
    return {name:get('polytrn_detailmap')||'',scale:Number.isFinite(density)&&density>0?density/512:0};
  }
  async function loadDetail(T,read,info,log=()=>{}){
    if(!info.name||!info.scale)return null;
    try{return await BHDNativeLoader.environmentTexture(T,read,info.name);}
    catch(err){log('Terrain detail unavailable: '+info.name+' ('+err.message+')');return null;}
  }
  function configure(backend,material,binding){
    const T=backend.THREE;
    const u={bounds:{value:new T.Vector4(0,0,512,512)},overlay:{value:null},enabled:{value:0},light:{value:new T.Vector3(.5,.5,.5)},tint:{value:new T.Vector3(1,1,1)},native:{value:0},detail:{value:null},detailEnabled:{value:0},detailScale:{value:0}};
    const pixel=rgba=>{const t=new T.DataTexture(new Uint8Array(rgba),1,1);t.colorSpace=T.NoColorSpace;t.needsUpdate=true;return t;};
    const empty=pixel([0,0,0,0]),neutral=pixel([128,128,128,255]);
    u.overlay.value=empty;u.detail.value=neutral;
    material.toneMapped=false;
    material.userData.bhdTerrain={u,empty,neutral};
    material.addEventListener('dispose',()=>{empty.dispose();neutral.dispose();});
    if(backend.kind==='webgpu'){
      const N=backend.TSL;
      const n=Object.fromEntries(Object.entries(u).filter(([key])=>!['overlay','detail'].includes(key)).map(([k,v])=>[k,N.uniform(v.value).onRenderUpdate(()=>v.value)]));
      const xy=N.positionWorld.xy.sub(n.bounds.xy).div(n.bounds.zw);
      const tile=N.texture(empty,N.vec2(xy.x,N.float(1).sub(xy.y))),detail=N.texture(neutral,N.uv().mul(n.detailScale));
      const inside=xy.x.greaterThanEqual(0).and(xy.x.lessThanEqual(1)).and(xy.y.greaterThanEqual(0)).and(xy.y.lessThanEqual(1));
      const weight=n.enabled.mul(inside.select(1,0)),base=N.materialColor;
      const rgb=tile.rgb.mul(weight).add(base.rgb.mul(N.float(1).sub(tile.a.mul(weight))));
      const stage0=rgb.mul(n.tint).mul(n.light).mul(2).clamp(0,1);
      const stage1=n.detailEnabled.greaterThan(.5).select(stage0.mul(detail.rgb).mul(2).clamp(0,1),stage0);
      const result=n.native.greaterThan(.5).select(stage1.mul(base.a).mul(2).clamp(0,1),rgb);
      material.colorNode=N.vec4(N.sRGBTransferEOTF(result),1);
      material.userData.bhdTerrain.nodes={tile,detail};
    }else{
      material.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,{bhdBounds:u.bounds,bhdOverlay:u.overlay,bhdOverlayEnabled:u.enabled,bhdTerrainLight:u.light,bhdTerrainTint:u.tint,bhdTerrainNative:u.native,bhdDetail:u.detail,bhdDetailEnabled:u.detailEnabled,bhdDetailScale:u.detailScale});
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 vBhdWorld,vBhdDetail;uniform float bhdDetailScale;').replace('#include <begin_vertex>','#include <begin_vertex>\nvBhdWorld=(modelMatrix*vec4(transformed,1.)).xy;vBhdDetail=uv*bhdDetailScale;');
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform vec4 bhdBounds;uniform sampler2D bhdOverlay,bhdDetail;uniform float bhdOverlayEnabled,bhdTerrainNative,bhdDetailEnabled;uniform vec3 bhdTerrainLight,bhdTerrainTint;varying vec2 vBhdWorld,vBhdDetail;').replace('#include <map_fragment>',[
          '#include <map_fragment>',
          'vec2 tileUv=(vBhdWorld-bhdBounds.xy)/bhdBounds.zw;',
          'if(bhdOverlayEnabled>.5&&all(greaterThanEqual(tileUv,vec2(0.)))&&all(lessThanEqual(tileUv,vec2(1.)))){',
          'vec4 tile=texture2D(bhdOverlay,vec2(tileUv.x,1.-tileUv.y));',
          'diffuseColor.rgb=tile.rgb+diffuseColor.rgb*(1.-tile.a);}',
          'if(bhdTerrainNative>.5){',
          'diffuseColor.rgb=clamp(diffuseColor.rgb*bhdTerrainTint*bhdTerrainLight*2.,0.,1.);',
          'if(bhdDetailEnabled>.5)diffuseColor.rgb=clamp(diffuseColor.rgb*texture2D(bhdDetail,vBhdDetail).rgb*2.,0.,1.);',
          'diffuseColor.rgb=clamp(diffuseColor.rgb*diffuseColor.a*2.,0.,1.);}',
          'diffuseColor.a=1.;'
        ].join('\n')).replace('#include <colorspace_fragment>','');
      };
      material.customProgramCacheKey=()=>'bhd-terrain-native-v1';
    }
    updateOverlay(material,binding);
    return material;
  }
  function updateOverlay(material,binding){
    const b=material?.userData.bhdTerrain;if(!b)return;
    const {u}=b;u.bounds.value.set(binding.left,binding.bottom,binding.width,binding.height);
    u.enabled.value=binding.enabled?1:0;u.overlay.value=binding.texture||b.empty;
    if(b.nodes)b.nodes.tile.value=u.overlay.value;
  }
  function updateLighting(material,env,active,detail,scale,brightness=1){
    const b=material?.userData.bhdTerrain;if(!b)return;
    const {u}=b;u.light.value.set(...light(env,brightness));
    const tint=env?.terrain;
    u.tint.value.set((tint?.r??255)/255,(tint?.g??255)/255,(tint?.b??255)/255);u.native.value=active?1:0;u.detail.value=detail||b.neutral;u.detailEnabled.value=detail&&scale>0?1:0;u.detailScale.value=1024*(scale||0);
    if(b.nodes)b.nodes.detail.value=u.detail.value;
  }
  return {tileOrientation,swapFileRotation,fileFlags,rasterTiles,light,detailInfo,loadDetail,configure,updateOverlay,updateLighting};
})();
