import * as T from '../../wayfinding/navme-campus/vendor/three.module.min.js';
import {OrbitControls} from '../../wayfinding/navme-campus/vendor/OrbitControls.js';

import {outlines} from './plates.mjs';
const vec=(x,y,z)=>new T.Vector3(x,y,z);
const pi=Math.PI;
const color=s=>new T.Color(s);
function shade(geometry){
  const normals=geometry.getAttribute('normal'),rgb=[];
  for(let i=0;i<normals.count;i++){
    const x=normals.getX(i),y=normals.getY(i),z=normals.getZ(i);
    const k=y>.6?1:.58-.16*x+.07*z;
    rgb.push(k,k,k+(y>.6?0:.13));
  }
  geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  return geometry;
}
function build(data,id){
  const group=new T.Group(),plates=data.plates||[outlines[id]];
  const extent=new T.Box3();
  for(const poly of plates)for(const [x,z] of poly)extent.expandByPoint(vec(x,0,z));
  const w=1536,canvas=document.createElement('canvas');canvas.width=canvas.height=w;
  const pen=canvas.getContext('2d'),scale=w/128;
  pen.scale(scale,scale);pen.translate(64,64);
  pen.fillStyle='#fff';pen.fillRect(-64,-64,128,128);
  pen.strokeStyle='#e4e8f7';pen.lineWidth=.065;
  pen.beginPath();
  for(let k=-64;k<65;k+=3){pen.moveTo(-64,k);pen.lineTo(64,k);pen.moveTo(k,-64);pen.lineTo(k,64)}
  pen.stroke();
  const boxes=[],rounds=[];
  function box(x,z,width,depth,h,tint,angle=0,y=0){boxes.push([x,z,width,depth,h,tint,angle,y])}
  function disk(x,z,r,h,tint,y=0){rounds.push([x,z,r,r,h,tint,0,y])}
  function table(x,z,a=0){
    disk(x,z,.68,.14,'#ebeefe',.79);disk(x,z,.19,.79,'#c2c8f0');
    for(let i=0;i<4;i++){
      const t=a+pi*i/2,u=x+Math.sin(t),v=z+Math.cos(t);
      box(u,v,.59,.57,.54,'#d8def9',-t);box(u+.24*Math.sin(t),v+.24*Math.cos(t),.59,.11,.96,'#bfc9ef',-t);
    }
  }
  function plant(x,z){
    disk(x,z,.45,.65,'#b2bedb');
    for(const [u,v,h] of [[.22,.12,1.43],[-.2,0,1.68],[.06,-.19,1.97]])disk(x+u,z+v,.32,h-.56,'#a5ccc9',.56);
  }
  function lines(coords,height,width,body,cap){
    pen.beginPath();
    for(let j=0;j<coords.length;j+=4){
      const x=coords[j],z=coords[j+1],u=coords[j+2],v=coords[j+3],len=Math.hypot(u-x,v-z);
      const cx=(x+u)/2,cz=(z+v)/2,a=Math.atan2(v-z,u-x);
      box(cx,cz,len+.025,width,height,body,a);
      if(cap)box(cx,cz,len+.03,width+.04,.09,cap,a,height);
      pen.moveTo(x,z);pen.lineTo(u,v);
    }
    pen.lineWidth=width+.32;pen.strokeStyle='#7883c439';
    pen.shadowColor='#4759a956';pen.shadowBlur=6;pen.shadowOffsetX=3;pen.shadowOffsetY=5;pen.stroke();
    pen.shadowColor='transparent';
  }
  lines(data.walls,2.18,.2,'#e3e7ff','#919ddd');
  lines(data.detail,.7,.12,'#c6cdef');
  lines(data.fixtures,.78,.12,'#bfc9ea');
  const ring=(x,z,r,n)=>{
    for(let i=0;i<n;i++){
      const a=i*pi*2/n;
      box(x+r*Math.cos(a),z+r*Math.sin(a),.76,.76,2.35,'#cbd2f5',a);
      box(x+r*Math.cos(a),z+r*Math.sin(a),.92,.92,.12,'#919cdc',a,2.35);
    }
  };
  if(id==='L1'||id==='L2'){
    ring(2.4,10.6,9.1,12);
    for(let i=0;i<14;i++)box(5.2,17-i*.34,2.25,.34,.12*(i+1),'#c4cdef');
    for(const [x,z] of [[-5.4,5.9],[9,6.1],[-1.7,18.3],[11.8,15.9],[-9.6,-21],[11,-19.5],[18,-14.6]])plant(x,z);
  }
  if(id==='L1'){
    for(let x=-7;x<=7;x+=3.4)for(let z=-26;z<=-10;z+=3.7)table(x,z);
    for(let x=17;x<=26;x+=3.15)for(let z=-15;z<=-5;z+=3.5)table(x,z,.7);
    for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++)box(-31+3*i-4.8*j,19+3*i+4.8*j,5.6,1.2,1.32,'#d3dbf9',-pi/4);
    for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++)box(39+i*.74+j*.96,23+i*.74-j*.96,.86,.76,.85,'#c0c7ed',pi/4);
    for(const [x,z] of [[-12,25],[-10,28],[-14.5,27]])table(x,z,.6);
    for(const [x,z] of [[-10,21],[8,25],[-20,16],[-28,1],[29,7],[33,13]])plant(x,z);
  }
  if(id==='L2'||id==='L3'){
    const cx=id==='L2'?2:-1,cz=id==='L2'?-12:-31;
    for(let i=-3;i<=3;i++)for(let j=0;j<4;j++){
      if(id==='L2'&&Math.abs(i)===2)continue;
      if(id==='L3')box(cx+i*3,cz+j*3.5,2.2,1.2,.86,'#d1d8ff');
      else table(cx+i*3.7,cz-j*3.8);
    }
  }
  if(id==='M')for(let i=0;i<6;i++)box(13.8+i*1.5,-8.4-i*1.5,1.75,.72,1.15,'#adb8ed',pi/4);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const shape=poly=>new T.Shape(poly.map(([x,z])=>new T.Vector2(x,-z)));
  for(const [i,poly] of plates.entries()){
    const s=shape(poly);
    if(id==='L2')s.holes.push(new T.Path().absarc(2.5,-10.6,8.4,0,pi*2,true));
    const slab=new T.ExtrudeGeometry(s,{depth:.84,bevelEnabled:false,curveSegments:40}).rotateX(-pi/2);
    const base=new T.Mesh(shade(slab),new T.MeshBasicMaterial({color:'#b5beee',vertexColors:true}));
    base.position.y=-.89-i*.01;group.add(base);
    const face=new T.ShapeGeometry(s,40).rotateX(-pi/2),pos=face.attributes.position,uv=face.attributes.uv;
    for(let j=0;j<pos.count;j++)uv.setXY(j,pos.getX(j)/128+.5,.5-pos.getZ(j)/128);
    const top=new T.Mesh(face,new T.MeshBasicMaterial({map,side:T.DoubleSide}));
    top.position.y=-i*.005;group.add(top);
  }
  // One draw call per batch, including thousands of wall segments.
  function batch(geo,items){
    if(!items.length)return;
    const mesh=new T.InstancedMesh(shade(geo),new T.MeshBasicMaterial({vertexColors:true}),items.length);
    const obj=new T.Object3D();
    items.forEach(([x,z,w,d,h,tint,a,y],i)=>{
      obj.position.set(x,y+h/2,z);obj.scale.set(w,h,d);obj.rotation.y=-a;obj.updateMatrix();
      mesh.setMatrixAt(i,obj.matrix);mesh.setColorAt(i,color(tint));
    });
    group.add(mesh);
  }
  batch(new T.BoxGeometry(),boxes);batch(new T.CylinderGeometry(1,1,1,16),rounds);
  return {group,extent,plates,map};
}
export function viewer(canvas,onDraw){
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-50,50,50,-50,.01,800);
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  const controls=new OrbitControls(cam,canvas);
  controls.mouseButtons.LEFT=T.MOUSE.PAN;controls.mouseButtons.RIGHT=T.MOUSE.ROTATE;
  controls.touches.ONE=T.TOUCH.PAN;controls.touches.TWO=T.TOUCH.DOLLY_ROTATE;
  controls.maxPolarAngle=1.22;controls.screenSpacePanning=false;
  controls.zoomToCursor=true;controls.minZoom=.48;controls.maxZoom=7;
  let model,width=1,height=1,ticket=0,flat=false,raf=0;
  const project=(x,z,y=.12)=>{
    const p=vec(x,y,z).project(cam);
    return [(1+p.x)*width/2,(1-p.y)*height/2];
  };
  function draw(){
    if(!model||raf)return;
    raf=requestAnimationFrame(()=>{
      raf=0;renderer.render(scene,cam);
      onDraw(project,width,height,cam.zoom,model);
    });
  }
  function fit(){
    if(!model)return;
    const center=model.extent.getCenter(vec()),mobile=width<670;
    controls.target.copy(center);
    const a=mobile?.15:.38;
    cam.position.copy(center).add(flat?vec(0,200,.01):vec(155*Math.sin(a),mobile?215:148,155*Math.cos(a)));
    cam.zoom=1;controls.update();cam.updateMatrixWorld();
    const coords=model.plates.flat().map(([x,z])=>project(x,z));
    const bounds=axis=>{const values=coords.map(p=>p[axis]);return [Math.min(...values),Math.max(...values)]};
    const [l,r]=bounds(0),[t,b]=bounds(1);
    const k=Math.min((width-(mobile?32:38))/(r-l),(height-(mobile?106:74))/(b-t));
    const size=100/height;
    const offset=vec((l+r-width)*.5*size,(height-t-b)*.5*size,0).applyQuaternion(cam.quaternion);
    cam.position.add(offset);controls.target.add(offset);
    cam.zoom=Math.max(.1,k);controls.minZoom=k*.45;controls.maxZoom=k*6;
    cam.updateProjectionMatrix();controls.update();draw();
  }
  function resize(){
    width=canvas.clientWidth;height=canvas.clientHeight;
    if(!width||!height)return;
    renderer.setSize(width,height,false);
    cam.left=-50*width/height;cam.right=-cam.left;cam.updateProjectionMatrix();
    fit();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  controls.addEventListener('change',draw);
  async function load(id){
    const current=++ticket;
    const res=await fetch(new URL('./'+id+'.json',import.meta.url));
    if(!res.ok)throw Error('Missing floor drawing');
    const data=await res.json();
    if(ticket!==current)return false;
    const next=build(data,id);
    if(model){
      scene.remove(model.group);
      model.group.children.forEach(m=>{m.geometry.dispose();m.material.dispose();m.dispose?.()});
      model.map.dispose();
    }
    model=next;scene.add(model.group);fit();return true;
  }
  function zoom(k){
    cam.zoom=T.MathUtils.clamp(cam.zoom*k,controls.minZoom,controls.maxZoom);
    cam.updateProjectionMatrix();draw();
  }
  function focus(p){
    const offset=vec(p.x,0,p.z).sub(controls.target);
    cam.position.add(offset);controls.target.add(offset);
    cam.zoom=controls.maxZoom*.36;controls.update();zoom(1);
  }
  return {load,fit,zoom,focus,draw,project,angle(){
    flat=!flat;controls.enableRotate=!flat;fit();return flat;
  }};
}
