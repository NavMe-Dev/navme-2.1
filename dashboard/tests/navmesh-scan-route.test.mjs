import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {campusScans,editorStops,nearbyScans,scanChoices,scanDraft,replaceScan,serializeScans} from '../src/ui/navmesh-scan-plan.mjs';
import '../public/wayfinding/scan-route-planner.js';
import '../public/wayfinding/wf_navmesh_route.js';
import {readCombinedScans,saveRouteScans} from '../public/combined-scanpoints.js';
import {markLiftRides} from '../public/lift-route.js';
import {walkEnd,planPreview} from '../public/preview-schedule.mjs';
import * as RT from 'recast-navigation';
import {generateTiledNavMesh} from 'recast-navigation/generators';

const planner=globalThis.NavmeScanPlanner;
const read=file=>JSON.parse(fs.readFileSync(new URL('../public/'+file,import.meta.url)));
const all=campusScans(read('wayfinding/navme-campus/vr-scan-poses.json'),read('campus-model/overview/manifest.json'),read('triple/catalog.json'),new Set());
const byId=new Map(all.map(scan=>[scan.sid,scan]));

const point=(x,y=0,z=0)=>({x,y,z});
const scan=(sid,p)=>({sid,position:planner.rtToMp(p)});
const straightRouter={route(a,b){
  return {ok:true,path:[a,b],start_gap_m:0,end_gap_m:0,length_m:Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)};
}};

test('UREC Building to UREC Gym rejects the old detour using photo positions, not saved anchors',()=>{
  // Sampled normal route, including the stair switchback, in player coordinates.
  const path=[[124.5,-19.9,-4.2],[111.9,-16.5,-4.1],[100.1,-16.2,-4.2],
    [86.3,-14.2,-4.3],[77.7,-13.8,-4.2],[75.5,-19.9,-5.7],[73.1,-16.9,-7.9],
    [64.8,-9.5,-9.2],[61.8,-8,-9.1],[61.9,-5,-8.9],[60.4,1,-9],[56.9,3.74,-9.1]].map(p=>point(...p));
  const positions=planner.routeScanPositions(path,all);
  const matches=ids=>planner.matchesScanRoute(ids.map((id,i)=>({id,anchor:path[i]})),positions);
  assert.ok(matches(['1479','2788','1938','2801']));
  assert.ok(!matches(['1479','2788','1584','2801'])); // old stop 17
  assert.ok(!matches(['2524','2788','2801'])); // POI framing scan behind the entrance
  assert.ok(!matches(['1479','1938','2788','2801']));
});

test('a sparse corridor never borrows a POI viewpoint, side room or another floor for spacing',()=>{
  const path=[point(0),point(32)];
  const scans=[scan('start',path[0]),scan('end',path[1]),scan('poi',point(-7)),
    scan('room',point(16,3)),scan('upstairs',point(16,0,4))];
  const {nodes,ground}=planner.planScanRoute(path,scans,straightRouter,false,scans[2],[]);
  planner.addDistanceStops(nodes,ground,scans,null,false,straightRouter);
  assert.deepEqual(nodes.map(s=>s.id),['start','end']);
  assert.equal(ground[0].x,0);
  const positions=planner.routeScanPositions(path,scans);
  assert.deepEqual([...positions.keys()],['start','end']);
});

test('only in-order replacements close to the walking line appear in the editor',()=>{
  const scans=[0,2,4,6,8,10].map(n=>scan(String(n),point(n)));
  scans.push(scan('away',point(4,3)));
  const positions=planner.routeScanPositions([point(0),point(10)],scans);
  const stops=['2','4','8'].map(id=>({id}));
  assert.deepEqual(scanChoices(scans,stops,1,positions).candidates.map(c=>c.id),['6']);
});

test('25 degree cumulative turns are independent of written guidance',()=>{
  for(const [angles,expected] of [
    [[0,10],['0','2']], [[0,24],['0','2']], [[0,25],['0','1','2']], [[0,-25],['0','1','2']],
    [[0,90,180],['0','1','2','3']]
  ]){
    const path=[point(0)];
    for(const angle of angles){
      const rad=angle*Math.PI/180,p=path.at(-1);
      path.push(point(p.x+4*Math.cos(rad),p.y+4*Math.sin(rad)));
    }
    const scans=path.map((p,i)=>scan(String(i),p));
    const {nodes}=planner.planScanRoute(path,scans,straightRouter,false,scans[0],[{type:'turn',i:1}]);
    assert.deepEqual(nodes.map(n=>n.id),expected);
  }
});

