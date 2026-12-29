import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as RT from 'recast-navigation';
import {generateTiledNavMesh} from 'recast-navigation/generators';

await RT.init();
const plane=(y,z=0)=>[0,y,z,4,y,z+5,4,y,z,0,y,z,0,y,z+5,4,y,z+5];
const positions=new Float32Array([...plane(0),...plane(4),...plane(4,20)]);
const indices=Uint32Array.from({length:positions.length/3},(_,i)=>i);
const mesh=generateTiledNavMesh(positions,indices,{
  cs:.15,ch:.025,tileSize:128,walkableRadius:0,minRegionArea:0,
  offMeshConnections:[{startPosition:{x:2,y:0,z:2},endPosition:{x:2,y:4,z:2},
    radius:.6,bidirectional:true,userId:100001,flags:1,area:63}]
});
assert.ok(mesh.success);
const bytes=RT.exportNavMesh(mesh.navMesh);mesh.navMesh.destroy();
const window={NavMeshRT:RT};
vm.runInNewContext(fs.readFileSync(new URL('../public/wayfinding/wf_navmesh_route.js',import.meta.url),'utf8'),
  {window,console,Uint8Array,Response,Blob,DecompressionStream,fetch:async()=>new Response(bytes)});
const router=window.WFNavmeshRoute;
await router.load('test-mesh');
router.setElevatorsEnabled(false);
const from={x:1,y:.05,z:1},to={x:3,y:4.05,z:4};

test('normal route uses an existing elevator when floors have no walking connection',()=>{
  const result=router.route(from,to);
  assert.ok(result.ok && !result.partial && result.elevatorFallback);
  assert.ok(result.end_gap_m<.2);
  assert.ok(router.getElevatorLinks().every(link=>link.flags===0));
  const reverse=router.route(to,from);
  assert.ok(reverse.ok && !reverse.partial);
});

test('normal walking path stays preferred and missing connections stay unavailable',()=>{
  const sameFloor=router.route(from,{x:3,y:.05,z:4});
  assert.ok(sameFloor.ok&&!sameFloor.partial&&!sameFloor.elevatorFallback);
  const disconnected=router.route(from,{x:3,y:4.05,z:24});
  assert.ok(!disconnected.ok||disconnected.partial);
  assert.ok(!disconnected.elevatorFallback);
});

test('step-free route retains its accessible mesh and enabled elevator',()=>{
  router.setElevatorsEnabled(true);
  const result=router.route(from,to);
  assert.ok(result.ok && !result.partial && !result.elevatorFallback);
  assert.ok(router.getElevatorLinks().every(link=>link.flags===1));
  router.dispose();
});
