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
  dot(v){return this.x*v.x+this.y*v.y+this.z*v.z}
  project(){return this}
  crossVectors(a,b){return this.set(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x)}
}
async function simulateFlight(scans,ids,cameraPath,options={}){
  let now=0,startCount=0;const loaded=[],pairs=[],blends=[],positions=[],renderedX=[],heights=[],cameraYs=[],headings=[],heldFrames=[];
  const {planMotion,distanceAt}=await import('../viewer/navme-campus/travel-motion.js');
  const controller=new AbortController(),softening=[];
  const ctx={capturePoses:options.campus?.scans,lost:false,contextGeneration:0,
    startupWarm:options.startupPending?new Promise(()=>{}):null,
    holdView:{visible:false},holdUniforms:{uPhoto:{},uPhotoYaw:{},uOpacity:{}},
    THREE:{Vector3:Vector,MathUtils:{clamp:(n,a,b)=>Math.max(a,Math.min(b,n))}},S:scans,
    planMotion,distanceAt,performance:{now:()=>now},setTimeout,clearTimeout,
    document:{hidden:false,addEventListener(){},removeEventListener(){}},
    panoramaBlobs:new Map(),panoramas:new Map(),cache:new Map(),background:{visible:true},
    prewarm:async()=>options.geometryPending?new Promise(()=>{}):({complete:!options.missingGeometry}),
    panorama:async id=>{
      const photo={atlas:{id,dispose(){}},bytes:1,light:options.light?.[id]??120,
        depthMap:{W:4,H:2,d:Array(8).fill(6000),unit:.01}};
      if(options.lateDepth)photo.depthReady=new Promise(()=>{});
      else photo.depth={};
      loaded.push(id);ctx.panoramas.set(id,photo);return photo;
    },applyPair:(a,b,stats)=>{if(stats.path)pairs.push([a,b]);},resize(){},
    camera:{position:new Vector(),aspect:1,lookAt(){},updateMatrixWorld(){}},scene:{},el:{style:{display:'none'}},
    bgUniforms:Object.fromEntries(['uForward','uRight','uUp','uTan'].map(k=>[k,{value:new Vector()}])),
    panoUniforms:{uBlend:{value:0},uSoftening:{value:0},uClearCenter:{value:new Vector()},uViewport:{value:new Vector()}},
    softeningAllowed:true,movingSoftness:2.4,reducedMotion:{matches:!!options.reducedMotion},compiled:false,
    depthA:{},depthB:{},uCoverageProbe:{value:false},coverageTarget:{},probeWidth:16,probeHeight:10,coveragePixels:new Uint8Array(640),
    renderer:{initTexture(){},getPixelRatio(){return 1},setPixelRatio(){},getClearAlpha(){return 1},setClearAlpha(){},setRenderTarget(){},getDrawingBufferSize(){},
      readRenderTargetPixels(_target,_x,_y,_w,_h,pixels){pixels.fill(options.hole?0:255)},
      render(){
        if(ctx.uCoverageProbe.value)return;
        renderedX.push(ctx.camera.position.x);blends.push(ctx.panoUniforms.uBlend.value);
        softening.push(ctx.panoUniforms.uSoftening.value);
        if(ctx.holdView.visible)heldFrames.push([now,ctx.camera.position.x,ctx.holdUniforms.uPhoto.value.id]);
      }},
    onPose:(p,pose)=>{if(p){headings.push(pose.yaw);positions.push(p.x);heights.push(p.z);cameraYs.push(p.y)}},
    requestAnimationFrame:f=>queueMicrotask(()=>{now+=50;f(now)})};
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('  const nominalPixelRatio'),source.indexOf('  const observer='))+
    source.slice(source.indexOf('  const TRAVEL_EYE_OFFSET'),source.indexOf('  let startupWarm'))+
    source.slice(source.indexOf('  function unavailable'),source.indexOf('  return{flyRoute,')),ctx);
  const stats={};
  let release,error;
  try{
    release=await ctx.flyRoute(ids,{cameraPath,yaw:0,pitch:0,hfov:90,signal:controller.signal,
      prepareDeadline:options.prepareDeadline},900,stats,()=>{
      startCount++;
      if(options.loseContext)ctx.contextGeneration++;
      if(options.cancel)controller.abort();
    });
  }catch(reason){error=reason;if(!options.failure)throw reason;}
  return {ctx,stats,release,error,loaded,pairs,blends,positions,renderedX,heights,cameraYs,headings,startCount,heldFrames,softening};
}
test('passing nearby scans does not change the camera or the projectors',async()=>{
  const scans=[0,8,16,24].map((x,id)=>({id,x,y:id===1||id===2?1:0,z:1.6}));
  const f=await simulateFlight(scans,[0,3]);
  assert.deepEqual(Array.from(f.stats.photoScans),[0,3]);
  assert.deepEqual(f.pairs,[[0,3]]);
  assert(f.cameraYs.every(y=>y===0));
  f.release();
});
test('campus-model easing synchronizes the scan pair and camera on a fast long flight',async()=>{
  const scans=[0,24,12].map((x,id)=>({id,x,y:0,z:2}));
  const campus={scans:scans.map(p=>[p.x,p.y,p.z,0])};
  const f=await simulateFlight(scans,[0,1],undefined,{campus});
  assert(f.stats.targetFlightMs>=650);
  assert.deepEqual(f.pairs,[[0,1]]);
  assert(f.blends.every((blend,i)=>Math.abs(blend-f.renderedX[i]/24)<1e-8));
  assert(!f.loaded.includes(2));
  f.release();
});
test('late depth leaves the surface hidden and never starts the scene handoff',async()=>{
  const scans=[0,3].map((x,id)=>({id,x,y:0,z:2}));
  const f=await simulateFlight(scans,[0,1],undefined,{lateDepth:true,failure:true});
  assert.match(f.error.message,/timed out/);
  assert.equal(f.startCount,0);
  assert.equal(f.ctx.el.style.display,'none');
});

