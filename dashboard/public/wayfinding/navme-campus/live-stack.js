import * as T from './vendor/three.module.min.js';
import {drawPosition,drawWalkDestination,drawWalkMarker} from './navigation-heading.js?v=walkfast1';
import {loadFloor,insetVisibility,warmRegistration} from './floor-cloud.js?v=tiles1';
import {containsPoint} from './stack-layout.js';
import {campusFloor,floorIndex,projectTravel,splitRoute,stackHeight,visitAt} from './indoor-route.js?v=cutaway1';

const V=(...v)=>new T.Vector3(...v);
const read=async url=>{
  const response=await fetch(new URL(url,import.meta.url));
  if(!response.ok)throw Error('Missing local map layer '+url);
  return response.json();
};
const cache=new Map();
function drawings(key){
  if(!cache.has(key))cache.set(key,read('./interiors/'+key+'.json').catch(e=>{cache.delete(key);throw e}));
  return cache.get(key);
}
function material(rgb){
  return new T.MeshBasicMaterial({color:rgb,side:T.DoubleSide});
}
export function buildLevel(b,data,idx,slabs){
  // The roof footprint can cut through lower floors or extend past a wing.
  // Use the registered plate for both clipping walls and drawing the base.
  if(slabs?.length)b={...b,rings:slabs.map(s=>s.outline)};
  const group=new T.Group();
  const floor=new T.Group();group.add(floor);
  const top=material(0xfdfdff),side=material(0xadb9da);
  const edge=new T.LineBasicMaterial({color:0x9caed1});
  for(const ring of b.rings){
    const outline=ring.map(([x,z])=>new T.Vector2(x,-z));
    const shape=new T.Shape(outline);
    const geo=new T.ExtrudeGeometry(shape,{depth:1.15,bevelEnabled:false}).rotateX(-Math.PI/2);
    const mesh=new T.Mesh(geo,[top,side]);
    mesh.position.y=-1.19;
    floor.add(mesh,new T.LineLoop(new T.BufferGeometry().setFromPoints(ring.map(([x,z])=>V(x,0,z))),edge));
  }
  for(const slab of slabs||[]){
    if(!slab.pool)continue;
    const water=new T.Shape(slab.pool.map(([x,z])=>new T.Vector2(x,-z)));
    floor.add(new T.Mesh(new T.ShapeGeometry(water).rotateX(-Math.PI/2),material(0x95ddf4)));
    const lane=new T.LineBasicMaterial({color:0x4ca2c4});
    for(const ends of slab.poolLanes||[]){
      floor.add(new T.Line(new T.BufferGeometry().setFromPoints(ends.map(([x,z])=>V(x,.02,z))),lane));
    }
  }
  const obj=new T.Object3D();
  const wall=material(0xc1caec),cap=material(0x8d9dd2),detail=material(0xd2daf1);
  const cube=new T.BoxGeometry();
  const inside=(x,z)=>containsPoint(b,{x:b.center[0]+x,y:b.center[1]-z});
  function runs(lines,h,w,m,y){
    if(!lines.length)return;
    const mesh=new T.InstancedMesh(cube,m,lines.length/4);
    let count=0;
    for(let j=0;j<lines.length;j+=4){
      const a=lines[j],c=lines[j+1],u=lines[j+2],v=lines[j+3];
      const x=(a+u)/2,z=(c+v)/2;
      if(!inside(x,z))continue;
      obj.position.set(x,y+h/2,z);
      obj.scale.set(Math.hypot(u-a,v-c)+.035,h,w);obj.rotation.y=-Math.atan2(v-c,u-a);
      obj.updateMatrix();mesh.setMatrixAt(count++,obj.matrix);
    }
    mesh.count=count;group.add(mesh);
  }
  runs(data.walls,1.45,.32,wall,0);
  runs(data.walls,.12,.38,cap,1.45);
  runs(data.detail,.4,.22,detail,0);
  return {group,idx,rings:b.rings,source:data.source,highlight(on){
    top.color.setHex(on?0xffffff:0xf1f4ff);
    cap.color.setHex(on?0x7587c6:0xb0bddf);
    wall.color.setHex(on?0xc0ccf3:0xd6def3);
    side.color.setHex(on?0x92a3db:0xbfcbe6);
  }};
}
function release(group){
  const materials=new Set(),geometries=new Set();
  group.traverse(obj=>{
    if(obj.isInstancedMesh)obj.dispose();
    if(obj.geometry)geometries.add(obj.geometry);
    if(obj.material)for(const m of [obj.material].flat())materials.add(m);
  });
  const textures=new Set();
  for(const m of materials)for(const t of [m.map,m.aoMap])if(t)textures.add(t);
  for(const item of [...materials,...geometries,...textures])item.dispose();
  group.clear();
}

