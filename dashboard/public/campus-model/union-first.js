import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {OrbitControls} from '../wayfinding/navme-campus/vendor/OrbitControls.js';
import {addFloorSlabs,buildPlanWalls,createPlanMaterials,texturedPlanMaterials} from './plan-geometry.js?v=pool1';

const $=id=>document.getElementById(id),canvas=$('world');
const floorId=new URLSearchParams(location.search).get('floor')||'L1';
let dir='./union-first/',extent=[120,96],viewSize=[120,96],origin=[-60,-.59,-53],viewCenter=[-2.6,0,-10.45];
const compact=matchMedia('(max-width:760px), (pointer:coarse)').matches;
const V=(...a)=>new T.Vector3(...a);
const renderer=new T.WebGLRenderer({canvas,antialias:!compact,powerPreference:'high-performance'});
renderer.setClearColor(0x15171b);
const scene=new T.Scene(),camera=new T.PerspectiveCamera(43,1,.12,1600);
const controls=new OrbitControls(camera,canvas);
controls.minDistance=4;controls.maxDistance=640;controls.maxPolarAngle=1.435;
controls.screenSpacePanning=false;controls.zoomToCursor=true;
const cloud=new T.Group();scene.add(cloud);
let reconstructed=null,showEstimates=true,showTextures=false,drawing,planData,finishes;
const toggle=$('unscanned'),textureButton=$('finishes');
const modelMaterials=createPlanMaterials();
function syncTheme(){
  let theme='light';
  try{if(localStorage.getItem('wf_theme')==='dark')theme='dark'}catch{}
  document.documentElement.dataset.theme=theme;
  modelMaterials.setDark(theme==='dark');
  dirty=true;
}
window.addEventListener('storage',e=>{if(e.key==='wf_theme'||e.key===null)syncTheme()});
function syncEstimates(){
  const visible=!!reconstructed&&showEstimates&&!planMode&&!trimming;
  if(reconstructed){
    reconstructed.visible=visible;
    if(showTextures&&!finishes){
      finishes=texturedPlanMaterials(planData,extent,modelMaterials.slab[0].aoMap);
    }
    const materials=showTextures?finishes:modelMaterials;
    for(const mesh of reconstructed.children){
      if(mesh.isInstancedMesh)mesh.material=materials.wall;
      else if(Array.isArray(mesh.material))mesh.material=materials.slab;
    }
  }
  if(drawing)drawing.visible=!visible||!reconstructed?.userData.slabs;
  toggle.hidden=!reconstructed||planMode||trimming;
  textureButton.hidden=!visible||!reconstructed?.userData.slabs;
  textureButton.setAttribute('aria-pressed',String(showTextures));
  toggle.textContent=showEstimates?'Hide unscanned':'Show unscanned';
  toggle.setAttribute('aria-pressed',String(showEstimates));
  $('key').textContent=planMode?'Floor drawing · Room numbers':visible
    ?(showTextures?'Unscanned areas use estimated finishes':'Gray model shows unscanned areas')
    :'Color shows scans · Outlines show plan only';
  dirty=true;
}
toggle.onclick=()=>{showEstimates=!showEstimates;syncEstimates()};
textureButton.onclick=()=>{showTextures=!showTextures;showEstimates=true;syncEstimates()};

