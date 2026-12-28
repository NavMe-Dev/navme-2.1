import * as THREE from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {OrbitControls} from '../wayfinding/navme-campus/vendor/OrbitControls.js';

const $=id=>document.getElementById(id);
const base='/campus.local/surface/';
const compact=matchMedia('(pointer:coarse)').matches;
const scene=new THREE.Scene();
const renderer=new THREE.WebGLRenderer({canvas:$('scene'),antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,compact?1.25:1.75));
renderer.setClearColor(0x20313b);
const camera=new THREE.PerspectiveCamera(48,1,.06,3600);
camera.up.set(0,0,1);
const orbit=new OrbitControls(camera,renderer.domElement);
orbit.maxPolarAngle=Math.PI*.85;
orbit.minDistance=.45;
orbit.maxDistance=1700;
const clip=new THREE.Plane(new THREE.Vector3(0,0,-1),35);
renderer.clippingPlanes=[clip];
const light=new THREE.DirectionalLight(0xffffff,2.2);
light.position.set(50,-80,120);
scene.add(light,new THREE.HemisphereLight(0xffffff,0xd3ecff,1.8));
const clay=new THREE.MeshStandardMaterial({color:0xc1d3d6,side:THREE.DoubleSide,flatShading:true});
const wire=new THREE.MeshBasicMaterial({color:0x1a5c70,wireframe:true});
const color=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
// The RGB samples come directly from sRGB JPEGs. Decode before the
// renderer's output transfer function to keep real floor and wall colors.
const linear=Uint8Array.from({length:256},(_,i)=>Math.round(255*THREE.ColorManagement.toWorkingColorSpace(
  new THREE.Color(i/255,0,0),THREE.SRGBColorSpace).r));
const tiles=[],textures=new Map(),pending=new Set(),failed=new Set();
const photoSizes=new Map();
let ready=false,dirty=true,timer,active=0,requested=[],wanted=new Set(),photos=[];
const world=p=>new THREE.Vector3(...p).multiplyScalar(.001);
const style=()=>({clay,wire}[$('style').value]);

