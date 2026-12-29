import {importNavMesh,exportNavMesh,NavMeshQuery} from 'recast-navigation';
import {generateTiledNavMesh} from '@recast-navigation/generators';
import {repairDetailHeights} from './navmesh-height-validation.mjs';

// A bridge owns its own Detour layer. Only the two overlapping landings
// connect layers. No original surface, including floors above it, is rasterized.
const seamArea=62;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const failed='The bridge did not join both edges. Pick farther inside each landing.';

// recast-navigation serializes MSET v1 as a 40-byte header and
// (tileRef, dataSize, tileData) records. Keep the original records intact.
// At capacity only the reference bit allocation needs to grow.
function layout(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const int=i=>view.getUint32(i,true),float=i=>view.getFloat32(i,true);
  if(int(0)!==0x4d534554 || int(4)!==1)throw Error('Unsupported navigation tile format.');
  if(!int(32) || !int(36) || !(float(24)>0 && float(28)>0))throw Error('Invalid navigation grid.');
  const records=[];
  let offset=40;
  for(let n=0;n<int(8);n++){
    const size=int(offset+4);
    if(size<100 || offset+8+size>bytes.length || int(offset+8)!==0x444e4156)throw Error('Invalid navigation tile.');
    records.push(offset);
    offset+=8+size;
  }
  if(offset!==bytes.length)throw Error('Unexpected navigation tile data.');
  return {records,originX:float(12),originZ:float(20),width:float(24),height:float(28),
    capacity:int(32),polys:int(36),int};
}

function appendLayer(base,grid,strip){
  const patch=layout(strip);
  if(!patch.records.length)throw Error(failed);
  const result=new Uint8Array(base.length+strip.length-40);
  result.set(base);
  result.set(strip.subarray(40),base.length);
  const out=new DataView(result.buffer);
  const count=grid.records.length+patch.records.length;
  let capacity=grid.capacity;
  while(capacity<count)capacity*=2;
  const slots=2**Math.ceil(Math.log2(capacity));
  const stride=Math.min(2**Math.ceil(Math.log2(grid.polys)),2**22/slots);
  const salt=slots*stride;
  if(stride<1)throw Error('No available bridge layers in this mesh.');
  out.setUint32(8,count,true);
  out.setUint32(32,capacity,true);
  out.setUint32(36,Math.min(grid.polys,stride),true);
  const used=new Set();
  for(const [i,offset] of grid.records.entries()){
    if(grid.int(offset+8+24)>stride)throw Error('No available bridge layers in this mesh.');
    const index=capacity===grid.capacity?Math.floor(grid.int(offset)/stride)%slots:i;
    used.add(index);
    if(capacity!==grid.capacity)out.setUint32(offset,salt+i*stride,true);
  }
  let slot=0;
  for(const offset of patch.records){
    while(used.has(slot))slot++;
    if(slot>=capacity || patch.int(offset+8+24)>Math.min(grid.polys,stride))throw Error('The bridge exceeds available tile space.');
    out.setUint32(base.length+offset-40,salt+slot++*stride,true);
  }
  return result;
}

function withQuery(mesh,fn){
  const q=new NavMeshQuery(mesh);
  try{return fn(q);}finally{const filter=q.defaultFilter;q.destroy();filter?.destroy?.();}
}

function checkRoute(mesh,ends,layer){
  withQuery(mesh,q=>{
    for(const [a,b] of [ends,[...ends].reverse()]){
      const find=hit=>{
        const tile=mesh.getTileAt(hit.x,hit.z,hit.layer);
        return mesh.getPolyRefBase(tile)+hit.poly;
      };
      const target=find(b);
      const route=q.findPath(find(a),target,a.point,b.point,{maxPathPolys:512});
      try{
        const refs=Array.from(route.polys.toTypedArray());
        if(!route.success || refs.at(-1)!==target)throw Error(failed);
        // A preexisting detour, elevator or older bridge is not proof
        // that both seams of the new strip have attached.
        let seams=0;
        for(const ref of refs){
          const {tile,poly}=mesh.getTileAndPolyByRef(ref);
          if(poly.getType()!==1)continue;
          if(tile.header().layer()!==layer || (poly.areaAndType()&63)!==seamArea)throw Error(failed);
          seams++;
        }
        if(seams!==2)throw Error(failed);
      }finally{route.polys.destroy();}
    }
  });
}

export function bridgeMesh(bytes,positions,from,to,profile){
  const grid=layout(bytes);
  if(!positions?.length || positions.length%9 || Math.abs(grid.width-grid.height)>.001)throw Error(failed);
  const original=importNavMesh(bytes).navMesh;
  let layer=1,ends;
  try{
    for(let i=0;i<original.getMaxTiles();i++){
      const h=original.getTile(i).header();
      if(h)layer=Math.max(layer,h.layer()+1);
    }
    ends=withQuery(original,q=>[from,to].map(p=>{
      const hit=q.findClosestPoint(p);
      if(!hit.polyRef || distance(hit.point,p)>.28)throw Error(failed);
      const id=original.decodePolyId(hit.polyRef);
      const h=original.getTile(id.tileIndex).header();
      return {point:hit.point,x:h.x(),z:h.y(),layer:h.layer(),poly:id.tilePolygonIndex};
    }));
  }finally{original.destroy();}
  const xs=[],ys=[],zs=[];
  for(let i=0;i<positions.length;i+=3){xs.push(positions[i]);ys.push(positions[i+1]);zs.push(positions[i+2]);}
  const x=Math.floor((Math.min(...xs)-grid.originX)/grid.width);
  const z=Math.floor((Math.min(...zs)-grid.originZ)/grid.width);
  const left=grid.originX+x*grid.width,back=grid.originZ+z*grid.width;
  const maxX=Math.max(...xs),maxZ=Math.max(...zs);
  const tileSize=Math.round(grid.width/.075);
  if(!Number.isFinite(tileSize+maxX+maxZ+left+back) || tileSize<8 || tileSize>1024 ||
      maxX-left>150 || maxZ-back>150)throw Error('Select a shorter bridge.');
  const ch=.025;
  const strip=generateTiledNavMesh(positions,Uint32Array.from({length:positions.length/3},(_,i)=>i),{
    bounds:[[left,Math.min(...ys)-.25,back],[maxX+.15,Math.max(...ys)+2,maxZ+.15]],
    cs:grid.width/tileSize,ch,tileSize,walkableRadius:0,minRegionArea:0,
    walkableClimb:profile==='step_free'?3:10,walkableHeight:64,walkableSlopeAngle:profile==='step_free'?15:45,
    offMeshConnections:ends.map(({point})=>({startPosition:point,endPosition:point,
      area:seamArea,flags:1,radius:.24,bidirectional:true,userId:0}))
  });
  if(!strip.success)throw Error(strip.error||failed);
  let result;
  try{
    repairDetailHeights(strip.navMesh,positions);
    let seams=0;
    for(let i=0;i<strip.navMesh.getMaxTiles();i++){
      const header=strip.navMesh.getTile(i).header();
      if(!header)continue;
      seams+=header.offMeshConCount();
      header.raw.set_x(header.x()+x);
      header.raw.set_y(header.y()+z);
      header.raw.set_layer(layer);
    }
    if(seams!==2)throw Error(failed);
    result=appendLayer(bytes,grid,exportNavMesh(strip.navMesh));
  }finally{strip.navMesh.destroy();}
  const mesh=importNavMesh(result).navMesh;
  try{
    checkRoute(mesh,ends,layer);
    return {mesh,bytes:result};
  }catch(error){mesh.destroy();throw error;}
}
