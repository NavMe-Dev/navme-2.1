import * as THREE from './vendor/three.module.min.js';

// The saved UNCC registration places the Union and UREC sidewalk scans
// about 16 pixels north of the paths on Esri level 19. Apply the correction
// only to that registration. A subsequent editor alignment takes precedence.
export function campusImageryTransform(rows){
  const [[a,b,tx],[c,d,ty]]=rows;
  const surveyed=[1.22539713,-.00323616,-8987467.80125,.00323616,1.22539713,4205878.40061];
  if(![a,b,tx,c,d,ty].every((n,i)=>Math.abs(n-surveyed[i])<1e-5))return rows;
  // This affine maps scans to Web Mercator, so moving imagery north
  // means decreasing the northing sampled at each fixed scan.
  return [[a,b,tx],[c,d,ty-4*Math.hypot(c,d)]];
}

// Fit a tilted map to the part of the viewport not occupied by the search
// panel and route sheet. Solve the four perspective frustum limits per point.
export function frameCampusMap(camera,orbit,points,rect,width,height,ground,route=false,options={}){
  if(!width||!height||!points.length)return false;
  const r=rect||{left:0,top:0,width,height};
  if(r.width<40||r.height<40)return false;
  const pad=Math.min(options.padding??(route?24:36),r.width*.1,r.height*.1);
  const slope=Math.tan(camera.fov*Math.PI/360)/camera.zoom;
  const sx=slope*camera.aspect;
  const u=(2*(r.left+r.width/2)/width-1)*sx;
  const v=(1-2*(r.top+r.height/2)/height)*slope;
  const halfX=(r.width-2*pad)*sx/width, halfY=(r.height-2*pad)*slope/height;
  const angle=options.tilt??(route?.36:.89),c=Math.cos(angle),s=Math.sin(angle);
  const heading=options.heading??(route?0:-.31),a=Math.cos(heading),b=Math.sin(heading);
  const center=new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  let distance=route?56:100;
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(const p of points){
    const dx=(p.x-center.x)*a+(p.y-center.y)*b,dy=(p.y-center.y)*a-(p.x-center.x)*b,dz=p.z-ground;
    const depth=dy*s-dz*c;
    const x=dx-u*depth,y=dy*c+dz*s-v*depth;
    left=Math.min(left,x+halfX*depth);
    right=Math.max(right,x-halfX*depth);
    bottom=Math.min(bottom,y+halfY*depth);
    top=Math.max(top,y-halfY*depth);
  }
  // In perspective the near roofs occupy more pixels. Balance the limiting
  // edges in camera space for the campus, leaving route/POI targets centered.
  const panX=options.tight?(left+right)/2:0,panY=options.tight?(bottom+top)/2:0;
  distance=Math.max(distance,(right-panX)/halfX,(panX-left)/halfX,(top-panY)/halfY,(panY-bottom)/halfY);
  const altitude=distance*(c-v*s)+panY*s;
  camera.position.set(center.x+(b*(s+v*c)-a*u)*distance+a*panX-b*c*panY,
    center.y-(a*(s+v*c)+b*u)*distance+b*panX+a*c*panY,ground+altitude);
  orbit.target.set(camera.position.x-b*altitude*s/c,camera.position.y+a*altitude*s/c,ground);
  orbit.update();
  return true;
}

export function campusHomeCorners(buildings,project){
  const focus=new Set(['Popp Martin Student Union','University Recreation Center',
    'College of Health and Human Services','Mebane Hall']);
  return buildings.filter(b=>focus.has(b.name)).flatMap(b=>b.ring.map(ll=>{
    const {x,y}=project(...ll);
    return [x,y];
  }));
}

export function frameCampusHome(camera,orbit,corners,rect,w,h,ground){
  const {width,height}=rect||{width:w,height:h};
  // Keep neighboring roofs distinct in a narrow opening between the panels.
  const tilt=width>height*1.25 ? .77 : .55,heading=-.15;
  const points=corners.flatMap(([x,y])=>[
    new THREE.Vector3(x,y,ground),new THREE.Vector3(x,y,ground+27)
  ]);
  return frameCampusMap(camera,orbit,points,rect,w,h,ground,false,
    {tilt,heading,tight:true,padding:width<600?19:30});
}

