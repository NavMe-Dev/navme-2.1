import * as THREE from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {OrbitControls} from '../wayfinding/navme-campus/vendor/OrbitControls.js';

const $=id=>document.getElementById(id);
const base='./model.local/';
async function read(name,binary=false){
  const response=await fetch(base+name);
  if(!response.ok)throw new Error('Could not load '+name);
  if(!binary)return response.json();
  const bytes=await response.arrayBuffer(),signature=new Uint8Array(bytes,0,2);
  if(signature[0]!==31||signature[1]!==139)return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function openCampus(){
  const [data,edges]=await Promise.all([read('model.json'),read('scan-links.json')]);
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  const mobile=matchMedia('(pointer:coarse)').matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.6));
  $('viewport').prepend(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#172622');
  const camera=new THREE.PerspectiveCamera(64,1,.08,2200);camera.up.set(0,0,1);
  const orbit=new OrbitControls(camera,renderer.domElement);orbit.enableDamping=true;
  orbit.maxPolarAngle=Math.PI*.92;orbit.minDistance=.8;
  const scans=data.scans.map(s=>new THREE.Vector3(...s.slice(0,3)));
  const graph=scans.map(()=>[]);
  for(const [a,b] of edges){graph[a].push(b);graph[b].push(a);}
  const bounds=new THREE.Box3(),tiles=data.tiles.map(info=>{
    const box=new THREE.Box3(new THREE.Vector3(...info.min),new THREE.Vector3(...info.max));bounds.union(box);
    return {info,box,low:null,high:null,pending:false,retry:0};
  });
  const target=bounds.getCenter(new THREE.Vector3()),diagonal=bounds.getSize(new THREE.Vector3()).length();
  const active={useScan:{value:false},first:{value:null},second:{value:null},mixScans:{value:0},
    originA:{value:new THREE.Vector3()},originB:{value:new THREE.Vector3()},rotA:{value:new THREE.Vector2()},rotB:{value:new THREE.Vector2()}};
  const sampling=`uniform sampler2D first,second;uniform vec3 originA,originB;uniform vec2 rotA,rotB;uniform float mixScans;uniform bool useScan;
        vec4 sampleScan(sampler2D photo,vec2 rotation,vec3 v){vec3 d=vec3(rotation.x*v.x-rotation.y*v.y,rotation.y*v.x+rotation.x*v.y,v.z);
          vec3 a=abs(d);float f,z;vec2 p;
          if(a.x>=a.y&&a.x>=a.z){z=a.x;if(d.x>=0.){f=0.;p=vec2(-d.y,d.z);}else{f=2.;p=vec2(d.y,d.z);}}
          else if(a.y>=a.z){z=a.y;if(d.y<0.){f=1.;p=vec2(-d.x,d.z);}else{f=3.;p=vec2(d.x,d.z);}}
          else{z=a.z;if(d.z>=0.){f=4.;p=vec2(-d.y,-d.x);}else{f=5.;p=vec2(-d.y,d.x);}}
          vec2 uv=clamp(vec2(.5)+.5*vec2(p.x,-p.y)/max(z,.00001),vec2(.001),vec2(.999));
          return texture2D(photo,(vec2(mod(f,3.),floor(f/3.))+uv)/vec2(3.,2.));}
        vec4 activePhotos(vec3 a,vec3 b){return mix(sampleScan(first,rotA,a),sampleScan(second,rotB,b),mixScans);}`;
  function photoMaterial(id,texture){
    const yaw=data.scans[id]?.[3]||0;
    return new THREE.ShaderMaterial({side:THREE.DoubleSide,vertexColors:true,
      uniforms:{...active,photo:{value:texture},eye:{value:scans[id]||new THREE.Vector3()},rotation:{value:new THREE.Vector2(Math.cos(yaw),Math.sin(yaw))}},
      vertexShader:'varying vec3 point,rgb;void main(){rgb=color;point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`${sampling} uniform sampler2D photo;uniform vec3 eye;uniform vec2 rotation;varying vec3 point,rgb;
        void main(){if(useScan){gl_FragColor=activePhotos(point-originA,point-originB);return;}
          gl_FragColor=${id<0?'vec4(rgb,1.)':'sampleScan(photo,rotation,point-eye)'};}`
    });
  }
  const colorMaterial=photoMaterial(-1,null);
  const sky=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:{...active,inverseProjection:{value:camera.projectionMatrixInverse},cameraWorld:{value:camera.matrixWorld}},
    depthTest:false,depthWrite:false,
    vertexShader:`uniform mat4 inverseProjection,cameraWorld;varying vec3 ray;
      void main(){ray=mat3(cameraWorld)*(inverseProjection*vec4(position.xy,1.,1.)).xyz;gl_Position=vec4(position.xy,1.,1.);}`,
    fragmentShader:`${sampling} varying vec3 ray;void main(){gl_FragColor=activePhotos(ray,ray);}`
  }));
  sky.frustumCulled=false;sky.renderOrder=-1;sky.visible=false;scene.add(sky);
  function mesh(tile,buffer,low){
    const t=tile.info,n=low?t.lod:t.n,indices=low?t.indices:0;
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
    g.boundingBox=tile.box;g.computeBoundingSphere();
    const object=new THREE.Mesh(g,low?colorMaterial:t.groups.map(()=>colorMaterial));scene.add(object);return object;
  }
  let current=null,walk=null,yaw=0,pitch=0;
  function resize(){
    camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);
  }
  resize();addEventListener('resize',resize);
  function home(){
    walk=null;current=null;orbit.enabled=true;orbit.target.copy(target);
    camera.position.copy(target).addScaledVector(new THREE.Vector3(.55,-.83,.7).normalize(),diagonal*.94/Math.min(1,camera.aspect));
    for(let pass=0;pass<4;pass++){
      orbit.update();camera.updateMatrixWorld();
      const rect=new THREE.Box2();
      for(const t of tiles)for(const x of [t.box.min.x,t.box.max.x])for(const y of [t.box.min.y,t.box.max.y])for(const z of [t.box.min.z,t.box.max.z]){
        const p=new THREE.Vector3(x,y,z).project(camera);rect.expandByPoint(new THREE.Vector2(p.x,p.y));
      }
      const offset=camera.position.clone().sub(orbit.target),halfHeight=offset.length()*Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
      const center=rect.getCenter(new THREE.Vector2()),size=rect.getSize(new THREE.Vector2());
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0),center.x*halfHeight*camera.aspect);
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1),center.y*halfHeight);
      camera.position.copy(orbit.target).addScaledVector(offset,THREE.MathUtils.clamp(Math.max(size.x/1.78,size.y/1.48),.78,1.35));
    }
    orbit.update();$('place').value='';$('steps').hidden=true;
    $('hint').textContent='Drag to orbit · Scroll or pinch to zoom · Double-click to enter';
  }
  function aim(){
    const cp=Math.cos(pitch);
    camera.lookAt(camera.position.x+Math.cos(yaw)*cp,camera.position.y+Math.sin(yaw)*cp,camera.position.z+Math.sin(pitch));
  }
  function enter(id,look){
    current=id;walk=null;orbit.enabled=false;camera.position.copy(scans[id]);
    yaw=Math.atan2(look.y,look.x);pitch=0;aim();$('steps').hidden=false;
    $('hint').textContent='Drag to look · Step along connected scans with ↑ and ↓';
  }
  $('home').onclick=home;
  $('place').onchange=()=>{
    if(!$('place').value){home();return;}
    const id=Number($('place').value),next=id===1167?3296:1504;
    enter(id,scans[next].clone().sub(scans[id]));
  };
  function step(sign){
    if(current===null||walk)return;
    const dir=new THREE.Vector3(Math.cos(yaw)*sign,Math.sin(yaw)*sign,0);
    let best=-1,score=.05;
    for(const id of graph[current]){
      const delta=scans[id].clone().sub(scans[current]);
      const alignment=delta.normalize().dot(dir);
      if(alignment>score){score=alignment;best=id;}
    }
    if(best<0){$('status').textContent='No connected scan in that direction';return;}
    walk={fromId:current,from:camera.position.clone(),to:scans[best],queued:performance.now(),start:null,ms:Math.min(2100,Math.max(650,scans[best].distanceTo(camera.position)*230))};current=best;
  }
  $('forward').onclick=()=>step(1);$('back').onclick=()=>step(-1);
  addEventListener('keydown',e=>{
    if(current===null||e.target.tagName==='SELECT')return;
    if(['ArrowUp','w','ArrowDown','s'].includes(e.key)){e.preventDefault();step(['ArrowUp','w'].includes(e.key)?1:-1);}
    if(e.key==='Escape')home();
  });
  const canvas=renderer.domElement;let drag=null;
  canvas.addEventListener('pointerdown',e=>{if(current!==null){drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);}});
  canvas.addEventListener('pointermove',e=>{
    if(!drag||current===null)return;
    yaw-=(e.clientX-drag[0])*.004;pitch=THREE.MathUtils.clamp(pitch+(e.clientY-drag[1])*.004,-1.48,1.48);
    drag=[e.clientX,e.clientY];aim();
  });
  canvas.addEventListener('lostpointercapture',()=>{drag=null;});
  canvas.addEventListener('dblclick',e=>{
    if(current!==null)return;
    const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight),camera);
    const hit=ray.intersectObjects(tiles.map(t=>t.high||t.low).filter(Boolean),false)[0];
    if(!hit)return;
    let best=0;for(let i=1;i<scans.length;i++)if(scans[i].distanceToSquared(hit.point)<scans[best].distanceToSquared(hit.point))best=i;
    enter(best,ray.ray.direction);
  });
  home();
  const materials=new Map(),loadingPhotos=new Set(),retryPhoto=new Map();
  let wantedTiles=new Set(),wantedPhotos=new Set(),activeTiles=0;
  function refreshMaterials(){
    for(const t of wantedTiles)if(t.high)t.high.material=t.info.groups.map(([id])=>materials.get(id)||colorMaterial);
  }
  async function loadTile(t){
    t.pending=true;activeTiles++;
    try{
      const bytes=await read(t.info.id+'.bin.gz',true);
      if(wantedTiles.has(t)){t.high=mesh(t,bytes,false);if(t.low)t.low.visible=false;refreshMaterials();}
    }catch(e){t.retry=performance.now()+10000;console.warn(e);}
    finally{activeTiles--;t.pending=false;}
  }
  async function loadPhoto(id){
    loadingPhotos.add(id);
    try{
      const texture=await new THREE.TextureLoader().loadAsync(base+'photos/'+id+'.jpg');
      if(!wantedPhotos.has(id)){texture.dispose();return;}
      texture.flipY=false;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
      materials.set(id,photoMaterial(id,texture));refreshMaterials();
    }catch(e){retryPhoto.set(id,performance.now()+10000);console.warn(e);}
    finally{loadingPhotos.delete(id);}
  }
  function detail(now){
    const focus=current===null?orbit.target:camera.position;
    const near=current!==null||camera.position.distanceTo(focus)<100;
    const nearby=near?tiles.map(t=>[t,t.box.distanceToPoint(focus)]).filter(([,d])=>d<50).sort((a,b)=>a[1]-b[1]).slice(0,mobile?10:20):[];
    wantedTiles=new Set(nearby.map(([t])=>t));
    for(const t of tiles)if(t.high&&!wantedTiles.has(t)){scene.remove(t.high);t.high.geometry.dispose();t.high=null;if(t.low)t.low.visible=true;}
    const ids=new Set();
    for(const t of wantedTiles)for(const [id] of t.info.groups)if(id>=0)ids.add(id);
    wantedPhotos=new Set([...ids].sort((a,b)=>scans[a].distanceToSquared(focus)-scans[b].distanceToSquared(focus)).slice(0,mobile?10:24));
    if(current!==null)wantedPhotos=new Set([current,walk?.fromId??current,...wantedPhotos]);
    for(const [id,mat] of materials)if(!wantedPhotos.has(id)){mat.uniforms.photo.value.dispose();mat.dispose();materials.delete(id);}
    for(const t of wantedTiles)if(activeTiles<3&&!t.high&&!t.pending&&now>=t.retry)void loadTile(t);
    for(const id of wantedPhotos)if(loadingPhotos.size<4&&!materials.has(id)&&!loadingPhotos.has(id)&&now>=(retryPhoto.get(id)||0))void loadPhoto(id);
    refreshMaterials();
  }
  let last=-1000,loaded=0,failed=0;
  renderer.setAnimationLoop(now=>{
    if(orbit.enabled)orbit.update();
    let blend=0;
    if(walk){
      if(walk.start===null&&(materials.has(current)||now-walk.queued>1800))walk.start=now;
      if(walk.start!==null){
      const t=Math.min(1,(now-walk.start)/walk.ms);
      blend=t*t*(3-2*t);camera.position.lerpVectors(walk.from,walk.to,blend);aim();if(t===1)walk=null;
      }
    }
    const a=materials.get(walk?.fromId??current),b=materials.get(current)||a;
    active.useScan.value=sky.visible=current!==null&&!!a;
    if(sky.visible){
      active.first.value=a.uniforms.photo.value;active.second.value=b.uniforms.photo.value;
      active.originA.value.copy(a.uniforms.eye.value);active.originB.value.copy(b.uniforms.eye.value);
      active.rotA.value.copy(a.uniforms.rotation.value);active.rotB.value.copy(b.uniforms.rotation.value);
      active.mixScans.value=walk?blend:0;
    }
    if(now-last>250){
      detail(now);last=now;
      $('status').textContent=failed?failed+' campus tiles unavailable':loaded<tiles.length?'Loading campus · '+Math.round(100*loaded/tiles.length)+'%':
        activeTiles||loadingPhotos.size?'Loading surface detail…':'UNCC · '+data.triangles.toLocaleString()+' triangles';
    }
    renderer.render(scene,camera);
  });
  let next=0;
  async function overviewWorker(){
    while(next<tiles.length){
      const t=tiles[next++];
      try{t.low=mesh(t,await read(t.info.id+'.lod.gz',true),true);t.low.visible=!t.high;loaded++;}
      catch(e){failed++;console.warn(e);}
    }
  }
  await Promise.all(Array.from({length:8},overviewWorker));
}
openCampus().catch(e=>{$('status').textContent='Campus model unavailable';$('error').textContent=e.message;console.error(e);});