test('surface preparation shares a deadline and leaves startup warmup and active travel independent',async()=>{
  const scans=[0,3].map((x,id)=>({id,x,y:0,z:2}));
  const stalled=await simulateFlight(scans,[0,1],undefined,{geometryPending:true,prepareDeadline:20,failure:true});
  assert.match(stalled.error.message,/Surface preparation timed out/);
  assert.equal(stalled.startCount,0);
  const flight=await simulateFlight(scans,[0,1],undefined,{startupPending:true,prepareDeadline:20});
  assert.equal(flight.startCount,1);
  assert.equal(flight.positions.at(-1),3);
  assert(flight.stats.flightMs>20);
  flight.release();
});

test('multi-scan flights project each pair at its calibrated scan positions',async()=>{
  const {ctx,stats,release,loaded,pairs,blends,positions,heights,startCount}=await simulateFlight(
    [0,1,2,3].map(x=>({id:x,x,y:0,z:1.6})),[0,1,2,3]);
  assert.equal(stats.renderer,'photographic-campus');
  assert.equal(ctx.background.visible,true);
  assert.equal(stats.eyeHeightOffset,1.6);
  assert(heights.every(height=>height===3.2),'the eye stays at walking height across level scans');
  assert.deepEqual(loaded,[0,1,2,3]);assert.deepEqual(pairs,[[0,1],[1,2],[2,3]]);assert.equal(startCount,1);
  assert(positions.some(x=>x>1&&x<2));assert.equal(positions.at(-1),3);
  assert(blends.every(t=>t>=0&&t<=1));
  assert(stats.targetFlightMs>=650);
  assert.equal(blends.at(-1),1);release();assert.equal(ctx.el.style.display,'none');
});

test('camera visits are instruction scan centers in traversal order, including repeat visits',()=>{
  const ctx={S:[{id:0,x:1,y:3,z:2},{id:1,x:12,y:8,z:4}]};
  vm.createContext(ctx);
  vm.runInContext(player.slice(player.indexOf('function flightCameraPath'),player.indexOf('async function goTo1')),ctx);
  const path=ctx.flightCameraPath([0,1,0],[{id:'0'},{id:'1',holdMs:1400},{id:'0'}]);
  assert.deepEqual(Array.from(path,p=>[p.id,p.x,p.y,p.holdMs]),[[0,1,3,undefined],[1,12,8,1400],[0,1,3,undefined]]);
});