async function read(file){
  const response=await fetch(base+file);
  if(!response.ok)throw Error('Missing campus data '+file);
  const bytes=await response.arrayBuffer();
  if(new Uint8Array(bytes)[0]!==31 || new Uint8Array(bytes)[1]!==139)return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function geometry(n){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(n*3),3));
  g.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(n*3),3,true));
  return g;
}
function point(data,offset,g,i,center){
  for(let k=0;k<3;k++){
    g.attributes.position.array[i*3+k]=(center[k]+data.getInt16(offset+k*2,true))*.001;
    g.attributes.color.array[i*3+k]=linear[data.getUint8(offset+6+k)];
  }
}
function attach(g,tile){
  g.computeBoundingSphere();
  const mesh=new THREE.Mesh(g,style()||color);
  scene.add(mesh);
  mesh.userData.tile=tile;
  return mesh;
}
async function overview(source){
  const data=new DataView(await read('overview-'+source.side+'.gz'));
  let pos=0;
  for(const item of source.tiles){
    const g=geometry(item.vertices);
    for(let i=0;i<item.vertices;i++,pos+=9)point(data,pos,g,i,item.center);
    const index=new Uint16Array(item.indices);
    for(let i=0;i<index.length;i++,pos+=2)index[i]=data.getUint16(pos,true);
    g.setIndex(new THREE.BufferAttribute(index,1));
    const box=new THREE.Box3(world(item.min),world(item.max));
    const tile={item,box};
    tile.low=attach(g,tile);
    tiles.push(tile);
  }
  if(pos!==data.byteLength)throw Error('Invalid overview length');
  dirty=true;
}
// Preserve all original corners at close range. Group by JPEG so a single
// resident material can cover many triangles across tile boundaries.
function detail(tile,bytes){
  const {center,side}=tile.item;
  const count=tile.item.count+(tile.item.fill||0);
  if(bytes.byteLength!==count*42)throw Error('Invalid detail tile');
  const data=new DataView(bytes),g=geometry(count*3);
  const uv=new Float32Array(count*6),batches=new Map();
  const photoIds=new Uint16Array(count*3);
  g.setAttribute('photoId',new THREE.BufferAttribute(photoIds,1));
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  for(let face=0;face<count;face++){
    const offset=face*42;
    const id=data.getUint16(offset+39,true);
    const key=id===65535?'':side+'/'+id;
    if(!batches.has(key))batches.set(key,[]);
    const batch=batches.get(key);
    for(let k=0;k<3;k++){
      const i=face*3+k,p=offset+13*k;
      photoIds[i]=key?side*10000+id+1:0;
      point(data,p,g,i,center);
      uv[i*2]=data.getUint16(p+9,true)/65535;
      uv[i*2+1]=data.getUint16(p+11,true)/65535;
      batch.push(i);
    }
  }
  const index=new Uint32Array(count*3);
  let start=0;
  tile.batches=[];
  for(const [key,ids] of batches){
    index.set(ids,start);
    tile.batches.push({key,start,count:ids.length});
    start+=ids.length;
  }
  g.setIndex(new THREE.BufferAttribute(index,1));
  tile.high=attach(g,tile);
  tile.high.layers.enable(1);
}
function updateMaterials(tile){
  const mesh=tile.high;
  if(style()){mesh.material=style();return;}
  const g=mesh.geometry;
  g.clearGroups();
  const materials=[color];
  for(const batch of tile.batches){
    const photo=textures.get(batch.key);
    const last=g.groups.at(-1);
    if(!photo && last?.materialIndex===0)last.count+=batch.count;
    else g.addGroup(batch.start,batch.count,photo?materials.push(photo)-1:0);
  }
  mesh.material=materials;
}
function refresh(){
  for(const tile of tiles)if(tile.high)updateMaterials(tile);
  dirty=true;
}
function disposePhoto(material){
  material.map.image.close?.();
  material.map.dispose();
  material.dispose();
}
async function loadPhoto(key){
  pending.add(key);
  const size=photoSizes.get(key);
  try{
    const url='/__campus-texture/'+key+'.jpg';
    const response=await fetch(url);
    if(!response.ok || !response.headers.get('content-type')?.includes('image/jpeg'))throw Error('Photo unavailable');
    const options={imageOrientation:'flipY'};
    if(size)options.resizeWidth=size;
    const bitmap=await createImageBitmap(await response.blob(),options);
    if(size!==photoSizes.get(key)){bitmap.close();return;}
    const map=new THREE.Texture(bitmap);
    map.flipY=false;
    map.colorSpace=THREE.SRGBColorSpace;
    map.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    map.needsUpdate=true;
    const material=new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide});
    material.userData.size=size;
    if(textures.has(key))disposePhoto(textures.get(key));
    textures.set(key,material);
    refresh();
  }catch{failed.add(key);}
  finally{pending.delete(key);pump();}
}
async function loadTile(tile){
  active++;
  tile.busy=true;
  try{
    const {item}=tile;
    let bytes=item.count?await read(item.id+'.gz'):new ArrayBuffer(0);
    if(item.fill){
      const added=await read(item.id+'.fill.gz');
      const merged=new Uint8Array(bytes.byteLength+added.byteLength);
      merged.set(new Uint8Array(bytes));
      merged.set(new Uint8Array(added),bytes.byteLength);
      bytes=merged.buffer;
    }
    if(wanted.has(tile)){
      detail(tile,bytes);
      tile.low.visible=false;
      updateMaterials(tile);
      dirty=true;
    }
  }catch(error){tile.failed=true;console.warn(error);}
  finally{active--;tile.busy=false;pump();}
}
function pump(){
  while(active<3 && requested.length){
    const tile=requested.shift();
    if(!tile.busy && !tile.high && !tile.failed)void loadTile(tile);
  }
  if(active===0 && !requested.length && ready && !timer)rankPhotos();
  for(const key of photos){
    if(pending.size>=3)break;
    if(!pending.has(key) && textures.get(key)?.userData.size!==photoSizes.get(key) && !failed.has(key))void loadPhoto(key);
  }
  $('status').textContent=active?'Loading surface detail…':pending.size?'Loading photographs…':
    failed.size?'Some source photos unavailable':tiles.some(t=>t.failed)?'Some detail tiles unavailable':
    textures.size?'Original MatterPak textures':'Survey mesh';
}
// A small depth-tested pass selects the JPEGs visible from this camera.
// Only run after the camera settles, never on each orbit frame.
const visibility=new THREE.WebGLRenderTarget(128,96);
const pixels=new Uint8Array(128*96*4);
const ids=new THREE.ShaderMaterial({
  side:THREE.DoubleSide,
  uniforms:{limit:{value:35}},
  vertexShader:`attribute float photoId;
    varying float id;
    varying float height;
    void main(){
      id=photoId;
      height=position.z;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
  fragmentShader:`uniform float limit;
    varying float id;
    varying float height;
    void main(){
      if(height>limit)discard;
      float n=floor(id+0.5);
      gl_FragColor=vec4(mod(n,256.),floor(n/256.),0.,255.)/255.;
    }`
});
let rankNeeded=false;
function rankPhotos(){
  if(!rankNeeded)return;
  rankNeeded=false;
  const scores=new Map();
  if(!style() && wanted.size){
    ids.uniforms.limit.value=clip.constant;
    camera.layers.set(1);
    scene.overrideMaterial=ids;
    renderer.setRenderTarget(visibility);
    renderer.setClearColor(0);
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(visibility,0,0,128,96,pixels);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x20313b);
    camera.layers.set(0);
    scene.overrideMaterial=null;
    for(let i=0;i<pixels.length;i+=4){
      const code=pixels[i]+256*pixels[i+1]-1;
      if(code<0)continue;
      const key=Math.floor(code/10000)+'/'+code%10000;
      const x=i/4%128-64,y=Math.floor(i/512)-48;
      scores.set(key,(scores.get(key)||0)+1/(1+(x*x+y*y)/1500));
    }
  }
  photos=[...scores].sort((a,b)=>b[1]-a[1]).slice(0,compact?34:84).map(e=>e[0]);
  photoSizes.clear();
  photos.forEach((key,i)=>{
    // Keep original atlas resolution for the most visible surfaces.
    let size=256;
    if(i<(compact?3:8))size=0;
    else if(i<(compact?12:32))size=512;
    photoSizes.set(key,size);
  });
  for(const [key,mat] of textures)if(!photos.includes(key)){
    disposePhoto(mat);textures.delete(key);
  }
  refresh();
}
function selectTiles(){
  timer=null;
  if(!ready)return;
  camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const layer=Number($('layer').value);
  const candidates=[];
  for(const tile of tiles){
    tile.show=(layer<0 || tile.item.side===layer) && tile.box.min.z<=clip.constant;
    if(!tile.show || !frustum.intersectsBox(tile.box))continue;
    tile.distance=tile.box.distanceToPoint(orbit.target)+tile.box.distanceToPoint(camera.position)*.3;
    if(orbit.getDistance()<130 && tile.distance<72)candidates.push(tile);
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  wanted=new Set(candidates.slice(0,compact?14:32));
  for(const tile of tiles){
    if(tile.high && !wanted.has(tile)){
      scene.remove(tile.high);tile.high.geometry.dispose();tile.high=null;tile.batches=null;
    }
    tile.low.visible=tile.show && !tile.high;
    tile.low.material=style()||color;
  }
  requested=[...wanted];
  rankNeeded=true;
  pump();refresh();
}
function changed(){
  dirty=true;
  clearTimeout(timer);
  timer=setTimeout(selectTiles,160);
}
function focus(point,offset){
  orbit.target.copy(point);
  camera.position.copy(point).add(offset);
  orbit.update();changed();
}
function go(){
  const presets={
    union:[[190,5,1],[28,-36,63],3.25],
    cafe:[[179.09,2.33,2.98],[3.56,1.82,-.98],35],
    road:[[145,-230,5],[40,-95,86],35],
    lift:[[180,-5,1],[10,-12,26],3.25]
  };
  const preset=presets[$('view').value];
  const extent=new THREE.Box3();
  for(const tile of tiles)if(+$('layer').value<0 || tile.item.side===+$('layer').value)extent.union(tile.box);
  const target=extent.getCenter(new THREE.Vector3());
  const size=extent.getSize(new THREE.Vector3());
  const range=Math.max(size.x/camera.aspect,size.y)*1.5;
  $('cut').value=preset?preset[2]:35;
  cut();
  if(preset)focus(new THREE.Vector3(...preset[0]),new THREE.Vector3(...preset[1]));
  else focus(target,new THREE.Vector3(0,-.52,.855).multiplyScalar(range));
}
function cut(){
  clip.constant=Number($('cut').value);
  $('height').value=clip.constant===35?'Full':clip.constant+' m';
  changed();
}
function resize(){
  renderer.setSize(innerWidth,innerHeight,false);
  camera.aspect=innerWidth/innerHeight;
  camera.updateProjectionMatrix();
  changed();
}
async function init(){
  const response=await fetch(base+'scene.json');
  if(!response.ok || !response.headers.get('content-type')?.includes('json'))throw Error('Build the local campus data first.');
  const sources=await response.json();
  resize();
  for(const source of sources)await overview(source);
  ready=true;
  $('layer').onchange=()=>{$('view').value='all';go();};
  $('view').onchange=()=>{
    $('layer').value=({union:'0',cafe:'0',lift:'2',road:'1'})[$('view').value] || '-1';
    go();
  };
  $('reset').onclick=()=>{$('layer').value='-1';$('view').value='all';go();};
  $('style').onchange=selectTiles;
  $('cut').oninput=cut;
  orbit.addEventListener('change',changed);
  window.addEventListener('resize',resize);
  $('scene').ondblclick=e=>{
    const ray=new THREE.Raycaster();
    ray.setFromCamera({x:2*e.clientX/innerWidth-1,y:1-2*e.clientY/innerHeight},camera);
    const objects=tiles.filter(t=>t.show && ray.ray.intersectsBox(t.box)).map(t=>t.high||t.low);
    const hit=ray.intersectObjects(objects,false).find(h=>h.point.z<=clip.constant);
    if(hit)focus(hit.point,camera.position.clone().sub(orbit.target).setLength(Math.max(1,orbit.getDistance()*.28)));
  };
  if(['union','cafe','road','lift'].includes(location.hash.slice(1))){
    $('view').value=location.hash.slice(1);
    $('view').onchange();
  }else go();
  renderer.setAnimationLoop(()=>{
    if(dirty){renderer.render(scene,camera);dirty=false;}
  });
}
init().catch(error=>{$('status').textContent=error.message;console.error(error);});
