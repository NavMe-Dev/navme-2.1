import * as THREE from './vendor/three.module.min.js';
import {frameCampusOverview} from './campus-geometry.js';

export function createOverheadRoute(host,camera,controls,planeZ){
  const layer=document.createElement('canvas');
  layer.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  layer.hidden=true;
  host.append(layer);
  const ctx=layer.getContext('2d'), projected=new THREE.Vector3();
  let current=null,basePoints=[],points=[],stops=[],total=0,cursor=null,lastView='',progress=null,instructionScans=[];
  function set(route,steps){
    if(current===route)return;
    current=route;cursor=null;lastView='';progress=null;instructionScans=[];
    points=basePoints=(route?.navPath?.length?route.navPath:route?.smoothed)||[];
    layer.hidden=points.length<2;
    if(layer.hidden)return;
    total=0;
    const bounds=new THREE.Box3();
    points.forEach((p,i)=>{
      bounds.expandByPoint(new THREE.Vector3(p.x,p.y,planeZ));
      if(i){const prev=points[i-1];total+=Math.hypot(p.x-prev.x,p.y-prev.y,(p.z||0)-(prev.z||0));}
    });
    stops=(steps||[]).filter(step=>step.pt).map(step=>step.pt);
    bounds.expandByScalar(7);frameCampusOverview(camera,controls,bounds,[bounds]);
  }
  function setProgress(value){
    if (value?.stops === progress?.stops && value?.ground === progress?.ground &&
        value?.index === progress?.index && value?.finished === progress?.finished) return;
    const routeChanged = value?.stops !== progress?.stops || value?.ground !== progress?.ground;
    progress=value;lastView="";
    points=value?.ground || basePoints;
    if (!routeChanged) return;
    // Use the same route vertices as the glide to match bends and floor changes.
    const scans=value?.ground || value?.stops || [];
    let previous=0;
    instructionScans=stops.map(stop=>{
      let best=previous,distance=Infinity;
      for(let i=Math.floor(previous);i<scans.length-1;i++){
        const a=scans[i],b=scans[i+1],dx=b.x-a.x,dy=b.y-a.y,dz=(b.z||0)-(a.z||0);
        const x=stop.x-a.x,y=stop.y-a.y,z=(stop.z||0)-(a.z||0);
        const length=dx*dx+dy*dy+dz*dz;
        const t=Math.max(Math.max(0,previous-i),Math.min(1,length?(x*dx+y*dy+z*dz)/length:0));
        const d=Math.hypot(x-dx*t,y-dy*t,z-dz*t);
        if(d<distance){distance=d;best=i+t;}
      }
      previous=best;return best;
    });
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
    if(progress){
      const positions=stops;
      const routeIndex=progress.ground ? progress.routeIndex : progress.index;
      const passed=i=>instructionScans[i]<=routeIndex+1e-6 || progress.finished;
      positions.forEach((s,i)=>{
        const visited=passed(i);
        dot(s,visited?7:9,visited?'#087f5b':'#ffffff',visited?'✓':null);
        if(!visited){const [x,y]=screen(s);ctx.strokeStyle='#1556ac';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#1556ac';ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),x,y);}
      });
      if(!progress.finished && progress.stops[progress.index])dot(progress.stops[progress.index],7,'#1967da','●');
      // Compact, non-interactive key: symbols communicate status without color alone.
      const width=Math.min(w-24,310),x=(w-width)/2,y=h-54;
      ctx.fillStyle='rgba(255,255,255,.96)';ctx.fillRect(x,y,width,36);
      ctx.font='600 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
      [['✓ Visited','#087f5b'],['● You are here','#1967da'],['○ Upcoming','#374151']].forEach(([label,color],i)=>{ctx.fillStyle=color;ctx.fillText(label,x+width*(i+.5)/3,y+18);});
      layer.setAttribute('aria-label',`${positions.filter((_,i)=>passed(i)).length} of ${positions.length} instruction points passed.`);
    }else stops.forEach((s,i)=>dot(s,9,'#1556ac',String(i+1)));
    if(cursor&&!progress)dot(cursor,7,'#00875a');
  }
  return {set,setProgress,follow,frame,get active(){return !layer.hidden;}};
}
