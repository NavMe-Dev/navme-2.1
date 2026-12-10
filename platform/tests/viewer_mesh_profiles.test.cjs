const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../viewer/wf_navmesh_bridge.js'),'utf8');
function setup(){
 let url='/mesh-v1.navmesh';const enabled=[],loaded=[],requests=[];
 const router={load:async(u)=>loaded.push(u),setElevatorsEnabled:v=>enabled.push(v),getElevatorLinks:()=>[{from:{y:0},to:{y:3}}],dispose(){},route:()=>({ok:true,length_m:10})};
 const window={NavMeshRT:{},WF_CONFIG:{apiBase:'/api/'},WFNavmeshRoute:{...router,createRouter:()=>({...router})}};
 vm.runInNewContext(source,{window,URL,setTimeout,clearTimeout,document:{baseURI:'https://example.test/wayfinding/'},fetch:async(u,opts)=>{requests.push(opts);return {ok:true,json:async()=>({url})}}});
 return {nav:window.WFNav,enabled,loaded,requests,replace:()=>url='/mesh-v2.navmesh'};
}
test('GCU normal routes exclude elevators; accessible routes enable them',async()=>{
 const f=setup();await f.nav.initNavmesh('gcu',{profile:'default'});await f.nav.initNavmesh('gcu',{profile:'step_free'});
 assert.deepEqual(f.enabled,[false,true]);
});
test('new route and ETA resolve a replacement upload without stale HTTP metadata',async()=>{
 const f=setup();await f.nav.initNavmesh('gcu',{});await f.nav.estimateProfile('gcu',{}, {},'default');
 f.replace();await f.nav.initNavmesh('gcu',{});await f.nav.estimateProfile('gcu',{}, {},'default');
 assert.ok(f.loaded[2].endsWith('mesh-v2.navmesh'));assert.ok(f.loaded[3].endsWith('mesh-v2.navmesh'));
 assert.ok(f.requests.every(o=>o.cache==='no-store'));assert.deepEqual(f.enabled,[false,false,false,false]);
});
test('subdivided brush follows stair heights and leaves unsupported holes empty',async()=>{
 const {surfaceBrush}=await import('../../dashboard/src/ui/navmesh-brush.mjs');
 const brush=[{x:0,y:0,z:0},{x:1,y:0,z:0},{x:1,y:1,z:2},{x:0,y:1,z:2}];
 const triangles=surfaceBrush(brush,p=>p.x>.4&&p.x<.6?null:{...p,y:Math.floor(p.z*4)*.2});
 assert.ok(triangles.length>20);
 const points=triangles.flat();assert.ok(Math.max(...points.map(p=>p.y))>=1.4);
 assert.ok(points.every(p=>p.y===Math.floor(p.z*4)*.2));
 assert.ok(points.every(p=>p.x<=.4||p.x>=.6));
});
test('surface index preserves ramp heights and selects the nearby floor',async()=>{
 const {createSurfaceIndex}=await import('../../dashboard/src/ui/navmesh-surface-index.mjs');
 const index=createSurfaceIndex();
 for(const offset of [0,4])index.add({x:0,y:offset,z:0},{x:2,y:offset+1,z:0},{x:0,y:offset,z:2});
 assert.equal(index.project({x:.5,y:.2,z:.5}).y,.25);
 assert.equal(index.project({x:.5,y:4.2,z:.5}).y,4.25);
 assert.equal(index.project({x:.5,y:2,z:.5}),null);
 assert.equal(index.project({x:20,y:0,z:20}),null);
});

test('Draw preserves all original mesh even when only part of the brush hits the surface',()=>{
 const editor=fs.readFileSync(path.join(__dirname,'../../dashboard/src/ui/navmesh-editor.js'),'utf8');
 const stamp=editor.slice(editor.indexOf('  function stamp('),editor.indexOf('  function pointer('));
 const original=[[{x:0,y:0,z:0},{x:10,y:0,z:0},{x:0,y:0,z:10}]];
 const patch=[[{x:1,y:0,z:1},{x:2,y:0,z:1},{x:1,y:0,z:2}]];
 const context={triangles:original,action:{value:'Draw'},brushOutline:()=>[1,2,3],surfaceBrush:()=>patch,projectSurface:()=>null,
 THREE:{Box3:class {constructor(){throw Error('Draw must not clip the existing surface');}}}};
 vm.runInNewContext(stamp+';stamp({},{});',context);
 assert.equal(original.length,1);assert.equal(context.triangles.length,2);
 assert.equal(context.triangles[0],original[0]);assert.equal(context.triangles[1],patch[0]);
 context.surfaceBrush=()=>[];
 vm.runInNewContext('stamp({},{});',context);
 assert.equal(context.triangles.length,2,'a missed surface leaves existing mesh intact');
});
test('static GCU uses the editor record and never falls back when a saved mesh is unavailable',async()=>{
 const loaded=[],requests=[];
 let active=true;
 const window={WF_SUPABASE:{url:'https://gcu.example/rest/v1',anonKey:'public-test-key',navmeshProject:'GCU',buildingSlug:'gcu'},NavMeshRT:{},WFNavmeshRoute:{load:async url=>loaded.push(url),setElevatorsEnabled(){},getElevatorLinks:()=>[]}};
 const context={window,URL,URLSearchParams,setTimeout,clearTimeout,document:{baseURI:'https://viewer.example/wayfinding/'},fetch:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>active?[{media_url:'https://storage.example/new.navmesh',metadata:{route_scan_copies:{saved:true}}}]:[]};}};
 vm.runInNewContext(source,context);
 await window.WFNav.initNavmesh('gcu',{profile:'step_free'});
 assert.equal(loaded[0],'https://storage.example/new.navmesh');assert.ok(window.WFNav.routeScanCopies.saved);
 const q=new URL(requests[0].url).searchParams;
 assert.equal(q.get('poi_type'),'eq.GCU');assert.equal(q.get('media_type'),'eq.navmesh_stepfree');assert.equal(requests[0].options.cache,'no-store');
 active=false;await assert.rejects(window.WFNav.initNavmesh('gcu',{}),/No active/);
 assert.equal(loaded.length,1);assert.equal(window.WFNav.navmeshReady(),false);
 assert.ok(requests.every(r=>r.url.startsWith('https://gcu.example/rest/v1/navme_media?')));
});
