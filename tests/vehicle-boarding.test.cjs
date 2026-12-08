const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const c={TextDecoder,rawToWorld:v=>v/65536,worldToRaw:v=>v*65536,getItemTerrainRawZ:()=>0,getRenderWaterHeightRaw:()=>({raw:null}),EVENT_ACTION_TYPES:{}};
vm.runInNewContext(src.slice(src.indexOf('  const VEHICLE_SIMULATION_STEP'),src.indexOf('  function updateEventSimulationStatus')),c);
const {setSimulatedPlayerAboard:board,evaluateVehicleEvents:events,evaluateVehicleBoardingScript:wac,parseVehicleBoardingScript:parse,advancePreviewVehicle:advance}=c;
function vehicle(id,{guarded=false,routeId=null,helicopter=true}={}){
 const v={id,ssn:id,group:id,pose:{x:0,y:0,z:5,heading:0,pitch:0,roll:0},playerAboard:false,routeId,pointIndex:routeId===null?-1:0,guarded,arrived:false,speed:20,useWaypointZ:true,visited:new Set(),navigation:{turnRate:30,turnDivisor:8,climbRate:6,maintainSpeed:false,aircraft:true,vx:0,vy:0,vz:0,accumulator:0}};
 if(helicopter)v.helicopter={landing:null,parked:false,clearance:3.5};
 return v;
}
const ride=id=>[0,7,38,id,-1,-1];
const route=(id,list=1,point=0)=>[0,19,id,list,point,-1,0];
const guard=(id,value)=>[0,21,id,value,-1,-1,2];
const variable=(id,value)=>[0,5,id,value,-1,-1,1];
function event(triggers,actions,opts={}){return {triggers,actions,attrib:0,delay:0,reset:0,due:null,firedAt:null,pending:null,skipped:new Set(),...opts};}
function fixture(vs,script=''){
 const parsed=parse(script);
 return {vehicles:new Map(vs.map(v=>[v.id,v])),routes:new Map([[1,{points:[{x:0,y:100,z:35,radius:1,number:0,advanceEvent:-1}],noLoop:true}],[2,{points:[{x:0,y:200,z:35,radius:1,number:0,advanceEvent:-1}],noLoop:true}]]),events:new Map(),locations:new Map(),variables:new Map(),groundRouteRestarts:new Map(),boardingRules:parsed.rules.map(r=>({...r,firedAt:null,active:false})),boardingVariables:new Map(),boardingFired:new Map(),elapsed:0,moved:new Set()};
}
test('boarding alone cannot infer a route, release Guard, or change flight state',()=>{
 const a=vehicle(1,{guarded:true}),b=vehicle(2,{routeId:1,guarded:true}),s=fixture([a,b]);
 s.events.set(0,event([[0,2,7,1,1,0]],[]));
 board(s,a,true);assert.equal(a.routeId,null);assert.equal(a.guarded,true);
 board(s,b,true);assert.equal(a.playerAboard,false);assert.equal(b.playerAboard,true);assert.equal(b.guarded,true);
 for(let i=0;i<40;i++)advance(s,b,.05);assert.equal(b.pose.z,5);
 board(s,b,false);assert.equal(b.playerAboard,false);
});
test('boarding event obeys mission delay and explicit Guard Off',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);
 s.events.set(0,event([ride(1)],[route(1),guard(1,0)],{delay:5}));
 board(s,a,true);assert.equal(s.events.get(0).due,5);assert.equal(a.routeId,null);
 s.elapsed=4.99;events(s);assert.equal(a.routeId,null);assert.equal(a.guarded,true);
 s.elapsed=5;events(s);assert.equal(a.routeId,1);assert.equal(a.guarded,false);
 advance(s,a,.05);assert.ok(a.pose.z>5);
});
test('explicit route command alone preserves Guard',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);s.events.set(0,event([ride(1)],[route(1)]));
 board(s,a,true);assert.equal(a.routeId,1);assert.equal(a.guarded,true);
 advance(s,a,1);assert.equal(a.pose.z,5);
 c.applyVehicleEventAction(s,guard(1,0));advance(s,a,.05);assert.ok(a.pose.z>5);
});
test('occupancy transfer is atomic for positive and negated boarding conditions',()=>{
 const a=vehicle(1),b=vehicle(2),s=fixture([a,b]);
 s.events.set(0,event([[1,7,38,1,-1,-1],ride(2)],[variable(1,7)]));
 board(s,a,true);assert.equal(s.variables.has(1),false);
 board(s,b,true);assert.equal(a.playerAboard,false);assert.equal(b.playerAboard,true);assert.equal(s.variables.get(1),7);
});
test('disabled boarding events cannot assign routes',()=>{
 const a=vehicle(1),s=fixture([a]);s.events.set(0,event([ride(1)],[route(1)],{attrib:4}));
 board(s,a,true);assert.equal(a.routeId,null);
});
test('supported WAC prerequisites and chain delay execute without inferred departure',()=>{
 const a=vehicle(1),s=fixture([a],[
 'if never then','set(v1,1)','endif',
 'if ssnride(1) and eq(v1,1) then','set(v2,1)','endif',
 'if chain(5) and eq(v2,1) then','ssntowp(1,1)','endif',
 ].join('\n'));
 assert.equal(s.boardingRules.length,3);
 wac(s);assert.equal(s.boardingVariables.get('v1'),1);
 board(s,a,true);assert.equal(s.boardingVariables.get('v2'),1);assert.equal(a.routeId,null);
 s.elapsed=4.99;wac(s);assert.equal(a.routeId,null);
 s.elapsed=5;wac(s);assert.equal(a.routeId,1);
});
test('WAC unknown conditions and nested blocks are not interpreted as departure',()=>{
 const a=vehicle(1),s=fixture([a],[
 'if ssnride(1) and unsupported(9) then','ssntowp(1,1)','endif',
 'if ssnride(1) then','if never then','ssntowp(1,2)','endif','endif',
 ].join('\n'));
 assert.equal(s.boardingRules.length,0);board(s,a,true);assert.equal(a.routeId,null);
});
test('boarding does not cancel landing or release a parked helicopter',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);
 a.helicopter.landing={x:0,y:0,z:5};board(s,a,true);
 assert.ok(a.helicopter.landing);a.helicopter.landing=null;a.helicopter.parked=true;
 board(s,a,false);board(s,a,true);assert.equal(a.helicopter.parked,true);
});
test('boarding a ground or water vehicle does not override Guard',()=>{
 const a=vehicle(1,{helicopter:false,routeId:1,guarded:true}),s=fixture([a]);a.navigation.aircraft=false;
 board(s,a,true);advance(s,a,.5);assert.equal(a.pose.y,0);assert.equal(a.guarded,true);
});
test('leaving a vehicle does not stop an explicitly assigned route',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);board(s,a,true);board(s,a,false);advance(s,a,.05);
 assert.ok(a.pose.z>5);assert.equal(a.routeId,1);
});

