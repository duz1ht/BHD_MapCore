// Mission lighting shared by WebGL2 and WebGPU. Positions are in world metres.
globalThis.BHDSceneLighting=(()=>{
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  // FUN_0053e9f0 casts parallel rays through the wrapped CPT from height 255
  // to zero, stepping +0xb333 in X. A column blocks every ray up to its
  // highest intersection. Propagating that limit avoids 268M ray samples.
  function shadowGrid(height){
    const out=new Uint16Array(1024*1024);
    for(let row=0;row<out.length;row+=1024){
      let latestRay=-Infinity;
      for(let x=-179;x<1024;x++){
        const terrainHeight=height[row+(x&1023)]>>>8;
        const rayHeight=255-Math.ceil((x-latestRay)*65536/0xb333);
        if(x>=0)out[row+x]=Math.max(terrainHeight,rayHeight)*256;
        latestRay=Math.max(latestRay,x-Math.floor((255-terrainHeight)*0xb333/65536));
      }
    }
    return out;
  }
  // FUN_00540c80, FUN_00524200. Interpolate in the game's 16.16 coordinates.
  function solar(grid,x,y,z){
    const col=Math.floor(x)&1023,row=Math.floor(y)&1023;
    const fx=Math.floor((x-Math.floor(x))*65536),fy=Math.floor((y-Math.floor(y))*65536);
    const vertical=i=>{
      const a=grid[row*1024+i],b=grid[((row+1)&1023)*1024+i];
      return a*2+Math.floor((b-a)*fy/32768);
    };
    const a=vertical(col),b=vertical((col+1)&1023);
    const ceiling=(a+Math.floor((b-a)*fx/65536))*128;
    return 1-clamp(Math.floor((ceiling-Math.round(z*65536))/8),0,65536)/131072;
  }
  // One texel of exposure/interior data plus four position/color pairs.
  // A material supplies the first slot, and instanced draws add the instance ID.
  const columns=128,stride=9,capacity=columns*128;
  let table;
  function texture(T){
    if(!table){
      const data=new Float32Array(capacity*stride*4);
      data[0]=1; // slot zero: preview or object without mission lighting
      table=new T.DataTexture(data,columns*stride,capacity/columns,T.RGBAFormat,T.FloatType);
      table.needsUpdate=true;
    }
    return table;
  }
  function write(data,slot,sun,inside,lights){
    let i=slot*stride*4;
    data.fill(0,i,i+stride*4);data[i]=sun;data[i+1]=inside?1:0;data[i+2]=lights.length;
    for(const light of lights){
      i+=4;light.position.toArray(data,i);data[i+3]=light.radius*1.25;
      i+=4;data.set(light.color,i);
    }
  }
  function nearest(p,radius,lights){
    return lights.filter(l=>Math.max(Math.abs(l.position.x-p.x),Math.abs(l.position.y-p.y),Math.abs(l.position.z-p.z))<=radius+l.radius)
      .sort((a,b)=>a.position.distanceToSquared(p)-b.position.distanceToSquared(p)).slice(0,4);
  }
  function bind(root,slot){
    root.traverse(o=>{
      if(!o.isMesh)return;
      for(const m of [].concat(o.userData._viewModeOriginalMaterial||o.material)){
        const ref=BHDNativeLoader.materialFeatures(m)?.slot;
        if(ref)ref.value=slot;
      }
    });
  }
  // FUN_00475460 tests a 0.5 m sphere against the authored collision
  // bounds and planes in building order (FUN_00474f00).
  const fixedUnit=65536,probeRadius=0.5;
  function interiorAttachment(position,buildings,point){
    for(const building of buildings){
      if(!building.box.containsPoint(position))continue;
      point.copy(position).applyMatrix4(building.inverse).multiplyScalar(fixedUnit);
      const x=Math.round(point.x),y=Math.round(point.y),z=Math.round(point.z);
      const radius=probeRadius*fixedUnit/building.scale;
      for(const volume of building.volumes){
        const [minX,minY,minZ,maxX,maxY,maxZ]=volume.bounds;
        if(x+radius<minX||x-radius>maxX||y+radius<minY||y-radius>maxY||z+radius<minZ||z-radius>maxZ)continue;
        if(volume.planes.every(([nx,ny,nz,d])=>Math.floor((nx*x+ny*y+nz*z)/fixedUnit)+d<radius)){
          return {building:building.object,part:volume.part};
        }
      }
    }
    return null;
  }
  function rebuild(T,objects,sampleSun){
    const tex=texture(T),data=tex.image.data,lights=[],buildings=[],point=new T.Vector3();
    for(const o of objects){
      const volumes=o.template.userData.interiorVolumes;
      if(o.building&&volumes?.length){
        const box=new T.Box3();
        for(const {bounds} of volumes){
          box.expandByPoint(point.fromArray(bounds,0).divideScalar(fixedUnit));
          box.expandByPoint(point.fromArray(bounds,3).divideScalar(fixedUnit));
        }
        box.expandByScalar(probeRadius/o.scale).applyMatrix4(o.collisionMatrix);
        buildings.push({box,inverse:o.collisionMatrix.clone().invert(),scale:o.scale,volumes,object:o});
      }
    }
    buildings.sort((a,b)=>a.object.order-b.object.order);
    for(const o of objects){
      o.interiorAttachment=!o.building&&o.canEnter?interiorAttachment(o.position,buildings,point):null;
      for(const lamp of o.template.userData.localLights||[]){
        const position=new T.Vector3().fromArray(lamp.position).applyMatrix4(o.matrix);
        // FUN_004ec200 assigns a lamp's authored part to its own entity.
        // Lamps with no authored part inherit the emitter's room, if any.
        const owner=lamp.part?o:o.interiorAttachment?.building;
        const part=lamp.part||o.interiorAttachment?.part;
        lights.push({position,radius:lamp.radius*o.scale,color:lamp.color,owner,part});
      }
    }
    let interiors=0,shaded=0,lit=0;
    for(const o of objects){
      const attachment=o.interiorAttachment;
      const inside=attachment!==null;
      const sun=inside?0:sampleSun(o.position);
      // FUN_00523b50 / FUN_0050d230 select unowned lamps and lamps in
      // the attached part. Exterior surfaces have no room-specific lamps.
      const eligible=lights.filter(lamp=>!lamp.owner||
        (inside&&lamp.owner===attachment.building&&lamp.part===attachment.part));
      const local=nearest(o.position,(o.template.userData.modelRadius||0)*o.scale,eligible);
      if(inside)interiors++;else if(sun<1)shaded++;
      if(local.length)lit++;
      if(o.slot>0)write(data,o.slot,sun,inside,local);
    }
    tex.needsUpdate=true;
    return {objects:objects.length,interiors,shaded,lit,sources:lights.length};
  }
  // FUN_0050f280 / 0050f490, evaluated on the game's 62 Hz clock.
  class Adaptation{
    constructor(){this.reset();}
    reset(){this.visibility=0;this.value=64;this.target=64;this.step=0;this.acc=0;this.flash=0;this.glare=0;this.lastRay=-Infinity;this.visible=false;}
    update(dot,visible,strength,dt){
      const c=clamp(dot,0,1);
      this.acc+=clamp(dt,0,.1)*62;
      while(this.acc>=1){
        this.acc--;
        this.visibility=clamp(this.visibility+(visible?1:-1)/16,0,1);
        const v=this.visibility,q=Math.floor(c**8*v*65536)/65536;
        const flash=Math.floor(Math.floor(q*192)*strength);
        this.flash=flash>2?flash/255:0;
        const target=64-((Math.floor(Math.floor(q*q*v*40)*strength)*3)>>1);
        if(target!==this.target){this.target=target;this.step=Math.abs(target-this.value)/(target<this.value?8:124);}
        const delta=this.target-this.value;
        this.value+=Math.sign(delta)*Math.min(this.step,Math.abs(delta));
        this.glare=c**4*v*.5*strength;
      }
    }
  }
  return {shadowGrid,solar,texture,bind,rebuild,capacity,nearest,Adaptation};
})();
