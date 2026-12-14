const { app, BrowserWindow, Menu, protocol, net, ipcMain, dialog, session, screen, nativeTheme } = require('electron');
const path = require('node:path');
const { editorURL, createResourceAccess, registerResourceProtocol } = require('./resources.cjs');

const { registerMissionIPC,createMissionHistory } = require('./mission-files.cjs');
const {readWindowState,trackWindowState}=require('./window-state.cjs');
const {missionArgument,createExternalMissionQueue}=require('./desktop-ux.cjs');
const {editorPolicy,secureSession,secureContents,requireEditor}=require('./security.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true
} }]);

app.setName('BHD MapCore');
const packagedSmoke=app.isPackaged && process.argv.includes('--packaged-smoke');
const offlineTest = !app.isPackaged && process.argv.includes('--offline-test');
const resourceTest = packagedSmoke || (!app.isPackaged && process.argv.includes('--resource-test'));
const missionTest = !app.isPackaged && process.argv.includes('--mission-test');
const companionTest = !app.isPackaged && process.argv.includes('--companion-test');
const graphicsTest = !app.isPackaged && process.argv.find(arg=>arg.startsWith('--graphics-test='))?.split('=')[1];
const lifecycleTest = !app.isPackaged && process.argv.find(arg=>arg.startsWith('--lifecycle-test='))?.split('=')[1];
const testProfile = !app.isPackaged && process.argv.find(arg=>arg.startsWith('--test-profile='))?.slice('--test-profile='.length);
const instanceTest=!app.isPackaged && process.argv.includes('--desktop-instance-test');
if(lifecycleTest||instanceTest){if(!testProfile || !path.isAbsolute(testProfile))throw Error('Test requires an isolated profile');app.setPath('userData',testProfile);}
const desktopTest = !app.isPackaged && process.argv.includes('--desktop-test');
const securityTest=!app.isPackaged && process.argv.includes('--security-test');
const roundtripTest=!app.isPackaged && process.argv.includes('--roundtrip-test');
const cameraTest=(!app.isPackaged && process.argv.includes("--camera-test"));
const smokeTest = cameraTest || roundtripTest || securityTest || instanceTest || desktopTest || lifecycleTest || graphicsTest || offlineTest || resourceTest || missionTest || companionTest || (!app.isPackaged && process.argv.includes('--smoke-test'));
let missionSmoke, mainWindow, missionAccess;
const isEditor=contents=>mainWindow&&!mainWindow.isDestroyed()&&mainWindow.webContents===contents;
const externalMissions=createExternalMissionQueue((win,file)=>missionAccess.openPath(win,file));
const hasInstanceLock=(smokeTest&&!instanceTest) || app.requestSingleInstanceLock();
if(!hasInstanceLock){app.quit();}
else if(!smokeTest||instanceTest){
  app.setAppUserModelId('com.bhd.mapcore');
  externalMissions.enqueue(missionArgument(process.argv,process.cwd(),app.isPackaged));
  app.on('second-instance',(_event,argv,cwd)=>{
    if(mainWindow&&!mainWindow.isDestroyed()){if(mainWindow.isMinimized())mainWindow.restore();if(!smokeTest){mainWindow.show();mainWindow.focus();}}
    externalMissions.enqueue(missionArgument(argv,cwd,app.isPackaged));
  });
}

const titleBarHeight=38;
const titleBarColors={day:{color:'#f2f2f2',symbolColor:'#111111'},night:{color:'#11161f',symbolColor:'#ecf2ff'}};
const useTitleBarOverlay=process.platform==='win32';
const securePreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent:false,
  webviewTag:false
};

