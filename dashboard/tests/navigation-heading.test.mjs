import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from '../public/wayfinding/navme-campus/vendor/three.module.min.js';
import {drawPosition,followInset} from '../public/wayfinding/navme-campus/navigation-heading.js';

test('turning in place keeps the camera direction straight up in the inset',()=>{
  const cam=new PerspectiveCamera(50,1,.1,1000);
  cam.up.set(0,0,1);
  const controls={target:new Vector3()};
  const screen=p=>new Vector3(p.x,p.y,2).project(cam);
  for(const aspect of [.65,1,1.8]){
    cam.aspect=aspect;
    cam.updateProjectionMatrix();
    for(const [yaw,dx,dy] of [[0,1,0],[90,0,-1],[180,-1,0],[-90,0,1],[45,1,-1],[359,1,Math.tan(Math.PI/180)],[1,1,-Math.tan(Math.PI/180)]]){
      const point={x:25,y:-108,yaw};
      followInset(cam,controls,point,2);
      cam.updateMatrixWorld();
      const here=screen(point),ahead=screen({x:point.x+dx,y:point.y+dy});
      assert.ok(Math.abs(here.x)<1e-7&&Math.abs(here.y+.18)<1e-5);
      assert.ok(Math.abs(ahead.x-here.x)<1e-7&&ahead.y>here.y);
    }
  }
});

test('the common position arrow faces up in the inset and follows the camera on a north-up map',()=>{
  const rotations=[];
  const ctx=new Proxy({rotate:a=>rotations.push(a)},{get:(obj,key)=>obj[key]||(()=>{})});
  const project=p=>[p.x,-p.y];
  for(const mini of [true,false]){
    for(const yaw of [0,-90,90])drawPosition(ctx,{x:0,y:0,yaw},project,mini);
  }
  const expected=[0,0,0,Math.PI/2,0,Math.PI];
  assert.equal(rotations.length,expected.length);
  rotations.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-8));
});
