const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const electron=require('electron');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mapcore-lifecycle-'));
try{
  for(const phase of ['write','read']){
    const result=spawnSync(electron,['.','--lifecycle-test='+phase,'--test-profile='+profile],{stdio:'inherit',timeout:120000});
    if(result.error)throw result.error;
    if(result.status!==0){process.exitCode=result.status||1;break;}
  }
}finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
