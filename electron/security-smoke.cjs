const assert=require('node:assert/strict');

module.exports=async function testSecurity(win){
  const results=await win.webContents.executeJavaScript(`(async()=>{
    const rejected=async fn=>{try{await fn();return false;}catch(_){return true;}};
    const headers=(await fetch('/index.html')).headers;
    const policy=headers.get('content-security-policy');
    const results={csp:policy.includes("default-src 'none'")&&!policy.includes("'unsafe-eval'")&&!policy.split(';').find(x=>x.trim().startsWith('script-src ')).includes("'unsafe-inline'"),
      nosniff:headers.get('x-content-type-options')==='nosniff',
      inline:false,handler:false,eval:await rejected(()=>eval('1+1')),
      external:await rejected(()=>fetch('https://example.invalid/')),
      popup:window.open('about:blank')===null,
      permission:await rejected(()=>navigator.mediaDevices.getUserMedia({video:true})),
      unknownRecent:await rejected(()=>window.mapcoreDesktop.openRecentMission('not-a-token')),
      unknownRecord:await rejected(()=>window.mapcoreDesktop.recordOpenedMission('not-a-token')),
      unknownHandle:await rejected(()=>window.mapcoreDesktop.readMission('not-a-token')),
      badWrite:await rejected(()=>window.mapcoreDesktop.writeMission('not-a-token',new Uint8Array(1))),
      traversal:await rejected(()=>window.mapcoreDesktop.listResources('resources/BHD/../../')),
      deniedResources:true,restrictedBridge:!('ipcRenderer' in window)&&!('require' in window)&&!('openPath' in window.mapcoreDesktop)};
    const script=document.createElement('script');
    script.textContent='window.securityInlineExecuted=true';document.head.append(script);script.remove();
    const button=document.createElement('button');button.setAttribute('onclick','window.securityHandlerExecuted=true');document.body.append(button);button.click();button.remove();
    results.inline=!window.securityInlineExecuted;results.handler=!window.securityHandlerExecuted;
    for(const url of ['/package.json','/electron/preload.cjs','/resources/BHD/native/not-allowed.js','/resources/BHD/%2findex.html']){
      if((await fetch(url)).ok)results.deniedResources=false;
    }
    return results;
  })()`);
  for(const [name,value] of Object.entries(results))assert.equal(value,true,name);
  return results;
};