const preview=fs.readFileSync(path.join(__dirname,'../viewer/mp_preview.js'),'utf8');
test('preview sends ordered scan stops and photographed holds in both directions',()=>{
  const ctx={window:{},playing:false,navmeTourUrl:'campus',stepI:0,lastConfirmedSweep:'5',sweepIds:['5','2','7'],
    savedPoiViews:new Map(),routeDestinationPoiId:'room',routeDest:null,modelId:'campus',modelToSdk:()=>null,
    sweepNodes:[{routeIndex:0},{routeIndex:2},{routeIndex:4}],
    tourGroundPath:[{scanId:'5'},{x:9,y:3},{pause:true,photoId:'2',holdMs:1400},{pause:true},{scanId:'7'}]};
  vm.createContext(ctx);
  vm.runInContext(preview.slice(preview.indexOf('  function routeGroundBearing'),preview.indexOf('  /** Look-ahead:'))+
    preview.slice(preview.indexOf('  function navmeLegOptions'),preview.indexOf('  async function moveTo(i, run)')),ctx);
  const forward=ctx.navmeLegOptions(2,{});
  assert.deepEqual(Array.from(forward.path),['5','2','7']);
  assert.equal(forward.scanStops[1].holdMs,1400);
  const ground=ctx.tourGroundPath.map((point,i)=>({...point,x:i,y:i<3?0:3,z:0}));
  assert.deepEqual({...ctx.navmeLegOptions(1,{},ctx.sweepIds,ctx.sweepNodes,ground).routeBearing},{x:2,y:3,z:0});
  const landing=[{x:0,y:0,z:3},{x:0,y:1,z:3},{x:4,y:1,z:0}];
  assert.deepEqual({...ctx.routeGroundBearing(landing,0,1)},{x:0,y:1,z:0},'do not aim across a short stair landing');
  assert.deepEqual({...ctx.navmeLegOptions(1,{},ctx.sweepIds,ctx.sweepNodes,ground).travelBearing},{x:2,y:0,z:0});
  ctx.savedPoiViews.set('room',{modelId:'campus',sweepId:'7',rotation:{pitch:-80,yaw:42}});
  assert.deepEqual({...ctx.navmeLegOptions(2,{}).rotation},{x:0,y:42});
  ctx.stepI=2;
  assert.deepEqual(Array.from(ctx.navmeLegOptions(0,{}).path),['7','2','5']);
});
test('POV centres the visible arrow line and looks through a short landing without skipping lifts',()=>{
  const ctx={};
  vm.createContext(ctx);
  vm.runInContext(preview.slice(preview.indexOf('  function routeGroundBearing'),preview.indexOf('  /** Look-ahead:')),ctx);
  const ground=[{x:0,y:0,z:0},{x:6,y:0,z:0},{x:7.5,y:0,z:0},{x:7.5,y:6,z:3}];
  const nodes=ground.map((p,routeIndex)=>({...p,routeIndex}));
  nodes[0].y=1.5;
  assert.deepEqual({...ctx.pathFacing(nodes,ground,0)},{x:6,y:-1.5,z:0});
  const landing=ctx.pathFacing(nodes,ground,1);
  assert(landing.y>0 && landing.y<=landing.x,'see both landing and exit');
  assert.equal(landing.z,0);
  const approach=[{x:3,y:0,z:0,routeIndex:0},...nodes.slice(2)];
  assert(ctx.pathFacing(approach,ground,0).y>0,'the flight is in view before reaching the stair threshold');
  const flat=nodes.map(n=>({...n,z:0}));
  assert(ctx.pathFacing(flat,ground,1).y<=.375,'keep the near path visible on a flat corner');
  assert.deepEqual({...ctx.pathFacing(nodes,ground,2)},{x:0,y:6,z:3});
  nodes[3].liftRide={};
  assert.equal(ctx.pathFacing(nodes,ground,1).y,0);
  nodes[3]={x:3,y:0,z:0,routeIndex:3};
  assert.equal(ctx.pathFacing(nodes,ground,1).x,1.5,'no shortcut across a reversal');
});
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
test('an unscanned bend remains in the guidance data without selecting an adjacent-room scan',()=>{
  const p=plan([[0,0],[12,0],[12,12]],[[0,0],[12,1],[12,12]],c=>c.sw.sid!=='1');
  assert.deepEqual(p.nodes.map(n=>n.id),['0','2']);
  assert.deepEqual(p.ground.filter(n=>n.pause).map(p=>[p.x,p.y]),[[12,0]]);
});

test('corridor photos fill the glide without introducing stops or crossing walls',()=>{
  const p=plan([[0,0],[16,0]],[[0,0],[4,0],[8,.1],[12,0],[16,0]],c=>c.sw.sid!=='2');
  assert.deepEqual(p.nodes.map(n=>n.id),['0','4']);
  assert.deepEqual(p.nodes[1].via.map(v=>v.id),['1','3']);
});
test('an instruction on a straight road lands at its reachable scan',()=>{
  const p=plan([[0,0],[5,0],[12,0]],[[0,0],[5,0],[5,1],[12,0]],()=>true,
    [{type:'door',pt:{x:5,y:0,z:0},sweep:'2'}]);
  assert.deepEqual(p.nodes.map(n=>[n.id,n.instruction]),[['0',false],['2',true],['3',false]]);
});

test('the instruction panorama is displayed at rest and the dolly resumes from that point',async()=>{
  const scans=[{id:0,x:0,y:0,z:1.6},{id:1,x:6,y:0,z:1.6},{id:2,x:3,y:1,z:1.6}];
  const path=[scans[0],{...scans[2],pause:true,holdMs:1400,photoId:'2'},scans[1]];
  const f=await simulateFlight(scans,[0,1],path,{campus:{scans:scans.map(p=>[p.x,p.y,p.z,0])}});
  assert.deepEqual(Array.from(f.stats.instructionPhotos),[2]);
  const held=f.heldFrames.filter(([,x,photo])=>photo===2);
  assert(held.every(([,x])=>x===3));
  assert(held.at(-1)[0]-held[0][0]>=1300);
  assert.equal(f.positions.at(-1),6);
  f.release();
});

