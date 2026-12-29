import {createSurfaceIndex} from '../src/ui/navmesh-surface-index.mjs';
import {stepFreeSurface,stepFreeLinks} from '../src/ui/navmesh-step-free.mjs';
import {getNavMeshPositionsAndIndices} from 'recast-navigation';

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {importNavMesh,NavMeshQuery} from 'recast-navigation';
import {buildBridge} from '../src/ui/navmesh-bridge.mjs';

let reply;
globalThis.self={postMessage(data){ reply(data); }};
await import('../src/ui/navmesh-editor-worker.js');
let id=0;
function job(data) {
  return new Promise(resolve=>{
    reply=resolve;
    self.onmessage({data:{id:++id,revision:id,links:[],elevatorIds:[],climb:.25,clearance:1.6,...data}});
  });
}
function landing(z,y) {
  return [0,y,z, 3,y,z+3, 3,y,z, 0,y,z, 0,y,z+3, 3,y,z+3];
}
const a={x:1.5,y:0,z:2.9}, b={x:1.5,y:.15,z:5.1};

test('bridge width, landing overlap, winding and invalid selections',()=>{
  const {triangles}=buildBridge(a,b,1.2,'default');
  assert.equal(triangles.length,6);
  assert.ok(triangles[0][0].z<a.z-.44);
  assert.equal(triangles[0][0].y,a.y);
  assert.equal(triangles.at(-1)[1].y,b.y);
  assert.ok(Math.abs(triangles[0][0].x-.9)<1e-6);
  for(const [p,q,r] of triangles)
    assert.ok((q.z-p.z)*(r.x-p.x)-(q.x-p.x)*(r.z-p.z)>0);
  assert.throws(()=>buildBridge(a,a,1));
  assert.throws(()=>buildBridge(a,b,0));
  assert.throws(()=>buildBridge(a,{...b,y:NaN},1));
  assert.throws(()=>buildBridge(a,{...b,y:1},1,'step_free'));
});

for(const profile of ['default','step_free'])for(const cellSize of [.15,.075]){
  test('bridge connects separate islands through export, reload and undo '+profile+' '+cellSize,async()=>{
    const from={...a,z:1}, to={...b,z:7};
    const islands=[...landing(0,a.y),...landing(5,b.y)];
    const route=positions=>job({action:'route',profile,cellSize,from,to,positions:new Float32Array(positions)});
    assert.ok((await route(islands)).error);
    const patch=buildBridge(a,b,1.2,profile).triangles.flat().flatMap(p=>[p.x,p.y,p.z]);
    const joined=await route([...islands,...patch]);
    assert.ifError(joined.error);
    const saved=await job({action:'save',revision:id});
    const {navMesh}=importNavMesh(saved.bytes);
    const query=new NavMeshQuery(navMesh);
    try{
      for(const [start,end] of [[from,to],[to,from]]){
        const result=query.computePath(start,end);
        assert.ok(result.success && Math.abs(result.path.at(-1).z-end.z)<.1);
      }
    }finally{
      const filter=query.defaultFilter;
      query.destroy();filter?.destroy?.();navMesh.destroy();
    }
    assert.ok((await route(islands)).error);
  });
}

