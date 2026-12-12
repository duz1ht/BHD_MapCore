const test=require('node:test');
const assert=require('node:assert/strict');
require('../resources/BHD/native/scene-lighting.js');
const {shadowGrid,solar,texture,rebuild,Adaptation}=globalThis.BHDSceneLighting;

test('terrain exposure agrees with a reference cast across the wrap seam',()=>{
  const terrain=new Uint16Array(1024*1024);
  for(const [x,h] of [[1,20],[51,140],[189,35],[512,255],[1019,208]])terrain[x]=h*256;
  const expected=new Uint16Array(1024);
  for(let start=0;start<1024;start++){
    let blocked=false;
    for(let step=0;step<256;step++){
      const x=(start+Math.floor(step*0xb333/65536))&1023;
      const h=(255-step)*256;
      if(terrain[x]>=h)blocked=true;
      if(blocked)expected[x]=Math.max(expected[x],h);
    }
  }
  const grid=shadowGrid(terrain);
  assert.deepEqual(grid.slice(0,1024),expected);
  assert.equal(solar(grid,512,0,-100),.5);
  assert.equal(solar(grid,512,0,300),1);
});

test('looking at the visible sun dims the scene, then brightness recovers',()=>{
  const s=new Adaptation();
  for(let i=0;i<40;i++)s.update(1,true,1,1/62);
  assert.equal(s.value,4);
  assert.ok(s.flash>.5);
  for(let i=0;i<160;i++)s.update(0,false,1,1/62);
  assert.equal(s.value,64);
  assert.equal(s.flash,0);
});

test('native room volumes and light switches retain the building part used by decorations',async()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const T=await import('three');
  require('../resources/BHD/native/native-parser.js');
  const file=fs.readFileSync(path.join(__dirname,'../resources/BHD/3d_items/3di/rdiobld1.3di'));
  const model=globalThis.BHDNativeParser.parse(file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength));
  assert.equal(model.interiorVolumes.length,9);
  assert.equal(model.localLights.length,10);
  assert.deepEqual(model.localLights.slice(0,2).map(lamp=>lamp.part),[1,1]);
  assert.deepEqual(model.localLights[1].color,Array(3).fill(194*1.5/256));

  const buildingPosition=new T.Vector3(-33391544,42075184,2921507).divideScalar(65536);
  const buildingMatrix=new T.Matrix4().setPosition(buildingPosition);
  const position=new T.Vector3(-32857284,41464352,2293760).divideScalar(65536);
  const decor=(position,slot)=>({template:{userData:{}},position,slot,scale:1,canEnter:true});
  const building={
    template:{userData:{interiorVolumes:model.interiorVolumes,localLights:[
      {position:position.clone().sub(buildingPosition).toArray(),part:1,radius:2,color:[1,0,0]},
      {position:position.clone().sub(buildingPosition).toArray(),part:2,radius:2,color:[0,1,0]}
    ]}},
    collisionMatrix:buildingMatrix,matrix:buildingMatrix,building:true,scale:1,order:0,position:buildingPosition,slot:0
  };
  const trash=decor(position,1);
  const exterior=decor(position.clone().add(new T.Vector3(0,-12,0)),2);
  rebuild(T,[building,trash,exterior],()=>1);
  assert.deepEqual(trash.interiorAttachment,{building,part:1});
  assert.equal(exterior.interiorAttachment,null);
  const data=texture(T).image.data;
  assert.deepEqual(Array.from(data.slice(36,39)),[0,1,1]);
  assert.deepEqual(Array.from(data.slice(44,47)),[1,0,0]);
  assert.deepEqual(Array.from(data.slice(72,75)),[1,0,0]);
});
