// Rasterize upward-facing surfaces into small columns. A tabletop commonly
// overlaps a floor at furniture height, whereas a continuous ramp does not.
export function excludeObstacleTops(positions, blocked) {
  const cell = 0.35;
  const columns = new Map();
  const key = (x, z) => x + ',' + z;
  function visit(i, mark) {
    const ax = positions[i], ay = positions[i+1], az = positions[i+2];
    const bx = positions[i+3], by = positions[i+4], bz = positions[i+5];
    const cx = positions[i+6], cy = positions[i+7], cz = positions[i+8];
    const area = (bz-az)*(cx-ax) - (bx-ax)*(cz-az);
    if (area <= 0) return;
    const x = (ax+bx+cx)/3, z = (az+bz+cz)/3, y = (ay+by+cy)/3;
    if (mark) {
      const levels = columns.get(key(Math.floor(x/cell), Math.floor(z/cell)));
      const flat = Math.max(ay,by,cy)-Math.min(ay,by,cy) < 0.16;
      if (blocked[i/9] || (flat && levels?.some(h => y-h >= 0.55 && y-h <= 1.2))) {
        // Keep the solid for Recast headroom, but make its top non-walkable.
        for (let k=0;k<3;k++) {
          const v=positions[i+3+k]; positions[i+3+k]=positions[i+6+k]; positions[i+6+k]=v;
        }
      }
      return;
    }
    for (let u=Math.floor(Math.min(ax,bx,cx)/cell);u<=Math.floor(Math.max(ax,bx,cx)/cell);u++)
      for (let v=Math.floor(Math.min(az,bz,cz)/cell);v<=Math.floor(Math.max(az,bz,cz)/cell);v++) {
        const dx=(u+0.5)*cell-ax, dz=(v+0.5)*cell-az;
        const b=(dz*(cx-ax)-dx*(cz-az))/area, c=((bz-az)*dx-(bx-ax)*dz)/area;
        if (b<0 || c<0 || b+c>1) continue;
        const h=ay+b*(by-ay)+c*(cy-ay), id=key(u,v);
        let levels=columns.get(id);
        if (!levels) columns.set(id,levels=[]);
        if (!levels.some(prev => Math.abs(prev-h)<0.05)) levels.push(h);
      }
  }
  for(let i=0;i<positions.length;i+=9) visit(i,false);
  for(let i=0;i<positions.length;i+=9) visit(i,true);
}

export function vegetationColor(r,g,b) {
  return g > 0.09 && g > r*1.09 && g > b*1.22;
}
