import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildLevel} from '../public/wayfinding/navme-campus/live-stack.js';
import {buildingAt,floorIndex,stackHeight,projectTravel,splitRoute,visitAt} from '../public/wayfinding/navme-campus/indoor-route.js';
const layer=key=>JSON.parse(readFileSync(new URL('../public/wayfinding/navme-campus/interiors/'+key+'.json',import.meta.url)));
const catalog=layer('catalog'), union=catalog['Student-Union'];
const point=(x,y,z)=>({x,y,z});
test('the UREC approach grazes the Union canopy before the actual entrance',()=>{
  const path=[[142.9,-22.6,-3.1],[153.1,-23.3,-2.1],[162.1,-24.1,-1.8],
    [174.2,-27.5,-1.1],[184.9,-30.4,-.8],[189.9,-18,.4],[194.2,-18.8,.3],
    [194.5,.9,1.1]].map(coords=>point(...coords));
  for(const route of [path,path.slice().reverse()]){
    const visits=splitRoute(catalog,route);
    assert.equal(visits.length,1);
    assert.equal(visitAt(visits,route,projectTravel(route,path[2])),undefined);
    assert.equal(visitAt(visits,route,projectTravel(route,path.at(-1)))?.key,'Student-Union');
  }
});
test('all local floor layers have usable geometry, with uptown excluded from campus routing',()=>{
  let plans=0,scans=0;
  for(const [key,b] of Object.entries(catalog)){
    const data=layer(key);
    for(const [i,f] of b.floors.entries()){
      assert.equal(floorIndex(b,f.elevation),i);
      assert.equal(stackHeight(b,f.elevation),i);
      const {source,walls,detail}=data[f.id];
      assert.ok(walls.length>0);
      for(const runs of [walls,detail]){
        assert.equal(runs.length%4,0);
        assert.ok(runs.every(Number.isFinite));
      }
      if(source==='plan')plans++;
      else {assert.equal(source,'scan');scans++}
    }
  }
  assert.equal(plans,15);
  assert.equal(scans,15);
  assert.equal(buildingAt({Dubois:catalog.Dubois},point(0,0,0)),null);
});
test('street floors use registered boundaries and local walls without a point cloud',()=>{
  const slabs=layer('slabs');
  for(const [key,b] of Object.entries(catalog)){
    if(b.viewOnly)continue;
    const data=layer(key);
    for(const [idx,{id}] of b.floors.entries()){
      if(id==='M')continue;
      const level=buildLevel(b,data[id],idx,slabs[id]);
      assert.deepEqual(level.rings,slabs[id]?.map(s=>s.outline)??b.rings);
      assert.ok(level.group.children.some(m=>m.isInstancedMesh&&m.count>0),id);
      let pool=false;
      level.group.traverse(m=>{
        assert.ok(!m.isPoints);
        if(m.material?.color?.getHex()===0x95ddf4)pool=true;
      });
      assert.equal(pool,id==='U1');
    }
  }
});
test('indoor route stays intact, lift interpolates through the mezzanine',()=>{
  const path=[point(178,7,.5),point(190,13,.37),point(190,13,7.06),point(214,-7,7.18)];
  const original=structuredClone(path),visits=splitRoute(catalog,path);
  assert.deepEqual(path,original);
  assert.equal(visitAt(visits,path)?.key,'Student-Union');
  const cursor=projectTravel(path,point(190,13,3.6));
  assert.ok(cursor.at>1&&cursor.at<2);
  assert.equal(stackHeight(union,cursor.point.z),2);
  assert.equal(buildingAt(catalog,point(190,13,48)),null);
});
test('gym north bay, exterior walk past a corner, and arrival in the Union',()=>{
  const path=[point(56.9,3.7,-9.2),point(61,-3,-9),point(119,-20,-5),
    point(153,-25.4,-2.1),point(160.4,-25.4,-1.9),point(163,-26.5,-1.6),
    point(167,-28,-1),point(214,-7,7.18)];
  for(const list of [path,path.slice().reverse()]){
    const visits=splitRoute(catalog,list);
    assert.equal(visitAt(visits,list),undefined);
    assert.equal(visits.length,2);
    for(const [p,key] of [[path[0],'UREC'],[path[4],undefined],[path.at(-1),'Student-Union']]){
      assert.equal(visitAt(visits,list,projectTravel(list,p))?.key,key);
    }
  }
});
