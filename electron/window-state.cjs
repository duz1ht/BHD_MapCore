const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const defaults = {width:1440,height:900};
function restoreBounds(value, displays) {
  const primary = displays[0]?.workArea;
  if (!primary) return {...defaults};
  const valid = value && ['x','y','width','height'].every(k=>Number.isInteger(value[k])) &&
    value.width>0 && value.height>0;
  const overlap = area => valid ? Math.max(0,Math.min(value.x+value.width,area.x+area.width)-Math.max(value.x,area.x)) *
    Math.max(0,Math.min(value.y+value.height,area.y+area.height)-Math.max(value.y,area.y)) : 0;
  const area = displays.map(d=>d.workArea).sort((a,b)=>overlap(b)-overlap(a))[0];
  const width=Math.min(area.width,Math.max(1024,valid?value.width:defaults.width));
  const height=Math.min(area.height,Math.max(640,valid?value.height:defaults.height));
  const x=overlap(area)>0?Math.max(area.x,Math.min(value.x,area.x+area.width-width)):area.x+Math.round((area.width-width)/2);
  const y=overlap(area)>0?Math.max(area.y,Math.min(value.y,area.y+area.height-height)):area.y+Math.round((area.height-height)/2);
  return {x,y,width,height};
}
function readWindowState(directory, displays) {
  let saved;
  try {saved=JSON.parse(fs.readFileSync(path.join(directory,'window-state.json'),'utf8'));}catch(_){}
  return {bounds:restoreBounds(saved?.bounds,displays),maximized:saved?.maximized===true};
}
function writeWindowState(directory, value) {
  const file=path.join(directory,'window-state.json'), temp=file+'.'+randomUUID()+'.tmp';
  fs.mkdirSync(directory,{recursive:true});
  try {fs.writeFileSync(temp,JSON.stringify(value,null,2),{flag:'wx'});fs.renameSync(temp,file);}
  finally {try{fs.rmSync(temp,{force:true});}catch(_){}}
}
function trackWindowState(win,directory) {
  let timer;
  const save=()=>{
    clearTimeout(timer);
    if(win.isDestroyed()||win.isMinimized())return;
    try{writeWindowState(directory,{bounds:win.getNormalBounds(),maximized:win.isMaximized()});}
    catch(err){console.warn('Window state save failed:',err.message);}
  };
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(save,250);};
  for(const event of ['resize','move','maximize','unmaximize'])win.on(event,schedule);
  win.on('closed',()=>clearTimeout(timer));
  return save;
}
module.exports={restoreBounds,readWindowState,writeWindowState,trackWindowState};
