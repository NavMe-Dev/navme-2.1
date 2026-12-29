const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ui = fs.readFileSync('platform/viewer/ui.js', 'utf8');
const preview = fs.readFileSync('platform/viewer/mp_preview.js', 'utf8');
function extract(src, start, end) { return src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start))); }
test('arrival instruction and zero distance do not announce until final landing', () => {
  let arrivals = 0;
  const elements = {};
  const context = {S:{mode:'nav', route:{total_m:20}, navI:0, navSteps:[{type:'arrive',dist:0}]},
    $: id => elements[id] ||= {}, fmtMin: String, fmtDist:String, t: String,
    window:{MpPreview:{totalSweepStops:()=>5}}, announceArrivalOnce:()=>arrivals++,
    navLegBaselineI:-1, navLegBaselineRemM:null};
  vm.createContext(context);
  vm.runInContext(extract(ui,'  function updateMpRemaining(', '  /** Icon/text/thumb'), context);
  context.updateMpRemaining({index:2,remainingM:12,landed:true});
  context.updateMpRemaining({index:4,remainingM:0,landed:false});
  assert.equal(arrivals,0);
  context.updateMpRemaining({index:4,remainingM:0,landed:true});
  assert.equal(arrivals,1);
});
test('walk reports landing only after move resolves and never after failed movement', async () => {
  let resolveMove, tick;
  const events=[];
  const context = {mpSdk:{Sweep:{moveTo:()=>new Promise(r=>resolveMove=r)}}, sweepIds:['a','b'],stepI:0,walkGen:0,
    segDistM:[12],flyTransitionMs:()=>1,headingToward:()=>null,remainingDistM:i=>i?0:12,
    nextLegDistM:()=>0,setInterval:fn=>(tick=fn,1),clearInterval:()=>{},
    faceAlongRoute:async()=>{},updateStep:()=>{},updateDirArrow:async()=>{},updateDistHud:()=>{},
    updateTourInstruction:()=>{},sweepNodes:[{},{}],console,openGen:1,walkSdk:null,
    navmeTourUrl:null,cancelNavmeMove:()=>{},faceElevatorEntry:async()=>true,
    navmeLegOptions:(i, options)=>options,setStatus:()=>{}};
  vm.createContext(context);
  vm.runInContext(extract(preview,'  async function walkToIndex(', '  /** Cancel any in-flight'),context);
  const flight=context.walkToIndex(1,info=>events.push(info));
  await new Promise(setImmediate);
  tick(); assert.equal(events[0].landed,false);
  assert.equal(events.some(e=>e.landed),false);
  resolveMove(); assert.equal(await flight,true);
  assert.equal(events.at(-1).landed,true);
  context.stepI=0; events.length=0;
  context.mpSdk.Sweep.moveTo=async()=>{throw Error('blocked')};
  context.console={warn:()=>{}};
  assert.equal(await context.walkToIndex(1,info=>events.push(info)),false);
  assert.equal(events.some(e=>e.landed),false);
});

test('NavMe retries with the original leg options and ignores superseded guided stops', async () => {
  const moves=[], events=[];
  const context={mpSdk:null,sweepIds:['a','b','c'],sweepNodes:[{},{},{}],stepI:0,
    walkGen:0,walkSdk:null,openGen:1,navmeTourUrl:'local',tourGroundPath:[{}],
    segDistM:[6,6],flyTransitionMs:()=>300,headingToward:()=>null,remainingDistM:i=>12-i*6,
    nextLegDistM:()=>6,faceElevatorEntry:async()=>true,
    cameraGuidanceAt:(i, arrived)=>({remaining:arrived ? 0 : 11-i*5}),
    navmeLegOptions:(i,options)=>({...options,path:['a',['a','b','c'][i]],guidanceIndex:i}),
    matchMedia:()=>({matches:false}),faceNavmeDestination:async()=>{},updateStep:()=>{},
    updateDirArrow:async()=>{},updateDistHud:()=>{},updateTourInstruction:()=>{},
    clearInterval:()=>{},setStatus:()=>{},lastConfirmedSweep:null,console:{warn:()=>{}}};
  let cancellations=0;
  context.cancelNavmeMove=sdk=>{if(sdk)cancellations++;};
  context.mpSdk={Sweep:{moveTo:(id,options)=>new Promise((resolve,reject)=>moves.push({id,options,resolve,reject}))}};
  vm.createContext(context);
  vm.runInContext(extract(preview,'  async function walkToIndex(', '  /** Cancel any in-flight'),context);
  const first=context.walkToIndex(1,event=>events.push(event));
  await new Promise(setImmediate);
  const second=context.walkToIndex(2,event=>events.push(event));
  await new Promise(setImmediate);
  moves[0].reject(Error('obsolete'));
  assert.equal(await first,false);
  assert.equal(cancellations,1);
  assert.equal(context.stepI,0);
  assert.deepEqual(events,[]);
  moves[1].reject(Error('retryable'));
  await new Promise(setImmediate);
  assert.equal(moves[2].options.transition,'transition.fly');
  assert.equal(moves[2].options.panoramaOnly,true);
  assert.equal(moves[2].options.guidanceIndex,2);
  assert.deepEqual(moves[2].options.path,['a','c']);
  moves[2].resolve();
  assert.equal(await second,true);
  assert.equal(context.stepI,2);
  assert.equal(events.length,1);
  assert.equal(events[0].remainingM,0);
  assert.equal(events[0].landed,true);
});

