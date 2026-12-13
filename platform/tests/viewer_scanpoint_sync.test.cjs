const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../viewer/mp_preview.js'),'utf8');
const keySource = source.slice(source.indexOf('  function savedScanRouteKey('),source.indexOf('  async function editPreviewScans('));
const editorSource = source.slice(source.indexOf('  async function editPreviewScans('),source.indexOf('  // When route.sweep_ids is empty'));
const key = vm.runInNewContext('('+keySource+')');
const route = {routing_profile:'default',_stepFree:false,_fromPoi:{id:'from'},_toPoi:{id:'to'},
  navPath:[{x:0,y:0,z:0},{x:2,y:0,z:0},{x:4,y:0,z:0}]};
test('saved stops are independent of auto-generated scan lists but scoped to path, model and profile',()=>{
  const first=key('campus','model',route);
  assert.equal(first,key('campus','model',{...route,sweep_ids:['different']}));
  assert.notEqual(first,key('campus','model',{...route,_stepFree:true}));
  assert.notEqual(first,key('campus','other',route));
  assert.notEqual(first,key('campus','model',{...route,navPath:[...route.navPath].reverse()}));
});
test('preview and walkthrough refresh saved stops and retain added/reordered points after automatic sampling changes',async()=>{
  for(const surface of ['preview','walkthrough']){
    const savedKey=key('campus','model',route);
    const nodes=[{id:'a',routeIndex:0},{id:'d',routeIndex:2}];
    const scans=['a','b','c','d'].map((sid,i)=>({sid,position:{x:i,y:0,z:0}}));
    let refreshed=0;
    const context={console,URLSearchParams,navmeTourUrl:'tour',modelId:'model',savedScanRouteKey:key,
      location:{search:''},sessionStorage:{getItem:()=>null},tourGroundPath:route.navPath.map(p=>({...p})),
      window:{WF:{building:{slug:'campus'}},WFNav:{routeScanCopies:{},
        refreshRouteScanCopies:async(slug,profile)=>{
          assert.equal(slug,'campus');assert.equal(profile,'default');refreshed++;
          return {[savedKey]:{version:2,stops:['a','c','b','d'].map((id,i)=>({
            id,sourceId:i===0?'a':i===3?'d':null,anchor:{x:i,y:0,z:0}
          }))}};
        }}}};
    const edit=vm.runInNewContext('('+editorSource+')',context);
    await edit(nodes,scans,route,{});
    assert.equal(refreshed,1,surface);
    assert.deepEqual(nodes.map(n=>n.id),['a','c','b','d'],surface);
    assert.equal(context.tourGroundPath.filter(p=>p.scanId).length,4);
  }
});
test('legacy saved scanpoint edits still load',async()=>{
  const nodes=[{id:'a',routeIndex:0},{id:'b',routeIndex:2}];
  const legacy='navme-route-scans:'+JSON.stringify(['campus','model','default',false,['a','b']]);
  const context={console,URLSearchParams,navmeTourUrl:'tour',modelId:'model',savedScanRouteKey:key,
    location:{search:''},sessionStorage:{getItem:()=>null},tourGroundPath:route.navPath,
    window:{WF:{building:{slug:'campus'}},WFNav:{routeScanCopies:{[legacy]:{stops:[{source:0,id:'a'},{source:1,id:'c'}]}}}}};
  const edit=vm.runInNewContext('('+editorSource+')',context);
  await edit(nodes,['a','b','c'].map((sid,i)=>({sid,position:{x:i,y:0,z:0}})),route,{});
  assert.deepEqual(nodes.map(n=>n.id),['a','c']);
});
test('refreshing scanpoint metadata never imports a mesh or switches profile',async()=>{
  let count=0;
  const context={window:{WF_CONFIG:{apiBase:'/api/v1/public/'}},fetch:async(url,opts)=>{
    assert.match(url,/profile=step_free$/);assert.equal(opts.cache,'no-store');
    return {ok:true,json:async()=>({route_scan_copies:{route:{version:++count}}})};
  }};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../viewer/wf_navmesh_bridge.js'),'utf8'),context);
  const api=context.window.WFNav;
  assert.equal((await api.refreshRouteScanCopies('campus','step_free')).route.version,1);
  assert.equal((await api.refreshRouteScanCopies('campus','step_free')).route.version,2);
  assert.equal(api.navmeshReady(),false);
});

