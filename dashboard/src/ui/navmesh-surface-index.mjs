// Local XZ buckets make height sampling independent of total building size.
export function createSurfaceIndex(cellSize = 2) {
  const cells=new Map(),large=[];
  const cell=(x,z)=>Math.floor(x/cellSize)+','+Math.floor(z/cellSize);
  function add(a,b,c){
    const den=(b.z-c.z)*(a.x-c.x)+(c.x-b.x)*(a.z-c.z);
    if(Math.abs(den)<1e-10)return; // Vertical walls are not walkable surfaces.
    const tri={a,b,c,den};
    const x0=Math.floor(Math.min(a.x,b.x,c.x)/cellSize),x1=Math.floor(Math.max(a.x,b.x,c.x)/cellSize);
    const z0=Math.floor(Math.min(a.z,b.z,c.z)/cellSize),z1=Math.floor(Math.max(a.z,b.z,c.z)/cellSize);
    if((x1-x0+1)*(z1-z0+1)>256){large.push(tri);return;}
    for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){
      const key=x+','+z;let bucket=cells.get(key);if(!bucket)cells.set(key,bucket=[]);bucket.push(tri);
    }
  }
  function project(p,tolerance=.8){
    let best=null,distance=tolerance;
    function sample(tri){
      const {a,b,c,den}=tri;
      const u=((b.z-c.z)*(p.x-c.x)+(c.x-b.x)*(p.z-c.z))/den;
      const v=((c.z-a.z)*(p.x-c.x)+(a.x-c.x)*(p.z-c.z))/den;
      if(u< -1e-7||v< -1e-7||u+v>1.0000001)return;
      const y=u*a.y+v*b.y+(1-u-v)*c.y,d=Math.abs(y-p.y);
      if(d<=distance){distance=d;best={x:p.x,y,z:p.z};}
    }
    for(const tri of cells.get(cell(p.x,p.z))||[])sample(tri);
    for(const tri of large)sample(tri);
    return best;
  }
  return {add,project};
}
