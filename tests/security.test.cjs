const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resourceType,requireEditor,editorPolicy}=require('../electron/security.cjs');
const path=require('node:path');

test('resource policy serves only trusted code entry points and known asset types',async()=>{
  assert.match(resourceType('index.html'),/^text\/html/);
  assert.match(resourceType('resources/BHD/vendor/three-r187.js'),/^text\/javascript/);
  assert.match(resourceType('resources/BHD/native/environment.js'),/^text\/javascript/);
  assert.equal(resourceType('resources/BHD/native/unknown.js'),null);
  for(const name of ['items.def','otheritems.def','weapon.def','addeweap.def'])assert.equal(resourceType('resources/BHD/items_lists/'+name),'text/plain; charset=utf-8');
  assert.equal(resourceType('resources/BHD/items_lists/otheritems.js'),null);
  assert.equal(resourceType('resources/BHD/items_lists/itemsDef.js'),null);
  assert.equal(resourceType('resources/BHD/items_lists/unknown.js'),null);
  assert.equal(resourceType('resources/BHD/evil.html'),null);
  assert.equal(resourceType('package.json'),null);
  assert.equal(resourceType('resources/BHD/models/Model.GLB'),'application/octet-stream');
  const policy=await editorPolicy(path.join(__dirname,'..'));
  assert.match(policy,/script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'/);
  assert.doesNotMatch(policy,/'unsafe-eval'/);
  assert.match(policy,/frame-src 'none'/);
});
test('IPC rejects non-editor windows, child frames and unexpected origins',()=>{
  const url='app://mapcore/index.html',mainFrame={url},sender={mainFrame};
  const check=event=>requireEditor(event,url,contents=>contents===sender);
  assert.doesNotThrow(()=>check({sender,senderFrame:mainFrame}));
  assert.throws(()=>check({sender,senderFrame:{url}}));
  assert.throws(()=>check({sender,senderFrame:null}));
  const other={mainFrame:{url}};
  assert.throws(()=>check({sender:other,senderFrame:other.mainFrame}));
  mainFrame.url='https://example.invalid/';
  assert.throws(()=>check({sender,senderFrame:mainFrame}));
});

test('pointer lock is granted only to the registered editor main frame',()=>{
  const {secureSession}=require('../electron/security.cjs');
  const handlers={};
  const session={setPermissionRequestHandler:f=>handlers.request=f,setPermissionCheckHandler:f=>handlers.check=f,setDevicePermissionHandler:f=>handlers.device=f,webRequest:{onBeforeRequest(){}}};
  const url='app://mapcore/index.html',wc={getURL:()=>url},details={isMainFrame:true,requestingUrl:url};
  secureSession(session,()=>{},sender=>sender===wc,url);
  const request=(sender,permission,d)=>{let value;handlers.request(sender,permission,v=>value=v,d);return value;};
  assert.equal(request(wc,'pointerLock',details),true);
  assert.equal(handlers.check(wc,'pointerLock','app://mapcore',details),true);
  assert.equal(request(wc,'media',details),false);
  assert.equal(request(wc,'pointerLock',{...details,isMainFrame:false}),false);
  assert.equal(request({getURL:()=>url},'pointerLock',details),false);
  assert.equal(request(wc,'pointerLock',{...details,requestingUrl:'https://example.invalid'}),false);
  assert.equal(handlers.check(wc,'pointerLock','https://example.invalid',details),false);
  assert.equal(handlers.device(),false);
});
