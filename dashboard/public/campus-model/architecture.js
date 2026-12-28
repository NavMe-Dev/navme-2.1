import {readModel} from './architecture-model.js';
import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {createEditor} from './architecture-editor.js';
import {OrbitControls} from '../wayfinding/navme-campus/vendor/OrbitControls.js';

const $=id=>document.getElementById(id);
const version=new URLSearchParams(location.search).get('v');
const editable=version==='objects',scan=version==='2'||version==='scan';
const measured=editable||scan||version==='survey';
const base=editable?'./architecture-objects/':scan?'./architecture-v2/':measured?'./survey/':'./architecture/';
$('studyInfo').hidden=measured;
$('surveyInfo').hidden=!measured;
$('v2Info').hidden=!scan;
$('objectInfo').hidden=!editable;
$('coverageInfo').hidden=editable;
$('photos').hidden=!editable&&!scan;
$('surveyDescription').hidden=editable||scan;
$('tools').hidden=!editable;
if(scan)document.title='UNC Charlotte · NavMe Architecture V2';
const renderer=new T.WebGLRenderer({canvas:$('scene'),antialias:true,alpha:true});
const scene=new T.Scene(),camera=new T.PerspectiveCamera(39,1,.14,3000);
const controls=new OrbitControls(camera,renderer.domElement);
controls.minDistance=4;controls.maxPolarAngle=1.47;
renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
const sun=new T.DirectionalLight(0xffe4c4,2.02);
sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.bias=measured?-.00055:-.00016;sun.shadow.normalBias=measured?.085:.04;
sun.position.set(-52,115,63);
const sky=new T.HemisphereLight(0xcadfff,0x9f94a2,1.38);
scene.add(sun,sky);
const ground=new T.GridHelper(2000,500,0x384356,0x314052);
ground.position.y=-1.24;ground.material.transparent=true;ground.material.opacity=.18;scene.add(ground);
const model=new T.Group();scene.add(model);
let active='Student-Union';
const levels=key=>Object.keys(catalog).filter(k=>catalog[k].building===key);
let catalog,mode,dirty=true,annotations=[],ticket=0,tween,route;
const editor=editable?createEditor(T,renderer.domElement,camera,model,()=>{
  dirty=true;renderer.shadowMap.needsUpdate=true;
}):null;
const pressed=id=>$(id).getAttribute('aria-pressed')==='true';
const set=(id,value)=>$(id).setAttribute('aria-pressed',String(value));
const narrow=()=>innerWidth<800;
const V=(...args)=>new T.Vector3(...args);
function displayPhotos(mesh){
  const {imageMaterial,plainMaterial}=mesh.userData;
  if(!imageMaterial)return;
  const enabled=pressed('photos');
  mesh.material=enabled?imageMaterial:plainMaterial;
  mesh.castShadow=editable?mesh.name==='Panels':!enabled;
  mesh.receiveShadow=editable||!enabled;
}

