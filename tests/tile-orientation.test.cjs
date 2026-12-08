const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
require('../resources/BHD/native/terrain-rendering.js');
const T=globalThis.BHDTerrainRendering;
// Native FUN_0053ce80 assigns the following atlas corners in TL, TR, BL, BR order.
const corners=[[0,1],[1,1],[0,0],[1,0]],expected=['0123','1032','2301','3210','1302','0213','3120','2031'];
const index=uv=>corners.findIndex(c=>c[0]===uv[0]&&c[1]===uv[1]);
test('native TIL UV corners for all eight flags',()=>{for(let f=0;f<8;f++)assert.equal(corners.map(([u,v])=>index(T.tileOrientation(u,v,f))).join(''),expected[f]);});
test('MED and legacy flags resolve to actual saved TIL orientation',()=>{for(let f=0;f<256;f++){assert.equal(T.fileFlags({flags:T.swapFileRotation(f)}),f);assert.equal(T.fileFlags({flags:f,legacyFileFlags:f}),f);}});
test('painted raster follows native orientation for all flags',()=>{const pixels=new Uint8Array(64*64*4);for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*64+x)*4;pixels[i]=(x>=32?1:0)+(y>=32?2:0);pixels[i+3]=255;}for(let f=0;f<8;f++){const out=T.rasterTiles([{record:{tileIndex:0,flags:T.swapFileRotation(f)},footprint:{left:0,top:1,size:1}}],{w:64,h:64,pixels},0,1,1,1,2);assert.equal([out[0],out[4],out[8],out[12]].join(''),expected[f]);}});
test('all shipped TIL records preserve native orientation',()=>{const dir=path.join(__dirname,'../resources/BHD/map_examples');let count=0;for(const name of fs.readdirSync(dir).filter(n=>/\.til$/i.test(n))){const b=fs.readFileSync(path.join(dir,name));for(let i=16;i<b.length;i+=12){const f=b[i+9];assert.equal(T.fileFlags({flags:T.swapFileRotation(f)}),f);count++;}}assert.ok(count>80000);});
