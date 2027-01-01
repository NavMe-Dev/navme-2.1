import test from 'node:test';
import assert from 'node:assert/strict';
import {groupPlaces} from '../public/wayfinding/navme-campus/pin-cluster.js';
import {drawWalkMarker,drawWalkDestination} from '../public/wayfinding/navme-campus/navigation-heading.js';

test('a filtered building still groups by category, including singletons and shared icons',()=>{
  const pins=[
    {id:'1',icon:'utensils',placeType:'Food & drink',label:'Market'},
    {id:'2',icon:'map-pin',placeType:'ATM',label:'Union ATM'},
    {id:'3',icon:'utensils',placeType:'Food & drink',label:'Starbucks'},
    {id:'4',icon:'map-pin',placeType:'Recreation',label:'Gym'}
  ];
  const groups=groupPlaces(pins);
  assert.deepEqual(groups.map(g=>g.title),['Food & drink','ATM','Recreation']);
  assert.deepEqual(groups[0].items,[pins[0],pins[2]]);
  assert.notEqual(groups[1].icon,groups[2].icon);
  assert.equal(groupPlaces(pins.slice(0,1))[0].title,'Food & drink');
});

function recordCanvas(){
  const calls=[];
  const ctx=new Proxy({},{
    get(target,key){return target[key] ?? ((...args)=>calls.push([key,...args,target.fillStyle]))}
  });
  return {ctx,calls};
}

test('a distant destination gets an edge bearing until its exact location fits the map',()=>{
  const {ctx,calls}=recordCanvas();
  const viewport={left:0,top:0,width:130,height:110};
  drawWalkDestination(ctx,[240,60],[65,60],true,viewport);
  assert.deepEqual(calls.find(c=>c[0]==='translate').slice(1,3),[114,60]);
  assert.equal(calls.find(c=>c[0]==='rotate')[1],0);
  calls.length=0;
  drawWalkDestination(ctx,[70,38],[65,60],true,viewport);
  assert.deepEqual(calls.find(c=>c[0]==='translate').slice(1,3),[70,38]);
  assert.ok(!calls.some(c=>c[0]==='rotate'));
});

test('walkthrough uses a red dot at the camera and pins the destination by its tip',()=>{
  for(const mini of [true,false]){
    const {ctx,calls}=recordCanvas();
    drawWalkMarker(ctx,[21,32],mini);
    assert.deepEqual(calls.find(c=>c[0]==='translate').slice(1,3),[21,32]);
    assert.ok(calls.some(([op,x,y])=>op==='arc' && x===0 && y===0));
    assert.deepEqual(calls.findLast(c=>c[0]==='fill'),['fill','#dc3027']);
    calls.length=0;
    drawWalkMarker(ctx,[60,80],mini,true);
    assert.deepEqual(calls.find(c=>c[0]==='translate').slice(1,3),[60,80]);
    assert.deepEqual(calls.find(c=>c[0]==='moveTo').slice(1,3),[0,0]);
    assert.ok(calls.some(([op,x,y])=>op==='arc' && x===0 && y<0));
    assert.deepEqual(calls.filter(c=>c[0]==='fill').map(c=>c[1]),['#dc3027','white']);
    assert.equal(calls.at(-1)[0],'restore');
  }
});
