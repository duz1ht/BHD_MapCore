const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const exe=path.resolve(root,'release','BHD MapCore-win32-x64','BHD MapCore.exe');
if(!fs.existsSync(exe))throw Error('Run npm run package first.');
// Every supplied example asset must be present unchanged in the packaged tree.
const source=path.join(root,'resources','BHD','map_examples');
const packaged=path.join(path.dirname(exe),'resources','BHD','map_examples');
const assert=require('node:assert/strict');
function files(dir,prefix=''){
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const relative=path.join(prefix,entry.name);
    return entry.isDirectory()?files(path.join(dir,entry.name),relative):[relative];
  }).sort();
}
const expected=files(source),actual=files(packaged);
assert.deepEqual(actual,expected,'Packaged map_examples inventory');
const counts={};let bytes=0;
for(const file of expected){
  const a=fs.readFileSync(path.join(source,file)),b=fs.readFileSync(path.join(packaged,file));
  assert.ok(a.equals(b),'Packaged example differs: '+file);
  const ext=path.extname(file).toLowerCase();counts[ext]=(counts[ext]||0)+1;bytes+=a.length;
}
assert.ok(!fs.existsSync(path.join(path.dirname(packaged),'mis_examples')),'Old example folder still packaged');
assert.ok(!fs.existsSync(path.join(path.dirname(packaged),'ai_textfile')),'Duplicate AIP folder still packaged');
console.log('Verified packaged map_examples:',JSON.stringify({files:expected.length,counts,bytes}));

const result=spawnSync(exe,['--packaged-smoke'],{cwd:os.tmpdir(),stdio:'inherit',timeout:120000});
if(result.error)throw result.error;
process.exitCode=result.status??1;
