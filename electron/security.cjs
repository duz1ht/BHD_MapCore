const {createHash}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const path=require('node:path');

const scripts=new Set([
  'platform/filesystem.js',
  'resources/BHD/native/catalog.js',
  'resources/BHD/native/native-parser.js',
  'resources/BHD/native/native-loader.js',
  'resources/BHD/native/environment.js',
  'resources/BHD/native/scene-lighting.js',
  'resources/BHD/native/terrain-rendering.js',
  'resources/BHD/native/renderer-backend.js',
  'resources/BHD/vendor/three-r187.js'
]);
const assetExtensions=new Set(['.3di','.glb','.bin','.pcx','.dds','.tga','.png','.jpg','.jpeg','.webp','.avif','.bmp','.ktx2','.svg','.aip','.ain','.wac','.cpt','.trn','.env','.mis','.bms','.til','.txt','.def']);
function resourceType(relative){
  if(relative==='index.html')return 'text/html; charset=utf-8';
  if(scripts.has(relative))return 'text/javascript; charset=utf-8';
  const extension=path.extname(relative).toLowerCase();
  if(!relative.startsWith('resources/BHD/')||!assetExtensions.has(extension))return null;
  return ({'.def':'text/plain; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.bmp':'image/bmp'})[extension]||'application/octet-stream';
}
async function editorPolicy(appRoot){
  const html=(await readFile(path.join(appRoot,'index.html'),'utf8')).replace(/\r\n?/g,'\n');
  const inline=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m=>! /\bsrc\s*=/.test(m[1]));
  const hashes=inline.map(m=>"'sha256-"+createHash('sha256').update(m[2]).digest('base64')+"'");
  return [
    "default-src 'none'", "script-src 'self' "+hashes.join(' '), "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "connect-src 'self' blob: data:",
    "font-src 'self' data:", "object-src 'none'", "frame-src 'none'", "frame-ancestors 'none'",
    "base-uri 'none'", "form-action 'none'", "worker-src 'none'"
  ].join('; ');
}
function secureSession(session,onBlocked=()=>{},isEditor=()=>false,editorURL='app://mapcore/index.html'){
  // Pointer lock is needed for the viewport camera; all other permissions remain denied.
  const allowed=(wc,permission,details)=>permission==='pointerLock' && !!wc &&
    isEditor(wc) && wc.getURL()===editorURL && details?.isMainFrame===true &&
    details.requestingUrl===editorURL;
  session.setPermissionRequestHandler((wc,permission,callback,details)=>callback(allowed(wc,permission,details)));
  session.setPermissionCheckHandler((wc,permission,origin,details)=>
    origin==='app://mapcore' && allowed(wc,permission,details));
  session.setDevicePermissionHandler(()=>false);
  session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*','ftp://*/*']},(details,callback)=>{
    onBlocked(details);callback({cancel:true});
  });
}
function secureContents(contents,editorURL){
  contents.on('will-navigate',(event,url)=>{if(url!==editorURL)event.preventDefault();});
  contents.on('will-frame-navigate',(event,details)=>{if(!details.isMainFrame||details.url!==editorURL)event.preventDefault();});
  contents.on('will-attach-webview',event=>event.preventDefault());
  contents.setWindowOpenHandler(()=>({action:'deny'}));
}
function requireEditor(event,editorURL,isEditor){
  if(!event.senderFrame||event.senderFrame!==event.sender.mainFrame||event.senderFrame.url!==editorURL||!isEditor(event.sender))
    throw Error('Unauthorized editor request');
}
module.exports={resourceType,editorPolicy,secureSession,secureContents,requireEditor};
