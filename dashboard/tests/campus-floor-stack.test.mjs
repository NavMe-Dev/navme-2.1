import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {frontage} from '../public/wayfinding/frontage.js';
import {decodeFloor} from '../public/wayfinding/navme-campus/floor-stack.js';
import {interiorLayout,mapFloors,placeBadge,previewInterior} from '../public/wayfinding/navme-campus/stack-layout.js';
import {frameCampusMap} from '../public/wayfinding/navme-campus/campus-geometry.js';
import * as T from '../public/wayfinding/navme-campus/vendor/three.module.min.js';
const dir=new URL('../public/wayfinding/navme-campus/floors/',import.meta.url);
const catalog=JSON.parse(fs.readFileSync(new URL('catalog.json',dir)));

test('oblique photos of adjacent shops resolve to the same physical wall direction',()=>{
  const bytes=Uint8Array.from(gunzipSync(fs.readFileSync(new URL('L1.bin',dir)))).buffer;
  const {center}=catalog['Student-Union'];
  for(const [x,z,cx,cz,yaw] of [[179.8464,-2.7561,182.6523,-4.1521,121.0275],
    [174.0427,-8.0013,172.519,-14.7422,159.3301]]){
    const view={camera_position:{x:cx,z:cz},camera_rotation:{yaw}};
    const wall=frontage(bytes,center,{x,z},view);
    assert.ok(Math.abs(wall.angle-135)<4);
    assert.ok(Math.abs(Math.hypot(wall.nx,wall.nz)-1)<1e-6);
    assert.equal(frontage(bytes,center,{x:x+2000,z},view),null);
  }
});

test('wayfinding shows three Union levels and preserves physical height differences',()=>{
  const union=interiorLayout('Student-Union',catalog['Student-Union']);
  assert.deepEqual(union.floors.map(f=>f.id),['L1','L2','L3']);
  for(const [key,b] of Object.entries(catalog)){
    const layout=interiorLayout(key,b);
    assert.ok(b.floors.every(f=>Number.isFinite(f.elevation)));
    if(key!=='Student-Union')assert.equal(mapFloors(key,b).length,b.floors.length);
    const first=layout.floors[0];
    for(const f of layout.floors){
      const measured=f.elevation-first.elevation;
      assert.ok(Math.abs(layout.lift(f.elevation)-layout.lift(first.elevation)-measured)<1e-6);
    }
  }
});

test('route preview opens only the visited building and resets outdoors',()=>{
  const gym={x:56.9,y:3.74,z:-9.575,key:'UREC'};
  const room={x:214.27,y:-7.49,z:7.178,key:'Student-Union'};
  const ends=[gym,room];
  const layers=ends.map(({key})=>interiorLayout(key,catalog[key]));
  const current=p=>previewInterior(layers,p,ends);
  assert.equal(current(gym).levelAt(gym).id,'U2');
  assert.equal(current({x:126,y:-8,z:0}),undefined);
  assert.equal(current({x:185,y:15,z:.3}).key,'Student-Union');
  assert.equal(current(room).levelAt(room).id,'L2');
  assert.equal(current(null),undefined);
});

test('numbered pins can share an anchor without obscuring each other or the drawer',()=>{
  const bounds={left:8,top:100,width:350,height:290},taken=[];
  for(let i=0;i<37;i++){
    const badge=placeBadge(173,220,bounds,taken,23);
    assert.ok(badge && badge.left>=19 && badge.left<347 && badge.top>=111 && badge.top<379);
    for(const prev of taken.slice(0,-1))assert.ok(Math.hypot(prev.left-badge.left,prev.top-badge.top)>22);
  }
});

test('Esri stacks preserve all UREC and Union cuts, with a pool drawing only on U1',()=>{
  assert.deepEqual(catalog.UREC.floors.map(l=>l.id),['U1','U2','U3','U4','U5']);
  assert.deepEqual(catalog['Student-Union'].floors.map(l=>l.id),['LL','L1','M','L2','L3']);
  assert.equal(catalog.UREC.floors[0].dir,'./plan-floors/U1/');
  assert.equal(catalog.UREC.floors[1].dir,undefined);
});
test('all packaged scan meshes decode with valid triangles and supported drawings',()=>{
  const ids=new Set();
  for(const b of Object.values(catalog))for(const {id,dir:source,sheet} of b.floors){
    assert.ok(!ids.has(id));ids.add(id);
    const raw=gunzipSync(fs.readFileSync(new URL(id+'.bin',dir)));
    const mesh=decodeFloor(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
    const geo=mesh.geometry;
    assert.ok(geo.index.count>0&&geo.index.count%3===0);
    assert.equal(geo.attributes.position.count,geo.attributes.color.count);
    assert.ok(geo.index.array.every(i=>i<geo.attributes.position.count));
    if(source){
      assert.ok(sheet.width>0&&sheet.depth>0);
      assert.ok(fs.statSync(new URL(id+'.webp',dir)).size>0);
    }
    geo.dispose();mesh.material.dispose();
  }
  assert.equal(ids.size,25);
  assert.throws(()=>decodeFloor(new Uint32Array([5,12]).buffer),/Incomplete/);
});
test('oblique stack fits inside the exposed map without clipping the top level',()=>{
  for(const [w,h,r] of [[375,667,{left:80,top:260,width:282,height:310}],[1366,850,{left:460,top:60,width:880,height:735}]]){
    const camera=new T.PerspectiveCamera(34,w/h,.1,4000);
    camera.up.set(0,0,1);
    const controls={target:new T.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld();}};
    const corners=[];
    for(const x of [-66,66])for(const y of [-24,24])for(const z of [0,150])corners.push(new T.Vector3(x,y,z));
    assert.ok(frameCampusMap(camera,controls,corners,r,w,h,75,false,{tilt:1.095,heading:-.12,padding:4}));
    for(const point of corners){
      const p=point.clone().project(camera),x=(1+p.x)*w/2,y=(1-p.y)*h/2;
      assert.ok(x>r.left&&x<r.left+r.width&&y>r.top&&y<r.top+r.height);
    }
  }
});
