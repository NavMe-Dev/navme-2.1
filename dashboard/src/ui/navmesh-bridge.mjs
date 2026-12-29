// Endpoints are picked in the same Y-up coordinates as the painted surface.
// Continue along the existing grade at both ends. A horizontal cap on a
// stair flight creates a second surface with a drop at the end of the cap.
export function buildBridge(a,b,width,profile,{surface,cellSize=.15}={}) {
  if (![a?.x,a?.y,a?.z,b?.x,b?.y,b?.z].every(Number.isFinite)) {
    throw Error('Pick two points on the walkable mesh.');
  }
  if (!Number.isFinite(width) || width < .6 || width > 10) {
    throw Error('Enter a width between 0.6 and 10 meters.');
  }
  const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
  if(length<.06)throw Error('Choose a point on each side of the gap.');
  const x=dx/length,z=dz/length;
  const limit=profile==='step_free'?15:45;
  const angle=(p,q)=>Math.atan2(Math.abs(q.y-p.y),Math.hypot(q.x-p.x,q.z-p.z))*180/Math.PI;
  const overlap=Math.max(.45,4*cellSize);
  function landing(p,sign){
    if(!surface)return {x:p.x+x*sign*overlap,y:p.y,z:p.z+z*sign*overlap};
    let last=p;
    const count=Math.ceil(overlap/.1);
    for(let i=1;i<=count;i++){
      const d=sign*overlap*i/count;
      const hit=surface.project({x:p.x+x*d,y:last.y,z:p.z+z*d},profile==='step_free'?.075:.24);
      if(!hit)break;
      last=hit;
    }
    return last;
  }
  const start=landing(a,-1),end=landing(b,1);
  const slope=angle(a,b);
  // A single riser between adjacent treads can be steeper than the entire
  // flight. Blend it into real supporting surfaces, never a vertical link.
  const blend=slope>=limit || angle(start,a)>=limit || angle(b,end)>=limit;
  if(blend && (profile==='step_free' || !surface || start===a || end===b ||
      angle(start,end)>=limit || Math.abs(b.y-a.y)>.4)){
    throw Error(profile==='step_free'?'This would create stairs. Pick a level crossing or a ramp.':
      'Too steep here. Pick farther back on the same stair flight.');
  }
  const centers=blend?[start,end]:[start,...(start!==a?[a]:[]),...(end!==b?[b]:[]),end];
  // Recast discards the outside row of raster cells as ledges. Provide a
  // one-cell margin for the requested walkable width in the baked strip.
  const half=width/2+(surface?cellSize:0);
  const rows=centers.map(p=>[-half,half].map(offset=>({
    x:p.x+z*offset,y:p.y,z:p.z-x*offset
  })));
  const triangles=[];
  for(let i=1;i<rows.length;i++){
    const [left,right]=rows[i-1],[nextLeft,nextRight]=rows[i];
    triangles.push([left,nextLeft,nextRight],[left,nextRight,right]);
  }
  const stairCut=profile!=='step_free' && slope>=15 ? {
    x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2,dx:x,dz:z,width:half*2
  } : null;
  return {triangles,length,slope:blend?angle(start,end):slope,start,end,stairCut};
}

// Clip against each side of the convex brush, retaining the outside pieces.
export function subtract(triangle, brush) {
  let inside = triangle;
  const keep = [];
  for (let i = 0; i < brush.length && inside.length; i++) {
    const a = brush[i], b = brush[(i + 1) % brush.length];
    const side = p => (b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
    const next = [], outside = [];
    for (let j = 0; j < inside.length; j++) {
      const p = inside[j], q = inside[(j+1)%inside.length], d = side(p), e = side(q);
      (d >= 0 ? next : outside).push(p);
      if ((d >= 0) !== (e >= 0)) {
        const cross = p.clone().lerp(q,d/(d-e));
        next.push(cross); outside.push(cross);
      }
    }
    for (let j=2;j<outside.length;j++) keep.push([outside[0],outside[j-1],outside[j]]);
    inside = next;
  }
  return inside.length ? keep : [triangle];
}
