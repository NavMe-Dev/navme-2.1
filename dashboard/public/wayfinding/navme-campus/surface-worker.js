import {meshResponse} from './mesh-cache.js?v=route2';

async function readBytes(url){
  const response=await meshResponse(url);
  const buffer=await response.arrayBuffer();
  const header=new Uint8Array(buffer,0,2);
  if(header[0]!==31 || header[1]!==139)return buffer;
  return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

// Completed packages have a bounded LRU. In-flight requests never evict
// one another even when several routes cross a package boundary.
const pending=new Map(),packages=new Map();
async function readPackage(url){
  if(packages.has(url)){
    const buffer=packages.get(url);
    packages.delete(url);packages.set(url,buffer);
    return buffer;
  }
  if(!pending.has(url)){
    pending.set(url,readBytes(url).then(buffer=>{
      packages.set(url,buffer);
      while(packages.size>(url.includes('/campus-model/travel/')?8:2))packages.delete(packages.keys().next().value);
      return buffer;
    }).finally(()=>pending.delete(url)));
  }
  return pending.get(url);
}

export function unpackTile(tile,buffer){
  if(tile.detail){
    // All cells share the same integer grid. Add the cell origin BEFORE
    // conversion to float so both sides of a boundary round identically.
    const {offset,lod,indices,min}=tile;
    const end=offset+6*lod+2*indices;
    if(end>buffer.byteLength)throw Error('Incomplete detail geometry');
    const packed=new Uint16Array(buffer,offset,lod*3);
    const positions=new Float32Array(packed.length);
    for(let axis=0;axis<3;axis++){
      const origin=Math.round(min[axis]*1000);
      for(let i=axis;i<packed.length;i+=3)positions[i]=(origin+packed[i])*.001;
    }
    return {positions:positions.buffer,indices:buffer.slice(offset+6*lod,end)};
  }
  if(!tile.file && !tile.supplemental && tile.batches){
    const count=tile.batches[0].vertices;
    if(buffer.byteLength!==count*20)throw Error('Invalid surface geometry');
    const raw=new Float32Array(buffer),positions=new Float32Array(count*3);
    for(let i=0,j=0;i<positions.length;i+=3,j+=5){
      positions[i]=raw[j];positions[i+1]=raw[j+1];positions[i+2]=raw[j+2];
    }
    return {positions:positions.buffer};
  }
  const start=tile.file?tile.offset:0,count=tile.file?tile.lod:tile.n;
  const end=start+count*(tile.supplemental?6:9)+(tile.file?4*tile.indices:0);
  if(end>buffer.byteLength || (!tile.file && end!==buffer.byteLength))throw Error('Invalid campus geometry');
  // RGB attributes can leave the next tile on an odd byte boundary.
  const packed=start%2?new Uint16Array(buffer.slice(start,start+6*count)):new Uint16Array(buffer,start,3*count);
  const positions=new Float32Array(packed.length);
  for(let axis=0;axis<3;axis++){
    const scale=(tile.max[axis]-tile.min[axis])/65535;
    for(let i=axis;i<positions.length;i+=3)positions[i]=tile.min[axis]+scale*packed[i];
  }
  return {positions:positions.buffer,indices:tile.file?buffer.slice(start+9*count,end):null};
}

export async function decodeTile({tile,url}){
  return unpackTile(tile,await (tile.file?readPackage(url):readBytes(url)));
}
if(typeof WorkerGlobalScope!=='undefined' && self instanceof WorkerGlobalScope){
  self.onmessage=async ({data})=>{
    const {request}=data;
    try{
      const {positions,indices}=await decodeTile(data);
      self.postMessage({request,positions,indices},indices?[positions,indices]:[positions]);
    }catch(error){self.postMessage({request,error:String(error.message||error)});}
  };
}
