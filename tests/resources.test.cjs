const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createResourceAccess} = require('../electron/resources.cjs');

test('resource access resolves only allowlisted roots, including spaces and binary files', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(),'mapcore-resources-'));
  t.after(() => fs.rm(base,{recursive:true,force:true}));
  const app = path.join(base,'app'), resources = path.join(base,'external','BHD');
  await fs.mkdir(path.join(app,'platform'),{recursive:true});
  await fs.mkdir(path.join(resources,'models'),{recursive:true});
  await fs.writeFile(path.join(app,'index.html'),'html');
  await fs.writeFile(path.join(app,'platform','filesystem.js'),'js');
  await fs.writeFile(path.join(app,'package.json'),'private');
  await fs.writeFile(path.join(resources,'models','A B.glb'),Buffer.from([1,2,3]));
  const access = createResourceAccess(app,resources);
  assert.equal(await access.resolve('index.html'),await fs.realpath(path.join(app,'index.html')));
  assert.equal(await access.resolve('resources/BHD/models/A B.glb'),await fs.realpath(path.join(resources,'models','A B.glb')));
  assert.deepEqual(await access.list('resources/BHD/models'),[{name:'A B.glb',kind:'file'}]);
  for (const value of ['package.json','electron/main.cjs','resources/BHD/../secret','resources/BHD/models/../../index.html','resources/BHD/C:/secret','resources/BHD/models\\secret','resources/BHD/models/NUL.txt','resources/BHD/models/A B.glb:stream','resources/BHD/models/.','resources/BHD/models/missing']) {
    await assert.rejects(access.resolve(value),undefined,value);
  }
  await assert.rejects(access.list('index.html'));
  const outside = path.join(base,'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside,'secret.txt'),'secret');
  await fs.symlink(outside,path.join(resources,'escape'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(access.resolve('resources/BHD/escape/secret.txt'));
  await assert.rejects(access.list('resources/BHD/escape'));
  assert.ok(!(await access.list('resources/BHD')).some(e=>e.name==='escape'));
});
