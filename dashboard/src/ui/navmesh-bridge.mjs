// The two points are picked on the walkable overlay in map-local meters.
// Extend flat landings beyond both clicks to overlap existing Recast cells.
export function buildBridge(a, b, width, profile) {
  if (![a?.x,a?.y,a?.z,b?.x,b?.y,b?.z].every(Number.isFinite)) {
    throw Error('Pick two points on the walkable mesh.');
  }
  if (!Number.isFinite(width) || width < .6 || width > 10) {
    throw Error('Enter a width between 0.6 and 10 meters.');
  }
  const dx=b.x-a.x, dz=b.z-a.z, length=Math.hypot(dx,dz);
  if (length < .3) throw Error('Pick points farther inside each side of the gap.');
  const slope=Math.atan2(Math.abs(b.y-a.y),length)*180/Math.PI;
  const limit=profile==='step_free' ? 15 : 45;
  if (slope >= limit) throw Error('Too steep for this route. Choose landings on the same floor.');
  const x=dx/length, z=dz/length;
  function section(point, inset) {
    return [-width/2,width/2].map(offset=>({
      x:point.x+x*inset+z*offset,
      y:point.y,
      z:point.z+z*inset-x*offset
    }));
  }
  const rows=[section(a,-.45),section(a,0),section(b,0),section(b,.45)];
  const triangles=[];
  for (let i=1;i<rows.length;i++) {
    const [left,right]=rows[i-1], [nextLeft,nextRight]=rows[i];
    triangles.push([left,nextLeft,nextRight],[left,nextRight,right]);
  }
  return {triangles,length,slope};
}
