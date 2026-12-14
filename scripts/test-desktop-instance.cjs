const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const electron=require('electron');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mapcore-instance-'));
try{
  const source=path.join(__dirname,'..','resources','BHD','map_examples');
  for(const stem of ['Launch Map','Second Map'])for(const ext of ['bms','til'])
    fs.copyFileSync(path.join(source,'SDM_01K.'+ext),path.join(profile,stem+'.'+ext));
  const result=spawnSync(electron,['.','--desktop-instance-test','--test-profile='+profile,path.join(profile,'Launch Map.bms')],{stdio:'inherit',timeout:60000});
  if(result.error)throw result.error;
  process.exitCode=result.status||0;
}finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