const land=id=>[0,21,id,4,-1,-1,28];
const patrol=id=>[0,21,id,5,-1,-1,28];
const tick=(s,v,seconds)=>{for(let i=0;i<Math.round(seconds/.05);i++){s.elapsed+=.05;advance(s,v,.05);events(s);wac(s);}};
test('landing brakes retained momentum, descends at the configured rate and preserves occupancy',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);a.pose.z=35;a.navigation.vy=15;a.pose.pitch=4;board(s,a,true);
 c.applyVehicleEventAction(s,land(1));assert.equal(a.navigation.vy,15);
 let maxStep=0,prev=a.pose.z;
 for(let i=0;i<600&&!a.helicopter.parked;i++){
   tick(s,a,.05);maxStep=Math.max(maxStep,prev-a.pose.z);prev=a.pose.z;
 }
 assert.ok(a.helicopter.parked,'touchdown');assert.equal(a.pose.z,3.5);assert.equal(a.pose.x,0);assert.equal(a.pose.y,0);
 assert.ok(maxStep<=3*4/62+1e-8);assert.equal(a.navigation.vy,0);assert.equal(a.navigation.vz,0);
 assert.equal(a.playerAboard,true);board(s,a,false);assert.equal(a.playerAboard,false);
});
test('redirect during descent waits for explicit Patrol and retains assigned waypoint',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);a.pose.z=25;
 c.applyVehicleEventAction(s,land(1));tick(s,a,1);c.applyVehicleEventAction(s,route(1,2));
 assert.ok(a.helicopter.landing);assert.equal(a.routeId,2);assert.equal(a.pointIndex,0);
 tick(s,a,20);assert.ok(a.helicopter.parked);const rest={...a.pose};
 tick(s,a,5);assert.deepEqual(a.pose,rest);
 c.applyVehicleEventAction(s,patrol(1));tick(s,a,1);
 assert.equal(a.helicopter.parked,false);assert.ok(a.pose.z>rest.z);assert.ok(a.pose.y>rest.y);
});
test('Patrol can interrupt descent without resetting airborne velocity or changing occupancy',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);a.pose.z=25;board(s,a,true);
 c.applyVehicleEventAction(s,land(1));tick(s,a,1);
 const vz=a.navigation.vz;assert.ok(vz<0);
 c.applyVehicleEventAction(s,patrol(1));assert.equal(a.navigation.vz,vz);
 assert.equal(a.helicopter.landing,null);assert.equal(a.playerAboard,true);
 const low=a.pose.z;tick(s,a,1);assert.ok(a.navigation.vz>0);assert.ok(a.pose.z>low);assert.ok(a.pose.y>0);
});
test('wait at advance-event waypoint stabilizes and resumes on event',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);
 s.routes.get(1).points=[{x:0,y:100,z:35,radius:3,number:0,advanceEvent:7},{x:0,y:200,z:35,radius:3,number:1,advanceEvent:-1}];
 s.events.set(7,event([[0,4,1,9,1,-1]],[variable(10,1)]));
 for(let i=0;i<1000&&!a.arrived;i++)tick(s,a,.05);
 assert.ok(a.arrived);const hold={...a.pose};tick(s,a,15);
 assert.equal(a.pointIndex,0);assert.ok(Math.hypot(a.pose.x-hold.x,a.pose.y-hold.y)<.2);
 assert.ok(Math.hypot(a.navigation.vx,a.navigation.vy)<.2);
 s.variables.set(9,1);tick(s,a,1);assert.equal(a.pointIndex,1);assert.ok(a.pose.y>hold.y);
});
test('end of NoLoop route holds position without a spontaneous restart or landing',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);
 for(let i=0;i<1000&&a.pointIndex>=0;i++)tick(s,a,.05);
 assert.equal(a.pointIndex,-1);const hold={...a.pose};tick(s,a,20);
 assert.equal(a.pointIndex,-1);assert.equal(a.helicopter.parked,false);assert.equal(a.helicopter.landing,null);
 assert.ok(Math.hypot(a.pose.x-hold.x,a.pose.y-hold.y)<.2);
 assert.ok(Math.abs(a.pose.z-hold.z)<.2);
});
test('delayed Patrol command preserves the scheduled time across landing and explicit route changes',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);a.pose.z=20;board(s,a,true);
 s.events.set(0,event([ride(1)],[land(1)]));s.events.set(1,event([ride(1)],[patrol(1)],{delay:30}));
 events(s);tick(s,a,15);assert.ok(a.helicopter.parked);c.applyVehicleEventAction(s,route(1,2));
 tick(s,a,14);assert.ok(a.helicopter.parked);assert.equal(s.events.get(1).firedAt,null);
 tick(s,a,1.1);assert.equal(a.helicopter.parked,false);assert.equal(a.routeId,2);assert.equal(a.playerAboard,true);
});
test('landing over water uses surface height plus clearance',()=>{
 const old=c.getRenderWaterHeightRaw;try{c.getRenderWaterHeightRaw=()=>({raw:24});
 const a=vehicle(1),s=fixture([a]);a.pose.z=25;c.applyVehicleEventAction(s,land(1));tick(s,a,20);
 assert.equal(a.helicopter.parked,true);assert.equal(a.pose.z,15.5);
 }finally{c.getRenderWaterHeightRaw=old;}
});