function adaptive(path,scans,router=straightRouter){
  const {nodes,ground}=planner.planScanRoute(path,scans,router,false,null,[]);
  planner.addDistanceStops(nodes,ground,scans,null,false,router);
  for(const n of nodes)assert.equal(ground[n.routeIndex].scanId,n.id);
  return nodes;
}

test('a dense rounded U-turn keeps the center and removes close and off-center photos',()=>{
  const path=[point(0,-5)];
  for(let i=0;i<=18;i++){
    const angle=i*Math.PI/18;
    path.push(point(3-3*Math.cos(angle),3*Math.sin(angle)));
  }
  path.push(point(6,-5));
  const scans=path.map((p,i)=>scan(String(i),p));
  const nodes=adaptive(path,[...scans,scan('outlier',point(3,4.8))]);
  assert.ok(nodes.length>=5 && nodes.length<=8);
  assert.ok(nodes.some(n=>n.y>2.8));
  assert.ok(!nodes.some(n=>n.id==='outlier'));
  for(let i=1;i<nodes.length;i++)assert.ok(Math.hypot(nodes[i].x-nodes[i-1].x,nodes[i].y-nodes[i-1].y)>=1.8288);
});

test('a shallow turn adds a photo when the chord misses the walking line by over two feet',()=>{
  const path=[point(0),point(8,1),point(16)];
  const nodes=adaptive(path,path.map((p,i)=>scan(String(i),p)));
  assert.deepEqual(nodes.map(n=>n.id),['0','1','2']);
});

test('stair height correction requires a nearby tread and never applies to step-free travel',()=>{
  const path=[point(0),point(5,0,2),point(5,5,4)];
  const scans=[scan('a',path[0]),scan('b',point(5,0,.8)),scan('c',path[2])];
  for(const [stepFree,shift,expected] of [[false,0,true],[true,0,false],[false,.8,false]]){
    const router={route(a,b){
      if(b!==scans[1].position)return straightRouter.route(a,b);
      const snapped={...b,x:b.x+shift,y:2};
      return {...straightRouter.route(a,snapped),end_gap_m:1.2};
    }};
    const {nodes,ground}=planner.planScanRoute(path,scans,router,stepFree,null,[]);
    planner.addDistanceStops(nodes,ground,scans,null,stepFree,router);
    assert.equal(nodes.some(n=>n.id==='b'),expected);
    if(expected){
      assert.equal(nodes[1].support.y,2);
      assert.equal(nodes[1].z,.8);
    }
  }
});

test('a blocked shortcut uses a clear intermediate scan and an unavoidable gap keeps continuous playback',()=>{
  const path=[point(0),point(5),point(10)];
  const scans=path.map((p,i)=>scan(String(i),p));
  const router={...straightRouter,canWalkDirect:(a,b)=>Math.abs(b.x-a.x)<6};
  const nodes=adaptive(path,scans,router);
  assert.deepEqual(nodes.map(n=>n.id),['0','1','2']);
  assert.ok(nodes.every(n=>!n.gap));
  const sparse=adaptive(path,[scans[0],scans[2]],router);
  assert.equal(sparse[1].gap,true);
  const {legs}=planPreview([false,true,false].map(gap=>({gap,moveMs:350,dwellMs:0})),0,1);
  assert.equal(walkEnd(legs,['a','b','c','d'],1),3);
  assert.equal(walkEnd(legs,['a','b','c','d'],2),3);
  assert.equal(legs[2].overheadMs,legs[1].overheadMs);
});

test('preview and reverse walkthrough fly across marked gaps with normal timing',()=>{
  const source=fs.readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
  const fn=source.slice(source.indexOf('  function navmeLegOptions('),source.indexOf('  async function moveTo(i, run)'));
  const options=vm.runInNewContext('('+fn+')',{navmeTourUrl:'campus',playing:false});
  const ids=['a','b','c'],nodes=[{},{gap:true},{}];
  for(const [fromIndex,to] of [[0,1],[1,0],[1,2],[2,1]]){
    const leg=options(to,{fromIndex,transition:'fly',transitionTime:1700},ids,nodes,[]);
    assert.equal(leg.transition,'fly');
    assert.equal(leg.transitionTime,1700);
    assert.deepEqual(leg.path,[ids[fromIndex],ids[to]]);
  }
});

