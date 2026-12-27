import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../public/wayfinding/navme-campus/vendor/three.module.min.js';

const source=fs.readFileSync(new URL('../public/wayfinding/navme-campus/surface-travel.js',import.meta.url),'utf8');
const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

test('empty depth triggers mesh fallback and lookahead publishes only complete cubes',async()=>{
  const panoramas=new Map(),renders=[];
  const scene=new THREE.Scene(),background={visible:true},holdView={visible:false};
  const renderer={
    capabilities:{getMaxAnisotropy:()=>1},coordinateSystem:THREE.WebGLCoordinateSystem,
    getRenderTarget:()=>null,setRenderTarget(target,face){this.target=target;this.face=face;},
    render(scene,camera){
      assert.equal(background.visible,false);
      assert.ok(scene.overrideMaterial);
      renders.push([this.face,camera.getWorldPosition(new THREE.Vector3()).toArray()]);
    }
  };
  const context=vm.createContext({THREE,renderer,panoramas,scene,background,holdView,
    world:{visible:true},mobile:false,lost:false,S:[{x:1,y:2,z:3},{}],capturePose:s=>s,performance,
    loadScanDepth:async (id,hi)=>{
      assert.equal(hi,true);
      return {W:2,H:1,unit:.001,d:new Uint16Array([id*130,id*130])};
    }});
  vm.runInContext(part('  const rangeMaterial=', '  async function drawFace')+
    part('  function cachePanorama(', '  function worldTilt('),context);
  const empty=context.cachePanorama(0,[],512),measured=context.cachePanorama(1,[],512);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(empty.depth,undefined);
  assert.ok(measured.depth);
  assert.equal(measured.depthUnit,.001);
  const stats={};
  for(let i=0;i<6;i++){
    assert.equal(empty.range,undefined);
    context.prepareRanges([{id:1},{id:0}],stats,true);
    assert.equal(renderer.target,null);
    assert.equal(background.visible,true);
    assert.equal(scene.overrideMaterial,null);
  }
  assert.deepEqual(renders,Array.from({length:6},(_,i)=>[i,[1,2,3]]));
  assert.equal(empty.range.width,512);
  assert.equal(measured.range,undefined);
  empty.atlas.dispose();
  measured.atlas.dispose();

  // Missing high-resolution files retain valid centimetre samples, with
  // a mobile mesh probe available for individual pixels that have no depth.
  context.mobile=true;
  context.loadScanDepth=async(id,hi)=>{
    if(hi)throw Error('no high-resolution depth');
    return {W:2,H:1,d:new Uint16Array([0,250]),unit:.01,hasHoles:true};
  };
  const partial=context.cachePanorama(0,[],512);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(partial.depthUnit,.01);
  assert.ok(partial.depth);
  for(let face=0;face<6;face++)context.prepareRanges([{id:0}],stats,true);
  assert.equal(partial.range.width,256);
  assert.ok(partial.depth);
  partial.atlas.dispose();
});