test('authored lift retry resumes at the last cabin and cancellation blocks the next scan', async t => {
  const root='dashboard/public/';
  const catalog=JSON.parse(fs.readFileSync(root+'triple/catalog.json','utf8'));
  const module=Buffer.from(fs.readFileSync(root+'lift-route.js','utf8')).toString('base64');
  const {flyLift}=await import('data:text/javascript;base64,'+module);
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>catalog}));
  const liftId=tile=>catalog.scans.find(scan=>scan.source==='uncc-lift-ramp'&&scan.tile===tile).id;
  const ride={from:{height:.5,lobby:50,door:3,cabin:73,approachYaw:0},
    to:{height:12.7,lobby:43,door:7,cabin:9,approachYaw:40}};
  let scan=liftId(94), current=true;
  const moves=[];
  const raw={Camera:{getPose:async()=>({sweep:scan}),rotateTo:async()=>{}},
    Sweep:{moveTo:async(id,options)=>{
      moves.push({id,options});
      scan=id;
      current=false;
    }}};
  await assert.rejects(flyLift(raw,ride,liftId(43),()=>current,1000),/cancelled/);
  assert.deepEqual(moves.map(move=>move.id),[liftId(9)]);
  assert.deepEqual(moves[0].options.path,[liftId(94),liftId(9)]);
  assert.equal(moves[0].options.lockHeading,true);
  assert.deepEqual(moves[0].options.rotation,{x:0,y:180});
});

test('cold UNCC Walkthrough joins the background and Exit abandons pending preparation', async()=>{
  for(const viewerRoot of ['../../dashboard/public/wayfinding','../viewer']){
    const source = fs.readFileSync(path.join(__dirname,viewerRoot,'mp_preview.js'),'utf8');
    const start=source.indexOf('  async function prepareWalk(');
    const end=source.indexOf('  /** Nearest prepared sweep-stop',start);
    let connect,entered=0,prepared=0;
    const pending=new Promise(resolve=>{connect=resolve;});
    const context={
      document:{body:{classList:{contains:()=>true}}},
      window:{UnccScanExclusions:{isCurrentCampus:()=>true}},
      clearMapProgress(){},previewFinished:false,walkGen:0,walkSdk:null,cancelNavmeMove(){},
      backgroundSession:{ready:false},getLiveConnection:()=>({sdk:{}}),
      showBackground:()=>pending,navmeTourUrl:'https://viewer.example/',
      enterMatterportRoute:async()=>{entered++;return true;},mpSdk:{},sweepIds:[],
      cancelPickOnMap(){},tourNavSteps:[],destName:null,fromName:null,
      prepareRoute(){prepared++;return [];},stepI:0,lastConfirmedSweep:null,
      mapProgressActive:false,walkthroughBreadcrumbsEnabled:false,updateStep(){}
    };
    vm.runInNewContext(source.slice(start,end),context);
    const exited=context.prepareWalk({});
    assert.equal(entered,0);
    context.walkGen++;
    const current=context.prepareWalk({});
    assert.equal(entered,0);
    connect(true);
    assert.equal(await exited,0);
    assert.equal(await current,0);
    assert.equal(entered,1);
    assert.equal(prepared,1);
  }
});