test('Barnes & Noble to UREC ramp uses real scans on both sides of the switchback',()=>{
  // Rounded centerline from the published no-stairs mesh, in player coordinates.
  const path=[[175.2,-14.2,.6],[172,-14,.7],[170.1,-13.5,.7],[169.4,-13.6,.7],
    [168.8,-13.8,.8],[168.4,-14.1,.8],[168,-14.6,.8],[167.7,-15.2,.9],
    [167.6,-15.9,.9],[167.6,-16.7,.8],[167.8,-17.4,.8],[168,-18.1,.8],
    [168.6,-18.5,.7],[173.7,-20.9,.2],[176.9,-22.3,-.2],[178.8,-23.4,-.4],
    [179.4,-23.9,-.5],[179.6,-24.5,-.6]].map(p=>point(...p));
  const scans=['4240','4271','4244','4274','4248','4237','4199','3405'].map(id=>byId.get(id));
  const blocked=scan('blocked',path[8]),upstairs=scan('upstairs',point(167.6,-15.9,4.1));
  const router={route(a,b){
    const snapped={...b,y:a.y};
    if(b===blocked.position)return {ok:true,partial:true};
    return {...straightRouter.route(a,snapped),end_gap_m:Math.abs(b.y-a.y)};
  }};
  for(const route of [path,[...path].reverse()]){
    const {nodes}=planner.planScanRoute(route,[blocked,upstairs,...scans],router,true,null,[]);
    const ids=nodes.map(n=>n.id);
    const turn=['4274','4248'];
    assert.deepEqual(ids.filter(id=>turn.includes(id)),route===path?turn:turn.reverse());
    assert.ok(ids.includes('4237') || ids.includes('4199'));
    assert.equal(ids.includes('blocked')||ids.includes('upstairs'),false);
    assert.equal(new Set(ids).size,ids.length);
  }
});

test('distance stops use 60 feet of walking distance, including multiple stops on one edge',()=>{
  const ft=0.3048;
  for(const [feet,expected] of [[60,[0,60]],[61,[0,60,61]],[200,[0,60,120,180,200]]]){
    const ground=[point(0),point(feet*ft)];
    const nodes=ground.map((p,i)=>({...p,id:i?feet:0,routeIndex:i}));
    const scans=[30,60,90,120,150,180].map(d=>scan(d,point(d*ft)));
    planner.addDistanceStops(nodes,ground,scans,null,false,straightRouter);
    assert.deepEqual(nodes.map(n=>n.id),expected);
    for(const n of nodes)assert.ok(Math.abs(ground[n.routeIndex].x-n.id*ft)<1e-6);
  }
});

test('a short chord cannot hide a long walk, and replaced IDs stay excluded',()=>{
  const ground=[point(0),point(12),point(12,4),point(0,4)];
  const nodes=[{...ground[0],id:'A',routeIndex:0},{...ground[3],id:'B',routeIndex:3}];
  const scans=[scan('old',point(10,4)),scan('new',point(11,4))];
  planner.addDistanceStops(nodes,ground,scans,new Set(['old']),false,straightRouter);
  assert.deepEqual(nodes.map(n=>n.id),['A','new','B']);
  assert.equal(ground[nodes[1].routeIndex].scanId,'new');
});

test('the editor can resolve authored primary and supplemental campus scan IDs',()=>{
  assert.equal(byId.size,4295);
  const copy=Object.values(read('triple/route-scans.json'))[0];
  const draft=scanDraft([],copy,byId);
  assert.equal(draft.length,copy.stops.length);
  const a=byId.get('3248'),p=copy.stops[0].anchor;
  assert.ok(Math.hypot(a.position.x-p.x,a.position.y-p.z,a.position.z+p.y)<.01);
  assert.ok(byId.get('4272').landing);
});