test('authored scan edits strip automatic intermediate panorama visits while preserving route bends',async()=>{
  const nodes=[{id:'a',routeIndex:0},{id:'b',routeIndex:2},{id:'d',routeIndex:4}];
  const ground=[0,1,2,3,4].map(i=>({x:i,y:i===1?1:0,z:0,scanId:['a','unexpected','b','deleted','d'][i],photoId:['a','unexpected','b','deleted','d'][i],pause:true,holdMs:1400}));
  const savedKey=key('campus','model',route);
  const copy={version:2,replacedIds:['b','deleted'],stops:[{id:'a',sourceId:'a',anchor:ground[0]},{id:'c',sourceId:'b',anchor:ground[2]},{id:'d',sourceId:'d',anchor:ground[4]}]};
  const context={console,URLSearchParams,navmeTourUrl:'tour',modelId:'model',savedScanRouteKey:key,
    location:{search:''},sessionStorage:{getItem:()=>null},tourGroundPath:ground,
    window:{WF:{building:{slug:'campus'}},WFNav:{routeScanCopies:{[savedKey]:copy}}}};
  const edit=vm.runInNewContext('('+editorSource+')',context);
  await edit(nodes,['a','b','c','d','unexpected','deleted'].map((sid,i)=>({sid,position:{x:i,y:0,z:0}})),route,{});
  assert.deepEqual(nodes.map(n=>n.id),['a','c','d']);
  assert.deepEqual(Array.from(context.tourGroundPath,p=>p.scanId).filter(Boolean),['a','c','d']);
  assert.deepEqual(Array.from(context.tourGroundPath,p=>p.photoId).filter(Boolean),['a','c','d']);
  assert.equal(context.tourGroundPath[1].y,1,'mesh bend is retained');
  for(const i of [1,3]){assert.equal(context.tourGroundPath[i].pause,false);assert.equal(context.tourGroundPath[i].holdMs,undefined);}
});

test('hosted playback restores a newer edit saved between sparse route vertices',async()=>{
  const ground=[{x:0,y:0,z:0},{x:10,y:0,z:0}];
  const current={...route,navPath:ground},local={...route,navPath:[ground[0],{x:5,y:0,z:0},ground[1]]};
  const copy=(mid,y,savedAt)=>({version:2,savedAt,stops:[
    {id:'a',sourceId:'a',anchor:ground[0]},
    {id:mid,sourceId:null,anchor:{x:5,y,z:0}},
    {id:'d',sourceId:'d',anchor:ground[1]}]});
  const copies={
    [key('campus','model',current)]:copy('b',0,10),
    [key('campus','model',local)]:copy('c',0,20),
    [key('campus','model',{...route,navPath:[ground[0],{x:5,y:5,z:0},ground[1]]})]:copy('b',5,30)
  };
  const nodes=[{id:'a',routeIndex:0},{id:'d',routeIndex:1}];
  const scans=['a','b','c','d'].map((sid,i)=>({sid,position:{x:i,y:0,z:0}}));
  const edit=vm.runInNewContext('('+editorSource+')',{console,URLSearchParams,navmeTourUrl:'tour',
    modelId:'model',savedScanRouteKey:key,location:{search:''},tourGroundPath:ground,
    window:{WF:{building:{slug:'campus'}},WFNav:{refreshRouteScanCopies:async()=>copies}}});
  await edit(nodes,scans,current,{});
  assert.deepEqual(nodes.map(n=>n.id),['a','c','d']);
});

test('published route selection survives geometry changes across localhost and hosted playback',async()=>{
  const localKey=key('campus','model',{...route,navPath:[{x:40,y:20,z:8},{x:45,y:20,z:8}]});
  const pair=JSON.parse(localKey.slice('navme-route-scans:v2:'.length)).slice(0,5);
  const saved={version:2,stops:['a','c','d'].map((id,i)=>({id,sourceId:null,anchor:{x:40+i,y:20,z:8}}))};
  const copies={[localKey]:saved,['navme-route-scans:latest:'+JSON.stringify(pair)]:localKey};
  const nodes=[{id:'a',routeIndex:0},{id:'d',routeIndex:2}];
  const edit=vm.runInNewContext('('+editorSource+')',{console,URLSearchParams,navmeTourUrl:'tour',modelId:'model',
    savedScanRouteKey:key,location:{search:''},tourGroundPath:route.navPath,
    window:{WF:{building:{slug:'campus'}},WFNav:{refreshRouteScanCopies:async()=>copies}}});
  await edit(nodes,['a','c','d'].map((sid,i)=>({sid,position:{x:i,y:0,z:0}})),route,{});
  assert.deepEqual(nodes.map(n=>n.id),['a','c','d']);
});
