const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/surface-travel.js'),'utf8');
const player=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/player.js'),'utf8');
test('scan clicks use a visible hop or connected path, never an unconnected straight-line shortcut',()=>{
  const ctx={S:[0,1,2,3].map(id=>({id})),NB:{0:[1],1:[0,2],2:[1],3:[]},visibleFromCur:()=>false};
  vm.createContext(ctx);vm.runInContext(player.slice(player.indexOf('function scanFlightPath'),player.indexOf('async function goTo1')),ctx);
  assert.deepEqual(Array.from(ctx.scanFlightPath(0,2)),[0,1,2]);assert.equal(ctx.scanFlightPath(0,3),null);
  ctx.visibleFromCur=()=>true;assert.deepEqual(Array.from(ctx.scanFlightPath(0,2)),[0,2]);
});
class Vector{
  constructor(x=0,y=0,z=0){this.set(x,y,z)}set(x,y,z){Object.assign(this,{x,y,z});return this}
  copy(v){return this.set(v.x,v.y,v.z)}add(v){return this.set(this.x+v.x,this.y+v.y,this.z+v.z)}
  lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}
  normalize(){const n=Math.sqrt(this.lengthSq())||1;return this.set(this.x/n,this.y/n,this.z/n)}
  crossVectors(a,b){return this.set(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x)}
}
test('mesh flight crosses intermediate scans without loading their panoramas or resetting the blend',async()=>{
  let now=0,startCount=0;const loaded=[],pairs=[],blends=[],positions=[],heights=[];
  const ctx={lost:false,mobile:false,THREE:{Vector3:Vector},S:[0,1,2,3].map(x=>({x,y:0,z:1.6})),
    performance:{now:()=>now},panoramaBlobs:new Map(),panoramas:new Map(),cache:new Map(),warm:new Map(),
    prewarm:async()=>{},panorama:async id=>{loaded.push(id)},applyPair:(a,b)=>pairs.push([a,b]),resize(){},
    camera:{position:new Vector(),aspect:1,lookAt(){}},scene:{},el:{style:{}},
    bgUniforms:Object.fromEntries(['uForward','uRight','uUp','uTan'].map(k=>[k,{value:new Vector()}])),panoUniforms:{uBlend:{value:0}},
    renderer:{render(){blends.push(ctx.panoUniforms.uBlend.value)}},onPose:p=>{if(p){positions.push(p.x);heights.push(p.z)}},
    requestAnimationFrame:f=>queueMicrotask(()=>{now+=50;f(now)})};
  vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('  const TRAVEL_EYE_OFFSET'),source.indexOf('  return{flyRoute};')),ctx);
  const stats={},release=await ctx.flyRoute([0,1,2,3],{yaw:0,pitch:0,hfov:90},900,stats,()=>startCount++);
  assert.equal(stats.eyeHeightOffset,.5);assert.equal(heights[0],1.6);assert.equal(heights.at(-1),1.6);assert.equal(Math.max(...heights),2.1);
  assert.equal(vm.runInContext('panoEyeZ(S[0])',ctx),1.6);
  assert.deepEqual(loaded,[0,3]);assert.deepEqual(pairs,[[0,3]]);assert.equal(startCount,1);
  assert(positions.some(x=>x>1&&x<2));assert.equal(positions.at(-1),3);
  for(let i=1;i<blends.length;i++)assert(blends[i]>=blends[i-1]);
  assert.equal(blends.at(-1),1);release();assert.equal(ctx.el.style.display,'none');
});

test('a routed leg follows the intermediate navmesh bends at eye height',()=>{
  const ctx={S:[{x:0,y:0,z:2},{x:12,y:8,z:4}]};
  vm.createContext(ctx);
  vm.runInContext(player.slice(player.indexOf('function flightCameraPath'),player.indexOf('async function goTo1')),ctx);
  const path=ctx.flightCameraPath([0,1],[{x:0,y:0,z:0},{x:0,y:8,z:1},{x:12,y:8,z:2}]);
  assert.deepEqual(Array.from(path,p=>[p.x,p.y,p.z]),[[0,0,2],[0,8,3],[12,8,4]]);
});
