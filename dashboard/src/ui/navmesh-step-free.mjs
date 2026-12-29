import {Vector3} from 'three';
import {subtract} from './navmesh-bridge.mjs';

// Convert only the saved walkable triangles, never the full building scan.
// A normal mesh represents most stairs as sloped ribbons. Drop the ribbons
// before rasterization so Recast cannot reconnect their tops as low obstacles.
export function stepFreeSurface(positions,indices,cuts=[]){
  const out=new Float32Array(indices.length*3);
  const limit=Math.tan(15*Math.PI/180);
  let count=0;
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
    const ux=positions[b]-positions[a],uy=positions[b+1]-positions[a+1],uz=positions[b+2]-positions[a+2];
    const vx=positions[c]-positions[a],vy=positions[c+1]-positions[a+1],vz=positions[c+2]-positions[a+2];
    const up=uz*vx-ux*vz;
    if(up<=0 || Math.hypot(uy*vz-uz*vy,ux*vy-uy*vx)>=up*limit)continue;
    for(let k=0;k<3;k++){
      const v=3*indices[i+k];
      out[count++]=positions[v];out[count++]=positions[v+1];out[count++]=positions[v+2];
    }
  }
  if(!count)throw Error('No level surfaces or ramps were found in the normal mesh.');
  return removeStairCrossings(out.subarray(0,count),Array.isArray(cuts)?cuts:[]);
}

// A stair shortcut stored as a connection would bypass the slope filter.
// Retain explicit elevators, legacy vertical shafts and level crossings.
export function stepFreeLinks(links,elevators=[]){
  const liftIds=new Set(elevators.flatMap(group=>group.linkIds));
  return links.filter(link=>{
    const a=link.startPosition,b=link.endPosition;
    const rise=Math.abs(a.y-b.y),run=Math.hypot(a.x-b.x,a.z-b.z);
    return link.area===63 || liftIds.has(link.userId) || (rise>=2 && run<=1.2) || rise<=.075;
  });
}

// Baking a short stair repair can flatten the riser into a shallow ramp.
// Re-open its center on this floor only, even after exporting and reloading.
function removeStairCrossings(source,cuts){
  let faces=source;
  for(const cut of cuts){
    const {x,y,z,dx,dz,width}=cut;
    if(![x,y,z,dx,dz,width].every(Number.isFinite) || width<=0 || width>11)continue;
    const half=width/2+.15;
    const brush=[[-.3,-half],[.3,-half],[.3,half],[-.3,half]].map(([d,w])=>
      ({x:x+dx*d-dz*w,z:z+dz*d+dx*w}));
    const next=[];
    for(let i=0;i<faces.length;i+=9){
      const near=(axis,center,r)=>Math.min(faces[i+axis],faces[i+axis+3],faces[i+axis+6])<=center+r &&
        Math.max(faces[i+axis],faces[i+axis+3],faces[i+axis+6])>=center-r;
      if(!near(0,x,half+.3)|| !near(1,y,.4) || !near(2,z,half+.3)){
        for(let j=0;j<9;j++)next.push(faces[i+j]);
        continue;
      }
      const triangle=[0,3,6].map(j=>new Vector3().fromArray(faces,i+j));
      for(const piece of subtract(triangle,brush))for(const v of piece)next.push(v.x,v.y,v.z);
    }
    faces=new Float32Array(next);
  }
  return faces;
}
