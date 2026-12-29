import test from 'node:test';
import assert from 'node:assert/strict';
import * as RT from 'recast-navigation';
import {generateTiledNavMesh} from 'recast-navigation/generators';
import '../public/wayfinding/wf_navmesh_route.js';

await RT.init();
// Three-meter corridor with a room on the left and a right-angle bend.
const plane=(x,z,X,Z)=>[x,0,z,X,0,Z,X,0,z,x,0,z,x,0,Z,X,0,Z];
const positions=new Float32Array([...plane(0,0,15,3),...plane(12,3,15,15),...plane(5,3,8,11)]);
const indices=Uint32Array.from({length:positions.length/3},(_,i)=>i);
const mesh=generateTiledNavMesh(positions,indices,{cs:.1,ch:.025,tileSize:128,walkableRadius:0,minRegionArea:0,maxSimplificationError:.5});
const q=new RT.NavMeshQuery(mesh.navMesh);
test.after(()=>{q.destroy();mesh.navMesh.destroy();});
const router=globalThis.WFNavmeshRoute;
const start={x:1,y:0,z:1.5},finish={x:13.5,y:0,z:14};
const centered=(a,b)=>router.centerPath(q,q.computePath(a,b).path);

test('a two-point route returns to center and continues past a side hall',()=>{
  const raw=q.computePath({...start,z:.24},{x:11,y:0,z:.24}).path;
  const path=router.centerPath(q,raw);
  assert.equal(raw.length,2);
  assert.deepEqual(path[0],raw[0]);
  assert.deepEqual(path.at(-1),raw.at(-1));
  for(const x of [4,5,6,7,8]){
    const i=path.findIndex(p=>p.x>=x),a=path[i-1],b=path[i];
    const z=a.z+(x-a.x)*(b.z-a.z)/(b.x-a.x);
    assert.ok(Math.abs(z-1.5)<.15,'center at '+x+': '+z);
  }
});

test('a bend remains on the connected floor, clears the inside corner and gives one turn in either direction',()=>{
  for(const [a,b] of [[start,finish],[finish,start]]){
    const path=centered(a,b);
    for(let i=1;i<path.length;i++){
      const p=path[i-1],r=path[i],n=q.findClosestPoint(p);
      assert.ok(q.raycast(n.polyRef,n.point,r).t>=1);
      for(let k=0;k<=20;k++){
        const x=p.x+(r.x-p.x)*k/20,z=p.z+(r.z-p.z)*k/20;
        if(x>=5 && x<=8)assert.ok(Math.abs(z-1.5)<.2);
        assert.ok(Math.hypot(x-12,z-3)>1,'inner corner clearance');
      }
    }
    const turns=router.guidance(path).filter(s=>s.type==='turn');
    assert.equal(turns.length,1);
    assert.ok(Math.abs(turns[0].turn_deg)>60);
  }
});

test('stair and elevator landings stay at the original coordinates',()=>{
  const run=[start,{x:5,y:0,z:.3},{x:5.3,y:.6,z:.3},{x:5.3,y:5,z:.3}];
  const path=router.centerPath(q,run);
  assert.deepEqual(path.slice(-3),run.slice(-3));
});

test('a long road stays on the lower approach until the actual ramp',()=>{
  const ramp=[8,0,0,14,1.2,3,14,1.2,0,8,0,0,8,0,3,14,1.2,3];
  const vertices=new Float32Array([...plane(0,0,8,3),...ramp]);
  const mesh=generateTiledNavMesh(vertices,Uint32Array.from({length:vertices.length/3},(_,i)=>i),
    {cs:.1,ch:.025,tileSize:128,walkableRadius:0,walkableClimb:4,minRegionArea:0});
  const query=new RT.NavMeshQuery(mesh.navMesh);
  try{
    const end={x:13.5,y:1.1,z:1.5};
    const path=router.centerPath(query,[start,end]);
    assert.ok(path.length>2);
    const i=path.findIndex(p=>p.x>=7);
    const a=path[i-1],b=path[i];
    assert.ok(a.y+(b.y-a.y)*(7-a.x)/(b.x-a.x)<.15);
    assert.deepEqual(path.at(-1),end);
  }finally{query.destroy();mesh.navMesh.destroy();}
});
