import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {walkEnd,planPreview} from '../public/preview-schedule.mjs';
import {planLiftDolly} from '../public/lift-route.js';

test('a route without saved scans keeps the live viewer during lookup and on failure',async()=>{
  const source=readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
  const status=source.slice(source.indexOf('  function setStatus('),source.indexOf('  let mapProgressActive'));
  const open=source.slice(source.indexOf('  async function openUsingLiveConnection('),source.indexOf('  // Hybrid lifecycle'));
  const noop=()=>{};
  const messages=[];
  const elements={mpBgLoading:{hidden:true,classList:{toggle:noop}},mpBgLoadingText:{}};
  const context=vm.createContext({
    window:{WFStartup:{pending:false}},document:{body:{classList:{contains:()=>true,add:noop}}},
    $:id=>elements[id],toast:msg=>messages.push(msg),openGen:0,navmeTourUrl:'campus',
    cancelPlayback:noop,cancelWalkTo:noop,hideDistHud:noop,updateStep:noop,updateDest:noop,
    prepareRoute:()=>[],sweepIds:[],alignSweepIds:async()=>[],
    fillSweepIdsFromNavPath:async()=>{
      assert.equal(elements.mpBgLoading.hidden,true);
      assert.equal(messages.length,0);
    }
  });
  vm.runInContext(status+open,context);
  await context.openUsingLiveConnection({navPath:[{}]},{sdk:{}});
  assert.equal(elements.mpBgLoading.hidden,true);
  assert.equal(messages.length,1);
});

for(const running of [true,false]){
  test('campus map round trip preserves '+(running?'playing':'paused')+' preview during a pending move',async()=>{
    const source=readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
    const toggle=source.slice(source.indexOf('  function toggleHomeView()'),source.indexOf('  async function currentScanPoint()'));
    const calls=[];
    let map=false;
    const frame={
      navmeOverviewMode:()=>map,
      navmeSwitchView:async next=>{calls.push(next?'map':'pano');map=next;return map;}
    };
    const context=vm.createContext({
      window:{WF:{building:{slug:'uncc-main-campus'}},dispatchEvent:()=>{}},
      Event,document:{body:{classList:{contains:()=>false,toggle:()=>{}}}},
      $:()=>({contentWindow:frame}),navmeTourUrl:'/wayfinding/navme-campus/',
      viewerEpoch:4,backgroundSession:{},mpSdk:{},homeToggleTask:null,homeTogglePose:null,
      playing:running,playbackGeneration:7,mapPausedPreview:null,mapWasNav:false,
      pendingRawMove:{catch(){throw Error('Switch cannot wait for the dolly');}},
      pause(){calls.push('pause');context.playing=false;},
      playbackCurrent:run=>run===7,play:run=>calls.push('resume '+run)
    });
    vm.runInContext(toggle,context);
    const first=context.toggleHomeView();
    assert.equal(context.toggleHomeView(),first);
    assert.equal((await first).active,true);
    assert.equal((await context.toggleHomeView()).active,false);
    assert.deepEqual(calls,running?['pause','map','pano','resume 7']:['map','pano']);
  });
}

test('an elevator link uses the same timing as a walking segment',()=>{
  const moves=[true,false].map(elevator=>({moveMs:1000,dwellMs:0,elevator,final:false}));
  const {legs}=planPreview(moves,0,1);
  assert.equal(legs[1].overheadMs,legs[2].overheadMs);
  assert.equal(legs[1].moveMs,legs[2].moveMs);
});

