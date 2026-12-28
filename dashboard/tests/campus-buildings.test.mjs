import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from '../public/wayfinding/navme-campus/vendor/three.module.min.js';
import {modelMatrix,buildingLayer} from '../public/wayfinding/navme-campus/campus-buildings.js';
import {frameCampusMap,frameCampusHome} from '../public/wayfinding/navme-campus/campus-geometry.js';
import {groupMapPoints} from '../public/wayfinding/navme-campus/marker-groups.js';

const base=new URL('../public/wayfinding/navme-campus/',import.meta.url);
const read=file=>fs.readFileSync(new URL(file,base));
const meta=JSON.parse(read('campus-buildings.json'));
const footprints=JSON.parse(read('building-footprints.json')).buildings;
const project=(lon,lat)=>({x:188+(lon+80.733705)*90800,y:13+(lat-35.30861)*111200});

test('V1 anchors map into tour coordinates and height points up',()=>{
  const m=modelMatrix(meta.anchors,project,-20);
  for(const [x,z,lon,lat] of meta.anchors){
    const pos=new T.Vector3(x,0,z).applyMatrix4(m),expected=project(lon,lat);
    assert.ok(Math.hypot(pos.x-expected.x,pos.y-expected.y)<.001);
    assert.equal(pos.z,-20);
    assert.ok(new T.Vector3(x,10,z).applyMatrix4(m).z>-11);
  }
});

test('route opens scanned floors without moving endpoints and clearing restores V1',()=>{
  const raw=gunzipSync(read('campus-buildings.bin'));
  const data=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length);
  const layer=buildingLayer(meta,data,project,-20,footprints,JSON.parse(read('campus-sections.json')));
  assert.equal(layer.layers.length,10);
  assert.equal(new Set(layer.layers.map(m=>m.name)).size,8);
  const union=layer.layers.find(m=>m.name==='Popp Martin Student Union');
  layer.highlight(union.name);
  assert.ok(union.userData.hoverTint.value>0);
  assert.equal(union.material.color.getHex(),0xffffff);
  assert.ok(layer.layers.every(m=>m===union || m.userData.hoverTint.value===0));
  layer.highlight(union.name,false);
  assert.equal(union.userData.hoverTint.value,0);
  assert.equal(union.material.color.getHex(),0x075571);
  layer.highlight();
  assert.equal(union.material.color.getHex(),0xffffff);
  const route=[{x:214.27,y:-7.25,z:7.32},{x:179.84,y:2.75,z:.4}];
  const original=structuredClone(route);
  const [choice]=layer.focus(route);
  assert.equal(choice.floor.id,'L2');
  assert.equal(layer.focus(route,'L1')[0].floor.id,'L1');
  assert.deepEqual(original,route);
  assert.equal(layer.layers.filter(m=>!m.visible).length,1);
  layer.focus([]);
  assert.ok(layer.layers.every(m=>m.visible));
  assert.ok(layer.group.children.filter(m=>m.isInstancedMesh).every(m=>!m.visible));
});

test('campus opens tightly around Student Union through Friday Hall on phones and desktop',()=>{
  const corners=footprints.filter(b=>/Student Union|Friday Hall/.test(b.name))
    .flatMap(b=>b.ring.map(ll=>{const {x,y}=project(...ll);return [x,y];}));
  for(const [w,h,left,top,width,height] of [
    [320,568,8,160,304,174],[390,844,8,181,374,341],
    [1366,850,410,8,948,834],[1920,1080,410,8,1502,1064]
  ]){
    const camera=new T.PerspectiveCamera(64,w/h,.1,5000);camera.up.set(0,0,1);
    const orbit={target:new T.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld()}};
    assert.ok(frameCampusHome(camera,orbit,corners,{left,top,width,height},w,h,-20));
    const screen=new T.Box2();
    for(const [x,y] of corners)for(const z of [-20,4]){
      const p=new T.Vector3(x,y,z).project(camera);
      screen.expandByPoint(new T.Vector2((1+p.x)*w/2-left,(1-p.y)*h/2-top));
    }
    assert.ok(screen.min.x>=8 && screen.min.y>=8 && screen.max.x<=width-8 && screen.max.y<=height-8);
    const size=screen.getSize(new T.Vector2());
    assert.ok(Math.max(size.x/width,size.y/height)>.79);
  }
});

test('a group contains the nearby numbered places and separates as the map zooms',()=>{
  const pins=[1,2,3].map((number,i)=>({x:[10,25,110][i],y:20,label:{number,directoryPlace:true}}));
  assert.deepEqual(groupMapPoints(pins,43),[[pins[0],pins[1]],[pins[2]]]);
  assert.equal(groupMapPoints(pins.map(p=>({...p,x:p.x*4})),43).length,3);
});

test('tilted map keeps points in the open viewport beside or above the panels',()=>{
  for(const [w,h,rect] of [[375,667,{left:8,top:128,width:359,height:224}],[1366,850,{left:332,top:8,width:1026,height:834}]]){
    const camera=new T.PerspectiveCamera(64,w/h,.1,5000);camera.up.set(0,0,1);
    const orbit={target:new T.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld()}};
    const points=meta.anchors.map(([x,y])=>new T.Vector3(x,-y,18));
    assert.ok(frameCampusMap(camera,orbit,points,rect,w,h,-20));
    for(const point of points){
      const p=point.clone().project(camera),x=(1+p.x)*w/2,y=(1-p.y)*h/2;
      assert.ok(x>rect.left&&x<rect.left+rect.width&&y>rect.top&&y<rect.top+rect.height);
    }
  }
});