export function createLiveStack(host,renderer,campus=null){
  let street=false;
  let catalog=null,path=[],visits=[],current=null,selected=null,forced=null;
  let cursor=null,pose=null,rect=null,focus=null,disabled=false,dirty=true,paint=true;
  let layout,loadedKey,loadedData,pending,route,zoom=1,all=false;
  let panX=0,panY=0;
  const scene=campus?new T.Group():new T.Scene();
  const cam=campus?.cam||new T.OrthographicCamera(-1,1,1,-1,1,2400);
  if(campus){
    // Drawing coordinates are east, height, south. Campus coordinates are east, north, height.
    scene.rotation.x=Math.PI/2;scene.visible=false;campus.scene.add(scene);
  }else scene.background=new T.Color(0xf1f4fc);
  let lastCamera='',refit=true;
  const ui=document.createElement('div');
  ui.className='live-indoor';
  if(campus)ui.classList.add('in-campus');
  ui.innerHTML='<canvas aria-hidden="true"></canvas><div class="indoor-bar"><div><strong></strong><small></small></div><button class="campus-return">Campus map</button></div><div class="indoor-levels"></div><div class="indoor-zoom"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button></div>';
  ui.hidden=true;host.append(ui);
  const canvas=ui.querySelector('canvas'),ctx=canvas.getContext('2d');
  const bar=ui.querySelector('.indoor-bar'),levels=ui.querySelector('.indoor-levels'),zoomRow=ui.querySelector('.indoor-zoom');
  const expand=document.createElement('button');
  bar.insertBefore(expand,bar.lastElementChild);
  expand.onclick=()=>{all=!all;resetFocus()};
  const hide=()=>{
    if(campus&&activeFloor){
      clearTimeout(retire);retire=setTimeout(releaseFloor,1200);
      delete host.dataset.floor;delete host.dataset.layer;
      scene.visible=false;campus.open(null);
      // Step-only progress has no moving camera to reframe the outdoor map.
      if(!pose&&!current)campus.restore();
    }
    refit=true;
    ui.hidden=true;
    delete host.dataset.indoor;
  };
  const invalidate=()=>{dirty=true;paint=true};
  const warn=e=>console.warn('[Indoor map]',e.message);
  function resetFocus(){focus=null;zoom=1;panX=panY=0;invalidate()}
  function prepare(){
    if(!catalog)return;
    visits=splitRoute(catalog,path);
    const keys=new Set(visits.map(v=>v.key));
    if(campus&&!street){
      const next=new Set();
      for(const visit of visits){
        const b=catalog[visit.key];
        for(const p of visit.points){
          next.add(b.floors[floorIndex(b,p.z)]);
          if(next.size===2)break;
        }
        if(next.size===2)break;
      }
      next.forEach(warmRegistration);
    }else {
      for(const key of keys)drawings(key).catch(warn);
      if(campus&&keys.size)drawings('slabs').catch(warn);
    }
    update();
  }
  const ready=read('./interiors/catalog.json').then(json=>{
    // Project the continuous route between visitor floors without an extra mezzanine plate.
    const union=json['Student-Union'];
    union.floors=union.floors.filter(f=>f.id!=='M');
    if(campus)json.UREC.floors=json.UREC.floors.map(campusFloor);
    catalog=json;prepare();return catalog;
  });
  ready.catch(warn);
  function update(){
    if(!catalog)return;
    const hit=visitAt(visits,path,cursor);
    const choice=forced||(!disabled&&hit);
    const key=choice?.key;
    if(current!==choice){
      current=choice;all=false;resetFocus();hide();
    }
    if(!key)return;
    if(campus)loadedKey=key;
    else if(key!==loadedKey && key!==pending){
      pending=key;
      drawings(key).then(data=>{
        if(pending!==key)return;
        pending=null;
        if(current?.key!==key)return;
        release(scene);loadedData=data;loadedKey=key;layout=null;invalidate();
      }).catch(e=>{pending=null;disabled=true;forced=null;update();warn(e)});
    }
    const b=catalog[key];
    const next=floorIndex(b,cursor?.point.z??choice.points[0]?.z??b.floors.find(f=>f.name==='First floor'||f.name==='Floor 1')?.elevation??0);
    if(next!==selected){selected=next;resetFocus()}
    paint=true;
  }
  ui.querySelector('.campus-return').onclick=()=>{disabled=true;forced=null;update()};
  function magnify(k){
    zoom=Math.min(3,Math.max(.75,zoom*k));
    if(zoom<=1)panX=panY=0;
    invalidate();
  }
  zoomRow.firstChild.onclick=()=>magnify(1.2);
  zoomRow.lastChild.onclick=()=>magnify(1/1.2);
  ui.onwheel=e=>{e.preventDefault();magnify(e.deltaY<0?1.1:1/1.1)};
  const touches=new Map();
  const span=()=>{const [a,b]=touches.values();return Math.hypot(a.x-b.x,a.y-b.y)};
  ui.onpointerdown=e=>{
    if(e.target.closest('button'))return;
    ui.setPointerCapture(e.pointerId);touches.set(e.pointerId,e);
  };
  ui.onpointermove=e=>{
    if(!touches.has(e.pointerId))return;
    const before=touches.size===2?span():0,prev=touches.get(e.pointerId);
    touches.set(e.pointerId,e);
    if(before>1)magnify(span()/before);
    else if(touches.size===1&&zoom>1){
      const limit=(n,size)=>Math.min(size*.6,Math.max(-size*.6,n));
      panX=limit(panX+e.x-prev.x,host.clientWidth);
      panY=limit(panY+e.y-prev.y,host.clientHeight);
      invalidate();
    }
  };
  ui.onpointercancel=ui.onpointerup=e=>touches.delete(e.pointerId);
  // The standalone reader still explodes levels. In wayfinding a single
  // registered floor replaces only its shell in the existing Esri scene.
  let activeFloor,request,retire;
  function releaseFloor(){
    request?.abort();request=null;activeFloor=null;release(scene);
  }
  function fitCampus(b,r,w,h){
    const level=b.floors[selected],mini=host.classList.contains('preview-inset');
    const base=campus.ground+1.6;
    clearTimeout(retire);
    scene.position.set(b.center[0],b.center[1],base);
    if(activeFloor!==level || scene.userData.street!==street){
      // A style change replaces just the registered floor. Retain the camera,
      // scan cursor and any pan/zoom the visitor applied to this level.
      if(activeFloor!==level)refit=true;
      releaseFloor();activeFloor=level;scene.userData.street=street;
      request=new AbortController();
      const {signal}=request;
      const group=new T.Group();scene.add(group);
      group.userData.layer='loading';
      if(!street&&!level.dir){
        // Mask the satellite roof under incomplete scan-only levels. Use
        // the measured perimeter without inventing rooms in the gaps.
        const surface=material(0x707980);
        for(const ring of level.rings||b.rings){
          const shape=new T.Shape(ring.map(([x,z])=>new T.Vector2(x,-z)));
          const slab=new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2),surface);
          slab.position.y=-.48;group.add(slab);
        }
      }
      const changed=layer=>{
        if(signal.aborted)return;
        group.userData.layer=layer;
        invalidate();
      };
      const plan=async()=>{
        const [data,slabs]=await Promise.all([drawings(current.key).catch(warn),drawings('slabs').catch(warn)]);
        if(signal.aborted)return;
        const drawing=data?.[level.id]||{source:'outline',walls:[],detail:[]};
        const model=buildLevel(b,drawing,selected,slabs?.[level.id]);
        group.add(model.group);
        group.userData.rings=model.rings;
        changed(model.source==='plan'?'plan':'outline');
      };
      if(street)plan().catch(warn);
      else loadFloor(level,group,renderer,signal,changed).catch(error=>{
        if(signal.aborted)return;
        warn(error);
        if(group.userData.layer!=='loading')return;
        plan().catch(warn);
      });
    }
    const group=scene.children[0];
    if(refit){
      const scale=Math.min(devicePixelRatio||1,2);
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
      ctx.setTransform(scale,0,0,scale,0,0);
      if(!street||group.userData.layer!=='loading'){
        const bounds=(group.userData.rings||level.rings||b.rings).flat().map(([x,z])=>V(b.center[0]+x,b.center[1]-z,base));
        if(!pose)campus.fit(bounds,r,{tight:true,heading:0,tilt:.0001,padding:mini?12:Math.min(36,r.width*.07)});
        group.userData.view=null;refit=false;
      }
    }
    layout={project(p){
      const q=V(p.x,p.y,base+.3).project(cam);
      return [(1+q.x)*w/2,(1-q.y)*h/2];
    }};
    const layer=group.userData.layer;
    const fixedInset=mini&&!pose;
    if(layer==='cloud'&&group.userData.view!==fixedInset){
      group.userData.view=fixedInset;
      insetVisibility(group,cam,renderer,fixedInset,invalidate);
    }
    scene.visible=layer!=='loading';
    campus.open(scene.visible?b.name:null);
    host.dataset.floor=level.id;host.dataset.layer=layer;
    host.dataset.indoor=current.key;ui.hidden=false;
    dirty=false;paint=true;
  }
  function fit(b,r,w,h){
    const narrow=r.width<540;
    const area={x:r.left+5,y:r.top+(narrow?45:60),w:r.width-10,h:r.height-(narrow?53:76)};
    const scale=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    bar.style.cssText='top:'+r.top+'px;left:'+(r.left+7)+'px;width:'+(r.width-14)+'px';
    zoomRow.style.right=(w-r.left-r.width+6)+'px';
    zoomRow.style.top=(area.y+area.h*.45)+'px';
    if(!layout){
      const layers=b.floors.map((f,i)=>buildLevel(f.rings?{...b,rings:f.rings}:b,loadedData[f.id],i));
      layers.forEach(l=>scene.add(l.group));
      layout={layers};
    }
    const {layers}=layout;
    const key=current.key;
    const idx=focus??selected;
    const bounds=new T.Box3();
    for(const ring of b.rings)for(const [x,z] of ring)bounds.expandByPoint(V(x,0,z));
    const width=bounds.max.x-bounds.min.x,depth=bounds.max.z-bounds.min.z;
    // Use the traversed floors and their nearest neighbors in the compact
    // view. Never omit an intermediate level on a multistory flight.
    let first=0,last=layers.length-1;
    if(current.points.length&&layers.length>3){
      const visited=current.points.map(p=>floorIndex(b,p.z));
      const low=Math.min(...visited),high=Math.max(...visited);
      first=Math.max(0,Math.min(low,layers.length-3,Math.max(idx-1,high-2)));
      last=Math.max(high,first+2);
    }
    expand.hidden=first===0&&last===layers.length-1;
    expand.textContent=all?'Route levels':'All levels';
    if(all){first=0;last=layers.length-1}
    const pitch=focus!==null||layers.length===1?.81:(narrow?.42:.38);
    const gap=(width*.37+depth*.83)*Math.tan(pitch)*.76+3;
    const mid=bounds.getCenter(V());
    mid.y=(focus??(first+last)/2)*gap;
    if(zoom>1&&current.points.length){
      const anchor=cursor?.point||current.points[Math.floor(current.points.length/2)];
      mid.x=anchor.x-b.center[0];mid.z=b.center[1]-anchor.y;
      mid.y=idx*gap;
    }
    cam.position.copy(mid).add(V(.52,Math.tan(pitch)*1.127,1).multiplyScalar(650));
    cam.lookAt(mid);cam.updateMatrixWorld();
    const screen=new T.Box3();
    for(const l of layers){
      l.group.visible=focus===null?(l.idx>=first&&l.idx<=last):focus===l.idx;
      l.group.position.y=l.idx*gap;l.highlight(l.idx===idx);
      if(!l.group.visible)continue;
      for(const ring of b.floors[l.idx].rings||b.rings)for(const [x,z] of ring)screen.expandByPoint(V(x,l.idx*gap,z).applyMatrix4(cam.matrixWorldInverse));
    }
    const size=screen.getSize(V()),center=screen.getCenter(V());
    const factor=zoom*Math.min(Math.max(40,area.w-(narrow?66:149))/size.x,Math.max(30,area.h-25)/Math.max(1,size.y));
    const cx=area.x+area.w*.5+(narrow?3:24)+panX,cy=area.y+area.h*.5+panY;
    const offset=zoom>1?V(0,0,0):center;
    cam.left=offset.x-cx/factor;cam.right=cam.left+w/factor;
    cam.top=offset.y+cy/factor;cam.bottom=cam.top-h/factor;
    cam.updateProjectionMatrix();
    const project=(x,y,z)=>{
      const p=V(x,y,z).project(cam);
      return [(1+p.x)*w/2,(1-p.y)*h/2];
    };
    layout.project=p=>project(p.x-b.center[0],gap*stackHeight(b,p.z)+.2,b.center[1]-p.y);
    bar.querySelector('strong').textContent=key==='Student-Union'?'Student Union':key==='UREC'?'UREC':b.title;
    bar.querySelector('small').textContent=b.floors[idx].name+' · '+(layers[idx].source==='plan'?'Floor plan':'Scan outline');
    levels.replaceChildren();
    layers.forEach(l=>{
      if(!l.group.visible)return;
      const button=document.createElement('button'),floor=b.floors[l.idx];
      button.className=l.idx===idx?'active':'';
      button.textContent=focus!==null?'All floors':narrow?(floor.id==='M'?'M':floor.name==='Lower level'?'LL':floor.id.slice(1)):floor.name;
      button.title=focus!==null?'All floors':floor.name;
      button.setAttribute('aria-label',button.title);
      button.setAttribute('aria-pressed',l.idx===idx);
      const y=project((bounds.max.x+bounds.min.x)/2,l.idx*gap,(bounds.max.z+bounds.min.z)/2)[1];
      const fixed=zoom>1||size.y*factor/(last-first+1)<40;
      const top=fixed?area.y+area.h/2+(focus===null?((last+first)/2-l.idx)*34:0):y;
      button.style.cssText='top:'+top+'px;left:'+(r.left+6)+'px';
      button.onclick=()=>{const show=focus===null;resetFocus();if(show)focus=l.idx};
      levels.append(button);
    });
    host.dataset.indoor=key;ui.hidden=false;
    renderer.render(scene,cam);
    dirty=false;paint=true;
  }
  function drawPath(b,w,h,routeEnd,viewport){
    ctx.clearRect(0,0,w,h);
    const path=current.points;
    if(!path.length)return;
    const visible=p=>campus?floorIndex(b,p.z)===selected:focus===null||floorIndex(b,p.z)===focus;
    ctx.lineJoin='round';ctx.lineCap='round';
    const dots=path.map(layout.project);
    ctx.beginPath();
    for(let i=1;i<dots.length;i++){
      if(!visible(path[i-1])||!visible(path[i]))continue;
      ctx.moveTo(...dots[i-1]);ctx.lineTo(...dots[i]);
    }
    const compact=host.classList.contains('preview-inset');
    const line=compact?2.8:w<540?4:5;
    ctx.strokeStyle='white';ctx.lineWidth=line+3;ctx.stroke();
    ctx.strokeStyle='#00734e';ctx.lineWidth=line;ctx.stroke();
    function dot(p,r,fill){
      if(!visible(p))return;
      if(compact)r*=.7;
      const [x,y]=layout.project(p);
      ctx.beginPath();ctx.arc(x,y,r+4,0,2*Math.PI);ctx.fillStyle=fill+'36';ctx.fill();
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=fill;ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=2.2;ctx.stroke();
    }
    function doorway(p,label){
      if(!visible(p))return;
      dot(p,6,'#005035');
      if(compact)return;
      const [x,y]=layout.project(p);
      ctx.font='600 12px system-ui';ctx.textAlign='center';
      ctx.strokeStyle='white';ctx.lineWidth=4;
      ctx.strokeText(label,x,y-13);
      ctx.fillStyle='#003c28';ctx.fillText(label,x,y-13);
    }
    if(campus&&route.scanPath){
      ctx.fillStyle='#fff';ctx.beginPath();
      for(let i=1;i<path.length-1;i++){
        if(!Number.isInteger(path[i].at)||!visible(path[i]))continue;
        const [x,y]=dots[i],r=compact?1:1.7;
        ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,2*Math.PI);
      }
      ctx.fill();
      for(let i=1;i<path.length;i++){
        if(visible(path[i-1])!==visible(path[i]))dot(visible(path[i])?path[i]:path[i-1],5,'#005035');
      }
    }
    if(current.start!==0)doorway(path[0],'Enter');
    else if(!route.walkthrough)dot(path[0],6,'#005035');
    if(current.end!==routeEnd)doorway(path.at(-1),'Exit');
    else if(!route.walkthrough)dot(path.at(-1),7,'#fb4566');
    else if(visible(path.at(-1))){
      drawWalkDestination(ctx,dots.at(-1),cursor && layout.project(pose||cursor.point),compact,viewport);
    }
    if(cursor&&visible(cursor.point)){
      const point=pose||cursor.point;
      const [x,y]=layout.project(point);
      if(route.walkthrough)return drawWalkMarker(ctx,[x,y],compact);
      const next=!pose&&dots.find((d,i)=>path[i].at>cursor.at&&Math.hypot(d[0]-x,d[1]-y)>3);
      drawPosition(ctx,point,layout.project,compact,next);
    }
  }
  return {
    ready,
    get buildingName(){return scene.visible&&current?catalog[current.key].name:null},
    setStreet(value){
      if(!campus||street===value)return;
      street=value;
      invalidate();
    },
    browse(key){
      if(!catalog?.[key])return;
      forced={key,points:[]};update();
    },
    setRoute(next,points){
      if(route===next)return;
      route=next;path=points;pose=cursor=forced=null;disabled=false;
      prepare();
    },
    progress(value){
      if(!value||value.finished&&!value.scanPath){
        if(cursor){cursor=pose=forced=null;disabled=false;update()}
      }else if(!pose){
        const at=value.finished?path.length-1:value.scanIndex;
        cursor=path[at]?{point:path[at],at}:projectTravel(path,value.stops?.[value.index]);update();
      }
    },
    follow(p){
      if(!p||!path.length)return false;
      if(p.x!==pose?.x||p.y!==pose?.y||p.z!==pose?.z){
        if(!pose)invalidate();
        pose=p;
        const old=cursor;cursor=projectTravel(path,p);
        if(visitAt(visits,path,old)!==visitAt(visits,path,cursor)){forced=null;disabled=false}
        update();
      }else if(p.yaw!==pose.yaw){pose=p;paint=true}
      return !!current&&current.key===loadedKey;
    },
    frame(viewport){
      const w=host.clientWidth,h=host.clientHeight;
      const r=viewport||{left:8,top:8,width:w-16,height:h-16};
      const signature=[w,h,r.left,r.top,r.width,r.height].join(',');
      if(signature!==rect){
        rect=signature;refit=true;invalidate();
      }
      if(!current||current.key!==loadedKey||!w||!h)return false;
      try{
        const refresh=dirty;
        if(campus){
          if(dirty)fitCampus(catalog[current.key],r,w,h);
          cam.updateMatrixWorld();
          const key=cam.matrixWorld.elements.join(',');
          if(key!==lastCamera){lastCamera=key;paint=true}
        }else if(dirty)fit(catalog[current.key],r,w,h);
        if(paint){drawPath(catalog[current.key],w,h,path.length-1,r);paint=false}
        return !campus||refresh;
      }catch(error){warn(error);disabled=true;forced=null;update();return false}
    },
    suspend(){hide();invalidate()}
  };
}
