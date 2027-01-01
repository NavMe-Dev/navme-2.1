import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PerspectiveCamera,Vector3} from '../public/wayfinding/navme-campus/vendor/three.module.min.js';
import {drawPosition,followCamera} from '../public/wayfinding/navme-campus/navigation-heading.js';

test('live camera avoids the guidance banner, panorama and dock after rotation',()=>{
  const ui=readFileSync(new URL('../public/wayfinding/ui.js',import.meta.url),'utf8');
  const context=vm.createContext({});
  vm.runInContext(ui.slice(ui.indexOf('function liveMapViewport('),ui.indexOf('function fitOverview(')),context);
  for(const [width,height,boxes] of [
    [320,568,[[9,9,302,128],[0,441,320,127]]],
    [375,667,[[9,60,208,87],[226,60,139,120],[10,9,355,42],[0,541,375,126]]],
    [667,375,[[8,8,300,128],[0,299,667,76]]],
    [1280,800,[[16,16,400,141],[931,72,333,200],[931,16,333,46],[16,654,400,130]]]
  ]){
    const panels=boxes.map(([left,top,w,h])=>({left,top,right:left+w,bottom:top+h}));
    const r=context.liveMapViewport({left:0,top:0,width,height},panels);
    assert.ok(Math.min(r.width,r.height)>260);
    for(const b of panels)assert.ok(r.left>=b.right||r.left+r.width<=b.left||r.top>=b.bottom||r.top+r.height<=b.top);
  }
});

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
      followCamera(cam,controls,point,2);
      cam.updateMatrixWorld();
      const here=screen(point),ahead=screen({x:point.x+dx,y:point.y+dy});
      assert.ok(Math.abs(here.x)<1e-7&&Math.abs(here.y+.18)<1e-5);
      assert.ok(Math.abs(ahead.x-here.x)<1e-7&&ahead.y>here.y);
    }
  }
});

test('expanded map follows turns and fits the space between controls on phones and desktop',()=>{
  for(const [width,height,left,top,w,h] of [[320,568,8,145,304,287],[390,844,8,215,374,502],
    [1366,768,420,8,555,752],[768,1024,345,232,415,760]]){
    const cam=new PerspectiveCamera(34,width/height,.1,4000);
    cam.up.set(0,0,1);
    const controls={target:new Vector3(),minDistance:44};
    const viewport={width,height,rect:{left,top,width:w,height:h}};
    const screen=(x,y,z)=>{
      const p=new Vector3(x,y,z).project(cam);
      return [(1+p.x)*width/2,(1-p.y)*height/2];
    };
    for(const plane of [-18,-16.1])for(const yaw of [0,45,90,180,270,359]){
      const point={x:25,y:-108,yaw};
      followCamera(cam,controls,point,plane,viewport);
      cam.updateMatrixWorld();
      const [x,y]=screen(25,-108,plane);
      const a=yaw*Math.PI/180;
      const [fx,fy]=screen(25+Math.cos(a),-108-Math.sin(a),plane);
      assert.ok(Math.abs(x-left-w*.5)<.1);
      assert.ok(Math.abs(y-top-h*.59)<.1);
      assert.ok(Math.abs(fx-x)<.1);
      assert.ok(Math.abs(y-fy-Math.min(w,h)/27)<.1);
    }
  }
});

test('the common position arrow faces up in the inset and follows the projected heading',()=>{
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
