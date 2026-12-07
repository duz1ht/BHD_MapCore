const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

async function createMissionSmoke(resourceRoot) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mapcore-mission-smoke-'));
  const mis = path.join(dir, 'Test Map.mis'), bms = path.join(dir, 'Test Map.bms');
  const converted = path.join(dir, 'Converted.mis'), real = path.join(dir, 'SDM_01K.bms');
  await fs.copyFile(path.join(resourceRoot,'map_examples','SDM_01K.bms'),real);
  await fs.copyFile(path.join(resourceRoot,'map_examples','SDM_01K.til'),path.join(dir,'SDM_01K.til'));
  const original = await fs.readFile(real);
  const opens = [mis,bms,converted,real,null], saves = [mis,bms,converted,null];
  let openCount = 0, saveCount = 0;
  const dialog = {
    async showOpenDialog(_parent,options) {
      if(openCount>0)assert.equal(options.defaultPath,dir);
      const file = opens[openCount++];
      return {canceled:!file,filePaths:file?[file]:[]};
    },
    async showSaveDialog() {
      const file = saves[saveCount++];
      return {canceled:!file,filePath:file};
    }
  };
  async function run(win) {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        await editorBoot;
        const check = (condition, message) => {if(!condition) throw Error(message+'; '+statusEl.textContent);};
        await menuHandlers['file.new']();
        check(state.rawText && !state.currentMisFileHandle,'New mission failed');
        // Populate the minimal new mission with a valid terrain, leaving TIL empty.
        state.rawText = state.rawText.replace(/^\\s*terrain[ \\t]*$/m,'  terrain dvd1');
        const parsed = parseMIS(state.rawText);
        state.sectionBlocks = parsed.sectionBlocks; state.items = parsed.items;
        check(await menuHandlers['file.saveAsMis'](),'Save MIS failed');
        const firstId = state.currentMisFileHandle.id;
        check(await saveCurrentMap(),'Overwrite failed');
        check(state.currentMisFileHandle.id === firstId,'Save changed destination');
        await menuHandlers['file.open']();
        check(state.filename === 'Test Map.mis' && state.missionFormat === 'mis','Reopen MIS failed');
        check(await menuHandlers['file.saveAsBms'](),'Save BMS failed');
        await menuHandlers['file.open']();
        check(state.filename === 'Test Map.bms' && state.missionFormat === 'bms','Reopen BMS failed');
        check(await menuHandlers['file.saveAsMis'](),'Convert BMS to MIS failed');
        await menuHandlers['file.open']();
        check(state.filename === 'Converted.mis' && state.missionFormat === 'mis','Reopen converted MIS failed');
        check(!await menuHandlers['file.saveAsMis'](),'Cancel save failed');
        check(state.filename === 'Converted.mis','Cancel changed filename');
        await menuHandlers['file.open']();
        check(state.filename === 'SDM_01K.bms' && state.items.length === 652 && state.terrainLoad.phase === 'ready','Real mission open failed');
        await menuHandlers['file.open']();
        check(state.filename === 'SDM_01K.bms','Cancel open changed mission');
        const recent=await BHDPlatform.listRecentMissions();
        check(recent.map(x=>x.name).join('|')==='SDM_01K.bms|Converted.mis|Test Map.bms|Test Map.mis','Recent history order');
        const fileMenu=getMenuTree()[0].children;
        const openIndex=fileMenu.findIndex(x=>x.command==='file.open');
        check(fileMenu[openIndex+1].label==='Open Recent'&&fileMenu[openIndex+2].separator,'Open Recent menu position');
        check(fileMenu[openIndex+1].children.length===4,'Recent menu entries');
        await openRecentMission(recent[1].id);
        check(state.filename==='Converted.mis','Open Recent failed');
        check((await BHDPlatform.listRecentMissions())[0].name==='Converted.mis','Recent reopen order');
        await openRecentMission(recent[0].id);
        check(state.filename==='SDM_01K.bms','Reopen real map failed');

        return {new:true,overwrite:true,mis:true,bms:true,converted:true,canceled:true,realItems:state.items.length};
      })()`);
      assert.equal(openCount,5);
      assert.equal(saveCount,4);
      assert.equal((await fs.readFile(bms)).subarray(0,4).toString('hex'),'424d5311');
      assert.match(await fs.readFile(converted,'utf8'),/begin general_information/);
      assert.deepEqual(await fs.readFile(real),original);
      assert.deepEqual((await fs.readdir(dir)).sort(),['Converted.mis','SDM_01K.bms','SDM_01K.til','Test Map.bms','Test Map.mis']);
      return {...result,openCount,saveCount,originalUnchanged:true};
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
  }
  return {dialog,run};
}
module.exports = {createMissionSmoke};
