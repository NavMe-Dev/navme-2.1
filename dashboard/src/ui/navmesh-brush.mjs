// Subdivide before projecting: a large flat fan cannot follow stair treads.
export function surfaceBrush(brush, project, spacing = 0.25) {
  const result = [], cache = new Map();
  const sample = p => {
    const key = [p.x,p.y,p.z].map(v=>v.toFixed(5)).join(',');
    if (!cache.has(key)) cache.set(key, project(p));
    return cache.get(key);
  };
  function split(tri, depth = 0) {
    const lengths = tri.map((p,i)=>Math.hypot(p.x-tri[(i+1)%3].x,p.z-tri[(i+1)%3].z));
    const edge = lengths.indexOf(Math.max(...lengths));
    if (lengths[edge] > spacing && depth < 16) {
      const a=tri[edge],b=tri[(edge+1)%3],c=tri[(edge+2)%3];
      const m={x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2};
      split([a,m,c],depth+1);split([m,b,c],depth+1);return;
    }
    const projected=tri.map(sample);
    // Never bridge holes where no nearby building surface was found.
    if(projected.every(Boolean)) result.push(projected);
  }
  for(let i=2;i<brush.length;i++) split([brush[0],brush[i],brush[i-1]]);
  return result;
}

// A drawn patch owns its footprint. Follow the nearby landing where it overlaps
// an existing polygon and interpolate the stroke elevation through empty space.
export function paintConnectedBrush(brush, landings, projectSurface, tolerance) {
  return surfaceBrush(brush, point => {
    const floor=projectSurface(point) || point;
    return landings.project(floor,tolerance) || floor;
  });
}
