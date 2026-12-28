import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {OrbitControls} from '../wayfinding/navme-campus/vendor/OrbitControls.js';
import {createPointAxes} from './floor-point-axes.js';
import {loadRawFloor,releaseRaw} from './floor-raw.js';
import {loadTexturedFloor} from './floor-textures.js';
import {loadFloorReference} from './floor-reference.js';
const $=id=>document.getElementById(id);
const renderer=new T.WebGLRenderer({canvas:$('scene'),antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));renderer.setClearColor(0x132633);renderer.localClippingEnabled=false;
const scene=new T.Scene(),camera=new T.OrthographicCamera(-75,75,55,-55,1,1200),controls=new OrbitControls(camera,renderer.domElement);
camera.up.set(0,0,-1);controls.enableRotate=false;
scene.add(new T.HemisphereLight(0xffffff,0x71858a,2.4));
const sun=new T.DirectionalLight(0xffffff,2);sun.position.set(30,100,50);scene.add(sun);
const model=new T.Group(),overlay=new T.Group();scene.add(model,overlay);
const clips=[new T.Plane(new T.Vector3(0,-1,0),0)];
const group='uncc-abc';
const emptyOutline=()=>({points:[],bends:[],closed:false,guide:null});
let layers={bottom:emptyOutline(),top:emptyOutline()};
let active='bottom',referenceMesh,mode='edit',selected=null,drag=null,history=[],future=[],bounds,flight;
const origin=new T.Vector3();
const status=s=>$('status').textContent=s;
function checkpoint(){history.push(JSON.stringify({layers,bottom:low(),top:high(),origin:origin.toArray()}));if(history.length>80)history.shift();future=[];}
function snapshot(){return JSON.stringify({layers,bottom:low(),top:high(),origin:origin.toArray()});}
function restore(s){
 const d=JSON.parse(s);layers=d.layers;origin.fromArray(d.origin);
 $('bottom').value=d.bottom;$('top').value=d.top;selected=null;updateSlices();
}
const low=()=>Number($('bottom').value),high=()=>Number($('top').value);
const height=()=>active==='bottom'?low():high();
function dimensions(){
  const outline=layers[active];
  if(outline.points.length>=2){
    const positions=samples(outline);
    const box=new T.Box2().setFromPoints(positions.map(p=>new T.Vector2(...p)));
    return {x:box.min.x,z:box.min.y,w:Math.max(.05,box.max.x-box.min.x),d:Math.max(.05,box.max.y-box.min.y)};
  }
  return outline.guide||{x:origin.x-4,z:origin.z-4,w:8,d:8};
}
// Scaling a quadratic curve scales its on-curve midpoint by the same factor.
function resizeSide(axis,sign,amount){
  const layer=layers[active],size=dimensions(),key=axis===0?'w':'d',coord=axis===0?'x':'z';
  const old=size[key],next=Math.max(.05,old+amount);
  const fixed=size[coord]+(sign<0?old:0);
  for(const point of [...layer.points,...layer.bends.filter(Boolean)])point[axis]=fixed+(point[axis]-fixed)*next/old;
  size[key]=next;
  if(sign<0)size[coord]=fixed-next;
  layer.guide=size;
  redraw();
}
const axes=createPointAxes(scene,camera,renderer.domElement,(direction,amount)=>{
  if(direction.y){
    $(active).value=height()+direction.y*amount;
    updateSlices(active);
  }else{
    const axis=direction.x?0:1;
    resizeSide(axis,direction.x||direction.z,amount);
  }
},checkpoint);
for(const [id,axis,key] of [['width',0,'w'],['depth',1,'d']]){
  $(id).onchange=()=>{
    const next=$(id).valueAsNumber;
    if(!Number.isFinite(next)||next<.05){redraw();return;}
    checkpoint();resizeSide(axis,1,next-dimensions()[key]);
  };
}
function refreshAxes(){
  const size=dimensions();
  const center=new T.Vector3(size.x+size.w/2,height(),size.z+size.d/2);
  axes(center,!!referenceMesh&&controls.enableRotate&&mode!=='goto',size.w,size.d);
  for(const [id,value] of [['width',size.w],['depth',size.d]])if(document.activeElement!==$(id))$(id).value=value.toFixed(2);
}
const midpoint=(i,{points,bends}=layers[active])=>{const a=points[i],b=points[(i+1)%points.length];return bends[i]||[(a[0]+b[0])/2,(a[1]+b[1])/2]};
function samples(layer=layers[active]){const {points,closed}=layer;const out=[];for(let i=0;i<(closed?points.length:points.length-1);i++){const a=points[i],b=points[(i+1)%points.length],m=midpoint(i,layer),c=[2*m[0]-(a[0]+b[0])/2,2*m[1]-(a[1]+b[1])/2];for(let j=0;j<24;j++){const t=j/24;out.push([(1-t)**2*a[0]+2*t*(1-t)*c[0]+t*t*b[0],(1-t)**2*a[1]+2*t*(1-t)*c[1]+t*t*b[1]])}}if(points.length)out.push(closed?points[0]:points.at(-1));return out;}
function redraw(){
 [...overlay.children].forEach(remove);
 const {points,closed}=layers[active];
 for(const key of ['bottom','top']){
   const layer=layers[key], y=key==='bottom'?low():high();
   const path=samples(layer), color=key==='bottom'?0x42f1d2:0x79aaff;
   if(path.length>1){
     const geometry=new T.BufferGeometry().setFromPoints(path.map(([x,z])=>new T.Vector3(x,y,z)));
     const line=new T.Line(geometry,new T.LineBasicMaterial({color,depthTest:false}));
     line.renderOrder=15;overlay.add(line);
   }
   if(layer.closed && path.length>3){
     const geometry=surfaceGeometry(layer,y);
     overlay.add(new T.Mesh(geometry,new T.MeshBasicMaterial({color,transparent:true,opacity:.18,depthWrite:false,side:T.DoubleSide})));
   }
 }
 const v=p=>new T.Vector3(p[0],height(),p[1]);
 $('goto').classList.toggle('active',mode==='goto');
 $('size').textContent='Bottom: '+layers.bottom.points.length+' corners / Top: '+layers.top.points.length+' corners';
 refreshAxes();
 const radius=(camera.top-camera.bottom)/camera.zoom/innerHeight*7;
 function handle(p,kind,i){const mesh=new T.Mesh(new T.SphereGeometry(radius,12,8),new T.MeshBasicMaterial({color:selected?.kind===kind&&selected.i===i?0xffbd62:kind==='corner'?0xffffff:0x29dac3,depthTest:false}));mesh.position.copy(v(p));mesh.renderOrder=20;mesh.userData={kind,i};overlay.add(mesh);}
 points.forEach((p,i)=>handle(p,'corner',i));for(let i=0;i<(closed?points.length:points.length-1);i++)handle(midpoint(i),'edge',i);
 $('undo').disabled=!history.length;$('redo').disabled=!future.length;$('delete').disabled=selected?.kind!=='corner';$('insert').disabled=selected?.kind!=='edge';$('straight').disabled=selected?.kind!=='edge';$('close').disabled=closed||points.length<3;
 $('draw').classList.toggle('active',mode==='draw');$('edit').classList.toggle('active',mode==='edit');
}
function surfaceGeometry(layer,y){
 const shape=new T.Shape(samples(layer).map(([x,z])=>new T.Vector2(x,-z)));
 return new T.ShapeGeometry(shape).rotateX(-Math.PI/2).translate(0,y,0);
}
function remove(obj){
  obj.traverse(o=>{
    o.geometry?.dispose();
    if(o.material?.map){o.material.map.image.close?.();o.material.map.dispose();}
    o.material?.dispose();
  });
  obj.removeFromParent();
}