test('the actual lift scans use one walking dolly in both directions',async t=>{
  const catalog=JSON.parse(readFileSync(new URL('../public/triple/catalog.json',import.meta.url),'utf8'));
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>catalog}));
  const sdk={Sweep:{measureRoute:async legs=>legs.map(()=>({durationMs:650}))}};
  const low={lobby:50,door:3,cabin:73,height:.5};
  const high={lobby:43,door:7,cabin:9,height:12.7};
  const middle={lobby:0,door:86,cabin:94,height:7.2};
  const route=[4245,4198,4268,4289,4204,4202,4238];
  const routes=[
    [low,high,route],
    [low,middle,[4245,4198,4268,4289,4281,4195]],
    [middle,high,[4195,4281,4289,4204,4202,4238]]
  ];
  const src=readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
  const fn=src.slice(src.indexOf('  async function glideThrough('),src.indexOf('  function play(existingRun)'));
  for(const [from,to,path] of routes.flatMap(([a,b,ids])=>[[a,b,ids],[b,a,ids.slice().reverse()]])){
    const land=path.length-3;
    const liftPlan=await planLiftDolly(sdk,{from,to},path[0],path.at(-1),true);
    assert.deepEqual(liftPlan.path,path);
    assert.deepEqual(liftPlan.scanTiming,[...Array(path.length-2).fill(1350),1000]);
    const previewBudget=planPreview([{moveMs:liftPlan.glideMs,liftPlan,dwellMs:0,liftRide:true,final:true}],0,1);
    assert.equal(previewBudget.totalMs,liftPlan.glideMs);
    const calls=[],noop=()=>{};
    const glide=vm.runInNewContext('('+fn+')',{previewBudget,sweepIds:[path[0],path.at(-1)],
      sweepNodes:[{},{}],previewSpeed:0.75,PREVIEW_BASE_RATE:0.75,
      timedCameraMove:async(id,options)=>{calls.push(options);return id===path.at(-1);},
      finishArrivalFacing:async()=>true,updateStep:noop,updateDistHud:noop,updateDirArrow:noop,updateTourInstruction:noop});
    assert.equal(await glide(1,1,10),true);
    assert.equal(calls.length,1);
    assert.equal(calls[0].transition,'fly');
    assert.equal(calls[0].levelLift,true);
    assert.equal(calls[0].scanHoldMs/calls[0].playbackRate,200);
    assert.deepEqual(calls[0].path,path);
    assert.equal(calls[0].glideMs,liftPlan.glideMs);
    assert.deepEqual(calls[0].cabin,{board:2,land,door:path[1],turnMs:750});
    const scans=catalog.scans.filter(s=>path.includes(s.id));
    const {samples}=await simulate({rate:1},null,true,{scans,...calls[0]});
    const entry=scans.find(s=>s.id===path[2]),door=scans.find(s=>s.id===path[1]);
    const expected=Math.atan2(entry.y-door.y,door.x-entry.x);
    const error=yaw=>Math.abs(Math.atan2(Math.sin(yaw-expected),Math.cos(yaw-expected)));
    const turn=samples.filter(s=>s.segment===2 && s.segmentProgress===0);
    assert.ok(turn.length>=30);
    assert.ok(error(turn[0].yaw)>3);
    assert.ok(error(turn.at(-1).yaw)<1e-6);
    const moving=samples.filter(s=>s.segment>=2 && s.segment<=land && s.segmentProgress>0);
    assert.ok(moving.length>50);
    assert.ok(moving.every(s=>error(s.yaw)<1e-6));
    const shaft=moving.filter(s=>s.segment<land);
    assert.ok(shaft.some(p=>Math.abs(p.z-p.renderZ)>1));
    for(const p of shaft){
      const anchor=scans.find(s=>s.id===path[p.segment]);
      assert.equal(p.renderZ,anchor.z,'camera stays inside the moving cabin');
      assert.ok(p.rideFloors.x>=0 && p.rideFloors.y>=0,'draws the photographed landing openings');
      assert.equal(Math.sign(p.rideMetres.y),Math.sign(to.height-from.height));
      assert.ok(Math.abs(p.rideMetres.x-(p.z-anchor.z))<.00001);
    }
    const cabin=await planLiftDolly(sdk,{from,to},path[2],path[land]);
    assert.deepEqual(cabin.path,path.slice(2,land+1));
    const inside=await simulate({rate:1},null,true,{scans,...cabin});
    assert.ok(inside.samples.filter(p=>p.segmentProgress>0).every(p=>error(p.yaw)<1e-6));
  }
});

