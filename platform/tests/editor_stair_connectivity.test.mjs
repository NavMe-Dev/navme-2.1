import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {init,exportNavMesh,getNavMeshPositionsAndIndices,NavMeshQuery} from '../../dashboard/node_modules/recast-navigation/index.mjs';
import {generateTiledNavMesh} from '../../dashboard/node_modules/@recast-navigation/generators/dist/index.mjs';
import {surfaceBrush} from '../../dashboard/src/ui/navmesh-brush.mjs';
import {createSurfaceIndex} from '../../dashboard/src/ui/navmesh-surface-index.mjs';

test('painted narrow stairs remain connected and preview matches the baked mesh',async()=>{
 const index=createSurfaceIndex();
 function tread(z,Z,y){const a={x:0,y,z},b={x:1,y,z},c={x:1,y,z:Z},d={x:0,y,z:Z};index.add(a,c,b);index.add(a,d,c);}
 tread(-1,0,0);for(let i=0;i<12;i++)tread(i*.28,(i+1)*.28,(i+1)*.18);tread(3.36,4.4,2.16);
 const brush=[{x:0,y:0,z:-1},{x:1,y:0,z:-1},{x:1,y:2.16,z:4.4},{x:0,y:2.16,z:4.4}];
 const positions=new Float32Array(surfaceBrush(brush,p=>index.project(p)).flatMap(t=>t.flatMap(p=>[p.x,p.y,p.z])));
 const source=fs.readFileSync(new URL('../../dashboard/src/ui/navmesh-editor-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 let receive;const self={postMessage:message=>receive(message)};
 const context=vm.createContext({self,init,exportNavMesh,getNavMeshPositionsAndIndices,NavMeshQuery,generateTiledNavMesh,Float32Array,Uint32Array});
 vm.runInContext(source,context);
 const send=data=>new Promise(resolve=>{receive=resolve;self.onmessage({data});});
 try{
   const route=await send({id:1,action:'route',revision:1,positions,clearance:2,climb:.25,links:[],profile:'default',from:{x:.5,y:0,z:-.5},to:{x:.5,y:2.16,z:4}});
   assert.equal(route.error,undefined);assert.ok(route.path.at(-1).z>3.9);
   assert.ok(route.preview.positions.length>0);assert.ok(route.preview.indices.length>0);
   const saved=await send({id:2,action:'save',revision:1});
   assert.ok(saved.bytes.length>0);assert.deepEqual(saved.preview.indices,route.preview.indices);
 }finally{vm.runInContext('mesh?.destroy();',context);}
});
