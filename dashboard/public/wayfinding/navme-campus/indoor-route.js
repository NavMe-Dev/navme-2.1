// All public route points are in the registered campus XY grid (Z up).
// Keep this visual transform independent of the panorama and route planner.
import {containsPoint,nearestFloor} from './stack-layout.js';

export function campusFloor(level){
  if(level.dir||!['U2','U4','U5'].includes(level.id))return level;
  return {...level,dir:'./map-scans/'+level.id+'/',estimated:true};
}

export function buildingAt(catalog,p){
  if(!p||!Number.isFinite(p.z))return null;
  for(const [key,b] of Object.entries(catalog)){
    if(b.viewOnly)continue;
    if(p.z<b.floors[0].elevation-2.2||p.z>b.floors.at(-1).elevation+2.2)continue;
    if(containsPoint(b,p))return key;
  }
  return null;
}
export function floorIndex(b,z){
  return b.floors.indexOf(nearestFloor(b.floors,z));
}
// Flatten small height errors on a landing. Keep real ramps and lift
// connectors continuous as their floors are pulled apart for display.
export function stackHeight(b,z){
  const levels=b.floors;
  for(let i=1;i<levels.length;i++){
    const a=levels[i-1].elevation,bz=levels[i].elevation;
    if(z>bz)continue;
    const pad=Math.min(.96,(bz-a)*.29);
    return i-1+Math.min(1,Math.max(0,(z-a-pad)/(bz-a-2*pad)));
  }
  return levels.length-1;
}
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
// Outdoor scans can clip a canopy at an angle for several meters. For
// through-visits require some clearance from the outline. Endpoints are
// exempt because a legitimate destination can be right at the entrance.
function clearsPerimeter(b,p){
  const x=p.x-b.center[0],y=b.center[1]-p.y;
  for(const ring of b.rings){
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [u,v]=ring[j],dx=ring[i][0]-u,dy=ring[i][1]-v;
      const t=Math.max(0,Math.min(1,((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy||1)));
      if((x-u-t*dx)**2+(y-v-t*dy)**2<2**2)return false;
    }
  }
  return true;
}
export function splitRoute(catalog,path){
  const visits=[];
  let previous=null,visit;
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i];
    const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)));
    for(let j=i===1?0:1;j<=n;j++){
      const p=mix(a,b,j/n),key=buildingAt(catalog,p);
      if(key!==previous){
        visit=null;
        if(key){visit={key,points:[],start:i-1+j/n};visits.push(visit)}
        previous=key;
      }
      if(visit){
        p.at=i-1+j/n;
        visit.points.push(p);
        visit.end=i-1+j/n;
      }
    }
  }
  // Ignore brief grazes of an exterior corner during an outdoor walk.
  return visits.filter(v=>{
    if(v.points.length<2)return false;
    if(v.start===0||v.end===path.length-1)return true;
    let distance=0;
    for(let i=1;i<v.points.length;i++){
      const a=v.points[i-1],b=v.points[i];
      distance+=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
      if(distance>=4)return v.points.some(p=>clearsPerimeter(catalog[v.key],p));
    }
    return false;
  });
}

// Snap the camera to the current route, including altitude. Use segment
// indices to separate multiple visits to the same building. The flight
// camera may be above the tread, while a stationary scan has a floor pose.
export function projectTravel(path,eye){
  let best=Infinity,result=null;
  if(!eye||!Number.isFinite(eye.z))return null;
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
    const t=Math.min(1,Math.max(0,((eye.x-a.x)*dx+(eye.y-a.y)*dy+(eye.z-a.z)*dz)/(dx*dx+dy*dy+dz*dz||1)));
    const p=mix(a,b,t);
    const score=(p.x-eye.x)**2+(p.y-eye.y)**2+(p.z-eye.z)**2;
    if(score<best){best=score;result={point:p,at:i-1+t}}
  }
  return result;
}

export function visitAt(visits,path,cursor){
  if(cursor)return visits.find(v=>cursor.at>=v.start&&cursor.at<=v.end);
  if(visits.length===1&&visits[0].start===0&&visits[0].end===path.length-1)return visits[0];
}
