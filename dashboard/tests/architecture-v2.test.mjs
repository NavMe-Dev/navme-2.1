import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip,fitPanels} from '../scripts/survey-surfaces.mjs';
import {pack,paint} from '../scripts/survey-atlas.mjs';

test('wall cuts interpolate photo coordinates across both edges',()=>{
  const points=[[0,0],[2,0],[2,2]].map(([x,y])=>({x,y,z:0,r:0,g:0,b:0,u:x/2,v:1-y/2}));
  const cut=clip(points,'y',1,-1);
  assert.equal(cut.length,4);
  const edge=cut.filter(p=>p.y===1);
  assert.deepEqual(edge.map(p=>p.u).sort(),[.5,1]);
  for(const p of edge)assert.equal(p.v,.5);
});
test('barycentric texture transfer keeps source corner orientation and colors',()=>{
  const data=Buffer.from([255,0,0,0,255,0,0,0,255,255,255,255]);
  const pixels=Buffer.alloc(27),mask=new Uint8Array(9);
  paint(pixels,mask,3,data,2,[0,0,2,0,0,2,[.25,.25,.75,.25,.25,.75]]);
  assert.deepEqual([...pixels.slice(0,3)],[255,0,0]);
  assert.deepEqual([...pixels.slice(6,9)],[0,255,0]);
  assert.deepEqual([...pixels.slice(18,21)],[0,0,255]);
  assert.deepEqual([...pixels.slice(3,6)],[128,128,0]);
  assert.equal(mask[8],0);
});
test('chart packing keeps isolated patches within the texture with padding',()=>{
  const charts=Array.from({length:200},(_,i)=>({lo:0,top:0,hi:(i%10)+.2,bottom:i%7+.3}));
  const {width,height}=pack(charts);
  assert(width<=4096&&height<=4096);
  for(const [i,g] of charts.entries()){
    assert(g.left>=0&&g.start>=0&&g.left+g.width<=width&&g.start+g.height<=height);
    assert(g.x-g.left>=2&&g.y-g.start>=2);
    for(const h of charts.slice(0,i))assert(g.left>=h.left+h.width||g.start>=h.start+h.height||h.start>=g.start+g.height||h.left>=g.left+g.width);
  }
});
test('rotunda alignment preserves the measured change of floor elevation',()=>{
  const v=[-.31,.02].flatMap(y=>[[0,0],[0,1],[1,0]].map(([x,z])=>({x,y,z,wall:new Map()})));
  fitPanels(v,[[0,1,2],[3,4,5]],true);
  assert.deepEqual(v.map(p=>p.y),[-.29,-.29,-.29,0,0,0]);
});