export function campusGeometry(t,box,buffer,low){
    const n=low?t.lod:t.n,indices=low?t.indices:0;
    if(buffer.byteLength!==9*n+4*indices)throw new Error('Invalid tile '+t.id);
    const packed=new Uint16Array(buffer,0,n*3),xyz=new Float32Array(n*3);
    for(let j=0;j<3;j++){
      const scale=(t.max[j]-t.min[j])/65535;
      for(let i=j;i<xyz.length;i+=3)xyz[i]=t.min[j]+scale*packed[i];
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(xyz,3));
    g.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(buffer,6*n,3*n),3,true));
    if(low)g.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer.slice(9*n)),1));
    else{let offset=0;t.groups.forEach(([,count],i)=>{g.addGroup(offset,count,i);offset+=count;});}
    g.boundingBox=box;g.computeBoundingSphere();
    return g;
}

export function frameCampusOverview(camera,orbit,bounds,boxes){
    const target=bounds.getCenter(new THREE.Vector3());
    const diagonal=bounds.getSize(new THREE.Vector3()).length();
    orbit.target.copy(target);
    camera.position.copy(target).addScaledVector(new THREE.Vector3(0,-.001,1).normalize(),diagonal*.94/Math.min(1,camera.aspect));
    for(let pass=0;pass<4;pass++){
      orbit.update();camera.updateMatrixWorld();
      const rect=new THREE.Box2();
      for(const box of boxes)for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
        const p=new THREE.Vector3(x,y,z).project(camera);rect.expandByPoint(new THREE.Vector2(p.x,p.y));
      }
      const offset=camera.position.clone().sub(orbit.target),halfHeight=offset.length()*Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
      const center=rect.getCenter(new THREE.Vector2()),size=rect.getSize(new THREE.Vector2());
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0),center.x*halfHeight*camera.aspect);
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1),center.y*halfHeight);
      camera.position.copy(orbit.target).addScaledVector(offset,THREE.MathUtils.clamp(Math.max(size.x/1.84,size.y/1.78),.78,1.35));
    }
    orbit.update();
}

// Fit a top-down perspective camera to the exposed part of a full-screen map.
// At each elevation the screen edges define an interval of valid camera centers.
export function frameMarkersInViewport(camera,orbit,labels,rect,width,height){
  if(!width||!height||!labels.length)return false;
  const pad=Math.min(19,rect.width/4,rect.height/4);
  const slope=Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/camera.zoom;
  const left=(2*(rect.left+pad)/width-1)*slope*camera.aspect;
  const right=(2*(rect.left+rect.width-pad)/width-1)*slope*camera.aspect;
  const top=(1-2*(rect.top+pad)/height)*slope;
  const bottom=(1-2*(rect.top+rect.height-pad)/height)*slope;
  if(right<=left||top<=bottom)return false;
  let xMin=-Infinity,xMax=Infinity,yMin=-Infinity,yMax=Infinity,highest=-Infinity,lowest=Infinity;
  for(const {p} of labels){
    xMin=Math.max(xMin,p.x+right*p.z);xMax=Math.min(xMax,p.x+left*p.z);
    yMin=Math.max(yMin,p.y+top*p.z);yMax=Math.min(yMax,p.y+bottom*p.z);
    highest=Math.max(highest,p.z);lowest=Math.min(lowest,p.z);
  }
  const altitude=Math.max(highest+24,(xMin-xMax)/(right-left),(yMin-yMax)/(top-bottom))+1;
  const x=(xMin+xMax-altitude*(right+left))/2;
  const y=(yMin+yMax-altitude*(top+bottom))/2;
  if(camera.far<altitude-lowest+50){camera.far=altitude-lowest+50;camera.updateProjectionMatrix();}
  orbit.target.set(x,y,lowest);
  camera.position.set(x,y-.0001,altitude);
  orbit.update();
  return true;
}
