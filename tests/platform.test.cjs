const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'platform/filesystem.js'), 'utf8');

function loadPlatform(window, extra = {}) {
  const context = { window, Blob, URL, setTimeout, ...extra };
  vm.runInNewContext(source, context);
  return context.BHDPlatform;
}

test('detects all runtimes and missing browser picker capabilities', () => {
  for (const [protocol, marker, runtime, usesFolder] of [
    ['file:', undefined, 'browser-file', true],
    ['https:', undefined, 'browser-web', false],
    ['file:', {runtime:'electron'}, 'electron', true]
  ]) {
    const platform = loadPlatform({location:{protocol}, mapcoreDesktop:marker});
    assert.equal(platform.runtime, runtime);
    assert.equal(platform.usesFolderResources, usesFolder);
    assert.equal(platform.canPickDirectory, false);
    assert.equal(platform.canOpenFile, false);
    assert.equal(platform.canSaveFile, false);
  }
});

test('delegates directory, open and save pickers and preserves cancellation', async () => {
  const handle = {name:'map.mis'};
  const options = {startIn:handle};
  const canceled = Object.assign(new Error('Canceled'), {name:'AbortError'});
  const window = {
    location:{protocol:'file:'},
    showDirectoryPicker(opts) { assert.equal(opts, options); return handle; },
    showOpenFilePicker(opts) { assert.equal(opts, options); return [handle]; },
    showSaveFilePicker(opts) { assert.equal(opts, options); return Promise.reject(canceled); }
  };
  const p = loadPlatform(window);
  assert.ok(p.canPickDirectory && p.canOpenFile && p.canSaveFile);
  assert.equal(await p.pickDirectory(options), handle);
  assert.equal((await p.openFiles(options))[0], handle);
  await assert.rejects(p.saveFile(options), error => error === canceled);
});

test('reads nested resources and enumerates opaque directory handles', async () => {
  const file = new File(['hello'], 'test.mis');
  const fileHandle = {kind:'file', name:file.name, async getFile(){return file;}};
  const dir = {
    kind:'directory',
    async getFileHandle(name){assert.equal(name,file.name);return fileHandle;},
    async *entries(){yield [file.name,fileHandle];}
  };
  const root = {async getDirectoryHandle(name){assert.equal(name,'resources');return dir;}};
  const p = loadPlatform({location:{protocol:'file:'}});
  assert.equal(await p.directoryAt(root,['resources']),dir);
  assert.equal(await p.readFile(fileHandle),file);
  assert.equal(await (await p.readRelativeFile(root,'resources/test.mis')).text(),'hello');
  for await (const [name, handle] of p.entries(dir)) {
    assert.equal(name,file.name);assert.equal(handle,fileHandle);
  }
  await assert.rejects(p.readRelativeFile(root,'missing/test.mis'));
});

test('writes binary and text, closes on success, aborts on write failure', async () => {
  const p = loadPlatform({location:{protocol:'file:'}});
  for (const data of ['text', new Uint8Array([1,2,3])]) {
    const events = [];
    const handle = {async createWritable(){return {
      async write(value){assert.equal(value,data);events.push('write');},
      async close(){events.push('close');},
      async abort(){events.push('abort');}
    };}};
    await p.writeFile(handle,data);
    assert.deepEqual(events,['write','close']);
  }
  const error = new Error('disk error');
  let aborted = false;
  await assert.rejects(p.writeFile({async createWritable(){return {
    async write(){throw error;},async abort(){aborted=true;}
  };}}, 'text'), e => e === error);
  assert.equal(aborted,true);
});

