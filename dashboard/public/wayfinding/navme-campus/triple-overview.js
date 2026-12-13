import * as THREE from './vendor/three.module.min.js';
import {loadMapset} from '/mapsets/pano-mapset.js';
import {kitRoot} from '/mapsets/asset-paths.js';
import {campusGeometry,frameCampusOverview} from './campus-geometry.js';

async function resource(url,signal){
  const response=await fetch(url,{signal});
  if(!response.ok) throw Error('Missing dollhouse asset '+url);
  return response;
}
async function binary(url,signal){
  const buffer=await (await resource(url,signal)).arrayBuffer();
  if(new Uint8Array(buffer)[0]!==31 || new Uint8Array(buffer)[1]!==139)return buffer;
  return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const box=t=>new THREE.Box3(new THREE.Vector3(...t.min),new THREE.Vector3(...t.max));

export async function loadTriple(scene){
  const cancel=new AbortController(),signal=cancel.signal;
  window.addEventListener('pagehide',()=>cancel.abort(),{once:true});
  const state=await (await resource(kitRoot+'triple.json',signal)).json();
  const model=await loadMapset(state,signal);
  model.maskBase=kitRoot+'triple/';
  const root=new THREE.Group(),bounds=new THREE.Box3(),boxes=[];
  for(const source of model.sources)for(const node of source.nodes)bounds.expandByPoint(node.position);
  root.name='triple-mapset';scene.add(root);
  async function load(){
    const jobs=[];
    for(const [side,source] of model.sources.entries()){
      const mask=model.maskBase?new Uint8Array(await binary(model.maskBase+'keep-'+side+'.bin',signal)):null;
      let faceStart=0;
      function retain(geometry,start){
        if(!mask)return;
        const original=geometry.getIndex()?.array,count=original?.length ?? geometry.getAttribute('position').count;
        if(start+count/3>mask.length*8)throw Error('Dollhouse face mask size mismatch');
        const kept=new Uint32Array(count);let n=0;
        for(let j=0;j<count;j+=3){
          const bit=start+j/3;
          if(mask[bit>>3] & (1<<(bit&7)))for(let k=j;k<j+3;k++)kept[n++]=original?original[k]:k;
        }
        geometry.setIndex(new THREE.BufferAttribute(kept.slice(0,n),1));
      }
      const group=new THREE.Group();group.userData.source=source;group.matrix.copy(source.matrix);group.matrixAutoUpdate=false;root.add(group);
      const campus=source.slug==='uncc-main-campus';
      const base=campus?'/campus-model/overview/':source.root+'mapset-overview/';
      if(!campus && !source.compact){
        const file='/mapsets/meshes/'+source.slug+'.stl.gz';
        jobs.push(async()=>{
          const bytes=await binary(file,signal);if(signal.aborted)return;
          const view=new DataView(bytes),count=view.getUint32(80,true),points=new Float32Array(count*9);
          for(let i=0;i<count;i++)for(let j=0;j<9;j++)points[i*9+j]=view.getFloat32(96+i*50+j*4,true);
          const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(points,3));geometry.computeBoundingBox();geometry.computeVertexNormals();
          const wb=geometry.boundingBox.clone().applyMatrix4(source.matrix);bounds.union(wb);boxes.push(wb);
          group.add(new THREE.Mesh(geometry,new THREE.MeshNormalMaterial({side:THREE.DoubleSide})));
        });continue;
      }
      const manifest=await (await resource(base+'manifest.json',signal)).json();
      for(const pack of campus?manifest.packages:manifest.packs){
        for(const tile of campus?pack.tiles:[pack]){const wb=box(tile).applyMatrix4(source.matrix);bounds.union(wb);boxes.push(wb);}
        const packStart=faceStart;
        faceStart+=campus?pack.tiles.reduce((n,t)=>n+t.indices/3,0):pack.vertices/3;
        jobs.push(async()=>{
          const data=await binary(base+(campus?pack.file:pack.geometry),signal);
          if(signal.aborted)return;
          if(campus){
            let offset=0,firstFace=packStart;
            // Campus RGB bytes are stored in display space.
            const material=new THREE.ShaderMaterial({side:THREE.DoubleSide,vertexColors:true,
              vertexShader:'varying vec3 rgb;void main(){rgb=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
              fragmentShader:'varying vec3 rgb;void main(){gl_FragColor=vec4(rgb,1.);}'});
            for(const t of pack.tiles){
              const end=offset+9*t.lod+4*t.indices;
              const geometry=campusGeometry(t,box(t),data.slice(offset,end),true);
              retain(geometry,firstFace);group.add(new THREE.Mesh(geometry,material));offset=end;firstFace+=t.indices/3;
            }
          }else{
            const blob=await (await resource(base+pack.texture,signal)).blob();
            const bitmap=await createImageBitmap(blob,{imageOrientation:'flipY'});
            if(signal.aborted){bitmap.close();return;}
            const texture=new THREE.Texture(bitmap);texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;
            const buffer=new THREE.InterleavedBuffer(new Float32Array(data),5),geometry=new THREE.BufferGeometry();
            geometry.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,3,0));geometry.setAttribute('uv',new THREE.InterleavedBufferAttribute(buffer,2,3));geometry.boundingBox=box(pack);geometry.computeBoundingSphere();
            retain(geometry,packStart);group.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide})));
          }
        });
      }
    }

    async function worker(){while(jobs.length&&!signal.aborted){await jobs.shift()();if(signal.aborted)return;root.userData.firstPackageReady=true;}}
    await Promise.all([worker(),worker(),worker()]);
    root.userData.loaded=true;
  }
  return {group:root,bounds,ready:load(),home:(camera,controls)=>frameCampusOverview(camera,controls,bounds,boxes.length?boxes:[bounds])};
}
