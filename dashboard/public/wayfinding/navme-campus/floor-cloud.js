import * as T from './vendor/three.module.min.js';
import {addTexturedFloor} from '../../campus-model/plan-geometry.js?v=finishes3';
import {decode} from './floor-cloud-worker.js?v=tiles1';

const root=new URL('../../campus-model/',import.meta.url);
const local=file=>new URL(file,import.meta.url).href;
// Only small registration files are shared. The large decoded assets belong
// to one level and are released when its request is canceled.
const registrations=new Map();
function read(url){
  const key=String(url);
  if(!registrations.has(key)){
    registrations.set(key,fetch(url,{priority:'low'}).then(res=>{
      if(!res.ok)throw Error('Missing floor data '+url);
      return res.json();
    }).catch(error=>{registrations.delete(key);throw error}));
  }
  return registrations.get(key);
}
function surfaces(level){
  return Promise.all([read(local('./interiors/slabs.json?v=pool1')),
    read(new URL('plan-walls/'+level.id+'.json?v=finishes2',root))]);
}
export function warmRegistration(level){
  if(!level?.dir)return;
  read(new URL(level.dir+'manifest.json',root)).catch(()=>{});
  if(!level.estimated)surfaces(level).catch(()=>{});
}

// One request at a time. A floor change cancels both network and decompression.
function decoder(signal){
  let worker;
  try{worker=new Worker(new URL('./floor-cloud-worker.js?v=tiles1',import.meta.url),{type:'module'})}catch{}
  const close=()=>{worker?.terminate();worker=null};
  signal.addEventListener('abort',close,{once:true});
  async function next(job){
    signal.throwIfAborted();
    if(!worker)return decode(job,signal);
    return new Promise((resolve,reject)=>{
      const cancel=()=>reject(signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onmessage=({data})=>{
        signal.removeEventListener('abort',cancel);
        if(data.error)reject(Error(data.error));else resolve(data);
      };
      worker.onerror=()=>{
        signal.removeEventListener('abort',cancel);close();
        resolve(decode(job,signal));
      };
      // A tile can be a small view into a multi-megabyte chunk. Transfer
      // only its samples and keep the originals available for free rotation.
      if(job.m){
        const xyz=job.xyz.slice(),rgba=job.rgba.slice();
        worker.postMessage({...job,xyz,rgba},[xyz.buffer,rgba.buffer]);
      }else worker.postMessage(job);
    });
  }
  return {next,close};
}

// Orbit and zoom use the complete geometry. Only the fixed inset may reuse
// a visibility mask. A resize cancels the previous view before invalidation.
export function insetVisibility(group,camera,renderer,mini,changed){
  const cloud=group.userData.cloud;
  if(!cloud)return;
  const state=cloud.userData;
  state.cancel?.();
  cloud.visible=true;
  cloud.children.forEach((points,i)=>{points.geometry=state.full[i]});
  const {width,height}=renderer.domElement;
  if(!mini||width*height>300000||typeof Worker!=='function')return;
  camera.updateMatrixWorld();cloud.updateWorldMatrix(true,true);
  const view=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const scalePx=state.spacing*.96*height*camera.projectionMatrix.elements[5];
  const key=[width,height,...view.elements.map(n=>n.toFixed(7))].join(',');
  const showCompact=()=>cloud.children.forEach((points,i)=>{points.geometry=state.compact[i]});
  if(key===state.key){showCompact();return}
  const controller=new AbortController(),reader=decoder(controller.signal);
  state.cancel=()=>controller.abort();
  // When arriving on a new level in the inset, keep the photo and walls
  // visible while the worker prepares the first upload for this viewport.
  cloud.visible=!!state.drawn;
  async function cull(){
    const results=[];
    for(const points of cloud.children){
      const m=view.clone().multiply(points.matrixWorld).elements;
      const xyz=points.geometry.attributes.position.array;
      const rgba=points.geometry.attributes.rgba.array;
      results.push(await reader.next({m,xyz,rgba,width,height,scalePx}));
    }
    controller.signal.throwIfAborted();
    state.compact?.forEach(g=>g.dispose());
    state.key=key;
    state.compact=results.map(({xyz,rgba})=>{
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.BufferAttribute(xyz,3));
      geo.setAttribute('rgba',new T.BufferAttribute(rgba,4,true));
      return geo;
    });
    showCompact();cloud.visible=true;changed();
  }
  cull().catch(e=>{
    if(!controller.signal.aborted){cloud.visible=true;changed();console.warn('[Inset]',e.message)}
  }).finally(reader.close);
}

