import assert from 'node:assert/strict';
let resolveReply;
globalThis.self={postMessage(data){resolveReply(data);}};
await import('../src/ui/navmesh-editor-worker.js');
let revision=0;
function quad(a,b,c,d){return [...a,...c,...b,...a,...d,...c];}
function plane(z0,z1,y0,y1){return quad([0,y0,z0],[3,y0,z0],[3,y1,z1],[0,y1,z1]);}
const stairs=[...plane(0,3,0,0)];for(let i=0;i<8;i++)stairs.push(...plane(3+i*.4,3+(i+1)*.4,(i+1)*.2,(i+1)*.2));stairs.push(...plane(6.2,10,1.6,1.6));
const ramp=[...plane(0,3,0,0),...plane(3,11,0,1.6),...plane(11,14,1.6,1.6)];
async function run(positions,profile,from,to,links=[]){return new Promise(resolve=>{resolveReply=resolve;self.onmessage({data:{id:++revision,revision,action:'route',positions:new Float32Array(positions),profile,from,to,links,elevatorIds:links.map(l=>l.userId),clearance:1.6,climb:.25}});});}
for(const profile of ['default','step_free']){
 const result=await run(stairs,profile,{x:1.5,y:0,z:1},{x:1.5,y:1.6,z:9});console.log('stairs',profile,result.error||result.metres);assert.equal(!result.error,profile==='default');
 const rampResult=await run(ramp,profile,{x:1.5,y:0,z:1},{x:1.5,y:1.6,z:13});console.log('ramp',profile,rampResult.error||rampResult.metres);assert.ok(!rampResult.error);
}
const floors=[...plane(0,5,0,0),...plane(0,5,3,3)];
const links=[{startPosition:{x:1.5,y:0,z:2.5},endPosition:{x:1.5,y:3,z:2.5},radius:.6,bidirectional:true,userId:100001,flags:1,area:63}];
for(const profile of ['default','step_free']){const r=await run(floors,profile,{x:1.5,y:0,z:1},{x:1.5,y:3,z:4},links);console.log('elevator',profile,r.error||r.metres);assert.equal(!r.error,profile==='step_free');}
// A manually painted bridge must connect islands even with no building below it.
const islands=[...plane(0,3,0,0),...plane(5,8,0,0)];
let result=await run(islands,'default',{x:1.5,y:0,z:1},{x:1.5,y:0,z:7});assert.ok(result.error);
result=await run([...islands,...plane(2.5,5.5,0,0)],'default',{x:1.5,y:0,z:1},{x:1.5,y:0,z:7});assert.ok(!result.error);
// A vertical wall must not become a red walkable surface.
result=await run(quad([0,0,0],[0,3,0],[0,3,3],[0,0,3]),'default',{x:0,y:0,z:0},{x:0,y:3,z:3});assert.ok(result.error);
// Export/import must preserve explicit elevator identity, even with offset landings.
const offset=[{...links[0],endPosition:{x:1.5,y:3,z:4}}];
result=await run(floors,'step_free',{x:1.5,y:0,z:1},{x:1.5,y:3,z:4},offset);assert.ok(!result.error);
const saved=await new Promise(resolve=>{resolveReply=resolve;self.onmessage({data:{id:++revision,revision:revision-1,action:'save'}});});
const {importNavMesh}=await import('recast-navigation');const imported=importNavMesh(saved.bytes).navMesh;
let found=0;for(let i=0;i<imported.getMaxTiles();i++){const tile=imported.getTile(i);for(let j=0;j<(tile.header()?.offMeshConCount()||0);j++){assert.equal(tile.polys(tile.offMeshCons(j).poly()).areaAndType()&63,63);found++;}}assert.equal(found,1);imported.destroy();
console.log('Passed: stairs, ramps, elevator profiles and export, painted bridges, walls.');

// Repair an impossible height on the owning sloped floor, preserving valid detail.
const {repairDetailHeights}=await import('../src/ui/navmesh-height-validation.mjs');
const detailValues=[.25,1620,.25,.1,4.2,.1];
const baseVertices=[0,4,0,1,6,0,0,4,1];
const tile={header:()=>({polyCount:()=>1}),polys:()=>({getType:()=>0,vertCount:()=>3,verts:i=>i}),detailMeshes:()=>({vertBase:()=>0,vertCount:()=>2}),verts:i=>baseVertices[i],detailVerts:i=>detailValues[i],raw:{set_detailVerts:(i,value)=>{detailValues[i]=value;}}};
assert.equal(repairDetailHeights({getMaxTiles:()=>1,getTile:()=>tile},baseVertices),1);
assert.equal(detailValues[1],4.5);assert.equal(detailValues[4],4.2);
console.log('Passed: impossible detail heights repaired on their own floor.');

for(const reverse of [false,true]){
  const a={x:1.5,y:0,z:1},b={x:1.5,y:0,z:11};
  const route=await run(plane(0,12,0,0),'default',reverse?b:a,reverse?a:b);
  assert.ok(route.measurements.length>=6,'show widths throughout a straight corridor');
  for(const m of route.measurements){
    assert.ok(m.left>0 && m.right>0 && Math.abs(m.left-m.right)<.2);
    assert.ok(reverse?m.nx>.99:m.nx<-.99,'arrows follow the selected direction');
  }
}