test('full boarding, delayed departure, route, landing, wait and second flight',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);
 s.routes.get(1).points=[{x:0,y:0,z:30,radius:1,number:0,advanceEvent:-1},{x:0,y:120,z:30,radius:3,number:1,advanceEvent:-1}];
 s.routes.get(2).points=[{x:0,y:0,z:30,radius:3,number:0,advanceEvent:-1}];
 s.events.set(0,event([ride(1)],[route(1),guard(1,0)],{delay:5}));
 s.events.set(1,event([[0,2,7,1,1,1]],[land(1)]));
 s.events.set(2,event([[0,3,0,1,-1,-1]],[route(1,2),patrol(1)],{delay:30}));
 board(s,a,true);tick(s,a,4.95);assert.equal(a.pose.z,5);
 for(let i=0;i<1600&&!a.helicopter.parked;i++)tick(s,a,.05);
 assert.ok(a.helicopter.parked);assert.deepEqual([...a.visited],['1:0','1:1']);
 assert.ok(a.playerAboard);const landingTime=s.events.get(1).firedAt,due=s.events.get(2).due;
 assert.ok(Math.abs(due-landingTime-30)<1e-8);
 board(s,a,false);assert.equal(a.playerAboard,false);
 while(s.elapsed+.05<due-.00001)tick(s,a,.05);
 assert.ok(a.helicopter.parked);assert.equal(a.routeId,1);
 for(let i=0;i<1600&&!a.visited.has('2:0');i++)tick(s,a,.05);
 assert.ok(a.visited.has('2:0'));assert.equal(a.helicopter.parked,false);
 assert.ok(a.pose.z>25);assert.equal(a.playerAboard,false);
});
test('looping helicopter route completes repeated laps and retains visited flags until reset',()=>{
 const a=vehicle(1,{routeId:1}),s=fixture([a]);
 const r=s.routes.get(1);r.noLoop=false;r.points=[{x:0,y:100,z:25,radius:5,number:0,advanceEvent:-1},{x:100,y:100,z:25,radius:5,number:1,advanceEvent:-1},{x:100,y:0,z:25,radius:5,number:2,advanceEvent:-1}];
 let laps=0,prev=a.pointIndex;
 for(let i=0;i<6000&&laps<3;i++){tick(s,a,.05);if(prev===2&&a.pointIndex===0)laps++;prev=a.pointIndex;}
 assert.equal(laps,3);assert.equal(a.visited.size,3);
 c.applyVehicleEventAction(s,[0,33,1,-1,-1,-1,0]);assert.equal(a.visited.size,0);
});
test('ground vehicle, three boat motors and airplane complete routes, preserve Guard and stop on NoLoop',()=>{
 const results=[];
 for(const motor of ['cveh','cbot','cbbt','cjbt','cpln']){
  const ground=motor==='cveh',aircraft=motor==='cpln';
  const v=vehicle(1,{routeId:1,helicopter:false,guarded:true}),s=fixture([v]);
  v.speed=10;v.useWaypointZ=aircraft;v.followsTerrain=ground;v.groundOffset=5;v.navigation.aircraft=aircraft;
  if(ground){delete v.navigation;v.drive={speed:0,turnRate:60,contactRadius:4};}
  else Object.assign(v.navigation,{turnRate:60,turnDivisor:{cbot:16,cbbt:64,cjbt:128,cpln:8}[motor]});
  s.groundVehicles=ground?[v]:[];
  s.routes.get(1).points=[[0,150,5],[100,200,5],[100,350,5]].map(([x,y,z],number)=>({x,y,z,number,radius:10,advanceEvent:-1}));
  board(s,v,true);tick(s,v,2);assert.equal(v.pose.y,0,motor);c.applyVehicleEventAction(s,guard(1,0));
  for(let i=0;i<3600&&v.pointIndex>=0;i++)tick(s,v,.05);
  assert.deepEqual([...v.visited],['1:0','1:1','1:2'],motor);assert.equal(v.pointIndex,-1,motor);
  const rest={...v.pose};tick(s,v,10);assert.deepEqual(v.pose,rest,motor);assert.ok(v.playerAboard);
  results.push({motor,waypoints:v.visited.size});
 }
 console.log(JSON.stringify({nonHelicopter:results}));
});
test('retail ground contact displaces the moving vehicle without braking or moving a stopped vehicle',()=>{
 const a=vehicle(1,{routeId:1,helicopter:false}),b=vehicle(2,{guarded:true,helicopter:false}),s=fixture([a,b]);
 a.drive={speed:10,contactRadius:4};
 b.drive={speed:0,contactRadius:4};
 b.pose.y=5;
 s.groundVehicles=[a,b];
 c.resolveGroundVehicleContacts(s);
 assert.ok(Math.abs(a.pose.y+3/16)<1e-12);
 assert.ok(Math.abs(a.pose.x)<1e-12);
 assert.equal(a.drive.speed,10);
 assert.equal(b.pose.y,5);
 assert.deepEqual([...s.moved],[a.id]);
 a.pose.y=0;
 a.pose.heading=b.pose.heading=90;
 c.resolveGroundVehicleContacts(s);
 assert.equal(a.pose.y,0,'side contact uses the narrower reach');
 a.pose.heading=b.pose.heading=0;
 b.pose.z=10;
 c.resolveGroundVehicleContacts(s);
 assert.equal(a.pose.y,0,'height separation is doubled');
});
test('simulation time and pose are independent of frame cadence and speed multiplier',()=>{
 const run=(frame,speed)=>{
  const a=vehicle(1,{routeId:1}),s=fixture([a]);s.accumulator=0;
  a.previousPose={...a.pose};a.renderPose={...a.pose};s.routes.get(1).points[0].y=10000;
  Object.assign(c,{vehicleSimulation:s,state:{terrainLoad:{phase:'ready'},threeItems:{pointTransformDirtyIds:new Set()}},renderUiState:{vehicleSimulationSpeed:speed},vehiclePreviewDirtyIds:new Set()});
  for(let t=0;t<10/speed-1e-9;t+=frame)c.tickVehicleSimulation(Math.min(frame,10/speed-t));
  return {pose:a.pose,render:a.renderPose,elapsed:s.elapsed};
 };
 const baseline=run(1/60,1);
 for(const speed of [.5,1,2,4])for(const fps of [30,60,144]){
  const actual=run(1/fps,speed);assert.ok(Math.abs(actual.elapsed-baseline.elapsed)<1e-8);
  for(const k of Object.keys(baseline.pose)){
   assert.ok(Math.abs(actual.pose[k]-baseline.pose[k])<1e-8,k);
   assert.ok(Math.abs(actual.render[k]-baseline.render[k])<1e-7,k+' render');
  }
 }
});

