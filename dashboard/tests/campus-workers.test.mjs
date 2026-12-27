import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {decodeDepth,decodeFaces} from '../public/wayfinding/navme-campus/media-decode.js';
import {unpackTile} from '../public/wayfinding/navme-campus/surface-worker.js';

test('threaded and fallback depth decoders preserve row resets and unsigned wraparound',async t=>{
  const url=new URL('../public/wayfinding/navme-campus/media-decode.js',import.meta.url);
  const worker=new Worker(`
    const {parentPort}=require('node:worker_threads');
    global.WorkerGlobalScope=class {};
    global.self=new WorkerGlobalScope();
    self.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
    import(${JSON.stringify(url.href)}).then(()=>{
      parentPort.on('message',data=>self.onmessage({data}));
    });
  `,{eval:true});
  t.after(()=>worker.terminate());
  for(const [encoded,expected] of [
    [[500,65535,2,23,4,65530],[500,499,501,23,27,21]],
    [[0,0,0,0,0,0],[0,0,0,0,0,0]]
  ]){
    const blob=new Blob([deflateSync(new Uint16Array(encoded))]);
    const answer=once(worker,'message');
    worker.postMessage({kind:'depth',blob,width:3,height:2});
    const [threaded]=await answer;
    assert.deepEqual(threaded,await decodeDepth(blob,3,2));
    assert.deepEqual([...threaded.d],expected);
    assert.equal(threaded.hasDepth,expected.some(Boolean));
    assert.equal(threaded.hasHoles,expected.includes(0));
  }
  assert.equal(await decodeFaces([new Blob()],512),null);
});

test('geometry transfer handles odd package offsets and separate supplemental and exported formats',()=>{
  const bounds={min:[0,-1,2],max:[5,8,10]};
  const packed=new Uint16Array([65535,0,65535,0,65535,0]);
  const buf=new ArrayBuffer(1+18+12);
  new Uint8Array(buf,1,12).set(new Uint8Array(packed.buffer));
  new Uint8Array(buf,19).set(new Uint8Array(new Uint32Array([1,0,1]).buffer));
  const main=unpackTile({...bounds,file:'sample',offset:1,lod:2,indices:3},buf);
  const extra=unpackTile({...bounds,supplemental:true,n:2},packed.buffer);
  const raw=unpackTile({batches:[{vertices:2}]},new Float32Array([5,-1,10,.1,.2,0,8,2,.2,.3]).buffer);
  assert.deepEqual([...new Uint32Array(main.indices)],[1,0,1]);
  for(const tile of [main,extra,raw])assert.deepEqual([...new Float32Array(tile.positions)],[5,-1,10,0,8,2]);
  assert.throws(()=>unpackTile({...bounds,supplemental:true,n:3},packed.buffer),/Invalid/);
});