test('delegates resource fetch and browser download fallback', async () => {
  const link = {click(){this.clicked=true;}};
  const response = {ok:true};
  let revoked;
  const p = loadPlatform({location:{protocol:'https:'},fetch(url,options){
    assert.equal(url,'resources/map');assert.equal(options.method,'HEAD');return response;
  }}, {document:{createElement(){return link;}},URL:{
    createObjectURL(blob){assert.equal(blob.size,3);return 'blob:test';},
    revokeObjectURL(url){revoked=url;}
  },setTimeout(fn){fn();}});
  assert.equal(await p.fetchResource('resources/map',{method:'HEAD'}),response);
  p.download('map.bms',new Uint8Array([1,2,3]),'application/octet-stream');
  assert.equal(link.download,'map.bms');assert.ok(link.clicked);assert.equal(revoked,'blob:test');
  assert.equal(p.fileSource({name:'map.glb'}),'map.glb');
});

test('editor no longer calls browser-specific filesystem APIs directly', () => {
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.match(html,/src="platform\/filesystem\.js"/);
  assert.doesNotMatch(html,/show(?:OpenFile|SaveFile|Directory)Picker|getDirectoryHandle|getFileHandle|createWritable|\.getFile\(|window\.location\.protocol/);
});

test('Electron uses automatic root and native resource adapter without a browser folder picker', async () => {
  const requests = [];
  const p = loadPlatform({
    location:{protocol:'app:'},
    mapcoreDesktop:{runtime:'electron', async listResources(relative){
      assert.equal(relative,'resources/BHD/models');
      return [{name:'A B.glb',kind:'file'}];
    }},
    async fetch(url){
      requests.push(url);
      return {ok:true, async blob(){return new Blob([new Uint8Array([1,2,3])]);}};
    }
  }, {File});
  assert.equal(p.runtime,'electron');
  assert.equal(p.usesFolderResources,true);
  assert.ok(p.automaticRoot);
  assert.equal(p.canPickDirectory,false);
  const dir = await p.directoryAt(p.automaticRoot,['resources','BHD','models']);
  for await (const [name,handle] of p.entries(dir)) {
    assert.equal(name,'A B.glb');
    assert.equal((await p.readFile(handle)).size,3);
  }
  assert.equal((await p.readRelativeFile(p.automaticRoot,'resources/BHD/models/A B.glb')).size,3);
  assert.deepEqual(requests,['/resources/BHD/models/A%20B.glb','/resources/BHD/models/A%20B.glb']);
});

test('native mission picker, read and write use opaque handles, while companions retain browser adapter', async () => {
  const handle = {name:'map.mis',id:'test-token',nativeMission:true};
  let written, companionOptions, canceled = false;
  const p = loadPlatform({
    location:{protocol:'app:'},
    mapcoreDesktop:{runtime:'electron',openMission:async()=>canceled?null:handle,
      saveMission:async(format,name,previous)=>{assert.equal(format,'mis');assert.equal(name,'map.mis');assert.equal(previous,handle.id);return canceled?null:handle;},
      readMission:async id=>{assert.equal(id,handle.id);return {bytes:new Uint8Array([1,2]),lastModified:123};},
      writeMission:async(id,bytes)=>{assert.equal(id,handle.id);written=Array.from(bytes);}
    },
    showSaveFilePicker(options){companionOptions=options;return 'browser companion';}
  }, {File,TextEncoder,Uint8Array,ArrayBuffer,DOMException});
  assert.ok(p.canOpenMission && p.canSaveMission);
  assert.equal((await p.openMission({}))[0],handle);
  assert.equal(await p.saveMission('mis',{suggestedName:'map.mis',startIn:handle}),handle);
  assert.equal((await p.readFile(handle)).size,2);
  await p.writeFile(handle,'abc');assert.deepEqual(written,[97,98,99]);
  await p.writeFile(handle,new Uint8Array([4,5,6]).subarray(1));assert.deepEqual(written,[5,6]);
  assert.equal(await p.saveFile({suggestedName:'map.til',startIn:handle}),'browser companion');
  assert.equal(companionOptions.startIn,undefined);
  canceled=true;
  await assert.rejects(p.openMission({}),{name:'AbortError'});
  await assert.rejects(p.saveMission('mis',{suggestedName:'map.mis',startIn:handle}),{name:'AbortError'});
});
