// Offline only. Work on the whole OBJ before splitting it into packages.
// A tile edge alone tells us nothing about where the actual holes are.
export function repairTravelMesh(xyz,groups,addTriangle){
  const stride=xyz.length;
  const edges=new Map();
  function edge(a,b,c){
    const key=Math.min(a,b)*stride+Math.max(a,b);
    if(!edges.delete(key))edges.set(key,a<b?c+1:-c-1);
  }
  for(const {indices} of groups){
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      edge(a,b,c);edge(b,c,a);edge(c,a,b);
    }
  }

  // Accept only simple closed boundaries with one incoming and one outgoing
  // edge per vertex. Reject intersections, loose ends and inconsistent winding.
  const next=new Int32Array(stride),outer=new Int32Array(stride);
  const incoming=new Uint8Array(stride);
  for(const [key,third] of edges){
    const lo=Math.floor(key/stride),hi=key%stride;
    const a=third>0?lo:hi,b=third>0?hi:lo;
    next[a]=next[a]===0?b+1:-1;
    outer[a]=Math.abs(third)-1;
    incoming[b]++;
  }
  edges.clear();
  let holes=0,triangles=0;
  for(let start=0;start<stride;start+=3){
    if(next[start]<=0)continue;
    const loop=[];
    let v=start;
    do{
      if(next[v]<=0 || incoming[v]!==1)break;
      loop.push(v);
      const to=next[v]-1;
      next[v]=0;
      v=to;
    }while(v!==start && loop.length<=32);
    if(v!==start || loop.length<3 || loop.length>32)continue;
    const corners=loop.map(i=>[xyz[i],xyz[i+1],xyz[i+2]]);
    const fan=planarPatch(corners,loop.map(i=>[xyz[outer[i]],xyz[outer[i]+1],xyz[outer[i]+2]]));
    if(!fan)continue;
    for(const [a,b,c] of fan)addTriangle(loop[a],loop[b],loop[c]);
    holes++;
    triangles+=fan.length;
  }
  return {holes,triangles};
}

const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

function planarPatch(points,outer){
  const n=points.length;
  const span=[0,1,2].map(axis=>{
    const values=points.map(p=>p[axis]);
    return Math.max(...values)-Math.min(...values);
  });
  // Millimetres. Leave large openings and non-planar edges unmodified.
  if(Math.hypot(...span)>300)return null;
  const center=[0,1,2].map(axis=>points.reduce((sum,p)=>sum+p[axis],0)/n);
  const normal=[0,0,0];
  for(let i=0;i<n;i++){
    const area=cross(sub(points[i],center),sub(points[(i+1)%n],center));
    for(let j=0;j<3;j++)normal[j]+=area[j];
  }
  const size=Math.hypot(...normal);
  if(size<1)return null;
  for(let i=0;i<n;i++){
    const a=points[i],b=points[(i+1)%n];
    if(Math.abs(dot(sub(a,center),normal))>12*size)return null;
    // The incident face must be on the OUTSIDE of the loop and nearly
    // parallel to the patch. Never cap an island or a perpendicular reveal.
    const face=cross(sub(b,a),sub(outer[i],a));
    if(dot(normal,face)>=-.90*size*Math.hypot(...face))return null;
  }
  // Reuse exact boundary vertices. Only triangulate if all fan triangles
  // face the same way and together cover the polygon without overlap.
  for(let k=0;k<n;k++){
    const fan=[];
    for(let j=1;j<n-1;j++){
      const a=(k+j)%n,b=(k+j+1)%n;
      const face=cross(sub(points[a],points[k]),sub(points[b],points[k]));
      if(dot(normal,face)<=.9*size*Math.hypot(...face))break;
      fan.push([k,b,a]);
    }
    if(fan.length===n-2)return fan;
  }
  return null;
}
