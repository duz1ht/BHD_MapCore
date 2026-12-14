const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const context={TextDecoder,rawToWorld:v=>v/65536,worldToRaw:v=>v*65536,getItemTerrainRawZ:()=>0,getRenderWaterHeightRaw:()=>({raw:null})};
const section=src.slice(src.indexOf('  const VEHICLE_SIMULATION_STEP'),src.indexOf('  function updateEventSimulationStatus'));
vm.runInNewContext(section,context);
vm.runInNewContext(src.slice(src.indexOf('  const BMS_ENTITY_LIMITS'),src.indexOf('  function bmsWeaponAvailability')),context);
const {advancePreviewHelicopterAltitude:altitude,advancePreviewVehicle:advance,readVehiclePreviewProfile:profile}=context;
const step=1/62;
function fixture(point,{speed=20,climbRate=6,z=5,guarded=false,helicopter=true,useWaypointZ=true}={}){
  const vehicle={id:1,pose:{x:0,y:0,z,heading:0,pitch:0,roll:0},navigation:{turnRate:30,turnDivisor:8,climbRate,maintainSpeed:false,aircraft:true,vx:0,vy:0,vz:0,accumulator:0},speed,useWaypointZ,routeId:1,pointIndex:0,guarded,arrived:false,visited:new Set()};
  if(helicopter)vehicle.helicopter={landing:null,parked:false};
  return {vehicle,simulation:{routes:new Map([[1,{points:[{radius:1,number:0,advanceEvent:-1,...point}],noLoop:true}]]),moved:new Set(),events:new Map()}};
}
test('retail altitude response, AIP limit, damping and target settling',()=>{
  for(const climbRate of [2,5,6]){
    const {vehicle:v}=fixture({x:0,y:0,z:35},{climbRate});
    let previous=v.pose.z;
    altitude(v,35,step);
    assert.equal(v.navigation.vz,climbRate);
    for(let i=0;i<3000;i++){
      previous=v.pose.z;altitude(v,35,step);
      assert.ok(v.pose.z>=previous-1e-9&&v.pose.z<=35&&Math.abs(v.navigation.vz)<=climbRate);
    }
    assert.equal(v.pose.z,35);assert.equal(v.navigation.vz,0);
    for(let i=0;i<3000;i++)altitude(v,5,step);
    assert.equal(v.pose.z,5);assert.equal(v.navigation.vz,0);
  }
});
test('vertical takeoff without horizontal travel, including zero patrol speed',()=>{
  for(const speed of [0,20]){
    const {vehicle:v,simulation:s}=fixture({x:0,y:0,z:35},{speed});
    for(let i=0;i<20;i++)advance(s,v,.05);
    assert.equal(v.pose.x,0);assert.equal(v.pose.y,0);
    assert.ok(v.pose.z>10&&v.pose.z<=11.01);
    for(let i=0;i<300;i++)advance(s,v,.05);
    assert.ok(v.visited.has('1:0'));assert.equal(v.pointIndex,-1);
  }
});
test('distant waypoint altitude is reached independently of horizontal progress',()=>{
  const {vehicle:v,simulation:s}=fixture({x:0,y:500,z:35});
  for(let i=0;i<140;i++)advance(s,v,.05);
  assert.ok(v.pose.y>0&&v.pose.y<250);
  assert.ok(Math.abs(v.pose.z-35)<.001);
  assert.equal(v.navigation.vz,0);
  assert.equal(v.arrived,false);
});
test('guarded helicopters remain stationary; inactive routes reset vertical velocity',()=>{
  const {vehicle:v,simulation:s}=fixture({x:0,y:0,z:35},{guarded:true});
  for(let i=0;i<100;i++)advance(s,v,.05);
  assert.equal(v.pose.z,5);
  v.guarded=false;advance(s,v,.05);assert.ok(v.navigation.vz>0);
  v.guarded=true;advance(s,v,.05);assert.equal(v.navigation.vz,0);
});
test('airplane altitude retains previous horizontal progress behavior',()=>{
  const {vehicle:v,simulation:s}=fixture({x:0,y:500,z:35},{helicopter:false});
  for(let i=0;i<20;i++)advance(s,v,.05);
  assert.ok(v.pose.z<6&&v.pose.z>=5);assert.equal(v.navigation.vz,0);
});
test('original helicopter AIP profiles provide positive climb rates',()=>{
  const dir=path.join(__dirname,'..','resources','BHD','map_examples','aip');
  const files=fs.readdirSync(dir).filter(n=>/^h_.*\.aip$/i.test(n));
  assert.equal(files.length,19);
  for(const f of files){const b=fs.readFileSync(path.join(dir,f)),p=profile(b);assert.ok(Number.isFinite(p.climbRate)&&p.climbRate>0,f);}
});

