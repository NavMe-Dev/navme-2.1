import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {floors,places,links,points,route} from '../public/campus-model/union-map/routes.mjs';
import {outlines} from '../public/campus-model/union-map/plates.mjs';

function inside(x,z,pts){
  let hit=false;
  for(let i=0,j=pts.length-1;i<pts.length;j=i++){
    const [a,b]=pts[i],[c,d]=pts[j];
    if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)hit=!hit;
  }
  return hit;
}
function crossesWall(a,b,w){
  const ux=b.x-a.x,uz=b.z-a.z;
  for(let i=0;i<w.length;i+=4){
    const x=w[i],z=w[i+1],dx=w[i+2]-x,dz=w[i+3]-z;
    const det=dx*uz-dz*ux;
    if(!det)continue;
    const t=((a.x-x)*uz-(a.z-z)*ux)/det;
    const s=((a.x-x)*dz-(a.z-z)*dx)/det;
    if(t>=0&&t<=1&&s>=0&&s<=1)return true;
  }
  return false;
}

for(const id of Object.keys(floors)){
  test(id+' walking lines stay on the floor plate and clear the drawn walls',()=>{
    const data=JSON.parse(fs.readFileSync(new URL('../public/campus-model/union-map/'+id+'.json',import.meta.url)));
    const plates=data.plates||[outlines[id]];
    assert.ok(data.walls.length && data.walls.length%4===0);
    for(const [a,b] of links.filter(([p])=>p.level===id)){
      const edge=a.id+' to '+b.id;
      assert.equal(a.level,b.level);
      assert.ok(!crossesWall(a,b,data.walls),edge);
      for(let i=0;i<=80;i++){
        const x=a.x+(b.x-a.x)*i/80,z=a.z+(b.z-a.z)*i/80;
        assert.ok(plates.some(poly=>inside(x,z,poly)),edge);
        if(id==='L2')assert.ok(Math.hypot(x-2.5,z-10.6)>=8.4,edge);
      }
    }
  });
}
test('all place pairs are connected with exactly one elevator change for cross-floor previews',()=>{
  assert.equal(Object.keys(floors).length,5);
  assert.equal(places.length,51);
  for(const a of places)for(const b of places){
    if(a===b)continue;
    const legs=route(a,b);
    assert.equal(legs.length,a.level===b.level?1:2);
    assert.equal(legs[0].path[0].id,a.id);
    assert.equal(legs.at(-1).path.at(-1).id,b.id);
    if(legs.length===2){
      assert.equal(legs[0].path.at(-1).id,points[a.level+'-lift'].id);
      assert.equal(legs[1].path[0].id,points[b.level+'-lift'].id);
    }
    for(const l of legs){
      assert.ok(Number.isFinite(l.length));
      assert.ok(l.path.every(p=>p.level===l.level));
      assert.equal(new Set(l.path).size,l.path.length);
    }
  }
});