test('walking runs preserve lift boundaries and repeated visits',()=>{
  const ids=[0,1,2,3,4,5,4,7];
  const legs=ids.map(()=>({moveMs:1200}));
  legs[3].liftRide=true;
  assert.equal(walkEnd(legs,ids,1),2);
  assert.equal(walkEnd(legs,ids,3),3);
  assert.equal(walkEnd(legs,ids,4),5);
  assert.equal(walkEnd(legs,ids,6),7);
  legs[2].elevator=true;
  assert.equal(walkEnd(legs,ids,1),1);
});

// Exercise the player frame loop without WebGL or a network connection.
const read=name=>readFileSync(new URL('../public/wayfinding/navme-campus/'+name,import.meta.url),'utf8');
const surface=read('surface-travel.js');
const flight=read('travel-motion.js').replaceAll('export ','')+
  surface.slice(surface.indexOf('  function renderTravelFrame('),surface.indexOf('  // Show an instruction photo'))+
  surface.slice(surface.indexOf('  const TRAVEL_EYE_OFFSET'),surface.indexOf('  return{flyRoute,capturePose,'))
    .replaceAll('import.meta.url','"file:///"');
class Vector {
  set(x,y,z){Object.assign(this,{x,y,z});return this;}
  copy(v){return this.set(v.x,v.y,v.z);}
  add(v){return this.set(this.x+v.x,this.y+v.y,this.z+v.z);}
  crossVectors(){return this;}
  normalize(){return this;}
}
async function simulate(control,frame,vertical=false,ride=null,stallStartup=false){
  const samples=[],prepared=[],renders=[];
  const S=ride?.scans?Object.fromEntries(ride.scans.map(s=>[s.id,s])):Array.from({length:9},(_,id)=>({id,x:vertical?0:3*id,y:0,z:vertical?1+3*id:1}));
  const positions=[],windows=[],arrivals=[],panoramas=new Map();
  let now=0;
  const noop=()=>{};
  const ctx={bindScan:noop,loadScanDepth:null,warmPanorama:async id=>prepared.push({id,now}),window:{addEventListener:noop},S,panoramas,panoramaBlobs:new Map(),capturePoses:null,detailFaces:null,
    camera:{position:new Vector(),aspect:1,lookAt:noop},THREE:{Vector3:Vector},
    bgUniforms:Object.fromEntries(['uForward','uRight','uUp','uTan','uRideFloors','uRideMetres','uTravelFallback'].map(k=>[k,{value:new Vector()}])),
    mobile:false,alignedTiles:false,holdUniforms:{uPhoto:{},uPhotoYaw:{},uOpacity:{}},background:{visible:true},eyeA:{},eyeB:{},depthUnits:{value:new Vector()},depthA:{},depthB:{},meshA:{},meshB:{},useMesh:{value:new Vector()},depthMix:{value:new Vector()},
    panoUniforms:{uBlend:{},uAlign:{},uShutter:{value:new Vector().set(0,0,0)}},holdView:{},world:{},el:{style:{},width:1280,height:720},scene:{},compiled:true,lost:false,
    travelFrame:{setSize:noop},composite:{},pairFrame:{setSize:noop},flowFrame:{setSize:noop},opticalFlow:{},alignPair:{},
    smoothFrame:{setSize:noop},smoothFlow:{},
    renderer:{initTexture:noop,setRenderTarget:target=>{ctx.target=target;},render:object=>{
      if(object===ctx.opticalFlow)assert.equal(ctx.target,ctx.flowFrame);
      if(object===ctx.smoothFlow)assert.equal(ctx.target,ctx.smoothFrame);
      if(ctx.target)return;
      const {x,y,z}=ctx.panoUniforms.uShutter.value;
      renders.push({now,blur:Math.hypot(x,y,z),position:ctx.camera.position.x,filtered:object===ctx.composite,
        aligned:ctx.panoUniforms.uAlign.value});
    }},resize:noop,prepareRanges:noop,applyPair:noop,
    prewarm:async (points,stats,onReady,current,radius)=>{
      if(stallStartup && radius===8){
        await new Promise(resolve=>{ctx.finishStartup=resolve;});
        assert.equal(current(),false);
        return;
      }
      windows.push(points.map(p=>p.id));
    },
    panorama:async id=>{
      if(id===3)await new Promise(()=>{});
      const photo={completeDepth:true,faceSize:512,atlas:{dispose:noop},bytes:1};
      panoramas.set(id,photo);
      return photo;
    },
    onPose:(p,view)=>{
      if(!p)return;
      if(vertical)assert.equal(view.pitch,0);
      samples.push({...p,renderZ:ctx.camera.position.z,yaw:view.yaw*Math.PI/180,
        rideFloors:{...ctx.bgUniforms.uRideFloors.value},rideMetres:{...ctx.bgUniforms.uRideMetres.value}});
      positions.push(vertical?p.z:p.x);
    },performance:{now:()=>now},
    requestAnimationFrame:f=>queueMicrotask(()=>{
      now+=25;
      if(now>15000)throw Error('flight stalled');
      frame?.(now,positions);
      f(now);
    })};
  vm.runInNewContext(flight,ctx);
  const startup=stallStartup && ctx.warmStart(0);
  const release=await ctx.flyRoute(ride?.path??S.map(s=>s.id),{flightId:'test',control,levelLift:vertical,yaw:0,pitch:0,
    scanTiming:Array(8).fill(1000),scanHoldMs:200,glideMs:8000,hfov:90,...ride},8000,{},()=>arrivals.push(now));
  release();
  if(startup){ctx.finishStartup();await startup;}
  return {positions,windows,arrivals,now,samples,prepared,renders};
}
test('motion blur clears on pause, scan holds and arrival without changing the camera track',async()=>{
  const control={rate:1};
  const pause=t=>{control.paused=t>=500 && t<1000;};
  const {renders,samples}=await simulate(control,pause);
  assert.ok(renders.some(r=>r.now<500 && r.blur>0));
  assert.ok(renders.every(r=>r.filtered===(r.blur>0)));
  assert.equal(renders.find(r=>r.now===500).blur,0);
  assert.ok(renders.find(r=>r.now===500).aligned);
  assert.ok(renders.filter(r=>r.position%3===0).every(r=>!r.aligned));
  assert.ok(renders.some(r=>r.now>1000 && r.blur>0));
  assert.ok(renders.filter(r=>r.position%3===0).every(r=>r.blur===0));
  const sharp=await simulate(control,pause,false,{motionBlur:false});
  assert.ok(sharp.renders.every(r=>r.blur===0));
  assert.deepEqual(samples,sharp.samples);
  const peak=frames=>Math.max(...frames.map(r=>r.blur));
  const fast=await simulate({rate:2});
  assert.ok(peak(fast.renders)>peak(renders));
  assert.equal(fast.renders.at(-1).blur,0);
});
test('an unfinished map warmup does not block timed preview geometry',async()=>{
  const {positions,windows}=await simulate({rate:1},null,false,null,true);
  assert.equal(positions.at(-1),24);
  assert.deepEqual([...windows[0]],[0,1,2,3,4]);
});
test('each scan holds for 200 ms even when its photo stalls',async()=>{
  const {positions,windows,arrivals,now,prepared}=await simulate({rate:1});
  assert.ok(prepared.some(p=>p.id===3 && p.now<1000));
  assert.equal(positions.at(-1),24);
  assert.ok(positions.slice(1).every((x,i)=>x>=positions[i]));
  for(let x=3;x<=21;x+=3){
    const first=positions.indexOf(x);
    assert.ok(first>0);
    assert.equal((positions.lastIndexOf(x)-first)*25,200);
    assert.ok(positions[first+9]>x);
  }
  assert.equal(arrivals.length,1);
  assert.ok(arrivals[0]>6000);
  assert.ok(now<=8100);
  assert.ok(windows.every(window=>window.length<=5));
  assert.equal(windows.at(-1).at(-1),8);
});
test('double speed shortens the stop to 100 ms',async()=>{
  const {positions}=await simulate({rate:2});
  assert.equal((positions.lastIndexOf(9)-positions.indexOf(9))*25,100);
  assert.equal(positions.at(-1),24);
});
test('pause, resume, speed and cancel act inside the flight',async()=>{
  const control={rate:1};
  let count;
  const {positions,arrivals}=await simulate(control,(t,points)=>{
    if(t===500){control.paused=true;count=points.length;}
    if(t===1500){assert.equal(points.length,count);control.paused=false;control.rate=2;}
    if(t===3000)control.cancel=true;
  });
  assert.ok(positions.at(-1)>9 && positions.at(-1)<12);
  assert.equal(arrivals.length,0);
});
test('vertical dolly tracks the walking profile while keeping a level camera',async()=>{
  const walking=await simulate({rate:1});
  const lift=await simulate({rate:1},null,true);
  assert.equal(lift.arrivals.length,1);
  assert.equal(lift.positions.length,walking.positions.length);
  lift.positions.forEach((z,i)=>assert.ok(Math.abs(z-2.6-walking.positions[i])<1e-8));
});

