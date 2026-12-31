import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clipWalls} from '../scripts/clip-plan-walls.mjs';
import * as T from '../public/wayfinding/navme-campus/vendor/three.module.min.js';

test('registered floor plates triangulate and keep the rotunda and swimming pool open',()=>{
  const read=path=>JSON.parse(readFileSync(new URL('../public/'+path,import.meta.url)));
  const slabs=read('wayfinding/navme-campus/interiors/slabs.json');
  const plans=read('campus-model/plan-floors/catalog.json').filter(f=>!f.model);
  assert.deepEqual(Object.keys(slabs).sort(),plans.map(f=>f.id).sort());
  for(const {id} of plans){
    assert.ok(slabs[id].length);
    for(const {outline,opening,pool} of slabs[id]){
      const shape=new T.Shape(outline.map(([x,z])=>new T.Vector2(x,-z)));
      if(opening)shape.holes.push(new T.Path().absarc(opening[0],-opening[1],opening[2],0,Math.PI*2,true));
      if(pool)shape.holes.push(new T.Path(pool.map(([x,z])=>new T.Vector2(x,-z))));
      const geometry=new T.ShapeGeometry(shape,40);
      const pos=geometry.attributes.position,indices=geometry.index.array;
      let area=0;
      const vertex=i=>new T.Vector3().fromBufferAttribute(pos,i);
      for(let j=0;j<indices.length;j+=3){
        const tri=new T.Triangle(vertex(indices[j]),vertex(indices[j+1]),vertex(indices[j+2]));
        if(id==='L2')assert.equal(tri.containsPoint(new T.Vector3(0,0,0)),false);
        if(id==='U1')assert.equal(tri.containsPoint(new T.Vector3(-45,6,0)),false);
        area+=tri.getArea();
      }
      const expected=Math.abs(T.ShapeUtils.area(shape.getPoints()))-shape.holes.reduce((a,h)=>a+Math.abs(T.ShapeUtils.area(h.getPoints(40))),0);
      assert.ok(expected>1&&Math.abs(area-expected)<.5,id+' slab area');
    }
  }
});

test('coverage cuts a partition into pieces without bridging openings or duplicating lines',()=>{
  const walls=clipWalls([0,0,6,0, 6,0,0,0, 7,0,9,0, 0,1,2,1],(x,z)=>z===1||(x>=2&&x<4));
  assert.equal(walls.length,12);
  assert.equal(walls[0],0);
  assert.ok(Math.abs(walls[2]-2)<.05);
  assert.ok(Math.abs(walls[4]-4)<.05);
  assert.deepEqual(walls.slice(6),[6,0,7,0,9,0]);
});
test('each registered drawing has a clipped overlay in the same coordinate system',()=>{
  const read=path=>JSON.parse(readFileSync(new URL('../public/'+path,import.meta.url)));
  const plans=read('campus-model/plan-floors/catalog.json').filter(e=>!e.model);
  assert.equal(plans.length,10);
  for(const {id,building,dir} of plans){
    const data=read('campus-model/plan-walls/'+id+'.json');
    assert.equal(data.id,id);
    for(const surface of ['floor','lower','upper'])assert.match(data.finish[surface],/^#[0-9a-f]{6}$/);
    if(id==='U3'){
      assert.ok(data.finish.lobby.boundary>0&&data.finish.lobby.boundary<1);
      assert.match(data.finish.lobby.color,/^#[0-9a-f]{6}$/);
      assert.notEqual(data.finish.lobby.color,data.finish.floor);
    }else assert.equal(data.finish.lobby,undefined);
    if(building==='Student-Union'){
      assert.deepEqual(data.finish,{floor:'#525662',lower:'#202d49',upper:'#c79e68'});
    }else{
      assert.notEqual(data.finish.floor,'#525662');
    }
    const source=read('wayfinding/navme-campus/interiors/'+building+'.json')[id];
    assert.equal(source.source,'plan');
    const {width,depth,origin=[-60,-.59,-53]}=read('campus-model/'+dir+'manifest.json');
    assert.ok(data.walls.length>0&&data.walls.length%4===0);
    for(let j=0;j<data.walls.length;j+=2){
      const x=data.walls[j]-origin[0],z=data.walls[j+1]-origin[2];
      assert.ok(x>=0&&x<=width&&z>=0&&z<=depth,id+' segment out of bounds');
    }
  }
});
