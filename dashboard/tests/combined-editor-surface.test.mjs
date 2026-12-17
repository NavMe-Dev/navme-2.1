import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {loadCombinedEditorSurface} from '../src/ui/combined-editor-surface.js';

test('combined editor decodes aligned raw tiles using the Studio Three instance',async()=>{
 const original=globalThis.fetch;
 const tile={id:'test',n:3,min:[10,20,30],max:[12,24,36]};
 globalThis.fetch=async url=>String(url).endsWith('manifest.json')?new Response(JSON.stringify([tile]),{headers:{'Content-Type':'application/json'}}):new Response(new Uint16Array([0,0,0,65535,0,0,0,65535,0]));
 try{
  const anchor=new THREE.Group(),group=await loadCombinedEditorSurface(anchor);
  assert.equal(group.name,'MapMesh');assert.equal(group.children.length,1);
  assert.ok(group.children[0].material instanceof THREE.Material);
  const pos=group.children[0].geometry.attributes.position;
  assert.equal(pos.count,3);
  const point=new THREE.Vector3().fromBufferAttribute(pos,0);group.localToWorld(point);
  assert.ok(point.distanceTo(new THREE.Vector3(10,30,-20))<1e-6);
 }finally{globalThis.fetch=original;}
});
test('failed tiles do not leave a partial campus in the editor',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>String(url).endsWith('manifest.json')?new Response(JSON.stringify([{id:'missing',n:3,min:[0,0,0],max:[1,1,1]}])):new Response('',{status:404});
 try{const anchor=new THREE.Group();await assert.rejects(loadCombinedEditorSurface(anchor),/could not load/);assert.equal(anchor.children.length,0);}
 finally{globalThis.fetch=original;}
});