function runRoute(points,{speed,turnRate,heading,maintainSpeed,climbRate=6,z=5,maxSeconds=180}){
  const {vehicle:v,simulation:s}=fixture(points[0],{speed,climbRate,z});
  v.pose.heading=heading;v.navigation.turnRate=turnRate;v.navigation.maintainSpeed=maintainSpeed;v.helicopter.clearance=3.5;
  s.routes.get(1).points=points.map((p,number)=>({radius:3,number,advanceEvent:-1,...p}));
  let seconds=0,peakSpeed=0,previousHeading=heading;
  while(v.pointIndex>=0&&seconds<maxSeconds){
    advance(s,v,.05);seconds+=.05;
    const angularDelta=Math.abs(((v.pose.heading-previousHeading)%360+540)%360-180);
    assert.ok(angularDelta<=turnRate*4/62+1e-8,'turn rate limit');previousHeading=v.pose.heading;
    assert.ok(Math.abs(v.pose.pitch)<=56.25&&Math.abs(v.pose.roll)<=67.5);
    assert.ok(Object.values(v.pose).every(Number.isFinite));
    peakSpeed=Math.max(peakSpeed,Math.hypot(v.navigation.vx,v.navigation.vy));
    assert.ok(Math.abs(v.navigation.vz)<=climbRate+1e-8);
  }
  assert.equal(v.pointIndex,-1,'route completion');
  assert.deepEqual([...v.visited],points.map((p,i)=>'1:'+i));
  assert.ok(peakSpeed<=speed*1.2+.1,'excess cruise speed: '+peakSpeed);
  return {seconds,peakSpeed};
}
test('helicopter navigation completes 72 heading, speed, turn-rate and maintain-speed combinations',()=>{
  const points=[{x:0,y:100,z:35},{x:0,y:0,z:35},{x:100,y:0,z:15}];
  let maxTime=0,cases=0;
  for(const heading of [0,90,180,270])for(const speed of [11.11,19.44,34.72])for(const turnRate of [15,30,70])for(const maintainSpeed of [true,false]){
    const r=runRoute(points,{heading,speed,turnRate,maintainSpeed});maxTime=Math.max(maxTime,r.seconds);cases++;
  }
  console.log(JSON.stringify({navigationCases:cases,maxTime}));
});
test('helicopter converges to the AIP patrol speed on a long straight route',()=>{
  const {vehicle:v,simulation:s}=fixture({x:0,y:10000,z:5},{speed:19.444444});
  v.navigation.maintainSpeed=true;
  for(let i=0;i<600;i++)advance(s,v,.05);
  assert.ok(Math.abs(v.navigation.vy-v.speed)<.25);
  assert.ok(Math.abs(v.navigation.vx)<1e-9);
  // A speed reduction must brake, not continue accelerating above the new target.
  v.speed=5;
  for(let i=0;i<200;i++)advance(s,v,.05);
  assert.ok(Math.abs(v.navigation.vy-5)<.25);
});
test('helicopter honors AIP terrain-relative patrol altitude and keeps clearance',()=>{
  const saved=context.getItemTerrainRawZ,water=context.getRenderWaterHeightRaw;
  try{
    context.getItemTerrainRawZ=()=>10*65536;
    context.getRenderWaterHeightRaw=()=>({raw:24}); // water surface at 12 m
    const {vehicle:v,simulation:s}=fixture({x:0,y:1000,z:0},{z:15.5,useWaypointZ:false});
    v.helicopter.clearance=3.5;v.navigation.patrolAltitude=25;
    for(let i=0;i<200;i++){advance(s,v,.05);assert.ok(v.pose.z>=15.5);}
    assert.ok(Math.abs(v.pose.z-37)<.01);
    v.useWaypointZ=true;s.routes.get(1).points[0].z=0;
    for(let i=0;i<200;i++){advance(s,v,.05);assert.ok(v.pose.z>=15.5-1e-9);}
    assert.ok(Math.abs(v.pose.z-15.5)<.01);
  }finally{context.getItemTerrainRawZ=saved;context.getRenderWaterHeightRaw=water;}
});
test('all original helicopter AIPs navigate a reversal and a descent',()=>{
  const dir=path.join(__dirname,'..','resources','BHD','map_examples','aip');
  let cases=0;
  for(const name of fs.readdirSync(dir).filter(n=>/^h_.*\.aip$/i.test(n))){
    const p=profile(fs.readFileSync(path.join(dir,name)));
    assert.ok(Number.isFinite(p.patrolAltitude),name);
    runRoute([{x:0,y:100,z:30},{x:0,y:0,z:30},{x:80,y:0,z:10}],{...p,heading:180});cases++;
  }
  assert.equal(cases,19);
});

test('five original helicopter waypoint lists complete in authored order (flat terrain fixture)',()=>{
  const base=path.join(__dirname,'..','resources','BHD'),dir=path.join(base,'map_examples','aip');
  const cases=[['DMM_01g.bms',2239,1],['CTFM_01b.bms',2612,2],['CTFM_01b.bms',2613,1],['ADK_02a.bms',2532,3],['SPBHD_03.bms',87,40]];
  let waypoints=0;const results=[];
  for(const [file,ssn,route] of cases){
    const mission=context.parseBms(fs.readFileSync(path.join(base,'map_examples',file)));
    const items=Array.from(mission.entities.flat(),raw=>new DataView(raw.buffer,raw.byteOffset,raw.byteLength));
    const heli=items.find(b=>b.getInt32(8,true)===ssn);
    const pos=b=>[16,20,24].map(offset=>b.getInt32(offset,true)/65536);
    const [x,y,z]=pos(heli),heading=heli.getInt16(52,true);
    const aip=context.readBmsString(new Uint8Array(heli.buffer,heli.byteOffset,heli.byteLength),109,8).toLowerCase()+'.aip';
    const profileFile=fs.readdirSync(dir).find(n=>n.toLowerCase()===aip);
    const points=items.filter(b=>b.getInt32(0,true)%100000===6005&&b.getUint8(73)===route)
      .sort((a,b)=>a.getUint8(74)-b.getUint8(74)).map(b=>{
        const [px,py,pz]=pos(b);return {x:px-x,y:py-y,z:pz,radius:Math.max(1,b.getInt32(28,true))};
      });
    const r=runRoute(points,{...profile(fs.readFileSync(path.join(dir,profileFile))),heading,z,maxSeconds:600});
    waypoints+=points.length;results.push({file,ssn,route,points:points.length,seconds:Math.round(r.seconds*10)/10});
  }
  assert.equal(waypoints,60);console.log(JSON.stringify({waypoints,results}));
});