function cloudMaterial(info,origin){
  const mat=new T.ShaderMaterial({
    uniforms:{scalePx:{value:1},quantum:{value:info.quantum||.002},base:{value:origin[1]}},
    vertexShader:`
      attribute vec4 rgba;
      uniform float scalePx,quantum,base;
      varying vec3 rgb;
      void main(){
        float h=position.y*quantum+base;
        vec4 v=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*v;
        gl_PointSize=clamp(scalePx/max(.1,-v.z),1.45,32.);
        rgb=pow(rgba.rgb,vec3(.91))*rgba.a*mix(.84,1.06,smoothstep(.0,1.5,h));
        rgb=mix(rgb,vec3(.93,.94,.95),smoothstep(2.17,2.25,h)*.78);
      }`,
    fragmentShader:`
      varying vec3 rgb;
      void main(){
        vec2 d=gl_PointCoord-.5;
        float r=dot(d,d);
        if(r>.25)discard;
        gl_FragColor=vec4(rgb*(1.-.38*r),1.);
      }`
  });
  return mat;
}

async function photo(url,signal,extent,origin,group,changed){
  const response=await fetch(url,{signal,priority:'low'});
  if(!response.ok)throw Error('Missing floor photo');
  const blob=await response.blob();
  const bitmap=await createImageBitmap(blob,{imageOrientation:'flipY'});
  if(signal.aborted){bitmap.close();return}
  const map=new T.Texture(bitmap);map.flipY=false;map.colorSpace=T.SRGBColorSpace;map.needsUpdate=true;
  map.addEventListener('dispose',()=>bitmap.close());
  const mesh=new T.Mesh(new T.PlaneGeometry(...extent).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,color:0xe4e4e4}));
  mesh.position.set(origin[0]+extent[0]/2,-.015,origin[2]+extent[1]/2);
  mesh.renderOrder=-1;group.add(mesh);changed('photo');
}

export async function loadFloor(level,group,renderer,signal,changed){
  const reader=decoder(signal);
  const warn=e=>{if(!signal.aborted)console.warn('[Map floor]',e.message)};
  try{
    if(!level.dir){
      const {index,xyz,rgb}=await reader.next({url:local('./floors/'+level.id+'.bin')});
      signal.throwIfAborted();
      const geometry=new T.BufferGeometry();
      geometry.setIndex(new T.BufferAttribute(index,1));
      geometry.setAttribute('position',new T.BufferAttribute(xyz,3));
      geometry.setAttribute('color',new T.BufferAttribute(rgb,3,true));
      // Baked scan colors are sRGB bytes sampled from the original photos.
      const material=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
      material.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <colorspace_fragment>','');
      };
      const mesh=new T.Mesh(geometry,material);
      mesh.scale.setScalar(.01);mesh.rotation.x=-Math.PI/2;group.add(mesh);changed('mesh');
      return;
    }
    const base=new URL(level.dir,root);
    warmRegistration(level);
    const info=await read(new URL('manifest.json',base));
    signal.throwIfAborted();
    const extent=[info.width,info.depth],origin=info.origin||[-60,-.59,-53];
    const layers=level.estimated?Promise.resolve([{[level.id]:info.estimate.plates},info.estimate]):surfaces(level);
    const walls=layers.then(([slabs,data])=>{
      signal.throwIfAborted();
      const compact=matchMedia('(max-width:760px), (pointer:coarse)').matches;
      addTexturedFloor(slabs[level.id],data,group,extent,origin,compact,renderer);
      changed('plan');
    }).catch(warn);
    const image=photo(new URL('floor.webp',base),signal,extent,origin,group,changed).catch(warn);
    const mat=cloudMaterial(info,origin);
    // Stage chunks off scene until complete. This avoids repainting every
    // earlier chunk whenever another half-million points finish decoding.
    const cloud=new T.Group();cloud.visible=false;group.add(cloud);
    signal.addEventListener('abort',()=>{
      const state=cloud.userData;
      state.cancel?.();
      state.compact?.forEach(g=>g.dispose());
      if(state.full)cloud.children.forEach((points,i)=>{points.geometry=state.full[i]});
    },{once:true});
    const quantum=info.quantum||.002;
    const tileSize=Math.max(1024,Math.round(16/quantum));
    const setPointScale=(r,s,camera)=>{
      cloud.userData.drawn=true;
      mat.uniforms.scalePx.value=.96*info.spacing*r.domElement.height*camera.projectionMatrix.elements[5];
    };
    try{
      for(const {file,n} of info.chunks){
        const {xyz,rgba,ends}=await reader.next({url:new URL(file,base).href,n,tileSize});
        signal.throwIfAborted();
        let start=0;
        for(const end of ends){
          if(end===start)continue;
          const geo=new T.BufferGeometry();
          geo.setAttribute('position',new T.BufferAttribute(xyz.subarray(start*3,end*3),3));
          geo.setAttribute('rgba',new T.BufferAttribute(rgba.subarray(start*4,end*4),4,true));
          const points=new T.Points(geo,mat);
          points.position.fromArray(origin);points.scale.setScalar(quantum);
          points.onBeforeRender=setPointScale;
          cloud.add(points);
          start=end;
        }
      }
    }finally{
      await Promise.all([walls,image]);
      if(!signal.aborted&&cloud.children.length){
        cloud.userData.full=cloud.children.map(p=>p.geometry);
        cloud.userData.spacing=info.spacing;
        group.userData.cloud=cloud;cloud.visible=true;changed('cloud');
      }
    }
  }finally{reader.close()}
}
