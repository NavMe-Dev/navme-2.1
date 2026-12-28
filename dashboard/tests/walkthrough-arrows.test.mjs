import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/wayfinding/navme-campus/player.js',import.meta.url),'utf8');
const context=vm.createContext({window:{}});
vm.runInContext(source.slice(source.indexOf('function breadcrumbPath('),source.indexOf('// Project a subdivided floor image')),context);
const scan=(x,y=0,z=1.5)=>({x,y,z});
const phone={F:[1,0,0],H:844,f:220};
function arrows(scans,view=phone,inset=0){
  const path=context.breadcrumbPath(scans,{from:'0',ahead:scans.slice(1).map((_,i)=>String(i+1)),inset});
  return path ? context.breadcrumbFootprints(path,0,view) : [];
}

test('only positions three and four are drawn, following the next scan',()=>{
  const pair=arrows([scan(0),scan(3),scan(6)]);
  assert.equal(pair.length,2);
  assert.ok(Math.abs(pair[0].point[0]-3.18)<1e-6);
  assert.ok(Math.abs(pair[1].point[0]-4.2)<1e-6);
});

test('short scan hops still leave room for both arrows above the controls',()=>{
  for(const [H,f,inset] of [[568,192,118],[844,220,124],[768,735,0],[720,810,0]]){
    const pair=arrows(Array.from({length:9},(_,i)=>scan(i)),{F:[1,0,0],H,f},inset);
    assert.equal(pair.length,2);
    for(const {point,half} of pair){
      const bottom=H/2+f*1.5/(point[0]-half);
      assert.ok(bottom<=H-inset-10);
    }
    assert.ok(pair[1].point[0]-pair[0].point[0]>2*pair[0].half);
  }
});

test('arrows turn along the floor and stop before another level or the destination',()=>{
  const turn=arrows([scan(0),scan(2),scan(2,3)]);
  assert.equal(turn.length,2);
  for(const {point,forward} of turn){
    assert.equal(point[0],2);
    assert.ok(point[1]>0);
    assert.equal(forward[1],1);
  }
  const end=arrows([scan(0),scan(2),scan(2,0,6),scan(5,0,6)]);
  assert.equal(end.length,2);
  assert.ok(end.every(({point,half})=>point[0]+half<=2));
  assert.equal(arrows([scan(0),scan(0,0,5)]).length,0);
  assert.equal(arrows([scan(0)]).length,0);
});
