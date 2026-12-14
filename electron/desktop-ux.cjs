const path=require('node:path');

function missionArgument(argv,cwd,packaged){
  // Ignore executable and, for development, Electron's application directory.
  const args=argv.slice(packaged?1:2);
  const selected=args.find(arg=>typeof arg==='string'&&!arg.startsWith('-')&&/\.(mis|bms)$/i.test(arg));
  return selected?path.resolve(cwd,selected):null;
}

function createExternalMissionQueue(openPath){
  let win=null,ready=false,running=false;
  const queue=[];
  async function drain(){
    if(running||!ready||!win||win.isDestroyed())return;
    running=true;
    try{
      while(queue.length && !win.isDestroyed()){
        const selected=queue.shift();
        try{
          const handle=await openPath(win,selected);
          await win.webContents.executeJavaScript('window.DZMapEditor.openExternalMission('+JSON.stringify(handle)+')');
        }catch(err){
          if(!win.isDestroyed())await win.webContents.executeJavaScript('document.getElementById("status").textContent='+JSON.stringify('Cannot open mission: '+err.message)).catch(()=>{});
        }
      }
    }finally{running=false;}
  }
  return {
    enqueue(file){if(file){queue.push(file);void drain();}},
    attach(window){win=window;ready=true;void drain();}
  };
}
module.exports={missionArgument,createExternalMissionQueue};
