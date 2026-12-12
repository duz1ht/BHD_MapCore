globalThis.BHDNativeParser = (() => {
// Adapted from local 3di_viewer/viewer.html. Native Z-up basis.
const toViewer=(x,y,z)=>[-y,x,z];
  class Reader{constructor(buf){this.v=new DataView(buf);this.n=buf.byteLength}need(p,n,msg='arquivo truncado'){if(p<0||p+n>this.n)throw Error(msg)}u8(p){this.need(p,1);return this.v.getUint8(p)}u16(p){this.need(p,2);return this.v.getUint16(p,true)}i16(p){this.need(p,2);return this.v.getInt16(p,true)}u32(p){this.need(p,4);return this.v.getUint32(p,true)}i32(p){this.need(p,4);return this.v.getInt32(p,true)}f32(p){this.need(p,4);return this.v.getFloat32(p,true)}str(p,n){this.need(p,n);let s='';for(let i=0;i<n;i++){const c=this.u8(p+i);if(!c)break;if(c>=32&&c<127)s+=String.fromCharCode(c)}return s.trim()}}
  function readUserPoints(r,start,count,stride=48,nameLength=16){
    if(stride!==48)throw Error(`Tamanho de registro de user point não suportado: ${stride}`);
    r.need(start,count*stride,'Registros USRP truncados');
    return Array.from({length:count},(_,index)=>{
      const p=start+index*stride,x=r.i32(p),y=r.i32(p+4),z=r.i32(p+8),rx=r.i32(p+12),ry=r.i32(p+16),rz=r.i32(p+20);
      return{name:r.str(p+0x20,nameLength)||`usrp_${index}`,position:toViewer(x/65536,y/65536,z/65536),direction:toViewer(rx/65536,ry/65536,rz/65536),subobjectIndex:r.i32(p+24),type:r.i32(p+28),index,boneIndex:index+1};
    });
  }
  // FUN_00514d70 lays out the CDTA arrays and assigns each volume to
  // a collision part. FUN_00474f00 uses only volumes with type 8.
  function readInteriorVolumes(r,header,size){
    const vertices=r.u32(header+0x30),normals=r.u32(header+0x38);
    const faces=r.u32(header+0x40),parts=r.u32(header+0x48);
    const colors=r.u32(header+0x50),planeCount=r.u32(header+0x58),volumeCount=r.u32(header+0x60);
    if(!volumeCount)return [];
    const partStart=header+136+vertices*8+normals*8+faces*44;
    const planeStart=partStart+parts*128+colors*12;
    const volumeStart=planeStart+planeCount*16;
    if(volumeStart+volumeCount*96>header+136+size)return [];

    const interiors=[];
    let volume=0,plane=0;
    for(let part=0;part<parts;part++){
      const count=r.u32(partStart+part*128+0x1c);
      if(volume+count>volumeCount)return [];
      for(let end=volume+count;volume<end;volume++){
        const offset=volumeStart+volume*96;
        const count=r.u32(offset+0x48);
        if(plane+count>planeCount)return [];
        if(r.u32(offset)===8){
          // CDTA is already Z-up. At heading zero, world XY is (-CDTA Y, CDTA X).
          const bounds=[-r.i32(offset+0x3c),r.i32(offset+0x30),r.i32(offset+0x40),
                        -r.i32(offset+0x38),r.i32(offset+0x34),r.i32(offset+0x44)];
          const planes=Array.from({length:count},(_,i)=>{
            const p=planeStart+(plane+i)*16;
            return [-r.i32(p+4),r.i32(p),r.i32(p+8),r.i32(p+12)];
          });
          interiors.push({part,bounds,planes});
        }
        plane+=count;
      }
    }
    return interiors;
  }
  function readModelRadius(buffer){
    if(!buffer||buffer.byteLength<0x64)return null;
    const r=new Reader(buffer);
    if(!['GPM','GPS','GPP'].includes(r.str(0,3))||r.u8(3)!==2)return null;
    const radius=r.i32(0x60);
    return radius>0?radius/65536:null;
  }
  function parse(buffer,lodIndex=0){
    const r=new Reader(buffer);r.need(0,236,'Arquivo pequeno demais para um modelo de Black Hawk Down');
    const magic=r.str(0,3),subtype=String.fromCharCode(r.u8(2));
    if(!['GPM','GPS','GPP'].includes(magic))throw Error(`Formato não suportado (${magic||'sem assinatura'}). Este visualizador aceita apenas modelos GPM/GPS/GPP de Black Hawk Down.`);
    if(r.u8(3)!==2)throw Error(`Versão GPM ${r.u8(3)} não suportada`);
    const skinned=subtype==='S'||subtype==='P',version=`${r.u8(3)}.${r.u8(4)}.${r.u8(5)}`;
    const model={buffer,format:magic,version,name:r.str(8,16)||'model',lodCount:r.u32(0x1c),textures:[],vertices:[],normals:[],triangles:[],materials:[],userPoints:[]};
    if(model.lodCount<1||model.lodCount>4)throw Error(`Quantidade de LODs inválida: ${model.lodCount}`);
    let pos=236,userPointCount=r.u32(0xb0);model.userPoints=readUserPoints(r,pos,userPointCount);pos+=userPointCount*48;
    r.need(pos,4);const texCount=r.u32(pos);pos+=4;if(texCount>10000)throw Error('Quantidade de texturas inválida');
    for(let i=0;i<texCount;i++,pos+=60){r.need(pos,60,`Entrada de textura ${i} truncada`);model.textures.push({name:r.str(pos,36),id:r.i16(pos+0x24),flags:r.u16(pos+0x26)})}
    r.need(pos,136,'Cabeçalho CDTA truncado');const cdtaSize=r.u32(pos+4);r.need(pos+136,cdtaSize,'Dados CDTA truncados');
    model.interiorVolumes=lodIndex===0?readInteriorVolumes(r,pos,cdtaSize):[];
    pos+=136+cdtaSize;
    const vertCount=r.u32(0x88),stride=subtype==='M'?44:subtype==='S'?48:60,uvOff=subtype==='P'?44:subtype==='S'?32:28;
    r.need(pos,vertCount*stride,'Dados de vértices truncados');
    for(let i=0;i<vertCount;i++){const p=pos+i*stride,[x,y,z]=toViewer(r.f32(p),r.f32(p+4),r.f32(p+8)),normal=toViewer(r.f32(p+12),r.f32(p+16),r.f32(p+20));model.vertices.push({x,y,z,u:r.f32(p+uvOff),v:1-r.f32(p+uvOff+4),u2:r.f32(p+uvOff+8),v2:1-r.f32(p+uvOff+12)});model.normals.push(normal)}pos+=vertCount*stride;
    const chosen=Math.min(Math.max(0,lodIndex),model.lodCount-1);for(let i=0;i<chosen;i++){r.need(pos,136,'LOD ausente');pos+=136+r.u32(pos)}
    r.need(pos,136,'Cabeçalho RDTA truncado');const rdta=pos+136,rdtaSize=r.u32(pos),matCount=r.u32(pos+8),meshCount=r.u32(pos+16),btCount=r.u32(pos+24);r.need(rdta,rdtaSize,'Dados RDTA truncados');
    let q=rdta+btCount*12,submeshGroups=[];r.need(q,meshCount*72,'Meshes RDTA truncados');
    model.bones=Array.from({length:meshCount},(_,i)=>{const a=q+i*72;return {parent:i===0?-1:r.u32(a+12),pivot:[r.f32(a+28),r.f32(a+32),r.f32(a+36)]};});
    if(skinned){q+=meshCount*72;r.need(q,28);const count=r.u32(q+4);submeshGroups=Array(count).fill(0);q+=28}else{for(let group=0;group<meshCount;group++){const count=r.u32(q+group*72+4);for(let i=0;i<count;i++)submeshGroups.push(group)}q+=meshCount*72}
    const stripGroups=[];for(const group of submeshGroups){r.need(q,32,'Submesh RDTA truncada');const count=r.u32(q+4)+r.u32(q+12);for(let i=0;i<count;i++)stripGroups.push(group);q+=32}
    const stripHdr=skinned?48:40;for(const group of stripGroups){r.need(q,stripHdr,'Strip RDTA truncada');const mat=r.u32(q),count=r.u16(q+8),flag=r.u32(q+12),start=r.u32(q+16),indices=q+stripHdr;r.need(indices,count*2,'Índices RDTA truncados');const list=skinned||flag===0,step=list?3:1;for(let i=0;i+2<count;i+=step){let a=start+r.u16(indices+i*2),b=start+r.u16(indices+(i+1)*2),c=start+r.u16(indices+(i+2)*2);if(a===b||b===c||a===c)continue;if(!list&&(i&1))[b,c]=[c,b];model.triangles.push({vi:[a,b,c],ni:[a,b,c],mat,group,u:[model.vertices[a]?.u*65536||0,model.vertices[b]?.u*65536||0,model.vertices[c]?.u*65536||0],vv:[(1-(model.vertices[a]?.v||0))*65536,(1-(model.vertices[b]?.v||0))*65536,(1-(model.vertices[c]?.v||0))*65536]})}q+=stripHdr+count*2}
    for(let i=0;i<matCount;i++,q+=152){r.need(q,152,`Material ${i} truncado`);const refs=[0,1,2,3].map(x=>{const n=r.u8(q+0x28+x);return n>127?n-256:n}),tag0=r.u8(q+0x38),tag1=r.u8(q+0x39),flags=r.u32(q+0x10),alphaCutoff=r.u8(q+0x3b),blendMode=r.u8(q+0x3c);let texId=tag0===1||tag0===2?refs[0]:tag1===2?refs[3]:-1;model.materials.push({name:r.str(q,36)||`mat_${i}`,flags,alphaCutoff,blendMode,hasSecondary:!!r.u8(q+0x3d),effect:r.u8(q+0x32),specular:r.u8(q+0x30),colorMode:r.u8(q+0x60),constantColor:r.u32(q+0x64)&0xffffff,alphaCurve:{type:r.u8(q+0x6c),phase:r.u8(q+0x6d),rate:r.u16(q+0x6e),lo:r.i16(q+0x70),hi:r.i16(q+0x72)},variantCount:r.u8(q+0x16),variantSelector:r.u8(q+0x17),materialRefs:refs,textureTags:[tag0,tag1],rgb:[204,204,204],tex:model.textures.findIndex(t=>t.id===texId),su:r.f32(q+0x48),sv:r.f32(q+0x4c)})}
    // FUN_00516e70 / FUN_005164b0: a base record with byte +3d set
    // owns the immediately following 0x98-byte texture layer.
    for(let i=0;i<model.materials.length;i++){
      const m=model.materials[i];if(!m.hasSecondary)continue;
      const layer=model.materials[i+1];if(!layer)continue;
      m.secondary={index:i+1,tex:layer.tex,su:layer.su,sv:layer.sv,blendMode:layer.blendMode,effect:layer.effect};
      layer.secondaryOf=i;i++;
    }
    // GPM procedural records follow the materials in RDTA (0x5c per
    // subobject). Local channel indices are remapped by the game loader.
    model.procedures=[];
    // FUN_00510e10: after the last RDTA, 0x2c control records then
    // 0x40 alignment matrices. Header offsets on disk are 0xbc and 0xc4.
    let tail=pos;
    for(let i=chosen;i<model.lodCount;i++){r.need(tail,136);tail+=136+r.u32(tail);}
    const controlCount=r.u32(0xbc),matrixCount=r.u32(0xc4);
    model.controls=[];model.alignments=[];
    if(!skinned&&controlCount<=256&&matrixCount<=1024&&tail+controlCount*44+matrixCount*64<=r.n){
      model.controls=Array.from({length:controlCount},(_,i)=>r.str(tail+i*44,16));
      const start=tail+controlCount*44;
      model.alignments=Array.from({length:matrixCount},(_,i)=>Array.from({length:16},(_,j)=>r.f32(start+i*64+j*4)));
    }
    // FUN_00510e10: optional GP light block after controls and matrices.
    // Keep authored color curves separate from the base position and range.
    model.localLights=[];
    const header=tail+controlCount*44+matrixCount*64;
    if((r.u32(0x18)&1)&&header+68<=r.n&&r.u32(header)>=0x100){
      const size=r.u32(header+4),count=r.u32(header+44);
      if(size>=60+count*48&&header+8+size<=r.n){
        for(let i=0;i<Math.min(count,16);i++){
          const p=header+68+i*48,style=r.u8(p),radius=r.f32(p+28);
          const x=r.f32(p+12),y=r.f32(p+16),z=r.f32(p+20);
          if(![x,y,z,radius].every(Number.isFinite)||radius<=0||radius>2048)continue;
          let rgb=r.u32(p+4);
          if(style===0x71||style===0x72){
            // FUN_0050c7f0 / FUN_0050c9b0 initialize LIGHTSWITCH0-3 to
            // 0x10000. FUN_004fc170 then uses the authored high RGB.
            const control=model.controls[r.u8(p+1)]?.toUpperCase();
            if(!/^LIGHTSWITCH[0-3]$/.test(control||""))continue;
            rgb=r.u32(p+8);
          }
          const color=[16,8,0].map(shift=>((rgb>>>shift)&255)*1.5/256);
          model.localLights.push({position:[-x,y,z],radius,color,style,part:r.u8(p+0x20)});
        }
      }
    }
    if(!skinned&&rdta+rdtaSize-q===meshCount*92){
      for(let i=0;i<meshCount;i++){
        const a=q+i*92;
        const channel=o=>({type:r.u8(a+o),index:r.u8(a+o+1),rate:r.u16(a+o+2),lo:r.i16(a+o+4),hi:r.i16(a+o+6)});
        model.procedures.push({flags:r.u32(a),parent:r.u8(a+4),bone:r.u8(a+5),align:r.u32(a+8),channels:[12,20,28].map(channel),scaleChannels:[36,44,52].map(channel)});
      }
    }
    model.lod=chosen;model.counts={verts:vertCount,faces:model.triangles.length,meshes:meshCount,mats:matCount};return model
  }
  function decodeTga(buffer){
    const r=new Reader(buffer),type=r.u8(2),w=r.u16(12),h=r.u16(14),bpp=r.u8(16),desc=r.u8(17),top=!!(desc&32),right=!!(desc&16);
    const indexed=type===1||type===9,gray=type===3||type===11,rle=type>=9;
    if(![1,2,3,9,10,11].includes(type)||!w||!h||w*h>16777216)throw Error('TGA não suportado');
    let p=18+r.u8(0);const palette=new Map();
    function color(bits,alphaBits){
      if(bits===15||bits===16){const v=r.u16(p);p+=2;return [((v>>10)&31)*255/31,((v>>5)&31)*255/31,(v&31)*255/31,bits===16&&alphaBits?(v&0x8000?255:0):255];}
      if(bits===24||bits===32){const b=r.u8(p++),g=r.u8(p++),red=r.u8(p++),a=bits===32?r.u8(p++):255;return [red,g,b,a];}
      throw Error('TGA cor não suportada');
    }
    if(r.u8(1)===1){
      const first=r.u16(3),count=r.u16(5),bits=r.u8(7);
      for(let j=0;j<count;j++)palette.set(first+j,color(bits,desc&15));
    }
    if(indexed&&![8,16].includes(bpp)||gray&&![8,16].includes(bpp))throw Error('TGA pixel não suportado');
    const pixel=()=>{
      if(indexed){const idx=bpp===8?r.u8(p++):r.u16(p);if(bpp===16)p+=2;const c=palette.get(idx);if(!c)throw Error('TGA índice inválido');return c;}
      if(gray){const v=r.u8(p++);return [v,v,v,bpp===16?r.u8(p++):255];}
      return color(bpp,desc&15);
    };
    const out=new Uint8Array(w*h*4);let i=0;
    const put=c=>{const x=i%w,y=(i/w)|0;out.set(c,((top?y:h-1-y)*w+(right?w-1-x:x))*4);i++;};
    while(i<w*h){if(!rle)put(pixel());else{const head=r.u8(p++),count=(head&127)+1;if(head&128){const c=pixel();for(let n=0;n<count&&i<w*h;n++)put(c);}else for(let n=0;n<count&&i<w*h;n++)put(pixel());}}
    return {width:w,height:h,rgba:out};
  }
  function decodePcx(buffer){
    const r=new Reader(buffer);r.need(0,128,"Truncated PCX header");
    if(r.u8(0)!==10||r.u8(2)!==1||r.u8(3)!==8)throw Error("Unsupported PCX");
    const w=r.u16(8)-r.u16(4)+1,h=r.u16(10)-r.u16(6)+1,planes=r.u8(65),line=r.u16(66);
    if(w<=0||h<=0||line<w||![1,3].includes(planes)||w*h>16777216||line*h*planes>67108864)throw Error("Invalid PCX dimensions");
    const end=planes===1?r.n-769:r.n;
    if(end<128||(planes===1&&r.u8(end)!==12))throw Error("Invalid PCX palette");
    const raw=new Uint8Array(line*h*planes);let p=128,i=0;
    while(i<raw.length&&p<end){
      let v=r.u8(p++),count=1;
      if((v&0xc0)===0xc0){count=v&63;if(!count||p>=end)throw Error("Invalid PCX RLE");v=r.u8(p++);}
      if(i+count>raw.length)throw Error("PCX RLE overflow");
      raw.fill(v,i,i+count);i+=count;
    }
    if(i!==raw.length)throw Error("Truncated PCX pixels");
    const pal=planes===1?new Uint8Array(buffer,r.n-768,768):null,out=new Uint8Array(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const src=y*line*planes+x,dst=(y*w+x)*4;
      if(pal){const n=raw[src];out[dst]=pal[n*3];out[dst+1]=pal[n*3+1];out[dst+2]=pal[n*3+2];out[dst+3]=n?255:0;}
      else{out[dst]=raw[src];out[dst+1]=raw[src+line];out[dst+2]=raw[src+line*2];out[dst+3]=255;}
    }
    return {width:w,height:h,rgba:out};
  }
  function decodeDds(buffer){const r=new Reader(buffer);if(r.str(0,4)!=='DDS')throw Error('DDS inválido');const h=r.u32(12),w=r.u32(16),four=r.str(84,4),out=new Uint8Array(w*h*4),block=four==='DXT1'?8:16;if(!['DXT1','DXT3','DXT5'].includes(four))throw Error(`DDS ${four||'sem compressão'} não suportado`);const rgb=c=>{const rr=((c>>11)&31)*255/31,g=((c>>5)&63)*255/63,b=(c&31)*255/31;return[rr,g,b]},put=(x,y,c,a)=>{if(x>=w||y>=h)return;const o=(y*w+x)*4;out[o]=c[0];out[o+1]=c[1];out[o+2]=c[2];out[o+3]=a};let p=128;for(let by=0;by<h;by+=4)for(let bx=0;bx<w;bx+=4,p+=block){r.need(p,block,'DDS truncado');let alpha=Array(16).fill(255),cp=p;if(four==='DXT3'){for(let n=0;n<16;n++){const v=r.u8(p+(n>>1)*1);alpha[n]=((n&1)?v>>4:v&15)*17}cp+=8}else if(four==='DXT5'){const a0=r.u8(p),a1=r.u8(p+1),at=[a0,a1],bits=0n|BigInt(r.u8(p+2))|(BigInt(r.u8(p+3))<<8n)|(BigInt(r.u8(p+4))<<16n)|(BigInt(r.u8(p+5))<<24n)|(BigInt(r.u8(p+6))<<32n)|(BigInt(r.u8(p+7))<<40n);if(a0>a1)for(let n=1;n<=6;n++)at.push(((7-n)*a0+n*a1)/7);else{for(let n=1;n<=4;n++)at.push(((5-n)*a0+n*a1)/5);at.push(0,255)}for(let n=0;n<16;n++)alpha[n]=at[Number((bits>>BigInt(n*3))&7n)];cp+=8}const c0=r.u16(cp),c1=r.u16(cp+2),colors=[rgb(c0),rgb(c1)];if(c0>c1||four!=='DXT1'){colors.push(colors[0].map((v,i)=>(2*v+colors[1][i])/3));colors.push(colors[0].map((v,i)=>(v+2*colors[1][i])/3))}else{colors.push(colors[0].map((v,i)=>(v+colors[1][i])/2));colors.push([0,0,0])}const bits=r.u32(cp+4);for(let n=0;n<16;n++){const ci=(bits>>(n*2))&3;put(bx+n%4,by+(n>>2),colors[ci],four==='DXT1'&&c0<=c1&&ci===3?0:alpha[n])}}return{width:w,height:h,rgba:out}}
return {parse,readModelRadius,decodeTga,decodePcx,decodeDds};

})();
