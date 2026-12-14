const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const source=path.join(root,'resources','BHD');
const target=path.join(root,'.packaging','BHD');
const {resourceType}=require('../electron/security.cjs');
const required=['editor_icons/mapcore-logo.png','items_lists/items.def','items_lists/otheritems.def','3d_items/3di/aagn03.3di','3d_items/glb/1_person.glb','native/textures/50cal.tga','map_examples/SDM_01K.bms','map_examples/SDM_01K.til'];
for(const name of required)if(!fs.statSync(path.join(source,name)).size)throw Error('Missing required asset: '+name);
fs.rmSync(target,{recursive:true,force:true});
let count=0,bytes=0;
function copy(relative=''){
  for(const entry of fs.readdirSync(path.join(source,relative),{withFileTypes:true})){
    const name=path.join(relative,entry.name);
    if(entry.isDirectory()){if(name!=='ai_textfile')copy(name);continue;}
    if(!entry.isFile())throw Error('Unexpected asset link: '+name);
    const type=resourceType('resources/BHD/'+name.split(path.sep).join('/'));
    if(!type||type.startsWith('text/javascript')){
      if(name.startsWith('map_examples'+path.sep))throw Error('Unpackaged map example: '+name);
      continue;
    }
    // License is inside ASAR alongside Three.js.
    if(name===path.join('vendor','THREE-LICENSE.txt'))continue;
    const file=path.join(target,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.copyFileSync(path.join(source,name),file);count++;bytes+=fs.statSync(file).size;
  }
}
copy();
console.log('Staged local game assets:',count,'files,',Math.round(bytes/1048576),'MiB');