async function createWindow() {
  const persistent = !smokeTest || lifecycleTest;
  const displays=[screen.getPrimaryDisplay(),...screen.getAllDisplays().filter(d=>d.id!==screen.getPrimaryDisplay().id)];
  const windowState=persistent?readWindowState(app.getPath('userData'),displays):null;
  const win = new BrowserWindow({
    title: 'BHD MapCore',
    icon: path.join(__dirname,'mapcore.ico'),
    width: 1440,
    height: 900,
    ...windowState?.bounds,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    ...(useTitleBarOverlay?{titleBarStyle:'hidden',titleBarOverlay:{height:titleBarHeight,...titleBarColors[nativeTheme.shouldUseDarkColors?'night':'day']}}:{}),
    webPreferences: {
      ...securePreferences,
      preload: path.join(__dirname, 'preload.cjs'),
      ...(smokeTest && !lifecycleTest ? {partition:'mapcore-tests',backgroundThrottling:false} : {})
    }
  });

  mainWindow=win;
  win.on('closed',()=>{if(mainWindow===win)mainWindow=null;});
  // Keep the existing HTML menu and its shortcuts as the editor's UI.
  Menu.setApplicationMenu(null);
  secureContents(win.webContents,editorURL);

  if(persistent){
    const saveWindow=trackWindowState(win,app.getPath('userData'));
    let closing=false,approved=false;
    win.on('close',event=>{
      if(approved){saveWindow();return;}
      event.preventDefault();
      if(closing)return;closing=true;
      (async()=>{
        try{
          const allow=await win.webContents.executeJavaScript('window.DZMapEditor?.prepareDesktopClose?.() ?? false');
          if(!allow||win.isDestroyed())return;
          win.webContents.session.flushStorageData();
          approved=true;win.close();
        }catch(err){
          console.warn('Close verification failed:',err.message);
          if(!win.isDestroyed()){
            const result=await dialog.showMessageBox(win,{type:'warning',message:'The editor cannot verify unsaved changes.',detail:'Closing could discard your work.',buttons:['Cancel','Close anyway'],defaultId:0,cancelId:0});
            if(result.response===1){approved=true;win.close();}
          }
        }finally{closing=false;}
      })();
    });
    if(windowState.maximized)win.maximize();
  }
  if (!smokeTest) win.once('ready-to-show', () => win.show());
  let blockedRequests = 0;
  secureSession(win.webContents.session,()=>blockedRequests++,isEditor,editorURL);
  await win.loadURL(editorURL);
  if(!smokeTest||instanceTest)externalMissions.attach(win);

  if (smokeTest) {
    const result = await win.webContents.executeJavaScript(`editorBoot.then(() => ({
      title: document.title,
      menu: Boolean(document.querySelector('#menuBar')?.children.length),
      viewport: Boolean(document.getElementById('canvasWrap')),
      runtime: window.mapcoreDesktop?.runtime,
      platformRuntime: window.BHDPlatform?.runtime,
      folderResources: window.BHDPlatform?.usesFolderResources,
      platformPickers: Boolean(window.BHDPlatform?.canOpenMission && window.BHDPlatform?.canSaveMission),
      automaticRoot: Boolean(window.BHDPlatform?.automaticRoot),
      secureOrigin: window.isSecureContext,
      nodeAccess: typeof require !== 'undefined' || typeof process !== 'undefined',
      directoryPicker: typeof window.showDirectoryPicker,
      status: document.getElementById('status')?.textContent
    }))`);
    const prefs = win.webContents.getLastWebPreferences();
    const passed = (result.title === 'BHD MapCore' || (instanceTest && result.title.endsWith(' | BHD MapCore'))) && result.menu &&
      result.viewport && result.runtime === 'electron' && !result.nodeAccess &&
      result.platformRuntime === 'electron' && result.folderResources === true && result.platformPickers && result.automaticRoot && result.secureOrigin &&
      prefs.contextIsolation && prefs.sandbox && !prefs.nodeIntegration &&
      prefs.webSecurity;
    console.log('Electron smoke test:', JSON.stringify({ ...result,
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      securePreferences: passed
    }));
    if(cameraTest){
      const result=await require("./camera-smoke.cjs")(win);console.log("Camera smoke:",JSON.stringify(result));app.exit(passed?0:1);
    }else if(roundtripTest){
      const names=require('node:fs').readdirSync(path.join(app.getAppPath(),'resources','BHD','map_examples')).filter(n=>/\.bms$/i.test(n));
      const result=await require('./roundtrip-smoke.cjs')(win,names);
      console.log('Mission roundtrip:',JSON.stringify(result));app.exit(passed?0:1);
    }else if(securityTest){
      const result=await require('./security-smoke.cjs')(win);
      console.log('Security smoke:',JSON.stringify(result));app.exit(passed?0:1);
    }else if(instanceTest){
      const result=await require('./instance-smoke.cjs')(win,testProfile);
      console.log('Single instance:',JSON.stringify(result));app.exit(passed?0:1);
    } else if(desktopTest){
      const result=await require('./desktop-smoke.cjs')(win,missionAccess,app.getAppPath());
      console.log('Desktop UX:',JSON.stringify(result));
      app.exit(passed?0:1);
    } else if (lifecycleTest) {
      await require('./lifecycle-smoke.cjs')(win,lifecycleTest,app);
    } else if (graphicsTest) {
      const result = await require('./graphics-smoke.cjs')(win, graphicsTest);
      console.log('Graphics regression:', JSON.stringify({...result,blockedRequests}));
      app.exit(passed && blockedRequests===0 ? 0 : 1);
    } else if (companionTest) {
      const result = await missionSmoke.run(win);
      console.log('Companion smoke test:', JSON.stringify(result));
      app.exit(passed ? 0 : 1);
    } else if (missionTest) {
      const result = await missionSmoke.run(win);
      console.log('Mission smoke test:', JSON.stringify(result));
      app.exit(passed ? 0 : 1);
    } else if (resourceTest) {
      const resources = await require('./resources-smoke.cjs')(win);
      console.log('Resource smoke test:', JSON.stringify({ ...resources, blockedRequests }));
      const c = resources.catalogs, m = resources.map;
      if(packagedSmoke){
        const graphics=await require('./offline-smoke.cjs')(win);
        console.log('Packaged graphics:',JSON.stringify(graphics));
        if(!graphics.webgl2.pass||!graphics.webgpu.pass){app.exit(1);return;}
      }
      app.exit(passed && resources.secure && resources.folderMenuAbsent && resources.blocked.every(Boolean) && resources.blockedList && Object.values(c).every(n => n > 0) && m.name === 'SDM_01K.bms' && m.items === 652 && m.terrain === 'ready' && m.tilRecords === 161 && blockedRequests === 0 ? 0 : 1);
    } else if (offlineTest) {
      const offline = await require('./offline-smoke.cjs')(win);
      console.log('Offline graphics test:', JSON.stringify({ ...offline, blockedRequests }));
      app.exit(passed && offline.webgl2.pass && offline.webgpu.pass && blockedRequests === 0 ? 0 : 1);
    } else app.exit(passed ? 0 : 1);
  }
}

