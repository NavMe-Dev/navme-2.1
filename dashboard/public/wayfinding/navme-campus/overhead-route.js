import * as THREE from './vendor/three.module.min.js';
import {frameCampusOverview} from './campus-geometry.js';

export function createOverheadRoute(host,camera,controls,planeZ){
  const layer=document.createElement('canvas');
  layer.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  layer.hidden=true;
  host.append(layer);
  const ctx=layer.getContext('2d'), projected=new THREE.Vector3();
  let current=null,points=[],stops=[],total=0,cursor=null,lastView='',progress=null,progressKey='',instructionScans=[];
  function set(route,steps){
    if(current===route)return;
    current=route;cursor=null;lastView='';progress=null;progressKey='';
    points=(route?.navPath?.length?route.navPath:route?.smoothed)||[];
    layer.hidden=points.length<2;
    if(layer.hidden){ctx.clearRect(0,0,layer.width,layer.height);return;}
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
    const key=value?JSON.stringify([value.index,value.finished,value.stops]):'';
    if(key===progressKey)return;
    progressKey=key;progress=value;lastView='';
    // Project instruction points along the traversed legs, not to the nearest
    // scan. A turn passed between two scans must count as visited on arrival.
    let previous=0;
    instructionScans=stops.map(stop=>{
      let best=previous,distance=Infinity;
      const scans=value?.stops||[];
      for(let i=Math.floor(previous);i<scans.length-1;i++){
        const a=scans[i],b=scans[i+1],dx=b.x-a.x,dy=b.y-a.y;
        const length=dx*dx+dy*dy;
        const t=Math.max(Math.max(0,previous-i),Math.min(1,length?((stop.x-a.x)*dx+(stop.y-a.y)*dy)/length:0));
        const z=(a.z||0)+((b.z||0)-(a.z||0))*t;
        const d=Math.hypot(a.x+dx*t-stop.x,a.y+dy*t-stop.y,z-(stop.z||0));
        if(d<distance){distance=d;best=i+t;}
      }
      previous=best;return best;
    });
  }

  function follow(point){
    if(layer.hidden || !point || !Number.isFinite(point.x)||!Number.isFinite(point.y))return;
    if(cursor?.x===point.x && cursor?.y===point.y)return;
    cursor={x:point.x,y:point.y,z:point.z};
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
    ctx.lineJoin='round';ctx.lineCap='round';
    const path=points.map(screen);
    ctx.beginPath();
    for(const [x,y] of path)ctx.lineTo(x,y);
    ctx.strokeStyle='white';ctx.lineWidth=7;ctx.stroke();
    ctx.strokeStyle='#1967da';ctx.lineWidth=4;ctx.stroke();
    function dot(p,r,color,label){
      const [x,y]=screen(p);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
      ctx.lineWidth=2;ctx.strokeStyle='white';ctx.stroke();
      if(label){ctx.font='bold 11px system-ui';ctx.fillStyle='white';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,x,y);}
    }
    {
      // Endpoint names are drawn by the campus marker layer.
      let travel=0;
      for(let i=1;i<path.length;i++){
        const [x,y]=path[i-1],dx=path[i][0]-x,dy=path[i][1]-y;
        const length=Math.hypot(dx,dy);
        travel+=length;
        if(travel<65||length<13)continue;
        ctx.save();ctx.translate(x+dx/2,y+dy/2);ctx.rotate(Math.atan2(dy,dx));
        ctx.beginPath();ctx.moveTo(-3,-4);ctx.lineTo(2,0);ctx.lineTo(-3,4);
        ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke();ctx.restore();
        travel=0;
      }
    }
    if(progress){
      const positions=stops;
      let currentInstruction=0;
      instructionScans.forEach((scan,i)=>{if(scan<=progress.index)currentInstruction=i;});
      positions.forEach((s,i)=>{
        const visited=instructionScans[i]<=progress.index+1e-6 || progress.finished;
        const here=false;
        if(here){
          const [x,y]=screen(s);ctx.beginPath();ctx.arc(x,y,17,0,Math.PI*2);
          ctx.fillStyle='rgba(26,115,232,.24)';ctx.fill();
        }
        dot(s,here?11:9,visited?'#087f5b':here?'#1967da':'#ffffff',visited?'✓':here?'●':null);
        if(!visited&&!here){const [x,y]=screen(s);ctx.strokeStyle='#1556ac';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#1556ac';ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),x,y);}
      });
      if(!progress.finished && progress.stops[progress.index])dot(progress.stops[progress.index],7,'#1967da','●');
      // Compact, non-interactive key: symbols communicate status without color alone.
      // Leave the lower right corner free for the panorama button.
      const mobile=w<500,width=Math.min(w-(mobile?80:24),310),x=mobile?10:(w-width)/2,y=h-54;
      ctx.fillStyle='rgba(255,255,255,.96)';ctx.fillRect(x,y,width,36);
      ctx.font='600 '+Math.min(11,width/25)+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
      [['✓ Visited','#087f5b'],['● You are here','#1967da'],['○ Upcoming','#374151']].forEach(([label,color],i)=>{ctx.fillStyle=color;ctx.fillText(label,x+width*(i+.5)/3,y+18);});
      layer.setAttribute('aria-label',`${progress.finished?positions.length:instructionScans.filter(n=>n<=progress.index+1e-6).length} instruction points passed. Current section ${currentInstruction+1} of ${positions.length}.`);
    }
    if(cursor&&!progress)dot(cursor,7,'#00875a');
  }
  return {set,setProgress,follow,frame,get active(){return !layer.hidden;}};
}
