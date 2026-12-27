import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {gunzipSync} from 'node:zlib';
import {repairTravelMesh} from '../scripts/repair-travel-mesh.mjs';
import {unpackTile} from '../public/wayfinding/navme-campus/surface-worker.js';

const read=file=>fs.readFileSync(new URL('../public/'+file,import.meta.url));
const travel='campus-model/travel/';
const overview=JSON.parse(read('campus-model/overview/manifest.json'));

test('all detailed campus tiles decode on the same millimetre grid without lost faces',()=>{
  const manifest=JSON.parse(read(travel+'manifest.json'));
  assert.deepEqual(manifest.firstScan,overview.firstScan);
  assert.equal(manifest.faces,5971557);
  const ids=new Set();
  let triangles=0;
  for(const pack of manifest.packages){
    const raw=gunzipSync(read(travel+pack.file));
    const buffer=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
    let offset=0;
    for(const t of pack.tiles){
      assert.ok(!ids.has(t.id));
      ids.add(t.id);
      const mesh=unpackTile({...t,detail:true,offset},buffer);
      const positions=new Float32Array(mesh.positions);
      const indices=new Uint16Array(mesh.indices);
      assert.equal(indices.length%3,0);
      for(let i=0;i<indices.length;i++)if(indices[i]>=t.lod)assert.fail(t.id+' index');
      for(let i=0;i<positions.length;i++){
        const p=positions[i],mm=Math.round(p*1000);
        if(p!==Math.fround(mm/1000) || mm/1000<t.min[i%3] || mm/1000>t.max[i%3])
          assert.fail(t.id+' vertex '+i);
      }
      offset+=6*t.lod+2*t.indices;
      triangles+=indices.length/3;
    }
    assert.equal(offset,raw.length);
  }
  assert.equal(triangles,manifest.faces+manifest.repairs.triangles);
});

test('hole repair closes a planar pinhole but skips islands, doorways and bent boundaries',()=>{
  function patch(size,warp=0,island=false){
    const xyz=new Int32Array([0,0,0, size,0,0, size,size,warp, 0,size,0,
      0,-size,0, 2*size,0,0, size,2*size,0, -size,size,0]);
    const indices=island?[0,3,6,0,6,9]:[
      0,3,12,3,15,12,3,6,15,6,18,15,6,9,18,9,21,18,9,0,21,0,12,21
    ];
    const faces=[];
    repairTravelMesh(xyz,[{indices}],(...face)=>faces.push(face));
    return faces;
  }
  assert.deepEqual(patch(50),[[0,6,3],[0,9,6]]);
  assert.deepEqual(patch(900),[]);
  assert.deepEqual(patch(50,80),[]);
  assert.deepEqual(patch(50,0,true),[]);
});

test('projectors use the recorded height and rotation while preserving floor and lift registration',()=>{
  const poses=JSON.parse(read(travel+'poses.json'));
  const main=JSON.parse(read('wayfinding/navme-campus/vr-scan-poses.json')).scans;
  const extra=JSON.parse(read('triple/catalog.json')).scans;
  const S=[...main,...extra].sort((a,b)=>a.id-b.id);
  const heights=S.map(scan=>scan.z);
  const source=read('wayfinding/navme-campus/surface-travel.js').toString();
  const ctx=vm.createContext({S,capturePoses:overview.capturePoses});
  vm.runInContext(source.slice(source.indexOf('  function registerProjectors('),source.indexOf('  const captureYaw=')),ctx);
  ctx.registerProjectors(S,poses);
  assert.equal(S.length,4295);
  for(const scan of S){
    assert.ok(scan.captureRotation);
    const eye=ctx.capturePose(scan);
    assert.equal(scan.z,heights[scan.id]);
    assert.equal(eye.z,poses[scan.matterport_id][0]);
    if(scan.source)assert.ok(Math.abs(scan.z-eye.z)<.00001);
  }
  assert.ok(Math.abs(ctx.capturePose(S[0]).z+6.31493)<.00001);
  const wrong={...main[0],panoYaw:main[0].panoYaw+10,projectionZ:null};
  ctx.registerProjectors([wrong],poses);
  assert.equal(wrong.projectionZ,null);
});
