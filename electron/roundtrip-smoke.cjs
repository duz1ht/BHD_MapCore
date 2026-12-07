// Validate the original editor codecs on all shipped example missions.
module.exports=async function testRoundtrip(win,names){
  return win.webContents.executeJavaScript(`(async()=>{
    await editorBoot;
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const read=name=>BHDPlatform.readRelativeFile(BHDPlatform.automaticRoot,'resources/BHD/map_examples/'+name);
    const results=[];
    for(const name of ${JSON.stringify(names)}){
      const original=parseBms(await (await read(name)).arrayBuffer());
      const text=bmsToMisText(original);
      const parsed=parseMIS(text);
      const rebuilt=parseMIS(rebuildMIS(text,parsed.items,parsed.sectionBlocks));
      check(parsed.items.length===rebuilt.items.length,name+': MIS item count');
      original.fingerprint=bmsMissionFingerprint(parsed);
      const compiled=compileBms(text,original),bms=parseBms(compiled);
      check(compiled.every((v,i)=>v===original.bytes[i])&&compiled.length===original.bytes.length,name+": original BMS bytes");
      const converted=bmsToMisText(bms),round=parseMIS(converted);
      bms.fingerprint=bmsMissionFingerprint(round);
      const preserved=compileBms(converted,bms);
      check(preserved.length===compiled.length&&preserved.every((v,i)=>v===compiled[i]),name+': unchanged BMS bytes');
      const originalCount=parsed.items.filter(i=>!isMapTileItem(i)).length;
      const convertedCount=round.items.filter(i=>!isMapTileItem(i)).length;
      check(originalCount===convertedCount,name+': BMS entity count '+originalCount+' != '+convertedCount);
      // Compare orientation by entity identity, not file order: BMS sorts
      // entities by category and type and regenerates area-trigger markers.
      const angles=i=>[Number(i.heading)||0,Number(i.pitch)||0];
      const entityIdentity=i=>[Number(i.kv.type_id)%100000,Number(i.kv.id)||0];
      const key=i=>entityIdentity(i).join(':');
      const eligible=i=>!isMapTileItem(i)&&Number(i.kv.type_id)%100000!==6013;
      const angleMap=(items,convert)=>{const map=new Map();for(const i of items.filter(eligible)){
        const k=key(i),v=convert(angles(i));if(!map.has(k))map.set(k,[]);map.get(k).push(v.join(','));
      }return JSON.stringify([...map].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>[k,v.sort()]));};
      const identity=a=>a,encoded=([h,p])=>[Math.trunc(h)%360,(Math.trunc(p)<<16)>>16];
      check(angleMap(parsed.items,identity)===angleMap(rebuilt.items,identity),name+': MIS orientation roundtrip');
      check(angleMap(parsed.items,encoded)===angleMap(round.items,identity),name+': BMS orientation roundtrip');
      const orientations=parsed.items.filter(eligible).length;
      const tilFile=await read(name.replace(/\\.bms$/i,'.til')).catch(()=>null);
      const til=tilFile?parseTil(await tilFile.arrayBuffer()):{records:[],headerReserved:0};
      state.mapTiles.headerReserved=til.headerReserved;
      const normalized=til.records.map(r=>({...r,legacyFileFlags:r.flags}));
      const output=parseTil(serializeTil(normalized));
      const signature=records=>records.map(r=>[r.x,r.y,r.tileIndex,r.flags,r.reserved].join(',')).sort().join(';');
      check(signature(til.records)===signature(output.records)&&til.headerReserved===output.headerReserved,name+': TIL content');
      results.push({name,misItems:parsed.items.length,bmsEntities:convertedCount,events:bms.events.length,tiles:til.records.length,bmsBytes:compiled.length,orientations});
    }
    check(parseTil(serializeTil([])).records.length===0,'Empty TIL serialization');
    return results;
  })()`);
};
