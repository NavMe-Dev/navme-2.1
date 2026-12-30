import {containsPoint,nearestFloor} from './navme-campus/stack-layout.js';

const root=new URL('./navme-campus/floors/',import.meta.url);
let catalog,latest;

// Fit a vertical plane to the photographed walls around the POI. Work in
// horizontal SDK coordinates (x,z); catalog vertices are local east/north/up.
export function frontage(bytes,center,pin,view){
  const camera=view?.camera_position,yaw=view?.camera_rotation?.yaw;
  if(![yaw,camera?.x,camera?.z,pin.x,pin.z].every(Number.isFinite) || bytes.byteLength<8)return null;
  const rad=Math.PI/180,fx=Math.sin(yaw*rad),fz=Math.cos(yaw*rad);
  const [n,count]=new Uint32Array(bytes,0,2),offset=8+count*4;
  if(offset+n*9!==bytes.byteLength || count%3)return null;
  const ids=new Uint32Array(bytes,8,count),v=new Int16Array(bytes,offset,n*3);
  const walls=[];
  for(let i=0;i<count;i+=3){
    const a=ids[i]*3,b=ids[i+1]*3,c=ids[i+2]*3;
    const x=center[0]+v[a]/100-pin.x,z=-center[1]-v[a+1]/100-pin.z;
    if(x*x+z*z>36 || Math.max(v[a+2],v[b+2],v[c+2])<55)continue;
    const u=v[b]-v[a],w=v[b+1]-v[a+1],h=v[b+2]-v[a+2];
    const r=v[c]-v[a],s=v[c+1]-v[a+1],t=v[c+2]-v[a+2];
    // The horizontal component of the cross product is twice the
    // vertical projected area in cm². Reject floors and shallow slopes.
    const vertical=Math.hypot(w*t-h*s,h*r-u*t);
    if(!vertical || Math.abs(u*s-w*r)>vertical*.6)continue;
    const area=vertical/20000;
    walls.push({x:x+(u+r)/300,z:z-(w+s)/300,area});
  }
  // Vote by surface area rather than vertex count. Only consider walls
  // in front of the camera and reasonably aligned with the authored view.
  let best=null;
  for(let offsetDeg=-40;offsetDeg<=40;offsetDeg+=2){
    const angle=yaw+offsetDeg;
    const nx=Math.sin(angle*rad),nz=Math.cos(angle*rad);
    const bins=new Float64Array(41);
    for(const wall of walls){
      const bin=Math.round(10*(wall.x*nx+wall.z*nz))+30;
      if(bin>=0 && bin<bins.length)bins[bin]+=wall.area;
    }
    for(let j=1;j<bins.length-1;j++){
      const score=bins[j-1]+bins[j]+bins[j+1];
      if(score<2 || (best && score<=best.score))continue;
      const depth=((camera.x-pin.x)*nx+(camera.z-pin.z)*nz-(j-30)/10)/(fx*nx+fz*nz);
      if(!Number.isFinite(depth) || depth<2 || depth>10)continue;
      const x=camera.x-depth*fx,z=camera.z-depth*fz;
      if(Math.hypot(x-pin.x,z-pin.z)>5)continue;
      best={score,nx,nz,x,z,angle,depth,cameraX:camera.x,cameraZ:camera.z};
    }
  }
  return best;
}
async function read(url,compressed=false){
  const response=await fetch(new URL(url,root),{signal:AbortSignal.timeout(3500)});
  if(!response.ok)throw Error('Floor unavailable');
  return compressed ? new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : response.json();
}

export async function prepareFrontage(poi){
  const pin=poi?.sdk,view=poi?.camera_viewpoint;
  if(!pin || !view?.camera_position || !view.camera_rotation || pin.frontage!==undefined)return;
  try{
    catalog??=read('catalog.json?v=2').catch(error=>{catalog=null;throw error});
    const building=Object.values(await catalog).find(b=>containsPoint(b,{x:pin.x,y:-pin.z}));
    if(!building?.floors.length)return;
    const floor=nearestFloor(building.floors,pin.y);
    if(Math.abs(floor.elevation-pin.y)>1.5)return;
    if(latest?.id!==floor.id)latest={id:floor.id,bytes:read(floor.id+'.bin',true)};
    pin.frontage=frontage(await latest.bytes,building.center,pin,view);
  }catch{latest=null;} // The standard pin remains usable offline.
}
