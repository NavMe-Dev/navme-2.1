// POIs, the route and the scan catalog share the campus XY grid and Z datum.
export function nearestFloor(floors,z){
  return floors.reduce((best,f)=>Math.abs(f.elevation-z)<Math.abs(best.elevation-z)?f:best);
}

// The source catalog remains intact for the standalone scan viewer.
export function mapFloors(key,building){
  return key==='Student-Union' ? building.floors.filter(f=>['L1','L2','L3'].includes(f.id)) : building.floors;
}

export function containsPoint(building,point){
  const x=point.x-building.center[0],y=building.center[1]-point.y;
  return building.rings.some(ring=>{
    let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [a,b]=ring[i],[c,d]=ring[j];
      if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
    }
    return inside;
  });
}

export function interiorLayout(key,building){
  const floors=mapFloors(key,building);
  // The Esri imagery is a plane. Seat each building on that plane while
  // retaining the measured meter-to-meter spacing between scan levels.
  const base=Math.min(...floors.map(f=>f.elevation));
  const lift=z=>1.42+z-base;
  const levelAt=p=>nearestFloor(floors,p.z);
  return {key,building,floors,lift,levelAt};
}

// An entrance scan can be just outside the simplified footprint.
export function previewInterior(layouts,point,ends){
  if(!point)return;
  return layouts.find(l=>containsPoint(l.building,point)) ||
    layouts.find(l=>ends.some(e=>e.key===l.key&&Math.hypot(e.x-point.x,e.y-point.y)<7));
}

// Keep the anchor at the POI. Move only the badge when several POIs project
// to the same spot, searching outward in rings for the nearest free position.
export function placeBadge(x,y,rect,taken,size){
  const r=size/2;
  for(let ring=0;ring<10;ring++){
    const count=Math.max(1,ring*6);
    for(let i=0;i<count;i++){
      const a=i*2*Math.PI/count;
      const left=x+Math.cos(a)*size*ring,top=y+Math.sin(a)*size*ring;
      if(left<rect.left+r||left>rect.left+rect.width-r||top<rect.top+r||top>rect.top+rect.height-r)continue;
      if(taken.some(p=>(p.left-left)**2+(p.top-top)**2<(size-.5)**2))continue;
      const point={left,top};
      taken.push(point);
      return point;
    }
  }
}
