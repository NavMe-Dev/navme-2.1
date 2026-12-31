import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createPlanMaterials,buildPlanWalls,buildPoolWater} from '../public/campus-model/plan-geometry.js';
import {Raycaster,Vector3} from '../public/wayfinding/navme-campus/vendor/three.module.min.js';
import {campusFloor} from '../public/wayfinding/navme-campus/indoor-route.js';
import {unpackCloud,unpackMesh,visiblePoints,decode} from '../public/wayfinding/navme-campus/floor-cloud-worker.js';

const dir=new URL('../public/wayfinding/navme-campus/',import.meta.url);
test('estimated walls and slabs stay opaque and visually distinct across themes',()=>{
  const materials=createPlanMaterials();
  const walls=buildPlanWalls({walls:[0,0,4,0,4,0,4,3]},materials);
  assert.equal(walls.count,2);
  assert.equal(walls.material,materials.wall);
  const [floor,edge]=materials.slab;
  const light=floor.color.getHex();
  for(const dark of [false,true,false]){
    materials.setDark(dark);
    assert.equal(materials.setDark(dark),false);
    assert.equal(floor.color.getHex()!==light,dark);
    for(const mat of [floor,edge,walls.material]){
      assert.ok(mat.depthTest&&mat.depthWrite);
      assert.equal(mat.transparent,false);
      assert.equal(mat.opacity,1);
      const rgb=mat.color.toArray();
      assert.ok(Math.max(...rgb)-Math.min(...rgb)<.13);
    }
    assert.ok(walls.material.color.r>floor.color.r&&floor.color.r>edge.color.r);
  }
});
const json=url=>JSON.parse(readFileSync(new URL(url,dir),'utf8'));
test('UREC water covers the basin below the deck and leaves the deck cutout dry',()=>{
  const slabs=json('interiors/slabs.json');
  const {pool,poolLanes}=slabs.U1.find(plate=>plate.pool);
  assert.equal(poolLanes.length,4);
  const mesh=buildPoolWater(pool,poolLanes);
  mesh.updateMatrixWorld();
  const surfaceAt=(x,z)=>new Raycaster(new Vector3(x,3,z),new Vector3(0,-1,0)).intersectObject(mesh)[0];
  const label=json('../../campus-model/plan-floors/U1/manifest.json').labels.find(r=>r.name==='Swimming pool');
  const center=surfaceAt(label.x,label.z);
  assert.ok(center.point.y<-.06&&center.point.y>-.40);
  assert.ok(surfaceAt(-60,-10));
  assert.equal(surfaceAt(-60,0),undefined);
  const {data,width,height}=mesh.material.map.image;
  const i=4*(Math.floor(center.uv.y*height)*width+Math.floor(center.uv.x*width));
  assert.ok(data[i+2]>data[i]&&data[i+1]>data[i]&&data[i+3]===255);
  assert.equal(slabs.L2.some(plate=>plate.pool),false);
});
test('registered levels have point samples and finishes, other campus levels have a colored scan mesh',()=>{
  const catalog=json('interiors/catalog.json'),slabs=json('interiors/slabs.json');
  let cloud=0,mesh=0;
  for(const building of Object.values(catalog)){
    if(building.viewOnly)continue;
    for(const level of building.floors.map(campusFloor)){
      if(level.id==='M')continue;
      if(level.dir){
        const path='../../campus-model/'+level.dir;
        const {chunks,count}=json(path+'manifest.json');
        assert.equal(chunks.reduce((s,c)=>s+c.n,0),count);
        for(const file of [...chunks.map(c=>c.file),'floor.webp'])assert.ok(existsSync(new URL(path+file,dir)),file);
        const {estimate}=json(path+'manifest.json');
        if(level.estimated){
          assert.ok(estimate.plates.length&&estimate.walls.length);
          assert.equal(estimate.id,level.id);
        }else{
          assert.ok(slabs[level.id].length);
          assert.ok(json('../../campus-model/plan-walls/'+level.id+'.json').walls.length);
        }
        cloud++;
      }else{
        const b=gunzipSync(readFileSync(new URL('floors/'+level.id+'.bin',dir)));
        const {index,xyz,rgb}=unpackMesh(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
        assert.ok(index.every(i=>i<xyz.length/3));assert.equal(xyz.length,rgb.length);
        mesh++;
      }
    }
  }
  assert.equal(cloud,13);assert.equal(mesh,11);
});
test('point unpacking preserves quantized XYZ and RGBA including alpha',()=>{
  const bytes=Uint8Array.of(1,0,255,255,255,0,0,2,3,133,0,1,0,0,0,0,255,7,67,69);
  const {xyz,rgba}=unpackCloud(bytes.buffer,2);
  assert.deepEqual([...xyz],[1,65535,255,256,0,0]);
  assert.deepEqual([...rgba],[0,2,3,133,255,7,67,69]);
  assert.throws(()=>unpackCloud(bytes.buffer,3));
  assert.throws(()=>unpackMesh(bytes.buffer));
});
test('rotating map tiles preserve the location and color of every point',()=>{
  const input=Uint16Array.of(65535,1,65535,0x0201,0x0403, 10,2,8,0x0605,0x0807,
    1,3,4000,0x0a09,0x0c0b, 2,4,2,0x0e0d,0x100f);
  const {xyz,rgba,ends}=unpackCloud(input.buffer,4,4000);
  assert.equal(ends[0],2);
  assert.equal(ends[17],3);
  assert.equal(ends.at(-1),4);
  assert.deepEqual([...xyz],[10,2,8,2,4,2,1,3,4000,65535,1,65535]);
  assert.deepEqual([...rgba],[5,6,7,8,13,14,15,16,9,10,11,12,1,2,3,4]);
});
test('inset visibility keeps front splats, including adjacent visible pixels and original colors',async()=>{
  const job={
    xyz:Uint16Array.of(0,0,4, 0,0,2, 1,0,2, 99,0,1),
    rgba:Uint8Array.of(1,2,3,4, 5,6,7,8, 9,10,11,12, 13,14,15,16),
    m:[1,0,0,0, 0,1,0,0, 0,0,0,1, 0,0,0,0],width:9,height:9,scalePx:1
  };
  assert.deepEqual([...visiblePoints(job).index],[1,2]);
  const {xyz,rgba}=await decode(job);
  assert.deepEqual([...xyz],[0,0,2,1,0,2]);
  assert.deepEqual([...rgba],[5,6,7,8,9,10,11,12]);
  assert.equal(job.xyz.length,12);
});
