const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/surface-travel.js'),'utf8');
const player=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/player.js'),'utf8');
test('scan clicks use a visible hop or connected path, never an unconnected straight-line shortcut',()=>{
  const ctx={S:[0,1,2,3].map(id=>({id})),NB:{0:[1],1:[0,2],2:[1],3:[]},visibleFromCur:()=>false};
  vm.createContext(ctx);vm.runInContext(player.slice(player.indexOf('function scanFlightPath'),player.indexOf('async function goTo1')),ctx);
  assert.deepEqual(Array.from(ctx.scanFlightPath(0,2)),[0,1,2]);assert.equal(ctx.scanFlightPath(0,3),null);
  ctx.visibleFromCur=()=>true;assert.deepEqual(Array.from(ctx.scanFlightPath(0,2)),[0,2]);
});
class Vector{
  constructor(x=0,y=0,z=0){this.set(x,y,z)}set(x,y,z){Object.assign(this,{x,y,z});return this}
  copy(v){return this.set(v.x,v.y,v.z)}add(v){return this.set(this.x+v.x,this.y+v.y,this.z+v.z)}
  lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}
  normalize(){const n=Math.sqrt(this.lengthSq())||1;return this.set(this.x/n,this.y/n,this.z/n)}
  crossVectors(a,b){return this.set(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x)}
}
async function simulateFlight(scans,ids,cameraPath,prewarm=async()=>{}){
  let now=0,startCount=0;const loaded=[],pairs=[],blends=[],positions=[],heights=[],cameraYs=[],headings=[],heldFrames=[];
  const ctx={lost:false,mobile:false,holdView:{visible:false},holdUniforms:{uPhoto:{},uPhotoYaw:{},uOpacity:{}},THREE:{Vector3:Vector},S:scans,
    performance:{now:()=>now},panoramaBlobs:new Map(),panoramas:new Map(),cache:new Map(),warm:new Map(),
    prewarm,panorama:async id=>{loaded.push(id);ctx.panoramas.set(id,{atlas:id,bytes:1})},applyPair:(a,b)=>pairs.push([a,b]),resize(){},
    camera:{position:new Vector(),aspect:1,lookAt(){}},scene:{},el:{style:{}},
    bgUniforms:Object.fromEntries(['uForward','uRight','uUp','uTan'].map(k=>[k,{value:new Vector()}])),panoUniforms:{uBlend:{value:0}},
    world:{visible:true},prepareGroundPhotos:()=>0,
    renderer:{initTexture(){},render(){blends.push(ctx.panoUniforms.uBlend.value);if(ctx.holdView.visible)heldFrames.push([now,ctx.camera.position.x,ctx.holdUniforms.uPhoto.value])}},onPose:(p,pose)=>{if(p){headings.push(pose.yaw);positions.push(p.x);heights.push(p.z);cameraYs.push(p.y)}},
    requestAnimationFrame:f=>queueMicrotask(()=>{now+=50;f(now)})};
  vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('  const TRAVEL_EYE_OFFSET'),source.indexOf('  return{flyRoute};')),ctx);
  const stats={},release=await ctx.flyRoute(ids,{cameraPath,yaw:0,pitch:0,hfov:90},900,stats,()=>startCount++);
  return {ctx,stats,release,loaded,pairs,blends,positions,heights,cameraYs,headings,startCount,heldFrames};
}
test('long flights use intermediate photos while the camera stays on its route',async()=>{
  const scans=[0,8,16,24].map((x,id)=>({id,x,y:id===1||id===2?1:0,z:1.6}));
  const f=await simulateFlight(scans,[0,3]);
  assert.deepEqual(Array.from(f.stats.photoScans),[0,1,2,3]);
  assert.deepEqual(f.pairs,[[0,0]]);
  assert(f.cameraYs.every(y=>y===0));
  f.release();
});
test('short mesh flights cross intermediate scans with only their endpoint photos',async()=>{
  const {ctx,stats,release,loaded,pairs,blends,positions,heights,startCount}=await simulateFlight(
    [0,1,2,3].map(x=>({id:x,x,y:0,z:1.6})),[0,1,2,3]);
  assert.equal(stats.renderer,'fixed-textured-mesh');
  assert.equal(ctx.world.visible,true);
  assert.equal(stats.eyeHeightOffset,1.6);
  assert(heights.every(height=>height===3.2),'the eye stays at walking height across level scans');
  assert.deepEqual(loaded,[0,3]);assert.deepEqual(pairs,[[0,0]]);assert.equal(startCount,1);
  assert(positions.some(x=>x>1&&x<2));assert.equal(positions.at(-1),3);
  for(let i=1;i<blends.length;i++)assert(blends[i]>=blends[i-1]);
  assert.equal(stats.targetFlightMs,900);
  assert(Math.abs(blends[9]-.5)<1e-9);
  assert.equal(blends.at(-1),1);release();assert.equal(ctx.el.style.display,'none');
});

test('a routed leg follows the intermediate navmesh bends at eye height',()=>{
  const ctx={S:[{x:0,y:0,z:2},{x:12,y:8,z:4}]};
  vm.createContext(ctx);
  vm.runInContext(player.slice(player.indexOf('function flightCameraPath'),player.indexOf('async function goTo1')),ctx);
  const path=ctx.flightCameraPath([0,1],[{x:0,y:0,z:0},{x:0,y:8,z:1},{x:12,y:8,z:2}]);
  assert.deepEqual(Array.from(path,p=>[p.x,p.y,p.z]),[[0,0,2],[0,8,3],[12,8,4]]);
});

