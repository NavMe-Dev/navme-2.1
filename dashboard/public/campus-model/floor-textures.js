import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

const base='/campus.local/floor-textures/';
async function resource(name, signal){
  const response=await fetch(base+name,{signal});
  if(!response.ok)throw Error('Missing floor texture asset '+name);
  return response;
}
async function readBatch(pack,planes,signal){
  const response=await resource(pack.stem+'.gz',signal);
  let bytes=await response.arrayBuffer();
  const magic=new Uint8Array(bytes,0,2);
  if(magic[0]===31&&magic[1]===139){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  if(bytes.byteLength!==pack.vertices*16)throw Error('Incomplete geometry for '+pack.stem);
  let map=null;
  if(pack.textured){
    const image=await (await resource(pack.stem+'.webp',signal)).blob();
    const size=matchMedia('(pointer:coarse)').matches?768:1568;
    const bitmap=await createImageBitmap(image,{imageOrientation:'flipY',resizeWidth:size,resizeHeight:size});
    map=new T.Texture(bitmap);
    map.flipY=false;map.colorSpace=T.SRGBColorSpace;map.needsUpdate=true;
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(new T.InterleavedBuffer(new Float32Array(bytes),4),3,0));
  geometry.setAttribute('uv',new T.InterleavedBufferAttribute(new T.InterleavedBuffer(new Uint16Array(bytes),8),2,6,true));
  const material=new T.MeshBasicMaterial({map,color:map?0xffffff:0xb7b4b1,side:T.DoubleSide,clippingPlanes:planes});
  return new T.Mesh(geometry,material);
}
export async function loadTexturedFloor(planes){
  const controller=new AbortController();
  const manifest=await (await resource('manifest.json',controller.signal)).json();
  if(manifest.length!==3 || manifest.some((source,i)=>source.side!==i||!source.packs.length))throw Error('Incomplete registered MatterPak model');
  const surface=new T.Group();
  const jobs=[];
  for(const source of manifest){
    const group=new T.Group();
    surface.add(group);
    for(const pack of source.packs)jobs.push({group,pack});
  }
  let error;
  async function worker(){
    while(!error&&jobs.length){
      const {group,pack}=jobs.shift();
      try{group.add(await readBatch(pack,planes,controller.signal));}
      catch(e){error??=e;controller.abort();}
    }
  }
  await Promise.all(Array.from({length:3},worker));
  if(error){
    surface.traverse(o=>{o.geometry?.dispose();o.material?.map?.image.close();o.material?.map?.dispose();o.material?.dispose();});
    throw error;
  }
  surface.rotation.x=-Math.PI/2;
  surface.name='MapMesh';
  return surface;
}
