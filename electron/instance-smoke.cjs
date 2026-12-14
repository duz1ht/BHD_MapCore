const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');
const assert=require('node:assert/strict');

module.exports=async function testInstance(win,profile){
  const js=source=>win.webContents.executeJavaScript(source);
  const wait=async(source,label)=>{
    const start=Date.now();
    while(!await js(source)){if(Date.now()-start>15000)throw Error('Timeout: '+label);await new Promise(r=>setTimeout(r,50));}
  };
  await wait("state.filename==='Launch Map.bms'&&!externalMissionPending&&!missionLoadPending",'initial argument');
  assert.equal(await js('state.mapTiles.records.length'),161);
  const other=spawn(process.execPath,['.','--desktop-instance-test','--test-profile='+profile,path.join(profile,'Second Map.bms')],{stdio:'inherit'});
  const [code]=await once(other,'exit');
  assert.equal(code,0);
  await wait("state.filename==='Second Map.bms'&&!externalMissionPending&&!missionLoadPending",'second instance argument');
  assert.equal(await js('state.mapTiles.records.length'),161);
  assert.equal(win.getTitle(),'Second Map.bms | BHD MapCore');
  return {initialArgument:true,secondInstance:true,tiles:161,reusedWindow:true};
};