function strip(z,y,Z,Y,width=1.2){
  return [0,y,z,width,Y,Z,width,y,z,0,y,z,0,Y,Z,width,Y,Z];
}
function indexOfSurface(faces){
  const surface=createSurfaceIndex();
  for(let i=0;i<faces.length;i+=9)surface.add(...[0,3,6].map(d=>({x:faces[i+d],y:faces[i+d+1],z:faces[i+d+2]})));
  return surface;
}
for(const [cellSize,grade] of [[.15,.58],[.075,.86]]){
  test('inclined bridge joins both stair edges, survives reload, and is excluded from no-stairs generation '+cellSize,async()=>{
    const onFlight=z=>({x:.6,y:z*grade,z});
    const base=[...strip(0,0,3,3*grade),...strip(3.65,3.65*grade,7,7*grade)];
    const bridge=buildBridge(onFlight(2.98),onFlight(3.67),1.2,'default',{cellSize,surface:indexOfSurface(base)});
    assert.ok(bridge.start.y<onFlight(2.98).y && bridge.end.y>onFlight(3.67).y);
    const crossing={profile:'default',cellSize,action:'bridge',from:bridge.start,to:bridge.end};
    assert.ok((await job({...crossing,positions:new Float32Array(base)})).error);
    const positions=new Float32Array([...base,...bridge.triangles.flat().flatMap(p=>[p.x,p.y,p.z])]);
    assert.ifError((await job({...crossing,positions})).error);
    const saved=await job({revision:id,action:'save'});
    const {navMesh}=importNavMesh(saved.bytes);
    const query=new NavMeshQuery(navMesh);
    try{
      for(const [from,to] of [[1,6],[6,1]]){
        const r=query.computePath(onFlight(from),onFlight(to));
        assert.ok(r.success && Math.abs(r.path.at(-1).z-to)<.1);
      }
      const [pos,idx]=getNavMeshPositionsAndIndices(navMesh,65535);
      assert.throws(()=>stepFreeSurface(pos,idx),/No level/);
    }finally{query.destroy();navMesh.destroy();}
  });
}

test('a short riser blends only on supported normal stair landings',async()=>{
  const surface=indexOfSurface([...strip(0,0,2,0),...strip(2.1,.18,4,.18)]);
  const from={x:.6,y:0,z:1.99},to={x:.6,y:.18,z:2.11};
  assert.throws(()=>buildBridge(from,to,1,'step_free',{surface}),/stairs/);
  const bridge=buildBridge(from,to,1,'default',{surface});
  assert.ok(bridge.slope<15 && bridge.start.z<1.6 && bridge.end.z>2.5);
  const positions=new Float32Array([...strip(0,0,2,0),...strip(2.1,.18,4,.18),
    ...bridge.triangles.flat().flatMap(p=>[p.x,p.y,p.z]),...strip(0,4,4,4)]);
  const joined=await job({action:'bridge',positions,from:bridge.start,to:bridge.end});
  assert.ifError(joined.error);
  const saved=await job({revision:id,action:'save'});
  const {navMesh}=importNavMesh(saved.bytes);
  const [pos,idx]=getNavMeshPositionsAndIndices(navMesh,65535);
  const filtered=stepFreeSurface(pos,idx,[bridge.stairCut]);
  navMesh.destroy();
  const route=(y,Y)=>job({action:'route',positions:filtered,profile:'step_free',
    from:{x:.6,y,z:.6},to:{x:.6,y:Y,z:3.4}});
  assert.ok((await route(0,.18)).error);
  assert.ifError((await route(4,4)).error);
});

test('step-free derivation keeps level crossings, ramps and elevators and drops stair shortcuts',async()=>{
  const normal=[...strip(0,0,3,0),...strip(3,0,9,1),...strip(9,1,12,1),...strip(12,1,15,3),...strip(15,3,19,3)];
  const source=new Float32Array(normal);
  const positions=stepFreeSurface(source,Uint32Array.from({length:source.length/3},(_,i)=>i));
  assert.equal(positions.length,normal.length-18);
  assert.deepEqual(source,new Float32Array(normal));
  const point=(y,z)=>({x:.6,y,z});
  const links=[point(0,3),point(1,2),point(3,1),point(3,5)].map((endPosition,userId)=>({
    startPosition:point(0,1),endPosition,userId,area:userId===3?63:0}));
  assert.deepEqual(stepFreeLinks(links).map(l=>l.userId),[0,2,3]);
  const crossing={positions,profile:'step_free',action:'route',from:point(0,1)};
  assert.ifError((await job({...crossing,to:point(1,10)})).error);
  assert.ok((await job({...crossing,to:point(3,17)})).error);
});

import '../public/wayfinding/scan-route-planner.js';