test('preview boarding selects only the unique entry list, not downstream redirects',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);
 s.events.set(0,event([[0,2,7,1,1,0]],[route(1,2)]));
 s.events.set(1,event([[0,2,7,1,2,0]],[land(1)]));
 board(s,a,true);
 assert.deepEqual(Array.from(c.getBoardingPreviewRoutes(s,a)),[1]);
 assert.equal(c.startBoardingPreview(s,a,2),false);
 assert.equal(c.startBoardingPreview(s,a,1),true);assert.equal(a.guarded,false);
 tick(s,a,1);assert.ok(a.pose.z>5);
});
test('preview boarding respects WAC, pending departure events, and parked state',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);board(s,a,true);
 s.boardingScriptLoaded=true;assert.equal(c.getBoardingPreviewRoutes(s,a),null);
 s.boardingScriptLoaded=false;
 s.events.set(0,event([ride(1)],[route(1),guard(1,0)],{delay:5}));
 events(s);assert.equal(c.getBoardingPreviewRoutes(s,a),null);
 s.events.clear();a.helicopter.parked=true;assert.equal(c.getBoardingPreviewRoutes(s,a),null);
});
test('ambiguous route choices require an explicit selection and preserve existing assigned waypoint',()=>{
 const a=vehicle(1,{guarded:true}),s=fixture([a]);board(s,a,true);
 assert.deepEqual(Array.from(c.getBoardingPreviewRoutes(s,a)),[1,2]);assert.equal(a.routeId,null);
 assert.ok(c.startBoardingPreview(s,a,2));assert.equal(a.routeId,2);
 a.guarded=true;a.pointIndex=0;assert.deepEqual(Array.from(c.getBoardingPreviewRoutes(s,a)),[2]);
 assert.ok(c.startBoardingPreview(s,a,2));assert.equal(a.pointIndex,0);
 a.pointIndex=-1;assert.equal(c.getBoardingPreviewRoutes(s,a),null);
});