async function addPlanWalls(id){
  const res=await fetch('./plan-walls/'+id+'.json?v=finishes2');
  if(!res.ok)throw Error('Missing wall overlay for '+id);
  const data=await res.json(),runs=data.walls;
  if(data.id!==id||!runs?.length||runs.length%4)throw Error('Invalid plan walls');
  planData=data;
  const mesh=buildPlanWalls(data,modelMaterials);
  reconstructed=new T.Group();reconstructed.add(mesh);scene.add(reconstructed);syncEstimates();
  try{
    const response=await fetch('../wayfinding/navme-campus/interiors/slabs.json?v=pool1');
    if(!response.ok)throw Error('Missing floor outlines');
    const plates=(await response.json())[id];
    if(plates?.length){addFloorSlabs(plates,data,reconstructed,extent,origin,compact,renderer,modelMaterials);syncEstimates()}
  }catch(error){console.warn('Using wall estimates only.',error.message)}
}
const labels=[],textures=new T.TextureLoader();
let planMode=false,trimming=false,dirty=true,animation,drag,floor,loaded=0,zoomed=false,pointCount=0,spacing=.036,quantum=.002;
syncTheme();
const storageKey='navme:plan-floor:'+floorId+':trim:1';
let boxes=[];
try{boxes=JSON.parse(localStorage.getItem(storageKey)||'[]').slice(-32);}catch{}
const trimUniforms={rects:{value:Array.from({length:32},()=>new T.Vector4())},num:{value:0}};
const isHidden=`
  uniform int num;
  uniform vec4 rects[32];
  bool hiddenAt(vec2 p){
    for(int i=0;i<32;i++){
      if(i>=num)break;
      vec4 b=rects[i];
      if(p.x>=b.x&&p.y>=b.y&&p.x<=b.z&&p.y<=b.w)return true;
    }
    return false;
  }`;
