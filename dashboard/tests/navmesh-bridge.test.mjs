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
