import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

const base='/campus.local/floor-raw/';

async function readPart(pack,signal){
  const response=await fetch(base+pack.file,{signal});
  if(!response.ok)throw Error('Missing raw mesh part '+pack.file);
  let bytes=await response.arrayBuffer();
  const signature=new Uint8Array(bytes,0,2);
  if(signature[0]===31 && signature[1]===139){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  signal.throwIfAborted();
  const size=pack.vertices*12;
  if(bytes.byteLength!==size+pack.indices*2)throw Error('Incomplete raw mesh part '+pack.file);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(bytes,0,pack.vertices*3),3));
  geometry.setIndex(new T.BufferAttribute(new Uint16Array(bytes,size,pack.indices),1));
  geometry.computeBoundingBox();
  return geometry;
}

export function releaseRaw(surface){
  const material=surface.userData.rawMaterial;
  surface.traverse(node=>node.geometry?.dispose());
  material.dispose();
  surface.removeFromParent();
}

export async function loadRawFloor(planes,signal,onProgress){
  const response=await fetch(base+'manifest.json',{signal});
  if(!response.ok||!response.headers.get('content-type')?.includes('json')){
    throw Error('Raw assets unavailable. Run npm run build:floor-raw in dashboard.');
  }
  const manifest=await response.json();
  if(manifest.length!==3||manifest.some(s=>!s.packs?.length))throw Error('Incomplete raw campus manifest');
  const surface=new T.Group();
  surface.name='Original MatterPak faces';
  surface.rotation.x=-Math.PI/2;
  const material=new T.MeshPhongMaterial({color:0xb8c1c5,specular:0x141b20,shininess:9,flatShading:true,side:T.DoubleSide,clippingPlanes:planes});
  surface.userData.rawMaterial=material;
  const jobs=[];
  for(const source of manifest){
    const part=new T.Group();
    part.name=source.name;
    part.matrix.set(...source.matrix,0,0,0,1);
    part.matrixAutoUpdate=false;
    surface.add(part);
    for(const pack of source.packs)jobs.push({part,pack});
  }
  let next=0,done=0,failure;
  async function worker(){
    while(next<jobs.length&&!failure&&!signal.aborted){
      const {part,pack}=jobs[next++];
      try{
        part.add(new T.Mesh(await readPart(pack,signal),material));
        onProgress(++done,jobs.length);
      }catch(e){failure??=e;}
    }
  }
  await Promise.all(Array.from({length:3},worker));
  if(failure||signal.aborted){
    releaseRaw(surface);
    throw failure||signal.reason;
  }
  surface.updateMatrixWorld(true);
  return surface;
}