const preview=fs.readFileSync(path.join(__dirname,'../viewer/mp_preview.js'),'utf8');
function plan(points,scans,reachable=()=>true,instructions=[]){
  const ctx={};
  vm.createContext(ctx);
  vm.runInContext(preview.slice(preview.indexOf('  function navmeRouteStops('),preview.indexOf('  // When route.sweep_ids is empty')),ctx);
  const model=points.map(([x,y])=>({x,y,z:0}));
  const sweeps=scans.map(([x,y],i)=>({sid:String(i),position:{x,y:1.5,z:-y}}));
  return JSON.parse(JSON.stringify(ctx.navmeRouteStops(model,sweeps,reachable,instructions)));
}
test('NavMe stops at 20 degrees inclusive and drives through gentler bends',()=>{
  for(const degrees of [19,20,21]){
    const radians=degrees*Math.PI/180;
    const points=[[0,0],[6,0],[6+6*Math.cos(radians),6*Math.sin(radians)]];
    assert.deepEqual(plan(points,points).nodes.map(n=>n.id),degrees<20?['0','2']:['0','1','2']);
  }
});
test('a straight two-vertex navmesh leg pauses at reachable scans in order',()=>{
  const p=plan([[0,0],[48,0]],[[0,0],[12,0],[24,1],[36,0],[48,0],[24,0]],c=>c.sw.sid!=='2');
  assert.deepEqual(p.nodes.map(n=>n.id),['0','1','5','3','4']);
  assert(p.ground.every(n=>!n.pause));
});
test('an unscanned corner gets a camera pause at the bend with no adjacent-room visit',()=>{
  const p=plan([[0,0],[12,0],[12,12]],[[0,0],[12,1],[12,12]],c=>c.sw.sid!=='1');
  assert.deepEqual(p.nodes.map(n=>n.id),['0','2']);
  assert.deepEqual(p.ground.filter(n=>n.pause).map(p=>[p.x,p.y]),[[12,0]]);
});

test('an instruction on a straight road lands at its reachable scan',()=>{
  const p=plan([[0,0],[5,0],[12,0]],[[0,0],[5,0],[5,1],[12,0]],()=>true,
    [{type:'door',pt:{x:5,y:0,z:0},sweep:'2'}]);
  assert.deepEqual(p.nodes.map(n=>[n.id,n.instruction]),[['0',false],['2',true],['3',false]]);
});

test('the instruction panorama is displayed at rest and the dolly resumes from that point',async()=>{
  const scans=[{id:0,x:0,y:0,z:1.6},{id:1,x:6,y:0,z:1.6},{id:2,x:3,y:1,z:1.6}];
  const path=[scans[0],{x:3,y:0,z:1.6,pause:true,holdMs:1400,photoId:'2'},scans[1]];
  const f=await simulateFlight(scans,[0,1],path);
  assert.deepEqual(Array.from(f.stats.instructionPhotos),[2]);
  const held=f.heldFrames.filter(([,x,photo])=>photo===2);
  assert(held.every(([,x])=>x===3));
  assert(held.at(-1)[0]-held[0][0]>=1300);
  assert.equal(f.positions.at(-1),6);
  f.release();
});

test('the camera eases its heading through a corner and lands facing the final corridor',async()=>{
  const scans=[{id:0,x:0,y:0,z:1.6},{id:1,x:4,y:4,z:1.6}];
  const f=await simulateFlight(scans,[0,1],[scans[0],{x:4,y:0,z:1.6},scans[1]]);
  assert.equal(Math.abs(f.headings[0]),0);
  assert(f.headings.some(yaw=>yaw < -50 && yaw > -80));
  assert.equal(f.headings.at(-1),-90);
  assert(f.headings.slice(1).every((v,i)=>Math.abs(v-f.headings[i])<35));
  f.release();
});

test('photo projectors use their distance along the leg and reject off-route captures',async()=>{
  const scans=[0,1,2,3].map((id)=>({id,x:[0,2.8,8,12][id],y:id===2?6:0,z:1.6}));
  const f=await simulateFlight(scans,[0,3],undefined,async()=>{throw new Error('no mesh')});
  assert.deepEqual(f.pairs,[[0,1],[1,3]]);
  const switchFrame=f.blends.findIndex((t,i)=>i>0 && t<f.blends[i-1]);
  assert(f.positions[switchFrame-1]<2.8 && f.positions[switchFrame]>=2.8);
  f.release();
});

test('the dolly reaches the scan even when local geometry exceeds the memory budget',async()=>{
  const scans=[0,1].map(id=>({id,x:3*id,y:0,z:1.6}));
  const f=await simulateFlight(scans,[0,1],undefined,async()=>{throw new Error('mesh budget')});
  assert.equal(f.stats.rangeFallback,'mesh budget');
  assert.equal(f.positions.at(-1),3);
  assert.equal(f.ctx.world.visible,false);
  assert.equal(f.stats.renderer,'panorama-backdrop');
  f.release();
});