function topView(){renderer.localClippingEnabled=true;controls.enableRotate=false;camera.up.set(0,0,-1);camera.position.copy(controls.target).add(new T.Vector3(0,500,0));controls.update();redraw();}
function fit(){const c=bounds.getCenter(new T.Vector3()),s=bounds.getSize(new T.Vector3());controls.target.copy(c);const span=Math.max(s.z*1.35,s.x*1.6/(innerWidth/innerHeight),20);camera.top=span/2;camera.bottom=-span/2;camera.left=-span/2*innerWidth/innerHeight;camera.right=-camera.left;camera.zoom=1;camera.updateProjectionMatrix();topView();}
function selectIn3D(){
  renderer.localClippingEnabled=false;
  mode='edit';
  controls.enableRotate=true;
  camera.up.set(0,1,0);
  camera.position.copy(controls.target).add(new T.Vector3(.78,1.05,1).normalize().multiplyScalar(500));
  controls.update();
  refreshAxes();
  redraw();
}
function traceView(){
  topView();
}
function frameSource(index) {
  if(!referenceMesh)return;
  const source = index === 'all' ? referenceMesh : referenceMesh.children[Number(index)];
  bounds = new T.Box3().setFromObject(source);
  bounds.getCenter(origin);
  updateSlices();
  fit();
  selectIn3D();
}
async function openCampus() {
  status('Loading the three registered Matterport scans...');
  try{
    referenceMesh=await loadTexturedFloor(clips);
    model.add(referenceMesh);
  }catch(error){
    console.warn('Textured MatterPak unavailable',error);
    referenceMesh=await loadFloorReference(model,clips);
    $('meshStyle').options[0].textContent='Scan overview';
  }
  const overview=referenceMesh;
  const materials=new Map(),wireMaterials=new Map();
  // Reuse UVs and photo maps (or vertex colors) when drawing the triangle edges.
  overview.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const original=mesh.material;
    materials.set(mesh,original);
    if(!wireMaterials.has(original)){
      const wire=original.clone();
      wire.wireframe=true;
      wireMaterials.set(original,wire);
    }
  });
  let pendingRaw,raw,shown='texture';
  $('meshStyle').onchange=async()=>{
    const requested=$('meshStyle').value;
    pendingRaw?.abort();
    pendingRaw=null;
    if(requested==='raw'){
      const request=new AbortController();
      pendingRaw=request;
      status('Loading original MatterPak triangles...');
      try{
        const loaded=await loadRawFloor(clips,request.signal,(done,total)=>{
          if(!request.signal.aborted)status('Loading raw mesh '+Math.round(done*100/total)+'%');
        });
        if(request.signal.aborted){releaseRaw(loaded);return;}
        raw=loaded;
        model.add(raw);
        overview.visible=false;
        referenceMesh=raw;
        shown='raw';
        status('Raw mesh ready. Showing the original MatterPak triangles.');
      }catch(error){
        if(!request.signal.aborted){$('meshStyle').value=shown;status(error.message);}
      }finally{
        if(pendingRaw===request)pendingRaw=null;
      }
      return;
    }
    if(raw){releaseRaw(raw);raw=null;}
    overview.visible=true;
    referenceMesh=overview;
    for(const [mesh,original] of materials){
      mesh.material=requested==='wire'?wireMaterials.get(original):original;
    }
    shown=requested;
    status(requested==='wire'?'Wireframe uses the scan colors.':'Scan surface ready.');
  };
  const full = new T.Box3().setFromObject(referenceMesh);
  for (const id of ['bottomRange','topRange']) {
    $(id).min = Math.floor(full.min.y - 1);
    $(id).max = Math.ceil(full.max.y + 1);
  }
  $('bottom').value = Math.max(full.min.y,Math.min(full.max.y-3,0));
  $('top').value = low()+3;
  updateSlices();
  frameSource('all');
  status('Combined mesh ready. Choose Go to and click a spot. Scroll or pinch to zoom.');
}
function updateSlices(changed){
 let b=low(),t=high();if(!Number.isFinite(b)||!Number.isFinite(t))return;
 if(t<=b){if(changed==='bottom')b=t-.05;else t=b+.05;}
 $('bottom').value=b.toFixed(2);$('top').value=t.toFixed(2);$('bottomRange').value=b;$('topRange').value=t;clips[0].constant=height()+.35;redraw();
}
for(const id of ['bottom','top']){ $(id).onchange=()=>updateSlices(id);$(id+'Range').oninput=()=>{$(id).value=$(id+'Range').value;updateSlices(id)}}
const ray=new T.Raycaster(),mouse=new T.Vector2();
function locate(e){const r=renderer.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(mouse,camera);const p=new T.Vector3();if(!ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-height()),p))return null;return [p.x,p.z];}
renderer.domElement.addEventListener('pointerdown',e=>{
 if(e.button!==0)return;
 if(mode==='goto'){
   e.preventDefault();e.stopImmediatePropagation();locate(e);
   const hit=ray.intersectObject(referenceMesh,true).find(h=>!renderer.localClippingEnabled||h.point.y<=clips[0].constant);
   if(!hit){status('Click a visible mesh surface.');return;}
   origin.copy(hit.point);
   if(layers[active].points.length<2){
     const size=dimensions();layers[active].guide={x:origin.x-size.w/2,z:origin.z-size.d/2,w:size.w,d:size.d};
   }
   const target=hit.point.clone(),start=controls.target.clone(),zoom=camera.zoom;
   const endZoom=Math.max(zoom,(camera.top-camera.bottom)/18);
   flight={target,start,zoom,endZoom,time:performance.now()};
   mode='edit';$('goto').classList.remove('active');status('Camera focused on the selected point.');redraw();return;
 }
 if(controls.enableRotate)return;
 const {points,bends,closed}=layers[active];const p=locate(e);if(!p)return;
 const hit=ray.intersectObjects(overlay.children).find(h=>h.object.userData.kind);
 if(hit){selected=hit.object.userData;if(mode==='draw'&&selected.kind==='corner'&&selected.i===0&&points.length>=3){checkpoint();layers[active].closed=true;mode='edit';redraw();status('Outline closed. Drag teal points to curve edges.');return}
 checkpoint();drag={...selected,start:p,original:JSON.parse(snapshot())};controls.enabled=false;renderer.domElement.setPointerCapture(e.pointerId);redraw();return}
 if(mode==='draw'&&!closed){
   checkpoint();points.push(p);bends.push(null);redraw();status(points.length+' corners. Click the first corner or Close outline to finish.');}
},true);
renderer.domElement.addEventListener('pointermove',e=>{if(!drag)return;const p=locate(e);if(!p)return;const {points,bends}=layers[active];const i=drag.i;if(drag.kind==='corner'){points[i]=p;bends[i]=null;bends[(i-1+points.length)%points.length]=null;}else bends[i]=p;redraw();});
function finish(){drag=null;controls.enabled=true}renderer.domElement.addEventListener('pointerup',finish);renderer.domElement.addEventListener('pointercancel',finish);
$('topview').onclick=traceView;$('perspective').onclick=selectIn3D;
$('draw').onclick=()=>{if(layers[active].closed){status('Use Edit edges or Clear outline to redraw this surface.');return}mode='draw';traceView();redraw();};
$('edit').onclick=()=>{mode='edit';topView();redraw();};
$('close').onclick=()=>{if(layers[active].points.length<3)return;checkpoint();layers[active].closed=true;mode='edit';redraw();};
$('undo').onclick=()=>{if(history.length){future.push(snapshot());restore(history.pop())}};
$('redo').onclick=()=>{if(future.length){history.push(snapshot());restore(future.pop())}};
$('new').onclick=()=>{checkpoint();layers[active]=emptyOutline();mode='draw';selected=null;traceView();redraw();};
$('straight').onclick=()=>{if(selected?.kind!=='edge')return;checkpoint();layers[active].bends[selected.i]=null;redraw();};
$('insert').onclick=()=>{if(selected?.kind!=='edge')return;checkpoint();const {points,bends}=layers[active];const i=selected.i,p=midpoint(i);points.splice(i+1,0,[...p]);bends.splice(i+1,0,null);bends[i]=null;selected={kind:'corner',i:i+1};redraw();};
$('delete').onclick=()=>{if(selected?.kind!=='corner')return;checkpoint();const {points,bends}=layers[active];const i=selected.i;points.splice(i,1);bends.splice(i,1);bends[(i-1+points.length)%points.length]=null;if(points.length<3)layers[active].closed=false;selected=null;redraw();};
$('restore').onclick=()=>$('panel').classList.toggle('collapsed');
const key='navme-floor-studio-combined-v1';let saved=[];
try{saved=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
function list(){ $('saved').replaceChildren(new Option('Choose a saved floor',''));saved.forEach((s,i)=>$('saved').add(new Option(s.name+' ? '+s.building,String(i))));}
const documentData=()=>({version:2,units:'meters',axis:'Y-up',building:group,name:$('name').value.trim()||'Floor',bottom:low(),top:high(),layers});
function validLayer(d){
 const pair=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
 return d&&Array.isArray(d.points)&&d.points.length<=10000&&d.points.every(pair)&&
   Array.isArray(d.bends)&&d.bends.length===d.points.length&&d.bends.every(p=>p===null||pair(p))&&
   typeof d.closed==='boolean'&&(!d.closed||d.points.length>=3);
}
function ready(){
 if(layers.bottom.points.length||layers.top.points.length)return true;
 status('Draw an outline first.');return false;
}
function download(name,data,type){const u=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);}
$('save').onclick=()=>{if(!ready())return;const d=structuredClone(documentData());const i=saved.findIndex(s=>s.name===d.name&&s.building===group);if(i>=0)saved[i]=d;else saved.push(d);try{localStorage.setItem(key,JSON.stringify(saved));list();status('Saved in this browser. Export JSON to keep a portable copy.')}catch{status('Browser storage is unavailable. Use Export JSON.')}};
$('export').onclick=()=>{if(ready())download('navme-floor.json',JSON.stringify(documentData(),null,2),'application/json')};
async function apply(d){
 if(!d||d.axis!=='Y-up'||d.building!==group||typeof d.name!=='string'||!Number.isFinite(d.bottom)||!Number.isFinite(d.top)||d.top<=d.bottom)throw Error('Invalid combined floor file.');
 const outlines=d.version===1?{bottom:d,top:d}:d.version===2?d.layers:null;
 if(!validLayer(outlines?.bottom)||!validLayer(outlines?.top))throw Error('Invalid floor outlines.');
 checkpoint();
 for(const key of ['bottom','top']){
   const {points,bends,closed}=outlines[key];const guide=outlines[key].guide;
   layers[key]=structuredClone({points,bends,closed,guide:guide&&['x','z','w','d'].every(k=>Number.isFinite(guide[k]))&&guide.w>0&&guide.d>0?guide:null});
 }
 selected=null;active=layers.bottom.points.length?'bottom':'top';$('sheet').value=active;
 $('name').value=d.name;$('bottom').value=d.bottom;$('top').value=d.top;updateSlices();
 bounds=new T.Box3();for(const layer of Object.values(layers))for(const [x,z] of samples(layer))bounds.expandByPoint(new T.Vector3(x,height(),z));
 if(!bounds.isEmpty()){bounds.getCenter(origin);fit();}
 status('Floor loaded.');
}
$('saved').onchange=()=>{if($('saved').value!=='')apply(saved[Number($('saved').value)]).catch(e=>status(e.message))};
$('import').onclick=()=>$('file').click();$('file').onchange=async()=>{try{await apply(JSON.parse(await $('file').files[0].text()))}catch(e){status(e.message)}$('file').value=''};
$('obj').onclick=()=>{
 let out='# NavMe floor surfaces, meters, Y-up\n',offset=1;
 for(const key of ['bottom','top']){
   if(!layers[key].closed)continue;
   const g=surfaceGeometry(layers[key],key==='bottom'?low():high());
   const pos=g.attributes.position,idx=g.index.array;
   out+='o '+key+'\n';
   for(let i=0;i<pos.count;i++)out+='v '+pos.getX(i)+' '+pos.getY(i)+' '+pos.getZ(i)+'\n';
   for(let i=0;i<idx.length;i+=3)out+='f '+(idx[i]+offset)+' '+(idx[i+1]+offset)+' '+(idx[i+2]+offset)+'\n';
   offset+=pos.count;g.dispose();
 }
 if(offset===1){status('Close at least one outline before exporting OBJ.');return;}
 download('floor-surfaces.obj',out,'text/plain');
};
$('sheet').onchange=()=>{active=$('sheet').value;selected=null;mode='edit';updateSlices();status('Editing the '+active+' outline.');};
$('goto').onclick=()=>{mode=mode==='goto'?'edit':'goto';$('goto').classList.toggle('active',mode==='goto');redraw();status(mode==='goto'?'Click the map surface to focus the camera there.':'Go to canceled.');};
function zoomBy(factor){camera.zoom=T.MathUtils.clamp(camera.zoom*factor,.05,400);camera.updateProjectionMatrix();redraw();}
$('plus').onclick=()=>zoomBy(1.5);$('minus').onclick=()=>zoomBy(1/1.5);
controls.minZoom=.05;controls.maxZoom=400;
controls.addEventListener('start',()=>{flight=null;});
$('building').onchange=()=>frameSource($('building').value);
function resize(){renderer.setSize(innerWidth,innerHeight);camera.left=-camera.top*innerWidth/innerHeight;camera.right=-camera.left;camera.updateProjectionMatrix();redraw();}
window.addEventListener('resize',resize);controls.addEventListener('change',()=>{redraw()});renderer.setAnimationLoop(()=>{
 if(flight){
   const t=Math.min(1,(performance.now()-flight.time)/450),u=t*t*(3-2*t);
   const target=flight.start.clone().lerp(flight.target,u);
   camera.position.add(target.clone().sub(controls.target));controls.target.copy(target);
   camera.zoom=T.MathUtils.lerp(flight.zoom,Math.min(400,flight.endZoom),u);
   camera.updateProjectionMatrix();controls.update();if(t===1)flight=null;
 }
 renderer.render(scene,camera);
});resize();
const setupTools = [...$('panel').querySelectorAll('button, select, input')];
setupTools.forEach(tool=>tool.disabled=true);
try {
  list();
  await openCampus();
  setupTools.forEach(tool=>tool.disabled=false);
  redraw();
} catch (error) { status(error.message); }