test('source modes cycle with stable selected entity and skip This without selection',()=>{
 const next=c.nextSimulationSourceMode;
 const on={mode:'on',id:null},one=next(on,1),all=next(one,2);
 assert.equal(one.mode,'this');assert.equal(one.id,1);
 assert.equal(c.simulationSourceEnabled(one,1),false);
 assert.equal(c.simulationSourceEnabled(one,2),true);
 assert.equal(all.mode,'all');assert.equal(c.simulationSourceEnabled(all,2),false);
 assert.equal(next(all,2).mode,'on');assert.equal(next(on,null).mode,'all');
});
test('WAC exclusion filters group and SSN commands without affecting MIS or other vehicles',()=>{
 const a=vehicle(1),b=vehicle(2),s=fixture([a,b],'if never then\n gtowp(3,1)\n ssnpspd(1,18)\n ssnpspd(2,36)\nendif');
 a.group=b.group=3;s.wacMode={mode:'this',id:1};wac(s);
 assert.equal(a.routeId,null);assert.equal(a.speed,20);assert.equal(b.routeId,1);assert.equal(b.speed,10);
 c.applyVehicleEventAction(s,[0,1,3,2,0,-1,0]);assert.equal(a.routeId,2);assert.equal(b.routeId,2);
});
test('All WAC disables script actions and variables but not mission events',()=>{
 const a=vehicle(1),s=fixture([a],'if never then\n set(v1,5)\n ssntowp(1,1)\nendif');
 s.wacMode={mode:'all',id:null};wac(s);assert.equal(a.routeId,null);assert.equal(s.boardingVariables.size,0);
 c.applyVehicleEventAction(s,route(1,2));assert.equal(a.routeId,2);
});

