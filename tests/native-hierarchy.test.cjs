const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
let T;
test.before(async()=>{T=await import('three');});
const base=path.join(__dirname,'..','resources','BHD');
const context={};
for(const name of ['native-parser','catalog','native-loader'])vm.runInNewContext(fs.readFileSync(path.join(base,'native',name+'.js'),'utf8'),context);
const {parse}=context.BHDNativeParser;
const {buildLevelGeometry}=context.BHDNativeLoader;
const directory=path.join(base,'3d_items','3di');
const read=name=>{const b=fs.readFileSync(path.join(directory,name));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
test('all bundled 3DI LODs retain rest geometry, materials and rigid hierarchy',()=>{
  let lods=0,rigid=0,multi=0,triangles=0,maxError=0,invalidPivots=[];
  const point=new T.Vector3(),normal=new T.Vector3();
  for(const name of fs.readdirSync(directory).filter(n=>n.endsWith('.3di'))){
    const b=read(name),first=parse(b);
    for(let l=0;l<first.lodCount;l++){
      const m=l?parse(b,l):first,{group,meshes}=buildLevelGeometry(T,m);
      group.updateMatrixWorld(true);
      lods++;
      const parts=m.format==='GPM',nodes=[];
      group.traverse(o=>{if(o.userData.partIndex!==undefined)nodes[o.userData.partIndex]=o;});
      if(parts){
        rigid++;if(nodes.length>1)multi++;
        assert.equal(nodes.length,m.bones.length,name);
        for(const [i,node] of nodes.entries()){
          const p=m.bones[i].pivot,expected=new T.Vector3(-p[0],p[1],p[2]);
          if(node.userData.invalidAuthoredPivot){invalidPivots.push(name+":"+l+":"+i);assert.deepEqual(Array.from(node.userData.invalidAuthoredPivot),expected.toArray());expected.set(0,0,0);}
          assert.ok(node.getWorldPosition(point).distanceTo(expected)<1e-8,name+' pivot');
          const parent=m.bones[i].parent;
          const expectedParent=parent>=0&&parent<m.bones.length&&parent!==i?parent:-1;
          assert.equal(node.parent.userData.partIndex??-1,expectedParent,name+' parent '+i);
        }
      }else assert.equal(nodes.length,0,name+' skinned fallback');
      const buckets=new Map();
      for(const t of m.triangles){
        const key=(parts?t.group:-1)+':'+(m.materials[t.mat]?t.mat:-1);
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key).push(t.vi[0],t.vi[2],t.vi[1]);
      }
      assert.equal(meshes.length,buckets.size,name+' bucket count');
      for(const {mesh,mat} of meshes){
        const key=(mesh.parent.userData.partIndex??-1)+':'+mat,expected=buckets.get(key),g=mesh.geometry;
        assert.ok(expected,name+' material/part ownership');buckets.delete(key);
        assert.equal(g.index.count,expected.length,name+' index count');
        const p=g.attributes.position,n=g.attributes.normal,uv=g.attributes.uv,uv2=g.attributes.bhdUv2;
        for(let i=0;i<expected.length;i++){
          const old=expected[i],j=g.index.getX(i),v=m.vertices[old],a=m.normals[old];
          point.fromBufferAttribute(p,j).applyMatrix4(mesh.matrixWorld);
          const error=Math.max(Math.abs(point.x+v.y),Math.abs(point.y+v.x),Math.abs(point.z-v.z));
          maxError=Math.max(maxError,error);
          if(error>2e-5*Math.max(1,Math.abs(v.x),Math.abs(v.y),Math.abs(v.z)))assert.fail(name+' rest position '+error);
          normal.fromBufferAttribute(n,j);
          if(normal.x!==Math.fround(-a[1])||normal.y!==Math.fround(-a[0])||normal.z!==Math.fround(a[2]))assert.fail(name+' normal');
          if(uv.getX(j)!==Math.fround(v.u)||uv.getY(j)!==Math.fround(v.v)||uv2.getX(j)!==Math.fround(v.u2)||uv2.getY(j)!==Math.fround(v.v2))assert.fail(name+' UV');
        }
        triangles+=expected.length/3;g.dispose();
      }
      assert.equal(buckets.size,0,name+' unrendered bucket');
    }
  }
  assert.equal(lods,2216);assert.equal(rigid,1796);assert.equal(multi,413);
  assert.deepEqual(invalidPivots.sort(),["r_tun11.3di:0:2","r_tun2b.3di:0:2"]);
  console.log(JSON.stringify({lods,rigid,multi,triangles,maxError,invalidPivots}));
});
test('cloned bridge hierarchy rotates children around parent pivot without mutating original',()=>{
  const m=parse(read('brdg02xa.3di')),original=buildLevelGeometry(T,m).group;
  const clone=original.clone(true);
  const parent=clone.getObjectByName('native-part-1'),child=clone.getObjectByName('native-part-2');
  const point=new T.Vector3(),pivot=new T.Vector3();
  clone.updateMatrixWorld(true);const before=child.getWorldPosition(point).clone();parent.getWorldPosition(pivot);
  parent.rotation.z=Math.PI/2;clone.updateMatrixWorld(true);
  const expected=before.clone().sub(pivot).applyAxisAngle(new T.Vector3(0,0,1),Math.PI/2).add(pivot);
  assert.ok(child.getWorldPosition(point).distanceTo(expected)<1e-8);
  original.updateMatrixWorld(true);
  assert.ok(original.getObjectByName('native-part-2').getWorldPosition(point).distanceTo(before)<1e-8);
  original.traverse(o=>{if(o.isMesh)o.geometry.dispose();});
});

