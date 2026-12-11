import assert from 'node:assert/strict';
import {test} from 'node:test';
let resolve;globalThis.self={postMessage:r=>resolve(r)};
await import('../../dashboard/src/ui/navmesh-editor-worker.js');
const floor=(x,z,X,Z)=>[x,0,z,X,0,Z,X,0,z,x,0,z,x,0,Z,X,0,Z];
const positions=new Float32Array([...floor(0,0,4,20),...floor(4,16,20,20)]);
for(const profile of ['default','step_free'])test('turn stays in the middle of the L-shaped corridor: '+profile,async()=>{
const r=await new Promise(cb=>{resolve=cb;self.onmessage({data:{id:1,revision:profile,positions,profile,action:'route',from:{x:2,y:0,z:1},to:{x:19,y:0,z:18},clearance:1.6,climb:.25,links:[]}});});
assert.ok(!r.error,r.error);
assert.ok(Math.abs(r.path[0].x-2)<.05 && Math.abs(r.path.at(-1).x-19)<.05);
assert.ok(r.path.some(p=>Math.hypot(p.x-2,p.z-18)<.3),'turn should lie at the intersection of corridor centers');
});
