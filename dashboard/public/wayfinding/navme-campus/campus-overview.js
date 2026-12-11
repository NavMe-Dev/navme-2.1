import * as THREE from './vendor/three.module.min.js';
import {campusGeometry,frameCampusOverview} from './campus-geometry.js';

const base='/campus-model/overview/';

export async function loadCampusOverview(scene,scans,filters,stats){
  return loadOverview(scene,scans,filters,stats,false);
}

export async function loadUnccEditorSurface(anchor){
  const stats={bytes:0};
  const overview=await loadOverview(anchor,null,null,stats,true);
  if(!overview)throw Error('UNCC Matterport mesh is unavailable.');
  await overview.ready;
  if(stats.missingPackages?.length)throw Error('The campus mesh did not finish loading. Reopen the editor to retry.');
}

async function loadOverview(scene,scans,filters,stats,editor){
  const response=await fetch(base+'manifest.json');
  if(!response.ok || !response.headers.get('content-type')?.includes('json'))return null;
  const manifest=await response.json();
  const first=scans?.[0];
  if(!editor && (scans.length!==manifest.scanCount || !first ||
      Math.hypot(first.x-manifest.firstScan[0],first.y-manifest.firstScan[1])>.01))return null;
  const group=new THREE.Group(),bounds=new THREE.Box3(),boxes=[];
  group.name=editor?'MapMesh':'Campus overview';
  if(editor)group.rotation.x=-Math.PI/2; // Campus XYZ to navigation coordinates (x,z,-y).
  for(const pack of manifest.packages)for(const t of pack.tiles){
    const box=new THREE.Box3(new THREE.Vector3(...t.min),new THREE.Vector3(...t.max));
    boxes.push(box);bounds.union(box);
  }
  const material=editor?new THREE.MeshLambertMaterial({color:0xaeb4bc,side:THREE.DoubleSide}):new THREE.ShaderMaterial({
    side:THREE.DoubleSide,vertexColors:true,uniforms:filters,
    vertexShader:`varying vec3 rgb,pos;void main(){rgb=color;pos=position;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 rgb,pos;uniform float uMin,uMax;
      uniform int uTrimN;uniform vec3 uTMin[32],uTMax[32];
      void main(){if(pos.z<uMin || pos.z>uMax)discard;
        for(int i=0;i<32;i++){if(i>=uTrimN)break;
          if(all(greaterThanEqual(pos,uTMin[i])) && all(lessThanEqual(pos,uTMax[i])))discard;}
        gl_FragColor=vec4(rgb,1.);}`
  });
  async function loadPack(pack){
    const res=await fetch(base+pack.file);
    if(!res.ok)throw new Error('Campus overview unavailable: '+pack.file);
    let buf=await res.arrayBuffer();
    stats.bytes+=buf.byteLength;
    const signature=new Uint8Array(buf,0,2);
    if(signature[0]===31 && signature[1]===139)
      buf=await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const meshes=[];let offset=0;
    for(const t of pack.tiles){
      const size=9*t.lod+4*t.indices;
      const box=new THREE.Box3(new THREE.Vector3(...t.min),new THREE.Vector3(...t.max));
      const geometry=campusGeometry(t,box,buf.slice(offset,offset+size),true);
      if(editor)geometry.computeVertexNormals();
      meshes.push(new THREE.Mesh(geometry,material));offset+=size;
      // Release the main thread between tiles so gestures and UI stay responsive.
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    group.add(...meshes);stats.tiles+=meshes.length;
    stats.triangles+=pack.tiles.reduce((n,t)=>n+t.indices/3,0);
  }
  stats.tiles=0;stats.triangles=0;
  await loadPack(manifest.packages[0]);
  scene.add(group);
  const remaining=manifest.packages.slice(1);
  async function worker(){
    while(remaining.length){
      const pack=remaining.shift();
      try{await loadPack(pack);}catch(error){
        try{await loadPack(pack);}catch(retryError){console.warn(retryError);(stats.missingPackages??=[]).push(pack.file);}
      }
    }
  }
  const ready=Promise.all(Array.from({length:3},worker));
  return {group,bounds,ready,home:(camera,controls)=>frameCampusOverview(camera,controls,bounds,boxes)};
}