function syncTrim(save=false){
  trimUniforms.num.value=boxes.length;
  boxes.forEach((box,i)=>trimUniforms.rects.value[i].fromArray(box));
  $('undo').disabled=!boxes.length;dirty=true;
  if(save)try{localStorage.setItem(storageKey,JSON.stringify(boxes));}catch{
    $('tip').hidden=false;$('tip').textContent='Storage unavailable. Trims will last for this session.';
  }
}
syncTrim();
const mat=new T.ShaderMaterial({
  uniforms:{...trimUniforms,scalePx:{value:1}},
  vertexShader:`
    attribute vec4 rgba;
    uniform float scalePx;
    varying vec3 rgb;
    ${isHidden}
    void main(){
      if(hiddenAt(position.xz)){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
      vec4 v=modelViewMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*v;
      gl_PointSize=clamp(scalePx/max(.1,-v.z),1.45,32.);
      rgb=pow(rgba.rgb,vec3(.91))*rgba.a*mix(.84,1.06,smoothstep(.0,1.5,position.y));
      rgb=mix(rgb,vec3(.93,.94,.95),smoothstep(2.17,2.25,position.y)*.78);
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
function pointSize(){
  const factor=Math.sqrt(Math.min(6,pointCount/Math.max(loaded,1)));
  mat.uniforms.scalePx.value=1.92*spacing*factor*canvas.height/(2*Math.tan(camera.fov*Math.PI/360));
}
async function chunk({file,n}){
  const response=await fetch(dir+file);
  if(!response.ok)throw Error('Point data missing');
  const data=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if(data.byteLength!==n*10)throw Error('Incomplete point data');
  const bytes=new Uint8Array(data),words=new Uint16Array(data),pos=new Float32Array(n*3),rgba=new Uint8Array(n*4);
  for(let i=0;i<n;i++){
    pos[3*i]=words[i*5]*quantum+origin[0];
    pos[3*i+1]=words[i*5+1]*quantum+origin[1];
    pos[3*i+2]=words[i*5+2]*quantum+origin[2];
    for(let j=0;j<4;j++)rgba[i*4+j]=bytes[i*10+6+j];
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(pos,3));g.setAttribute('rgba',new T.BufferAttribute(rgba,4,true));
  cloud.add(new T.Points(g,mat));loaded+=n;pointSize();dirty=true;
}
async function layer(name){
  const map=await textures.loadAsync(dir+name+'.webp');
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const photo=name==='floor';
  const m=new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,opacity:photo?1:.82,color:photo?0xe4e4e4:0xffffff});
  if(photo){
    m.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,trimUniforms);
      shader.fragmentShader=shader.fragmentShader.replace('void main() {',isHidden+'\nvoid main() {\nif(hiddenAt(vec2(vMapUv.x*'+extent[0].toFixed(2)+'+'+origin[0].toFixed(2)+','+(origin[2]+extent[1]).toFixed(2)+'-vMapUv.y*'+extent[1].toFixed(2)+')))discard;');
    };
  }
  const o=new T.Mesh(new T.PlaneGeometry(...extent).rotateX(-Math.PI/2),m);
  o.position.set(origin[0]+extent[0]/2,photo?-.015:-.04,origin[2]+extent[1]/2);
  o.renderOrder=photo?-1:-2;
  if(photo){floor=o;o.visible=!planMode;}
  else{drawing=o;syncEstimates()}
  scene.add(o);dirty=true;
}
function fly(to,offset,instant=false){
  animation=null;
  if(instant){
    controls.target.copy(to);camera.position.copy(to).add(offset);controls.update();dirty=true;return;
  }
  animation={start:performance.now(),from:controls.target.clone(),a:camera.position.clone(),to,b:to.clone().add(offset)};
}
function fit(instant=false){
  const flat=planMode||trimming;
  const portrait=innerWidth<innerHeight;
  const target=V(...viewCenter),angle=flat?.0001:38*Math.PI/180;
  if(!flat)target.z+=portrait?2.5:4.6;
  const theta=Math.tan(camera.fov*Math.PI/360);
  const marginX=portrait?.966:Math.max(.74,1-90/innerWidth),marginY=Math.max(.52,1-175/innerHeight);
  const dist=Math.max(viewSize[0]*.47/(camera.aspect*theta*marginX),viewSize[1]*.45*Math.cos(angle)/(theta*marginY))+viewSize[1]*(portrait?.15:.39)*Math.sin(angle);
  zoomed=false;
  fly(target,V(0,Math.cos(angle)*dist,Math.sin(angle)*dist),instant);
}
function resize(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,compact?1.5:2));
  renderer.setSize(innerWidth,innerHeight,false);
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  pointSize();if(!zoomed)fit(true);dirty=true;
}
window.addEventListener('resize',resize);
controls.addEventListener('start',()=>{animation=null;zoomed=true;});
controls.addEventListener('change',()=>{dirty=true;});
function zoom(k){
  zoomed=true;
  const dir=camera.position.clone().sub(controls.target).multiplyScalar(k).clampLength(4,640);
  fly(controls.target.clone(),dir);
}
$('plus').onclick=()=>zoom(.69);$('minus').onclick=()=>zoom(1.45);$('fit').onclick=()=>fit();
function setMode(plan,trim=false){
  trimming=trim;planMode=plan;
  $('doll').setAttribute('aria-pressed',String(!plan));
  $('plan').setAttribute('aria-pressed',String(plan));
  $('trim').setAttribute('aria-pressed',String(trim));
  $('tip').hidden=!trim;
  canvas.style.cursor=trim?'crosshair':'';
  controls.enableRotate=!plan&&!trim;
  controls.mouseButtons.LEFT=plan?T.MOUSE.PAN:T.MOUSE.ROTATE;
  controls.touches.ONE=plan?T.TOUCH.PAN:T.TOUCH.ROTATE;
  controls.enabled=!trim;
  cloud.visible=!plan;
  if(floor)floor.visible=!plan;
  syncEstimates();
  if(trim){
    const target=controls.target.clone();
    fly(target,V(0,controls.getDistance(),.001),true);
  }else fit();
  dirty=true;
}
$('plan').onclick=()=>setMode(true);
$('doll').onclick=()=>setMode(false);
$('tags').onclick=()=>{
  $('tags').setAttribute('aria-pressed',String($('tags').getAttribute('aria-pressed')!=='true'));dirty=true;
};
function makeLabels(rooms){
  for(const r of rooms.sort((a,b)=>(!!b.name-!!a.name)||(+b.covered- +a.covered))){
    const el=document.createElement('button');el.className='tag'+(r.covered?'':' plan');
    el.textContent=r.name;
    if(r.number){
      const span=document.createElement('span');span.textContent=r.number;el.append(span);
    }
    el.title=(r.name||'Room')+' '+r.number+' · Zoom in';
    const anchor=V(r.x,.3,r.z);
    el.onclick=()=>{
      zoomed=true;
      const direction=camera.position.clone().sub(controls.target).normalize();
      if(floorId==='U1'&&r.number==='112'){
        // Frame the entire 42 m pool deck even on a narrow phone.
        const distance=Math.max(49,61/camera.aspect)+9;
        fly(V(r.x,0,r.z),direction.multiplyScalar(distance));
        return;
      }
      fly(V(r.x,0,r.z),direction.multiplyScalar((r.name==='Rotunda'?38:24)*Math.max(1,.85/camera.aspect)));
    };
    $('labels').append(el);
    labels.push({el,r,anchor,w:el.offsetWidth,h:el.offsetHeight});
  }
}
function place(){
  const enabled=!trimming&&$('tags').getAttribute('aria-pressed')==='true';
  const occupied=[],dist=controls.getDistance();
  for(const {el,r,anchor,w,h} of labels){
    const pt=anchor.clone().project(camera);
    const x=(pt.x+1)*innerWidth*.5,y=(1-pt.y)*innerHeight*.5;
    const left=x-w/2-5,right=x+w/2+5,top=y-h/2-4,bottom=y+h/2+4;
    let show=enabled&&pt.z<1&&pt.z>0&&left>2&&right<innerWidth-2&&top>6&&bottom<innerHeight-68;
    if(!r.name&&!planMode&&dist>(r.covered?77:53))show=false;
    if(!r.name&&planMode&&dist>100&&r.number.length>3)show=false;
    if(floorId==='U1'&&!r.name&&planMode&&dist>240)show=false;
    if((left<345&&top<80)||(right>innerWidth-480&&top<(innerWidth<=880?125:76))||(right>innerWidth-71&&Math.abs(y-innerHeight/2)<82&&innerWidth>=innerHeight))show=false;
    if(show&&occupied.some(o=>o[0]<right&&o[2]>left&&o[1]<bottom&&o[3]>top))show=false;
    el.hidden=!show;
    if(show){occupied.push([left,top,right,bottom]);el.style.left=x+'px';el.style.top=y+'px';}
  }
}
const plane=new T.Plane(V(0,1,0),0),ray=new T.Raycaster();
function at(x,y){
  ray.setFromCamera({x:2*x/innerWidth-1,y:1-2*y/innerHeight},camera);
  return ray.ray.intersectPlane(plane,V());
}
function endDrag(){drag=null;$('selection').hidden=true;}
$('trim').onclick=()=>{endDrag();setMode(false,!trimming);};
$('undo').onclick=()=>{boxes.pop();syncTrim(true);};
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&trimming){endDrag();setMode(false);}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&boxes.length){e.preventDefault();$('undo').click();}
});
canvas.addEventListener('pointerdown',e=>{
  if(!trimming||!e.isPrimary||e.button!==0)return;
  if(boxes.length>=32){$('tip').textContent='32 trims saved. Undo one to draw another.';return;}
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,id:e.pointerId};
});
canvas.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const el=$('selection');el.hidden=false;
  Object.assign(el.style,{left:Math.min(drag.x,e.clientX)+'px',top:Math.min(drag.y,e.clientY)+'px',width:Math.abs(e.clientX-drag.x)+'px',height:Math.abs(e.clientY-drag.y)+'px'});
});
canvas.addEventListener('pointerup',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  if(Math.abs(drag.x-e.clientX)>3&&Math.abs(drag.y-e.clientY)>3){
    const a=at(drag.x,drag.y),b=at(e.clientX,e.clientY);
    if(a&&b){
      boxes.push([Math.min(a.x,b.x),Math.min(a.z,b.z),Math.max(a.x,b.x),Math.max(a.z,b.z)]);
      syncTrim(true);
    }
  }
  endDrag();
});
canvas.addEventListener('pointercancel',endDrag);
resize();
renderer.setAnimationLoop(()=>{
  if(animation){
    const {start,from,to,a,b}=animation;
    const t=Math.min(1,(performance.now()-start)/520),s=t*t*(3-2*t);
    controls.target.lerpVectors(from,to,s);camera.position.lerpVectors(a,b,s);
    controls.update();if(t===1)animation=null;dirty=true;
  }
  if(dirty){renderer.render(scene,camera);place();dirty=false;}
});
async function showScan(entry){
  $('tools').hidden=true;
  for(const id of ['plan','tags','doll'])$(id).hidden=true;
  $('key').textContent='V2 scan · No matching floor plan';
  $('v2').hidden=false;
  $('v2').onclick=()=>{location.href='./architecture.html?v=2#'+entry.id;};
  const [{readModel},res]=await Promise.all([import('./architecture-model.js'),fetch(entry.model)]);
  if(!res.ok)throw Error('Missing V2 model '+entry.id);
  const model=await readModel(await res.arrayBuffer(),{id:entry.id,scan:true});
  scene.add(model,new T.HemisphereLight(0xcadfff,0x9f94a2,2.12));
  const sun=new T.DirectionalLight(0xffe4c4,2.4);
  sun.position.set(-52,115,63);
  scene.add(sun);
  const box=new T.Box3().setFromObject(model),size=box.getSize(V());
  viewCenter=box.getCenter(V()).toArray();
  viewSize=[size.x*1.15,size.z*1.15+size.y];
  fit(true);
  $('status').hidden=true;
}
async function showPlan(id){
  const res=await fetch(dir+'manifest.json');
  if(!res.ok)throw Error('Missing point manifest');
  const info=await res.json();
  extent=[info.width,info.depth];viewSize=info.viewSize||extent;origin=info.origin||[-60,-.59,-53];
  viewCenter=info.origin?(info.center||[0,0,0]):[-2.6,0,-10.45];
  fit(true);
  pointCount=info.count;spacing=info.spacing;quantum=info.quantum||.002;
  makeLabels(info.labels);
  addPlanWalls(id).catch(error=>console.warn('Using the original 2D drawing.',error.message));
  if(new URLSearchParams(location.search).get('view')==='plan'){
    setMode(true);
    fit(true);
  }
  await Promise.all([layer('plan'),layer('floor'),chunk(info.chunks[0])]);
  $('status').hidden=true;
  for(const c of info.chunks.slice(1)){
    if(compact&&loaded>=800000)break;
    await chunk(c);
  }
}
try{
  const catalogResponse=await fetch('./plan-floors/catalog.json');
  if(!catalogResponse.ok)throw Error('Floor list unavailable');
  const catalog=(await catalogResponse.json()).filter(f=>f.id!=='M');
  const entry=catalog.find(f=>f.id===floorId)||catalog.find(f=>f.id==='L1');
  dir=entry.dir;
  document.title=entry.title+' · '+entry.name+' · NavMe';
  canvas.setAttribute('aria-label',entry.title+', '+entry.name+'. Drag to orbit, right-drag to pan, and scroll or pinch to zoom.');
  const building=$('building'),level=$('level');
  for(const [id,title] of new Map(catalog.map(f=>[f.building,f.title])))building.add(new Option(title,id));
  building.value=entry.building;
  for(const f of catalog.filter(f=>f.building===entry.building))level.add(new Option(f.name,f.id));
  level.value=entry.id;
  const go=id=>{location.href=location.pathname+'?floor='+encodeURIComponent(id);};
  building.onchange=()=>go(catalog.find(f=>f.building===building.value&&/^(First floor|Floor 1)$/i.test(f.name))?.id||catalog.find(f=>f.building===building.value).id);
  level.onchange=()=>go(level.value);
  if(entry.model)await showScan(entry);
  else await showPlan(entry.id);
}catch(e){
  console.error(e);$('status').hidden=false;
  $('status').textContent='Some floor data could not load. Reload to try again.';
}

