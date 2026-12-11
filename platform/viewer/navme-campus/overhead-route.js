import * as THREE from './vendor/three.module.min.js';
import {frameCampusOverview} from './campus-geometry.js';

export function createOverheadRoute(host,camera,controls,planeZ){
  const layer=document.createElement('canvas');
  layer.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  layer.hidden=true;
  host.append(layer);
  const ctx=layer.getContext('2d'), projected=new THREE.Vector3();
  let current=null,points=[],stops=[],total=0,cursor=null,lastView='';
  function set(route,steps){
    if(current===route)return;
    current=route;cursor=null;lastView='';
    points=(route?.navPath?.length?route.navPath:route?.smoothed)||[];
    layer.hidden=points.length<2;
    if(layer.hidden)return;
    total=0;
    const bounds=new THREE.Box3();
    points.forEach((p,i)=>{
      bounds.expandByPoint(new THREE.Vector3(p.x,p.y,planeZ));
      if(i){const prev=points[i-1];total+=Math.hypot(p.x-prev.x,p.y-prev.y,(p.z||0)-(prev.z||0));}
    });
    stops=steps.filter(step=>step.pt).map(step=>step.pt);
    bounds.expandByScalar(7);frameCampusOverview(camera,controls,bounds,[bounds]);
  }
  function follow(point){
    if(layer.hidden || !point || !Number.isFinite(point.x)||!Number.isFinite(point.y))return;
    if(cursor?.x===point.x && cursor?.y===point.y)return;
    cursor={x:point.x,y:point.y};
    controls.target.set(point.x,point.y,planeZ);
    camera.position.set(point.x,point.y-.01,planeZ+Math.max(45,Math.min(105,total*.4))/Math.min(1,camera.aspect));
    controls.update();
  }
  function frame(){
    if(layer.hidden)return;
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    camera.updateMatrixWorld();
    const key=[w,h,...camera.matrixWorld.elements,camera.fov,cursor?.x,cursor?.y].join(',');
    if(lastView===key)return;lastView=key;
    const scale=Math.min(devicePixelRatio||1,2);
    if(layer.width!==Math.round(w*scale)||layer.height!==Math.round(h*scale)){
      layer.width=Math.round(w*scale);layer.height=Math.round(h*scale);
    }
    ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
    function screen(p){projected.set(p.x,p.y,planeZ).project(camera);return [(1+projected.x)*w/2,(1-projected.y)*h/2];}
    ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath();
    points.forEach((p,i)=>{const [x,y]=screen(p);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
    ctx.strokeStyle='white';ctx.lineWidth=7;ctx.stroke();ctx.strokeStyle='#1967da';ctx.lineWidth=4;ctx.stroke();
    function dot(p,r,color,label){
      const [x,y]=screen(p);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
      ctx.lineWidth=2;ctx.strokeStyle='white';ctx.stroke();
      if(label){ctx.font='bold 11px system-ui';ctx.fillStyle='white';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,x,y);}
    }
    stops.forEach((s,i)=>dot(s,9,'#1556ac',String(i+1)));
    if(cursor)dot(cursor,7,'#00875a');
  }
  return {set,follow,frame,get active(){return !layer.hidden;}};
}