test('native procedural channels, alignment and instance isolation',()=>{
  const {applyProcedures,channelValue,proceduralControls}=context.BHDNativeLoader;
  assert.equal(channelValue({type:0x18,lo:-4096},[],0),-1048576);
  const ch={type:0x71,index:0,lo:-4096,hi:4096};
  assert.equal(channelValue(ch,[0],0),-1048576);
  assert.equal(channelValue(ch,[.5],0),0);
  assert.equal(channelValue(ch,[1],0),1048576);
  assert.equal(channelValue({type:0x34,index:0,rate:256,lo:0,hi:16384},[],.25),1048576);
  const m=parse(read('mwalg.3di')),root=buildLevelGeometry(T,m).group;
  assert.deepEqual(Array.from(m.controls),['DOOR_00']);
  assert.equal(m.alignments.length,3);
  assert.deepEqual(Array.from(proceduralControls(root)),['DOOR_00']);
  const clone=root.clone(true),left=clone.getObjectByName('native-part-1'),right=clone.getObjectByName('native-part-2');
  applyProcedures(T,root);applyProcedures(T,clone,{DOOR_00:1});
  clone.updateMatrixWorld(true);root.updateMatrixWorld(true);
  // Native door control 4096/16384 turn: a quarter turn. Second leaf
  // is mirrored by the authored alignment matrix.
  const a=new T.Matrix4().makeRotationY(-Math.PI/2),b=new T.Matrix4().makeRotationY(Math.PI/2);
  for(const [node,expected] of [[left,a],[right,b]]){
    const rotation=new T.Matrix4().extractRotation(node.matrixWorld);
    for(let j=0;j<16;j++)assert.ok(Math.abs(rotation.elements[j]-expected.elements[j])<1e-6,'door matrix '+node.name+' '+j);
    assert.ok(node.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3().fromArray(node.userData.pivot))<1e-6);
  }
  assert.ok(root.getObjectByName('native-part-1').quaternion.angleTo(new T.Quaternion())<1e-6);
  applyProcedures(T,clone);clone.updateMatrixWorld(true);
  assert.ok(left.quaternion.angleTo(new T.Quaternion())<1e-6);
  root.traverse(o=>{if(o.isMesh)o.geometry.dispose();});
});
test('all procedural LODs evaluate finite transforms at neutral and sampled controls',()=>{
  const {applyProcedures}=context.BHDNativeLoader;
  let models=0,lods=0,applied=0,unsupported=0,records=0;
  for(const name of fs.readdirSync(directory).filter(n=>n.endsWith('.3di'))){
    const b=read(name),base=parse(b);let has=false;
    for(let l=0;l<base.lodCount;l++){
      const m=l?parse(b,l):base,active=m.procedures.filter(r=>r.flags&1);
      if(!active.length)continue;has=true;lods++;records+=active.length;
      const {group}=buildLevelGeometry(T,m);
      const controls=Object.fromEntries(m.controls.filter(Boolean).map(n=>[n,.37]));
      for(const [v,t] of [[{},0],[controls,1.25]]){
        const result=applyProcedures(T,group,v,t);group.updateMatrixWorld(true);
        assert.equal(result.applied+result.unsupported,active.length,name);
        group.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite),name+' nonfinite '+o.name));
        if(t){applied+=result.applied;unsupported+=result.unsupported;}
      }
      group.traverse(o=>{if(o.isMesh)o.geometry.dispose();});
    }
    if(has)models++;
  }
  assert.equal(lods,211);assert.equal(models,82);assert.equal(records,713);assert.equal(applied,680);assert.equal(unsupported,33);
  console.log(JSON.stringify({models,lods,records,applied,unsupported}));
});