async function load(id,overview=false){
  const res=await fetch(base+id+'.glb');
  if(!res.ok)throw Error('Cannot load '+id);
  return readModel(await res.arrayBuffer(),{id,overview,scan,editable,measured});
}
function remove(obj){
  obj.traverse(o=>{
    o.geometry?.dispose();
    const materials=o.userData.imageMaterial?[o.userData.imageMaterial,o.userData.plainMaterial]:[o.material];
    for(const m of materials){
      if(m?.map){m.map.image.close?.();m.map.dispose();}
      m?.dispose();
    }
  });
  obj.removeFromParent();
}
function path(){
  const root=new T.Group();
  const pts=[[.2,15.55],[.2,12.8],[-.64,11.55],[-1.42,10.32],[-1,8.02],[.15,6.5],[.2,.5],[.2,-8],[-.23,-11.3],[-.23,-16.68]];
  const curve=new T.CatmullRomCurve3(pts.map(([x,z])=>V(x,.115,z)));
  // A single translucent ribbon creates a soft edge and a blue spill on the floor.
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=8;
  const ctx=canvas.getContext('2d'),gradient=ctx.createLinearGradient(0,0,256,0);
  for(const [t,c] of [[0,'#008aff00'],[.27,'#007aff2a'],[.39,'#0076ff85'],[.457,'#008afffa'],[.48,'#3fdfff'],[.5,'#ebffff'],[.52,'#3fdfff'],[.543,'#008afffa'],[.61,'#0076ff85'],[.73,'#007aff2a'],[1,'#008aff00']])gradient.addColorStop(t,c);
  ctx.fillStyle=gradient;ctx.fillRect(0,0,256,8);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const pos=[],uv=[],indices=[];
  for(let j=0;j<=140;j++){
    const t=j/140,p=curve.getPointAt(t),dir=curve.getTangentAt(t);
    for(const side of [-1,1]){
      pos.push(p.x+dir.z*1.58*side,.078,p.z-dir.x*1.58*side);
      uv.push((side+1)/2,t);
    }
  }
  for(let k=0;k<280;k+=2)indices.push(k,k+1,k+2,k+2,k+1,k+3);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);
  root.add(new T.Mesh(g,new T.MeshBasicMaterial({map,side:T.DoubleSide,transparent:true,depthWrite:false})));
  function circle(x,z,r,c,dy,inner=0){
    const m=new T.Mesh(new T.RingGeometry(inner,r,60).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:c}));
    m.position.set(x,dy,z);root.add(m);
  }
  for(const [x,z,r] of [[.2,15.55,1.22],[-.23,-16.68,.6]]){
    circle(x,z,r,0xc1fcff,.157);
    circle(x,z,r*.87,0x006aff,.16);
  }
  for(const t of [0,.23,.45,.67,.87]){
    const p=curve.getPointAt(t),d=curve.getTangentAt(t);
    const s=t===0?.77:.51;
    const shape=new T.Shape();
    shape.moveTo(0,s);shape.lineTo(-s*.74,-s*.8);shape.lineTo(0,-s*.38);shape.lineTo(s*.74,-s*.8);
    if(t!==0)circle(p.x,p.z,.61,0x0086ff,.179);
    const arrow=new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0xffffff,side:T.DoubleSide}));
    arrow.position.copy(p);arrow.position.y=.2;arrow.rotation.y=Math.atan2(-d.x,-d.z);root.add(arrow);
  }
  return root;
}
const icons={
  coffee:'M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h2a3 3 0 0 1 0 6h-2M7 3v3M11 3v3M15 3v3',
  film:'M3 5h18v14H3zM7 5v14M17 5v14M3 10h4M3 14h4M17 10h4M17 14h4',
  book:'M12 6Q6 3 2 5v14q5-2 10 1 6-3 10-1V5q-5-2-10 1v14',
  food:'M4 3v6q3 4 6 0V3M7 3v18M18 21v-8h-4q0-8 4-10v10',
  info:'M12 4v1M10 10h2v9M9 19h6',art:'M4 5h16v14H4zM4 16l6-6 4 4 2-2 4 4',
  tech:'M3 4h18v13H3zM12 17v3M7 20h10',lift:'M7 20V4L3 8M7 4l4 4M17 4v16l4-4M17 20l-4-4',
  building:'M3 21h18M5 21V4h14v17M9 8h1M14 8h1M9 12h1M14 12h1M10 21v-5h4v5'
};
function label(p){
  const el=document.createElement('button');el.className='pin';
  const colors={coffee:'#70f5a9',film:'#c99aff',book:'#ffcc76',food:'#79e9dc',info:'#74caff',lift:'#b1abff',union:'#61efac'};
  el.style.setProperty('--c',colors[p.icon]||'#a0dcf6');
  el.innerHTML='<i><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="'+(icons[p.icon]||icons.building)+'"/></svg></i><span></span>';
  const sub=document.createElement('small');
  sub.textContent=mode==='site'?(p.target?catalog[p.target].evidence:'Exterior'):mode==='stack'?'Open floor':catalog[mode].name;
  el.lastChild.textContent=p.name;el.lastChild.append(sub);
  el.onclick=()=>{
    if(p.target||p.icon==='union')return change(p.target||'L1');
    const scale=mode==='site'?4.1:1;
    fly(V(p.pos[0],0,p.pos[1]),V(12,16,21).multiplyScalar(scale));
  };
  $('labels').append(el);
  return {el,anchor:V(p.pos[0],p.height,p.pos[1]),w:el.offsetWidth,h:el.offsetHeight};
}
function position(){
  const occupied=[];
  for(const {el,anchor,w,h} of annotations){
    const n=anchor.clone().project(camera),ax=(n.x+1)*innerWidth/2,y=(1-n.y)*innerHeight/2-18;
    let visible=false;
    if(pressed('tags')&&n.z<1&&n.z>0){
      const offsets=mode==='site'?[0,w*.35,-w*.35,w*.68,-w*.68]:[0];
      for(const shift of offsets){
        const x=ax+shift,box=[x-w/2-5,y-h-6,x+w/2+5,y+18];
        if(box[0]<=3||box[2]>=innerWidth-5||box[1]<=(narrow()?113:78)||box[3]>=innerHeight-(narrow()?94:63))continue;
        if(box[2]>innerWidth-78&&Math.abs(y-innerHeight/2)<138)continue;
        if(editable&&box[0]<215&&box[1]<175)continue;
        if(occupied.some(([l,t,r,b])=>box[2]>l&&box[0]<r&&box[3]>t&&box[1]<b))continue;
        occupied.push(box);visible=true;
        el.style.left=x+'px';el.style.top=y+'px';
        el.style.setProperty('--dot',(-shift)+'px');
        el.style.setProperty('--angle',Math.atan2(shift,18)+'rad');
        el.style.setProperty('--line',Math.hypot(shift,18)+'px');
        break;
      }
    }
    el.hidden=!visible;
  }
}
function fly(target,offset,instant=false){
  if(instant){controls.target.copy(target);camera.position.copy(target).add(offset);controls.update();dirty=true;return;}
  tween={from:camera.position.clone(),old:controls.target.clone(),target,end:offset.add(target),start:performance.now()};
}
function fit(close=false,instant=false){
  const factor=Math.max(1,1.5/camera.aspect);
  if(close)return fly(V(-2,0,-.15),V(17,30,40).multiplyScalar(narrow()?1.32:scan?.83:1),instant);
  const b=new T.Box3().setFromObject(model);
  const c=b.getCenter(V()),size=b.getSize(V());
  if(measured){
    // Fit the actual extent of irregular cuts, leaving room for controls.
    const back=(mode==='stack'?V(84,67,151):mode==='site'?V(96,915,693):V(.29,1.42,1.04)).normalize();
    const right=V(0,1,0).cross(back).normalize(),up=back.clone().cross(right);
    const slope=Math.tan(camera.fov*Math.PI/360);
    const halfWidth=slope*camera.aspect*Math.max(.55,1-150/innerWidth);
    const halfHeight=slope*Math.max(.45,1-(narrow()?260:196)/innerHeight);
    let distance=5;
    const v=V();
    model.traverse(o=>{
      if(!o.isMesh)return;
      const points=o.geometry.attributes.position;
      for(let i=0;i<points.count;i++){
        v.fromBufferAttribute(points,i).applyMatrix4(o.matrixWorld).sub(c);
        const depth=v.dot(back);
        distance=Math.max(distance,depth+Math.abs(v.dot(right))/halfWidth,depth+Math.abs(v.dot(up))/halfHeight);
      }
    });
    return fly(c,back.multiplyScalar(distance*1.015),instant);
  }
  const z=Math.max(size.z,size.x/1.42);
  if(mode==='site')return fly(V(38,0,112),V(96,915,693).multiplyScalar(Math.max(1,1.04/camera.aspect)),instant);
  if(mode==='stack')return fly(c,V(84,67,151).multiplyScalar(factor),instant);
  fly(c,V(.29,1.42,1.04).multiplyScalar(narrow()?Math.max(size.z*1.29,(size.x+.19*size.z)*1.02/camera.aspect):z*factor),instant);
}
async function change(id,close=false,group=active){
  const seq=++ticket;
  $('status').hidden=false;
  try{
    const building=catalog[id]?.building||group;
    const floors=levels(building);
    const keys=id==='stack'?floors:[id];
    const items=await Promise.all(keys.map(key=>load(key,id==='site'||id==='stack')));
    if(seq!==ticket){items.forEach(remove);return;}
    mode=id;tween=null;active=building;
    $('building').value=id==='site'?'':active;
    $('stack').disabled=id==='site'||floors.length<2;
    const select=$('level');
    select.replaceChildren(new Option(id==='site'?'Choose building':'Select floor',''));
    select.options[0].disabled=true;
    select.disabled=id==='site'||floors.length===1;
    if(id!=='site')for(const key of floors)select.add(new Option(catalog[key].name,key));
    const site=id==='site',span=site?546:78;
    camera.near=site?3:.24;camera.updateProjectionMatrix();
    sun.position.set(-52,115,63).multiplyScalar(site?6:1);
    sun.castShadow=id!=='stack';
    sun.intensity=measured&&!editable?2.4:site?2.38:1.88;
    sky.intensity=measured&&!editable?2.12:site?1.95:1.53;
    Object.assign(sun.shadow.camera,{left:-span,right:span,top:span,bottom:-span,near:.1,far:site?1700:300});
    sun.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate=true;
    if(route){remove(route);route=null;}
    editor?.reset();
    [...model.children].forEach(remove);
    const pins=[];
    items.forEach((o,i)=>{
      if(editable||scan)o.traverse(displayPhotos);
      if(id==='stack'){
        o.position.y=i*14;
        pins.push({name:catalog[keys[i]].name,pos:[new T.Box3().setFromObject(o).min.x*.78,10],height:i*14+2,target:keys[i]});
      }
      model.add(o);
    });
    editor?.bind();
    if((!measured||editable)&&id==='L1'){route=path();route.visible=pressed('path');scene.add(route);}
    $('labels').replaceChildren();
    annotations=(catalog[id]?.markers||pins).map(label);
    $('level').value=catalog[id]&&id!=='site'?id:'';
    set('campus',id==='site');set('stack',id==='stack');
    $('save').href=base+(id==='stack'?active:id)+'.glb';
    $('path').hidden=!route;
    $('tags').hidden=!annotations.length;
    $('poolPlan').hidden=!scan||id!=='U1'||location.protocol==='file:';
    $('note').textContent=scan?
      (site?'V2 · Campus overview':id==='stack'?'V2 · Levels spaced apart':'V2 · MatterPak scan'):editable?
      (site?'Editable · Campus overview':id==='stack'?'Editable · Levels spaced apart':catalog[id].template?'Editable · Illustrated layout':'Editable · Scan layout'):measured?
      (site?'Scan coverage · One level per building':id==='stack'?'Scan coverage · Levels spaced apart':'MatterPak · Gaps left open'):
      id==='site'?'Exterior study · © OpenStreetMap contributors':id==='stack'?'Exploded view · Levels spaced for clarity':id==='L1'?'Architectural study · Illustrative path':catalog[id].evidence+' · Approximate layout';
    controls.maxDistance=id==='site'?3000:850;
    ground.position.y=id==='site'?-2.2:-1.24;ground.visible=!site&&(!measured||editable);
    fit(close,true);dirty=true;
    $('status').hidden=true;
    history.replaceState(null,'','#'+(close?'rotunda':id==='stack'?'stack-'+active:id));
  }catch(e){console.error(e);$('status').textContent='Cannot open the architectural model. Reload to try again.';}
}
function resize(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();dirty=true;
}
window.addEventListener('resize',resize);resize();
controls.addEventListener('change',()=>dirty=true);
controls.addEventListener('start',()=>tween=null);
$('plus').onclick=()=>fly(controls.target.clone(),camera.position.clone().sub(controls.target).multiplyScalar(.7));
$('minus').onclick=()=>fly(controls.target.clone(),camera.position.clone().sub(controls.target).multiplyScalar(1.4));
$('turn').onclick=()=>fly(controls.target.clone(),camera.position.clone().sub(controls.target).applyAxisAngle(V(0,1,0),Math.PI/4));
$('plan').onclick=()=>fly(controls.target.clone(),V(0,controls.getDistance(),.001));
$('reset').onclick=()=>fit();
$('detail').onclick=()=>mode==='L1'?fit(true):change('L1',true);
$('campus').onclick=()=>change('site');
$('stack').onclick=()=>change('stack');
$('photos').onclick=()=>{
  set('photos',!pressed('photos'));model.traverse(displayPhotos);
  renderer.shadowMap.needsUpdate=true;dirty=true;
};
$('tags').onclick=()=>{set('tags',!pressed('tags'));dirty=true;};
$('path').onclick=()=>{set('path',!pressed('path'));route.visible=pressed('path');dirty=true;};
$('about').onclick=e=>{e.preventDefault();$('info').showModal();};
if(editor)$('save').onclick=e=>{
  const id=mode==='stack'?active:mode;
  return editor.download(e,async()=>await (await fetch(base+id+'.glb')).arrayBuffer(),id);
};
$('building').onchange=e=>{
  const ids=levels(e.target.value);
  return change(measured?catalog.site.markers.find(p=>ids.includes(p.target))?.target||ids[0]:
    ids.find(k=>['L1','S01','U3','D1','E1'].includes(k))||ids[0]);
};
$('level').onchange=e=>change(e.target.value);
renderer.setAnimationLoop(()=>{
  if(tween){
    const {from,old,target,end,start}=tween;
    const t=Math.min(1,(performance.now()-start)/650),s=t*t*(3-2*t);
    controls.target.lerpVectors(old,target,s);camera.position.lerpVectors(from,end,s);controls.update();
    if(t===1)tween=null;dirty=true;
  }
  if(dirty){renderer.render(scene,camera);position();dirty=false;}
});
try{
  catalog=await (await fetch(base+'catalog.json')).json();
  const select=$('building');
  select.add(new Option('Campus overview',''));
  select.options[0].disabled=true;
  const groups=new Map();
  for(const m of Object.values(catalog))if(m.building)groups.set(m.building,m.title);
  for(const [key,title] of groups)select.add(new Option(title,key));
  const key=location.hash.slice(1);
  if(Object.hasOwn(catalog,key)||key==='stack')await change(key);
  else if(key.startsWith('stack-')&&levels(key.slice(6)).length>1)await change('stack',false,key.slice(6));
  else await change('L1',true);
}catch(e){console.error(e);$('status').textContent='Model catalog unavailable.'}

