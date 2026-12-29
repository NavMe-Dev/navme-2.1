// Recast can emit its unset-height sentinel in detail samples at tile edges.
// Recover only impossible samples from their owning walkable polygon. Never
// clamp to a global floor height: that could move a sample onto another storey.
export function repairDetailHeights(mesh, source) {
  let min=Infinity,max=-Infinity,repaired=0;
  for(let i=1;i<source.length;i+=3){min=Math.min(min,source[i]);max=Math.max(max,source[i]);}
  for(let i=0;i<mesh.getMaxTiles();i++){
    const tile=mesh.getTile(i),header=tile.header();if(!header)continue;
    for(let j=0;j<header.polyCount();j++){
      const poly=tile.polys(j);if(poly.getType()===1)continue;
      const detail=tile.detailMeshes(j),vertices=[];
      for(let k=0;k<poly.vertCount();k++){const at=poly.verts(k)*3;vertices.push({x:tile.verts(at),y:tile.verts(at+1),z:tile.verts(at+2)});}
      for(let k=0;k<detail.vertCount();k++){
        const at=(detail.vertBase()+k)*3,y=tile.detailVerts(at+1);
        if(Number.isFinite(y)&&y>=min-.1&&y<=max+.1)continue;
        const x=tile.detailVerts(at),z=tile.detailVerts(at+2);
        let replacement;
        for(let n=2;n<vertices.length;n++){
          const [a,b,c]=[vertices[0],vertices[n-1],vertices[n]];
          const denominator=(b.z-c.z)*(a.x-c.x)+(c.x-b.x)*(a.z-c.z);
          if(Math.abs(denominator)<1e-10)continue;
          const u=((b.z-c.z)*(x-c.x)+(c.x-b.x)*(z-c.z))/denominator;
          const v=((c.z-a.z)*(x-c.x)+(a.x-c.x)*(z-c.z))/denominator;
          const w=1-u-v;
          if(Math.min(u,v,w)>=-1e-4){replacement=u*a.y+v*b.y+w*c.y;break;}
        }
        // Some tile-border samples sit a few centimeters outside a thin
        // triangle after quantization. Interpolate its nearest edge only.
        if(!Number.isFinite(replacement)){
          let best=.05;
          for(let n=0;n<vertices.length;n++){
            const a=vertices[n],b=vertices[(n+1)%vertices.length];
            const dx=b.x-a.x,dz=b.z-a.z;
            const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1)));
            const distance=Math.hypot(x-a.x-t*dx,z-a.z-t*dz);
            if(distance<best){best=distance;replacement=a.y+t*(b.y-a.y);}
          }
        }
        if(!Number.isFinite(replacement))throw Error('Generated mesh has an invalid height sample. Try Detailed generation.');
        tile.raw.set_detailVerts(at+1,replacement);repaired++;
      }
    }
  }
  return repaired;
}