test('swapping a scan changes only the selected visit, preserves its anchor and supports undo',()=>{
  const stops=[{id:'2',sourceId:'2'},{id:'3',sourceId:'3',anchor:{x:2,y:1,z:0}},{id:'4',sourceId:'4'}];
  const options=[{id:'7'},{id:'4'}];
  const next=replaceScan(stops,1,'7',options);
  assert.deepEqual(next.map(s=>s.id),['2','7','4']);
  assert.equal(stops[1].id,'3');
  assert.equal(next[1].anchor,stops[1].anchor);
  assert.equal(replaceScan(next,1,'4',options),next);
  assert.equal(replaceScan(next,1,'99',options),next);
  const copy=serializeScans(next,{stops,replacedIds:['6']});
  assert.deepEqual(copy.replacedIds,['6','3']);
  assert.deepEqual(scanDraft(stops,copy,byId),next);
});

test('mesh planning orders stops and rejects used, blocked, and upstairs replacements',async()=>{
  await RT.init();
  const plane=(x,X)=>[x,0,0,X,0,24,X,0,0,x,0,0,x,0,24,X,0,24];
  const pos=new Float32Array([...plane(0,3),...plane(3.6,6)]);
  const {navMesh}=generateTiledNavMesh(pos,Uint32Array.from({length:pos.length/3},(_,i)=>i),
    {cs:.1,ch:.025,tileSize:128,walkableRadius:0,minRegionArea:0});
  const query=new RT.NavMeshQuery(navMesh);
  try{
    const sw=(sid,x,z,y=.05)=>({sid,position:{x,y,z}});
    const scans=[sw('1',1,1),sw('2',1,12),sw('3',1,23),sw('4',2,12),sw('5',4,12),sw('6',1,12,4)];
    assert.equal(planner.clearSegment(query,scans[0].position,scans[1].position),true);
    assert.equal(planner.clearSegment(query,scans[1].position,scans[4].position),false);
    assert.equal(planner.clearSegment(query,scans[1].position,scans[5].position),false);
    const path=query.computePath(scans[0].position,scans[2].position).path;
    const result=editorStops(query,path,{profile:'default',scanInput:{scans},links:[],elevatorIds:[]},planner,markLiftRides);
    assert.deepEqual(result.stops.map(s=>s.id),['1','2','3']);
    const {origin,candidates}=scanChoices(scans,result.stops,1);
    assert.deepEqual(nearbyScans(query,origin,candidates).map(c=>c.id),['4']);
    const replacements=nearbyScans(query,origin,candidates,{previous:scans[4].position,next:scans[4].position});
    const shifted=replaceScan(result.stops,1,'4',replacements);
    assert.equal(shifted[1].gapFrom,'1');
    assert.equal(shifted[2].gapFrom,'4');
    const restored=replaceScan(shifted,1,'2',[{id:'2',gapBefore:false,gapAfter:false}]);
    assert.ok(restored.every(s=>!s.gapFrom));
  }finally{query.destroy();navMesh.destroy();}
});

test('a shared edit follows the directed POI pair across different geometry, with profile isolation',async t=>{
  const objects=new Map();
  const key=(start,end,profile,x)=>planner.savedScanRouteKey('uncc-main-campus','kQBN52JqFE9',{
    _fromPoi:{id:start},_toPoi:{id:end},routing_profile:profile,navPath:[{x,y:0,z:0}]});
  const old={window:globalThis.window,fetch:globalThis.fetch,location:globalThis.location,localStorage:globalThis.localStorage};
  t.after(()=>Object.assign(globalThis,old));
  globalThis.location={hostname:'localhost'};
  globalThis.window={WF_CONFIG:{storageUrl:'https://storage.invalid',storageAnonKey:'test'}};
  globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
  globalThis.fetch=async(url,opts)=>{
    if(url==='/triple/route-scans.json')return Response.json({});
    const k=url.split('/').at(-1);
    if(opts.method==='POST')objects.set(k,JSON.parse(opts.body));
    return objects.has(k)?Response.json(objects.get(k)):new Response('',{status:404});
  };
  const copy=serializeScans([{id:'1'},{id:'7'}]);
  await saveRouteScans(null,key('a','b','default',1),copy);
  assert.deepEqual(await readCombinedScans(key('a','b','default',3)),copy);
  assert.equal(await readCombinedScans(key('b','a','default',1)),null);
  assert.equal(await readCombinedScans(key('a','b','step_free',1)),null);
  assert.equal(objects.size,1);
});