for(const profile of ['default','step_free']){
  test('local bridge preserves every original tile, other floors and links through save and undo '+profile,async()=>{
    const positions=new Float32Array([...landing(0,0),...landing(5,.15),...landing(0,5),
      ...landing(5,5),...landing(85,0)]);
    const links=[{userId:888,flags:1,area:63,bidirectional:true,radius:.4,
      startPosition:{x:1,y:0,z:1},endPosition:{x:1,y:5,z:1}}];
    const {bytes:base}=await job({action:'save',positions,links,profile});
    const from={...a,z:2.6},to={...b,z:5.4};
    const strip=buildBridge(from,to,1.2,profile);
    const bridgePatch=Float32Array.from(strip.triangles.flat().flatMap(p=>[p.x,p.y,p.z]));
    const joined=await job({action:'bridge-local',profile,baseBytes:base,bridgePatch,from,to});
    assert.ifError(joined.error);
    assert.deepEqual(joined.bytes.subarray(40,base.length),base.subarray(40));
    const result=await job({action:'save',profile,baseBytes:joined.bytes});
    assert.deepEqual(result.bytes,joined.bytes);
    const {navMesh}=importNavMesh(result.bytes);
    const query=new NavMeshQuery(navMesh);
    const start={...a,z:1},end={...b,z:7};
    try{
      for(const [p,q] of [[start,end],[end,start]]){
        assert.ok(Math.abs(query.computePath(p,q).path.at(-1).z-q.z)<.1);
        assert.ok(globalThis.NavmeScanPlanner.clearSegment(query,p,q,navMesh));
      }
      const upper=query.computePath({...start,y:5},{...end,y:5});
      assert.ok(upper.path.at(-1).z<4);
      const ids=[];
      for(let i=0;i<navMesh.getMaxTiles();i++){
        const tile=navMesh.getTile(i);
        for(let j=0;j<(tile.header()?.offMeshConCount()||0);j++)ids.push(tile.offMeshCons(j).userId());
      }
      assert.equal(ids.filter(id=>id===888).length,1);
    }finally{const filter=query.defaultFilter;query.destroy();filter?.destroy?.();navMesh.destroy();}
    const undone=await job({action:'route',profile,baseBytes:base,from:start,to:end});
    assert.ok(undone.error);
    const saved=await job({action:'save',revision:id});
    assert.deepEqual(saved.bytes,base);
  });
}

test('a local bridge can span a tile boundary in a full tile table',async()=>{
  const positions=new Float32Array([...landing(0,0),...landing(16,0),...landing(21,0)]);
  const {bytes}=await job({action:'save',positions});
  const from={x:1.5,y:0,z:18.6},to={x:1.5,y:0,z:21.4};
  const patch=buildBridge(from,to,1.2,'default');
  const bridgePatch=Float32Array.from(patch.triangles.flat().flatMap(p=>[p.x,p.y,p.z]));
  const joined=await job({action:'bridge-local',profile:'default',baseBytes:bytes,bridgePatch,from,to});
  assert.ifError(joined.error);
  const route=await job({action:'route',baseBytes:joined.bytes,from:{...from,z:17},to:{...to,z:23}});
  assert.ifError(route.error);
});

test('a failed local bridge cannot change the active saved geometry',async()=>{
  const {bytes}=await job({action:'save',positions:new Float32Array([...landing(0,0),...landing(5,0)])});
  const failed=await job({action:'bridge-local',baseBytes:bytes,bridgePatch:new Float32Array(9),from:a,to:{...b,y:12}});
  assert.ok(failed.error);
  const saved=await job({action:'save',baseBytes:bytes});
  assert.deepEqual(saved.bytes,bytes);
});

test('a steep local stair repair connects both directions without rebuilding either flight',async()=>{
  const grade=.86;
  const floor=z=>({x:1.5,y:z*grade,z});
  const positions=new Float32Array([...strip(0,0,3,3*grade,3),...strip(5,5*grade,8,8*grade,3)]);
  const {bytes}=await job({action:'save',positions,cellSize:.075,profile:'default'});
  const from=floor(2.7),to=floor(5.3);
  const patch=buildBridge(from,to,1.2,'default',{surface:indexOfSurface(positions)});
  const bridgePatch=Float32Array.from(patch.triangles.flat().flatMap(p=>[p.x,p.y,p.z]));
  const joined=await job({action:'bridge-local',profile:'default',baseBytes:bytes,bridgePatch,from,to});
  assert.ifError(joined.error);
  for(const [start,end] of [[1,7],[7,1]]){
    const route=await job({action:'route',baseBytes:joined.bytes,from:floor(start),to:floor(end)});
    assert.ifError(route.error);
  }
});
