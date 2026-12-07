const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {restoreBounds,readWindowState,writeWindowState}=require('../electron/window-state.cjs');
const primary={workArea:{x:0,y:0,width:1920,height:1040}};
const secondary={workArea:{x:-1920,y:0,width:1920,height:1080}};
test('restores normal bounds on connected displays and recenters disconnected windows',()=>{
  const saved={x:-1800,y:100,width:1180,height:780};
  assert.deepEqual(restoreBounds(saved,[primary,secondary]),saved);
  const result=restoreBounds(saved,[primary]);
  assert.deepEqual(result,{x:370,y:130,width:1180,height:780});
  assert.deepEqual(restoreBounds({x:1800,y:900,width:3000,height:3000},[primary]),primary.workArea);
  assert.deepEqual(restoreBounds({x:NaN,y:0,width:10,height:10},[primary]),{x:240,y:70,width:1440,height:900});
});
test('persists normal bounds and maximized state; recovers invalid settings',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mapcore-window-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const saved={bounds:{x:100,y:100,width:1180,height:780},maximized:true};
  writeWindowState(dir,saved);
  assert.deepEqual(readWindowState(dir,[primary]),saved);
  fs.writeFileSync(path.join(dir,'window-state.json'),'broken');
  assert.equal(readWindowState(dir,[primary]).maximized,false);
  assert.deepEqual(fs.readdirSync(dir),['window-state.json']);
});