test('WAC availability matches only supported commands to SSN and group; variables are conservative',()=>{
 const vs=[{id:1,ssn:10,group:3},{id:2,ssn:20,group:3},{id:3,ssn:30,group:4}];
 const ids=script=>Array.from(c.collectWacVehicleIds(vs,parse(script).rules));
 assert.deepEqual(ids('if never then\n set(v1,4)\nendif'),[]);
 assert.deepEqual(ids('if never then\n ssntowp(99,1)\nendif'),[]);
 assert.deepEqual(ids('if never then\n ssnpspd(10,18)\nendif'),[1]);
 assert.deepEqual(ids('if never then\n gtowp(3,1)\nendif'),[1,2]);
 assert.deepEqual(ids('if never then\n ssntowp(v1,1)\nendif'),[1,2,3]);
 assert.deepEqual(ids('if unsupported then\n gtowp(3,1)\nendif'),[]);
});
test('empty and invalid AIP data are not loaded as profiles',()=>{
 const encode=s=>Buffer.from(s);
 assert.equal(c.readVehiclePreviewProfile(encode('')),null);
 assert.equal(c.readVehiclePreviewProfile(encode('invalid')),null);
 assert.equal(c.readVehiclePreviewProfile(encode('patrol_speed 36')).speed,10);
});
