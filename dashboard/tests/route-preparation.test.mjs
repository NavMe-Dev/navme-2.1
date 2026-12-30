import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../public/wayfinding/navme-campus/vendor/three.module.min.js';

const read=file=>fs.readFileSync(new URL('../public/wayfinding/'+file,import.meta.url),'utf8');

test('a shared scan keeps its world projection when the next dolly segment starts',()=>{
  const source=read('navme-campus/surface-travel.js');
  const S=[0,1,2].map(id=>({x:id*2,y:1,z:1.5,captureRotation:
    new THREE.Quaternion().setFromEuler(new THREE.Euler(.02*id,.05,-.4))}));
  const matrix=()=>({value:new THREE.Matrix3()});
  const ctx=vm.createContext({THREE,S,capturePose:s=>s,captureYaw:()=>.4,
    panoramas:new Map(S.map((_,i)=>[i,{atlas:{},bytes:1}])),
    eyeA:new THREE.Vector3(),eyeB:new THREE.Vector3(),tiltA:matrix(),tiltB:matrix(),
    endpoints:{value:new THREE.Vector2()},panoUniforms:{uNavA:{},uNavB:{},uYawA:{},uYawB:{}}});
  vm.runInContext(source.slice(source.indexOf('  function worldTilt('),source.indexOf('  let compiled=')),ctx);
  const stats={};
  ctx.applyPair(0,1,stats,true,false);
  const eye=ctx.eyeB.clone(),rotation=ctx.tiltB.value.clone();
  assert.ok(!rotation.equals(new THREE.Matrix3()));
  assert.equal(ctx.endpoints.value.y,0);
  ctx.applyPair(1,2,stats,false,true);
  assert.ok(ctx.eyeA.equals(eye));
  assert.ok(ctx.tiltA.value.equals(rotation));
  assert.equal(ctx.endpoints.value.x,0);
  assert.equal(stats.calibratedPairs,2);
});

test('worker paths are reused only for matching endpoints, profile and mesh revision',async()=>{
  let revision=1,liveCalls=0,workerCalls=0;
  const result=(a,b)=>({ok:true,path:[a,b],length_m:6,partial:false});
  const router={load:async()=>{},setElevatorsEnabled(){},getElevatorLinks:()=>[],
    floorAt:()=>null,guidance:()=>[],createRouter:()=>({dispose(){}}),
    route(a,b){liveCalls++;return result(a,b);}};
  class Worker {
    constructor(){
      const self={WFNavmeshRoute:{...router,route(a,b){workerCalls++;return result(a,b);}},
        postMessage:data=>this.onmessage({data})};
      vm.runInNewContext(read('wf_navmesh_estimate_worker.js'),{self,importScripts(){}});
      this.send=self.onmessage;
    }
    postMessage(data){this.send({data});}
  }
  const window={NavMeshRT:{},WFNavmeshRoute:router};
  vm.runInNewContext(read('wf_navmesh_bridge.js'),{window,Worker,URL,setTimeout,clearTimeout,
    document:{baseURI:'https://example.test/'},
    fetch:async()=>({ok:true,json:async()=>({combinedPublished:true,url:'campus.navmesh',revision})})});
  const nav=window.WFNav,a={x:1,y:2,z:3},b={x:7,y:2,z:3};
  await nav.initNavmesh('campus',{});
  const estimate=await nav.estimateProfile('campus',a,b,'default');
  assert.equal(estimate.total_m,6);
  assert.equal(workerCalls,1);
  nav.routeNavmesh(a,b).path[0].x=99;
  assert.equal(nav.routeNavmesh(a,b).path[0].x,1);
  assert.equal(liveCalls,0);
  nav.routeNavmesh(b,a);
  assert.equal(liveCalls,1);
  await nav.initNavmesh('campus',{profile:'step_free'});
  nav.routeNavmesh(a,b);
  assert.equal(liveCalls,2);
  revision++;
  await nav.initNavmesh('campus',{});
  nav.routeNavmesh(a,b);
  assert.equal(liveCalls,3);

  const pin={...b,expected:{x:10,y:2,z:3}};
  await nav.estimateProfile('campus',a,pin,'default');
  const count=workerCalls;
  await nav.estimateProfile('campus',a,{...pin,expected:{x:6,y:2,z:3}},'default');
  assert.equal(workerCalls,count+1);
});
