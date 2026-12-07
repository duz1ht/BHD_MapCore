const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.join(__dirname,'..','release','make','zip','win32','x64');
(async()=>{
  const archives=fs.readdirSync(root).filter(name=>name.endsWith('.zip'));
  if(!archives.length)throw Error('No Windows ZIP generated');
  for(const name of archives){
    const file=path.join(root,name),hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(file))hash.update(chunk);
    const digest=hash.digest('hex');
    fs.writeFileSync(file+'.sha256',digest+'  '+name+'\n');
    console.log(digest,name,fs.statSync(file).size+' bytes');
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
