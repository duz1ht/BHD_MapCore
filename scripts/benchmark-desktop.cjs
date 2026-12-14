// Comparable GPU-synchronized rendering throughput; not display/presentation FPS.
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const chrome=process.env.MAPCORE_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const electron=require('electron');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
function gpuMemory(){try{return Number(execFileSync('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{encoding:'utf8'}).trim().split('\n')[0]);}catch(_){return null;}}
function memory(pid){
  const cmd='$p=Get-CimInstance Win32_Process; $ids=@('+pid+'); do{$before=$ids.Count;$ids+=@($p|Where-Object{$_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids}|ForEach-Object{$_.ProcessId})}while($ids.Count -gt $before); $m=Get-Process -Id $ids -ErrorAction SilentlyContinue; [pscustomobject]@{privateMiB=[math]::Round(($m|Measure-Object PrivateMemorySize64 -Sum).Sum/1MB,1);workingSetMiB=[math]::Round(($m|Measure-Object WorkingSet64 -Sum).Sum/1MB,1);processes=$m.Count}|ConvertTo-Json -Compress';
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',cmd],{encoding:'utf8'}));
}
async function connect(debugPort){
  let target;
  for(let i=0;i<100;i++){try{target=(await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json()).find(t=>t.type==='page'&&t.url.includes('index.html'));if(target)break;}catch(_){}await sleep(250);}
  if(!target)throw Error('CDP page unavailable');
  const ws=new WebSocket(target.webSocketDebuggerUrl),pending=new Map();let serial=0;
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const js=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  return {send,js,close:()=>ws.close()};
}
const server=http.createServer(async(req,res)=>{
  try{
    const relative=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).slice(1);
    const file=path.resolve(root,relative),rel=path.relative(root,file);
    if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('outside');
    const stat=await fsp.stat(file);if(!stat.isFile())throw Error('not file');
    const type=require('../electron/security.cjs').resourceType(relative);if(!type)throw Error('not allowed');
    res.writeHead(200,{'Content-Type':type,'Content-Length':stat.size});if(req.method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);
  }catch(_){res.writeHead(404);res.end();}
});
async function run(runtime,kind,base){
  const profile=await fsp.mkdtemp(path.join(os.tmpdir(),'mapcore-bench-')),debugPort=await port();
  const executable=runtime==='Chrome'?chrome:electron;
  const args=[...(runtime==='Electron'?[root]:[]),'--remote-debugging-port='+debugPort,'--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--window-size=1440,900',...(runtime==='Chrome'?[base+'/index.html']:[])];
  const proc=spawn(executable,args,{cwd:root,stdio:'ignore'});let c;
  try{
    c=await connect(debugPort);
    await c.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await c.send('Page.enable');
    await c.send('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('dz.graphicsBackend',"+JSON.stringify(kind)+");if(location.protocol==='http:')Object.defineProperty(window,'showOpenFilePicker',{value:undefined});"});
    await c.send('Page.reload');
    await sleep(1200);
    await c.js("(async()=>{await editorBoot;renderLoopRunning=false;cancelAnimationFrame(renderLoopRafId);cancelAnimationFrame(pendingSingleRenderRaf);requestRender=()=>{};await ensureGlbRendererReady();if(state.glb.backend.kind!=="+JSON.stringify(kind)+")throw Error('Wrong backend: '+state.glb.backend.kind);resizeCanvas();return true;})()");
    const baseline={...memory(proc.pid),gpuMiB:gpuMemory()};
    const results=[];
    for(const name of process.env.MAPCORE_BENCH_SHORT?['SDM_01K.bms']:['SDM_01K.bms','FBM_03a.bms','SPBHD_03.bms']){
      const result=await c.js(`(async()=>{
        const name=${JSON.stringify(name)},url='resources/BHD/map_examples/'+encodeURIComponent(name);
        const file=BHDPlatform.automaticRoot?await BHDPlatform.readRelativeFile(BHDPlatform.automaticRoot,'resources/BHD/map_examples/'+name):new File([await (await fetch(url)).blob()],name);
        state.logs.length=0;const start=performance.now();await loadMisFile(file);await syncGlbItems();
        while(state.glb.syncPromise)await new Promise(r=>setTimeout(r,20));
        const backend=state.glb.backend,flush=async()=>{if(backend.kind==='webgpu')await backend.renderer.backend.device.queue.onSubmittedWorkDone();else backend.renderer.getContext().finish();};
        topViewLocked=false;fitView();resizeCanvas();
        for(let i=0;i<15;i++){renderFrame();await flush();}
        if(state.terrainLoad.phase!=='ready'||backend.failed||!state.renderDiagnostics.glbRenderInfo.calls)throw Error('Map not rendered: '+name);
        const loadedMs=performance.now()-start, samples=[];
        for(let i=0;i<60;i++){const t=performance.now();renderFrame();await flush();samples.push(performance.now()-t);}
        samples.sort((a,b)=>a-b);
        return {name,items:state.items.length,tiles:state.mapTiles.records.length,loadedMs,meanMs:samples.reduce((a,b)=>a+b,0)/samples.length,p95Ms:samples[Math.ceil(samples.length*.95)-1],draws:state.renderDiagnostics.glbRenderInfo.calls,triangles:state.renderDiagnostics.glbRenderInfo.triangles,canvas:[backend.renderer.domElement.width,backend.renderer.domElement.height],camera:cam.pos,terrainTiles:state.threeTerrain.visibleTileMap.size,waterTiles:state.threeOverlays.waterMap.size,nativeModels:[...state.glb.templateByGraphic.values()].filter(t=>t?.userData?.nativeFile).length,instances:state.glb.itemInstances.size,batched:state.glb.batchedItemLookup.size,errors:state.logs.filter(l=>/ERROR loading|3DI failed|GLB failed/i.test(l.msg)).map(l=>l.msg).slice(0,15)};
      })()`);
      results.push({...result,...memory(proc.pid),gpuMiB:gpuMemory()});console.log(runtime,kind,JSON.stringify(results.at(-1)));
    }
    return {runtime,kind,baseline,results};
  }finally{c?.close();try{execFileSync('taskkill',['/PID',String(proc.pid),'/T','/F'],{stdio:'ignore'});}catch(_){}await sleep(500);await fsp.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:250}).catch(()=>{});}
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const results=[];try{for(const runtime of ['Chrome','Electron'])for(const kind of process.env.MAPCORE_BENCH_SHORT?['webgl2']:['webgl2','webgpu']){results.push(await run(runtime,kind,base));fs.writeFileSync(path.join(root,'knowledge_base',process.env.MAPCORE_BENCH_SHORT?'electron-benchmark-diagnostic.json':'electron-benchmark.json'),JSON.stringify(results,null,2));}}finally{server.close();}})().catch(err=>{console.error(err);process.exitCode=1;});
