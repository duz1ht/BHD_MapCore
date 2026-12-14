const assert=require('node:assert/strict');
module.exports=async function testCamera(win){
  const wc=win.webContents,js=source=>wc.executeJavaScript(source);
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(source,label)=>{
    const start=Date.now();
    while(!await js(source)){if(Date.now()-start>4000)throw Error('Timeout: '+label+' '+JSON.stringify(await js('({active:state.cameraLookActive,pending:state.cameraLookPending,locked:document.pointerLockElement===cv,events:window.cameraTestEvents,logs:state.logs.filter(l=>l.msg.includes("Camera pointer")).slice(0,3)})')));await delay(25);}
  };
  win.show();win.focus();wc.focus();
  await js(`(async()=>{await editorBoot;await loadMisFile(await BHDPlatform.readRelativeFile(BHDPlatform.automaticRoot,'resources/BHD/map_examples/SDM_01K.bms'));setTopView(false);closeItemContextMenu();})()`);
  const skyLimits=await js(`(()=>{
    const checkbox=document.getElementById('cameraSkyClamp');
    const enabled=checkbox.checked&&renderUiState.skyClamp;
    const limit=value=>BHDEnvironment.skyCameraCeiling(getEnvironmentFog(value));
    const original=cam.pos.z, day=limit('day1'), night=limit('night5');
    const ascend=(from,to,env)=>{
      cam.pos.z=to;
      applySkyClamp(from,env);
      return cam.pos.z;
    };
    try{
      const below=ascend(day-10,day+20,getEnvironmentFog('day1'));
      const above=ascend(day+10,day+20,getEnvironmentFog('day1'));
      const descend=ascend(day+20,day+10,getEnvironmentFog('day1'));
      const lowerSky=ascend(night-10,night+20,getEnvironmentFog('night5'));
      checkbox.click();
      const disabled=ascend(day-10,day+20,getEnvironmentFog('day1'));
      checkbox.click();
      const missing=ascend(day-10,day+20,null);
      return {enabled,day,night,below,above,descend,lowerSky,disabled,missing};
    }finally{cam.pos.z=original;}
  })()`);
  assert.deepEqual(skyLimits,{enabled:true,day:100/.75,night:40/.75,below:100/.75,above:100/.75+10,descend:100/.75+10,lowerSky:40/.75,disabled:100/.75+20,missing:100/.75+20},'Sky Clamp follows the active environment and preserves descent');
  await js(`window.cameraTestEvents=[];for(const type of ['mousedown','mousemove','mouseup','contextmenu','pointerlockchange','pointerlockerror','mouseleave'])document.addEventListener(type,e=>window.cameraTestEvents.push([type,e.target.id,e.button,e.buttons,e.clientX,e.clientY,state.cameraLookActive,document.hasFocus()]),true);`);
  wc.debugger.attach('1.3');
  const {x,y}=await js('(()=>{const r=cv.getBoundingClientRect();return {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top+r.height/2)}})()');
  const mouse=(type,button,dx=0,dy=0)=>wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:({mouseDown:'mousePressed',mouseUp:'mouseReleased',mouseMove:'mouseMoved'})[type],button:type==='mouseMove'?'none':button,buttons:type==='mouseUp'?0:2,x:x+dx,y:y+dy,clickCount:1});
  await mouse('mouseDown','right');await delay(50);await mouse('mouseMove','right',20,10);
  await wait('document.pointerLockElement===cv && state.cameraLookActive','pointer lock');
  const before=await js('({yaw:cam.yaw,pos:{...cam.pos}})');
  await mouse('mouseMove','right',45,25);
  wc.sendInputEvent({type:'keyDown',keyCode:'W'});await delay(350);wc.sendInputEvent({type:'keyUp',keyCode:'W'});
  const after=await js('({yaw:cam.yaw,pos:{...cam.pos}})');
  assert.notEqual(after.yaw,before.yaw,'Mouse did not rotate camera');
  assert.notDeepEqual(after.pos,before.pos,'W did not move camera');
  await mouse('mouseUp','right',45,25);
  await wait('!document.pointerLockElement && !state.cameraLookActive','release');
  await delay(100);
  assert.equal(await js('state.contextMenuOpen'),false,'Drag opened context menu');
  await mouse('mouseDown','right');await delay(50);await mouse('mouseUp','right');
  await wait('state.contextMenuOpen','ordinary right click menu');
  await js('closeItemContextMenu()');
  wc.debugger.detach();
  return {pointerLock:true,rotation:true,keyboardMovement:true,released:true,dragMenuSuppressed:true,ordinaryMenu:true};
};

