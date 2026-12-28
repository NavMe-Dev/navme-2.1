import test from 'node:test';
import assert from 'node:assert/strict';
import {filteredIndices,editedGLB} from '../public/campus-model/architecture-editor.js';
import {writeGlb} from '../scripts/architecture-glb.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('remove all parts of a selected object and restore original on undo',()=>{
  const src=Uint32Array.from([0,1,2,3,4,5,6,7,8]),parts=[0,5,3,6,6,5];
  const edit=filteredIndices(src,parts,new Set([5]));
  assert.deepEqual([...edit.indices],[3,4,5]);
  assert.deepEqual(edit.ranges,[0,6]);
  assert.deepEqual(filteredIndices(src,parts,new Set()).indices,src);
});

test('edited GLB compacts geometry, skips empty batches and keeps photos',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'navme-test-'))+path.sep;
  const b={p:[0,0,0,1,0,0,0,1,0,2,0,0,3,0,0,2,1,0],c:Array(18).fill(255),
    n:Array(6).fill([0,0,1]).flat(),uv:[0,0,1,0,0,1,0,0,1,0,0,1],
    i:[0,1,2,3,4,5],parts:[0,5,3,6]};
  const image=Buffer.from([255,216,255,217]);
  writeGlb(dir,new Map([['Solid',{...b,parts:[0,5]}],['Paving',b]]),'L1',image);
  const source=fs.readFileSync(dir+'L1.glb');
  fs.unlinkSync(dir+'L1.glb');fs.rmdirSync(dir);
  const input=source.buffer.slice(source.byteOffset,source.byteOffset+source.length);
  const blob=editedGLB(input,new Map([['L1',new Set([5])]]));
  const buf=Buffer.from(await blob.arrayBuffer()),n=buf.readUInt32LE(12);
  const doc=JSON.parse(buf.toString('utf8',20,20+n));
  assert.equal(buf.readUInt32LE(8),buf.length);
  assert.equal(doc.meshes.length,1);
  assert.equal(doc.nodes[1].mesh,0);
  assert.deepEqual(doc.meshes[0].extras.parts,[0,6]);
  const p=doc.meshes[0].primitives[0];
  assert.equal(doc.accessors[p.indices].count,3);
  assert.deepEqual(doc.accessors[p.attributes.POSITION].min,[2,0,0]);
  const pic=doc.bufferViews[doc.images[0].bufferView];
  assert.deepEqual(buf.subarray(n+28+pic.byteOffset,n+28+pic.byteOffset+pic.byteLength),image);
  assert.deepEqual(Buffer.from(input),source);
});