function fail(error) {
  console.error('BHD MapCore startup failed:', error);
  app.exit(1);
}

if(hasInstanceLock)app.whenReady().then(async () => {
  const appRoot = app.getAppPath();
  const resourceRoot = app.isPackaged ? path.join(process.resourcesPath, 'BHD')
    : path.join(appRoot, 'resources', 'BHD');
  const access = createResourceAccess(appRoot, resourceRoot);
  registerResourceProtocol(smokeTest && !lifecycleTest ? session.fromPartition("mapcore-tests").protocol : protocol, net, access, await editorPolicy(appRoot));
  ipcMain.handle('resources:list', (event, relative) => {
    requireEditor(event,editorURL,isEditor);
    return access.list(relative);
  });
  if (companionTest) missionSmoke = await require('./companion-smoke.cjs').createCompanionSmoke(resourceRoot);
  else if (missionTest) missionSmoke = await require('./mission-smoke.cjs').createMissionSmoke(resourceRoot);
  const history=await createMissionHistory(!smokeTest||lifecycleTest?app.getPath('userData'):null);
  missionAccess=registerMissionIPC(ipcMain, BrowserWindow, missionSmoke?.dialog || dialog, editorURL,isEditor,history);
  ipcMain.handle('desktop:titleBarTheme',(event,theme)=>{
    requireEditor(event,editorURL,isEditor);
    if(theme!=='day'&&theme!=='night')throw Error('Invalid title bar theme');
    if(useTitleBarOverlay)BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay({height:titleBarHeight,...titleBarColors[theme]});
  });
  ipcMain.handle('desktop:version',event=>{requireEditor(event,editorURL,isEditor);return app.getVersion();});
  ipcMain.handle('desktop:close',event=>{
    requireEditor(event,editorURL,isEditor);
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  ipcMain.handle('desktop:printEvents',async(event,report)=>{
    requireEditor(event,editorURL,isEditor);
    if(typeof report!=='string'||report.length>2*1024*1024)throw Error('Invalid event report');
    const printWindow=new BrowserWindow({parent:mainWindow,show:false,webPreferences:{...securePreferences,javascript:false}});
    secureContents(printWindow.webContents,'');
    try{const escaped=report.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
      await printWindow.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<meta http-equiv=\"Content-Security-Policy\" content=\"default-src \'none\'; style-src \'unsafe-inline\'\"><title>Event List</title><pre style=\"white-space:pre-wrap\">'+escaped+'</pre>'));
      await new Promise(resolve=>printWindow.webContents.print({},()=>resolve()));
    }finally{if(!printWindow.isDestroyed())printWindow.destroy();}
  });
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow().catch(fail);
  });
}).catch(fail);

app.on('window-all-closed', () => {
  if (!lifecycleTest && process.platform !== 'darwin') app.quit();
});