test('the camera faces the upcoming scan on both sides of a turn',async()=>{
  const scans=[{id:0,x:0,y:0,z:1.6},{id:1,x:4,y:4,z:1.6}];
  scans.push({id:2,x:4,y:0,z:1.6});
  const f=await simulateFlight(scans,[0,2,1]);
  assert.equal(Math.abs(f.headings[0]),0);
  assert(f.headings.every(yaw=>yaw<=0 && yaw>=-90));
  assert.equal(f.headings.at(-1),-90);
  assert.deepEqual(f.pairs,[[0,2],[2,1]]);
  f.release();
});

test('photo projectors use their distance along the leg',async()=>{
  const scans=[0,1,2,3].map((id)=>({id,x:[0,2.8,8,12][id],y:id===2?6:0,z:1.6}));
  const f=await simulateFlight(scans,[0,1,3]);
  assert.deepEqual(f.pairs,[[0,1],[1,3]]);
  const switchFrame=f.blends.findIndex((t,i)=>i>0 && t<f.blends[i-1]);
  assert(f.renderedX[switchFrame-1]<2.8 && f.renderedX[switchFrame]>=2.8);
  f.release();
});

test('incomplete geometry, missing projection coverage and lighting changes bypass the dolly',async()=>{
  const scans=[0,1].map(id=>({id,x:3*id,y:0,z:1.6}));
  for(const options of [{missingGeometry:true},{hole:true},{light:[50,150]}]){
    const f=await simulateFlight(scans,[0,1],undefined,{...options,failure:true});
    assert.equal(f.error.code,'SURFACE_UNAVAILABLE');
    assert.equal(f.startCount,0);
    assert.equal(f.ctx.el.style.display,'none');
  }
});

test('cancellation and context loss hide the flight and clear softening',async()=>{
  const scans=[0,1].map(id=>({id,x:3*id,y:0,z:1.6}));
  for(const options of [{cancel:true},{loseContext:true}]){
    const f=await simulateFlight(scans,[0,1],undefined,{...options,failure:true});
    assert(f.error);
    assert.equal(f.positions.length,0);
    assert.equal(f.ctx.el.style.display,'none');
    assert.equal(f.ctx.panoUniforms.uSoftening.value,0);
  }
});

test('softening peaks during travel and is sharp at rest and with reduced motion',async()=>{
  const scans=[0,1].map(id=>({id,x:3*id,y:0,z:1.6}));
  const flight=await simulateFlight(scans,[0,1]);
  assert(flight.softening.some(value=>value>0));
  assert.equal(flight.softening[0],0);
  assert.equal(flight.softening.at(-1),0);
  flight.ctx.contextGeneration++;
  assert.throws(flight.release.assertReady,/context lost/);
  flight.release();
  const reduced=await simulateFlight(scans,[0,1],undefined,{reducedMotion:true});
  assert(reduced.softening.every(value=>value===0));
  reduced.release();
});

test('the depth glide builds real surfaces without bridging missing or disconnected depths',()=>{
  class Geometry {
    setAttribute(_name,value){this.positions=value.array;}
    setIndex(indices){this.indices=indices;}
  }
  const ctx={mobile:false,flightMaterial:{},unavailable:message=>new Error(message),THREE:{
    BufferGeometry:Geometry,
    BufferAttribute:class{constructor(array){this.array=array;}},
    Mesh:class{constructor(geometry){this.geometry=geometry;}}
  }};
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('  function depthPatch'),source.indexOf('  async function flyDepthHop')),ctx);
  const eye={x:1,y:2,z:3},flat=new Uint16Array(32*16).fill(300);
  const complete=ctx.depthPatch({W:32,H:16,d:flat,unit:.01},eye).geometry;
  assert(complete.indices.length>0);
  assert(Math.abs(Math.hypot(complete.positions[0]-eye.x,complete.positions[1]-eye.y,complete.positions[2]-eye.z)-3)<1e-5);
  const discontinuous=flat.map((d,i)=>i%32<16?d:1000);
  assert(ctx.depthPatch({W:32,H:16,d:discontinuous,unit:.01},eye).geometry.indices.length<complete.indices.length);
  assert.throws(()=>ctx.depthPatch({W:32,H:16,d:new Uint16Array(512),unit:.01},eye),/No usable measured surfaces/);
});