test('flight countdown follows rendered progress across buffering and pause',()=>{
  let now=0;
  const window={};
  vm.runInNewContext(read('../preview_timing.js'),{window});
  const clock=window.WFPreviewTiming.create({now:()=>now,setInterval:()=>1,clearInterval:()=>{}});
  clock.reset(10000);
  clock.begin(8000,true);
  now=3000;
  assert.equal(clock.remainingMs(),10000);
  clock.progress(.25);
  now+=5000;
  assert.equal(clock.remainingMs(),8000);
  clock.freeze();
  clock.progress(.5);
  assert.equal(clock.remainingMs(),8000);
  clock.resume();
  clock.progress(.75);
  clock.progress(.5);
  assert.equal(clock.remainingMs(),4000);
  clock.complete();
  assert.equal(clock.remainingMs(),2000);
});

test('arrival opens up a tight phone view and restores the matching scan framing',async()=>{
  const source=read('../mp_preview.js');
  const calls=[];
  const sdk={Camera:{
    getPose:async()=>({position:{x:0,y:1,z:0},sweep:'7',hfov:41}),
    zoomTo:async value=>calls.push(value),
    setRotation:async value=>calls.push([value.x,value.y])
  }};
  const ctx={navmeTourUrl:'campus',mpSdk:sdk,sweepIds:['1','7'],routeDestinationPoiId:'cafe',
    modelId:'campus',savedPoiViews:new Map([['cafe',{modelId:'campus',sweepId:'7',position:{},
      rotation:{pitch:8,yaw:95}}]]),rtReadSweeps:async()=>[],savedScan:()=>({sid:'7'})};
  vm.runInNewContext(source.slice(source.indexOf('  function poiFacingRotation('),source.indexOf('  function headingToward('))+
    source.slice(source.indexOf('  async function faceNavmeDestination('),source.indexOf('  function navmeLegOptions(')),ctx);
  await ctx.faceNavmeDestination(1);
  assert.deepEqual(calls,[72,[8,95]]);
  const view=ctx.savedPoiViews.get('cafe');
  view.authored=true;
  ctx.savedScan=()=>({sid:'9'});
  ctx.window={};
  ctx.matchMedia=()=>({matches:false});
  ctx.routeHasLookTarget=false;
  sdk.Sweep={moveTo:async(id,options)=>calls.push([id,options.transition,options.rotation.y])};
  calls.length=0;
  await ctx.faceNavmeDestination(1);
  assert.deepEqual(calls,[72]);
  await ctx.faceNavmeDestination(1,()=>true,true);
  assert.deepEqual(calls,[72,['9','fade',95]]);
});
