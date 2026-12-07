const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('mapcoreDesktop', Object.freeze({
  runtime: 'electron',
  titleBarOverlay: process.platform==='win32',
  setTitleBarTheme:theme=>ipcRenderer.invoke('desktop:titleBarTheme',theme),
  closeWindow:()=>ipcRenderer.invoke('desktop:close'),
  printEvents:report=>ipcRenderer.invoke('desktop:printEvents',report),
  listResources: relative => ipcRenderer.invoke('resources:list', relative),
  openMission: () => ipcRenderer.invoke('mission:open'),
  appVersion:()=>ipcRenderer.invoke('desktop:version'),
  listRecentMissions:()=>ipcRenderer.invoke('mission:listRecent'),
  openRecentMission:id=>ipcRenderer.invoke('mission:openRecent',id),
  recordOpenedMission:id=>ipcRenderer.invoke('mission:recordOpened',id),
  saveMission: (format, name, previous) => ipcRenderer.invoke('mission:save', format, name, previous),
  readMission: id => ipcRenderer.invoke('mission:read', id),
  writeMission: (id, bytes) => ipcRenderer.invoke('mission:write', id, bytes),
  openAsset: (type, id) => ipcRenderer.invoke('mission:openAsset', type, id),
  findCompanion: (id, type) => ipcRenderer.invoke('mission:findCompanion', id, type),
  findReference: id => ipcRenderer.invoke('mission:findReference', id),
  readDependency: (id, relative) => ipcRenderer.invoke('mission:readDependency', id, relative),
  referenceLocation: (id, glbId) => ipcRenderer.invoke('mission:referenceLocation', id, glbId),
  writeProject: (id, bytes, til, sidecar, removeReference) => ipcRenderer.invoke('mission:writeProject', id, bytes, til, sidecar, removeReference)
}));

// Only actual OS file drops handled in the isolated preload can grant paths.
window.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';}},true);
window.addEventListener('drop',async event=>{
  if(!event.dataTransfer?.types.includes('Files'))return;
  event.preventDefault();
  if(!event.isTrusted)return;
  const files=[...event.dataTransfer.files];
  const report=message=>window.dispatchEvent(new CustomEvent('mapcore-drop-error',{detail:message}));
  if(files.length!==1||! /\.(mis|bms)$/i.test(files[0].name)){report('Drop one MIS or BMS mission file.');return;}
  const selected=webUtils.getPathForFile(files[0]);
  if(!selected)return;
  try{const handle=await ipcRenderer.invoke('mission:dropped',selected);window.dispatchEvent(new CustomEvent('mapcore-drop-mission',{detail:JSON.stringify(handle)}));}
  catch(err){report('Cannot open dropped mission: '+err.message);}
},true);
