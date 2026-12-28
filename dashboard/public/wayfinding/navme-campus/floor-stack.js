import * as T from './vendor/three.module.min.js';
import {frameCampusMap} from './campus-geometry.js?v=floor-stack1';

import {nearestFloor,interiorLayout,containsPoint,mapFloors,previewInterior,placeBadge} from './stack-layout.js';
const catalogUrl=new URL('./floors/catalog.json?v=2',import.meta.url);
const planRoot=new URL('../../campus-model/',import.meta.url);
const V=(...xyz)=>new T.Vector3(...xyz);

async function read(url,signal,compressed=false){
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error('Floor asset unavailable: '+url.pathname);
  if(!compressed)return response.json();
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
export function decodeFloor(bytes){
  const [n,m]=new Uint32Array(bytes,0,2),offset=8+4*m;
  if(offset+n*9!==bytes.byteLength)throw Error('Incomplete floor geometry');
  const geometry=new T.BufferGeometry();
  const xyz=new Float32Array(new Int16Array(bytes,offset,n*3));
  const colors=new Uint8Array(bytes,offset+6*n,n*3);
  const linear=new Float32Array(n*3);
  for(let i=0;i<xyz.length;i++){
    xyz[i]*=.01;
    linear[i]=(colors[i]/255)**2.2;
  }
  geometry.setAttribute('position',new T.BufferAttribute(xyz,3));
  geometry.setAttribute('color',new T.BufferAttribute(linear,3));
  geometry.setIndex(new T.BufferAttribute(new Uint32Array(bytes,8,m),1));
  return new T.Mesh(geometry,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
}
function dispose(root){
  root.removeFromParent();
  root.traverse(obj=>{
    obj.geometry?.dispose();
    for(const m of [obj.material].flat())if(m){m.map?.dispose();m.dispose();}
  });
}
function slab(rings){
  const base=new T.Group();
  for(const ring of rings){
    const outline=ring.map(([x,y])=>new T.Vector2(x,-y));
    const g=new T.ExtrudeGeometry(new T.Shape(outline),{depth:1.15,bevelEnabled:false});
    const plate=new T.Mesh(g,[0x293d4d,0x516e80].map(color=>new T.MeshBasicMaterial({color})));
    plate.position.z=-1.40;base.add(plate);
    const edge=new T.BufferGeometry().setFromPoints(outline.map(p=>V(p.x,p.y,-.24)));
    base.add(new T.LineLoop(edge,new T.LineBasicMaterial({color:0x9ce3f2})));
  }
  return base;
}
function button(text,action){
  const el=document.createElement('button');
  el.type='button';el.textContent=text;el.onclick=action;return el;
}
export function createFloorStack({scene,host,cam,ctl,ground,refit,redraw,setStack,showInterior,details}){
  let catalog,session,viewport;
  const fetchCatalog=read(catalogUrl).then(data=>catalog=data).catch(error=>console.warn(error.message));
  const overlay=document.createElement('div');
  overlay.className='floor-stack';overlay.hidden=true;host.append(overlay);
  const toolbar=document.createElement('div'),status=document.createElement('div');
  toolbar.className='stack-tools';status.className='stack-message';status.role='status';
  overlay.append(toolbar,status);
  let revision=0;
  const busy=note=>{status.hidden=!note;status.textContent=note;};
  function back(){
    if(session.selected)select(null);
    else if(session.linked)notify('category',null);
    else close();
  }
  function close(animate=true){
    revision++;
    if(!session)return;
    session.abort.abort();session.detailAbort?.abort();
    dispose(session.root);
    for(const level of session.levels)level.tag?.remove();
    for(const pin of session.pins){pin.el.remove();pin.line.remove();}
    for(const r of session.rooms||[])r.button.remove();
    toolbar.replaceChildren();
    overlay.hidden=true;delete host.dataset.stack;
    session=null;setStack('');
    if(animate)refit();
  }
  function tools(){
    const state=session,{selected,building}=state;
    const goBack=button(selected?'\u2039 All floors':'\u2039 Campus',back);
    const title=document.createElement('strong');
    title.textContent=state.key==='UREC'?'UREC':building.title.replace('Popp Martin ','');
    toolbar.replaceChildren(goBack,title);
    if(selected?.dir){
      const toggle=button(state.plan?'3D view':'Floor plan',()=>{
        state.plan=!state.plan;
        state.room=null;
        selected.paper.visible=state.plan;
        selected.photo.visible=selected.points?false:!state.plan;
        selected.base.visible=!state.plan;
        if(selected.points)selected.points.visible=!state.plan;
        if(selected.surface)selected.surface.visible=!state.plan;
        tools();refit();
      });
      toggle.disabled=!selected.drawing;toolbar.append(toggle);
    }else if(state.tagId){
      toolbar.append(button('Details',()=>{details(state.tagId);close();}));
    }
  }
  function select(level){
    const state=session;
    if(!state)return;
    state.detailAbort?.abort();
    if(state.detail){dispose(state.detail);state.detail=null;}
    for(const r of state.rooms||[])r.button.remove();
    state.rooms=[];state.room=null;
    state.selected=level;state.plan=false;
    for(const layer of state.levels){
      layer.group.visible=!level||layer===level;
      layer.base.visible=true;layer.photo.visible=true;
      if(layer.preview)layer.preview.visible=!level;
      layer.group.position.z=level?1:layer.height;
      layer.tag.hidden=!!level;
      layer.drawing=layer.surface=layer.points=null;
    }
    syncLevel();busy('');tools();refit();
    if(level?.dir){
      state.detailAbort=new AbortController();
      state.detail=new T.Group();level.group.add(state.detail);
      loadDetail(level,state.detail,state.detailAbort.signal).catch(error=>{
        if(error.name!=='AbortError'&&session===state&&state.selected===level)busy('Showing the 3D scan. Floor plan unavailable.');
      });
    }
  }
  async function loadDetail(level,detail,signal){
    const dir=new URL(level.dir,planRoot);
    const info=await read(new URL('manifest.json',dir),signal);
    const origin=info.origin||[-60,-.59,-53];
    const loader=new T.TextureLoader();
    async function layer(name,z){
      const map=await loader.loadAsync(new URL(name+'.webp',dir).href);
      if(signal.aborted){map.dispose();return;}
      map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
      const mesh=new T.Mesh(new T.PlaneGeometry(info.width,info.depth),
        new T.MeshBasicMaterial({map,transparent:true,alphaTest:.05,depthWrite:false}));
      mesh.position.set(origin[0]+info.width/2,-origin[2]-info.depth/2,z);
      mesh.renderOrder=name==='plan'?4:5;detail.add(mesh);return mesh;
    }
    const [plan,floor]=await Promise.all([layer('plan',-.09),layer('floor',-.055)]);
    if(signal.aborted)return;
    level.drawing=plan;level.surface=floor;level.info=info;
    const paper=new T.Mesh(new T.PlaneGeometry(info.width,info.depth),new T.MeshBasicMaterial({color:0x101f2e}));
    paper.position.copy(plan.position);paper.position.z-=.02;paper.visible=false;
    level.paper=paper;detail.add(paper);
    if(!session.linked)for(const room of info.labels.filter(r=>r.name||r.number)){
      const tag=button(room.name||room.number,()=>{
        session.room=session.room===room?null:room;
        refit();
      });
      tag.className='stack-room';tag.title=room.name||'Room '+room.number;
      tag.hidden=true;overlay.append(tag);
      session.rooms.push({button:tag,room});
    }
    session.rooms.sort((a,b)=>Number(!!b.room.name)-Number(!!a.room.name));
    level.points=new T.Group();detail.add(level.points);
    tools();redraw();
    const q=info.quantum||.002;
    for(const chunk of info.chunks){
      const bytes=await read(new URL(chunk.file,dir),signal,true);
      if(signal.aborted)return;
      if(bytes.byteLength!==chunk.n*10)throw Error('Incomplete point cloud');
      const words=new Uint16Array(bytes),rgba=new Uint8Array(bytes);
      const xyz=new Float32Array(chunk.n*3),colors=new Uint8Array(chunk.n*3);
      for(let i=0;i<chunk.n;i++){
        xyz[i*3]=words[5*i]*q+origin[0];
        xyz[i*3+1]=-words[5*i+2]*q-origin[2];
        xyz[i*3+2]=words[5*i+1]*q+origin[1];
        for(let k=0;k<3;k++)colors[3*i+k]=Math.round(255*(rgba[10*i+6+k]/255)**2.2);
      }
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.BufferAttribute(xyz,3));
      geo.setAttribute('color',new T.BufferAttribute(colors,3,true));
      level.points.add(new T.Points(geo,new T.PointsMaterial({size:.23,vertexColors:true})));
      level.photo.visible=false;redraw();
      if(host.clientWidth<760&&level.points.children.length>=2)break;
    }
  }
  async function loadLevel(level,signal){
    const data=await read(new URL('./'+level.id+'.bin',catalogUrl),signal,true);
    if(signal.aborted)return;
    level.photo.add(decodeFloor(data));redraw();
    if(level.sheet){
      const {width,depth,origin}=level.sheet;
      const map=await new T.TextureLoader().loadAsync(new URL('./'+level.id+'.webp',catalogUrl).href);
      if(signal.aborted){map.dispose();return;}
      map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
      const image=new T.Mesh(new T.PlaneGeometry(width,depth),new T.MeshBasicMaterial({
        map,transparent:true,opacity:.89,depthWrite:false,color:0xc7eeff
      }));
      image.position.set(origin[0]+width/2,-origin[2]-depth/2,-.13);
      image.visible=!session.selected;
      level.preview=image;level.group.add(image);redraw();
    }
  }
  function addLevel(state,building,floor,height,offset=[0,0]){
    const group=new T.Group(),photo=new T.Group(),base=slab(building.rings);
    group.add(base,photo);state.root.add(group);
    group.position.set(...offset,height);
    const level={...floor,base,photo,group,height};
    state.levels.push(level);
    return level;
  }
  function start(key,extra){
    const root=new T.Group(),abort=new AbortController();
    session={key,root,abort,levels:[],pins:[],...extra};
    scene.add(root);
    overlay.hidden=false;host.dataset.stack='open';
    setStack(key);
    return session;
  }
  function notify(type,detail){
    window.parent.dispatchEvent(new CustomEvent('navme-stack-'+type,{detail}));
  }
  function syncLevel(){
    if(!session.linked)return;
    const ids=session.selected?session.pins.filter(pin=>pin.layer===session.selected).map(pin=>pin.id):null;
    notify('level',{key:session.key,ids});
  }
  function highlight(number){
    for(const pin of session?.pins||[])pin.el.classList.toggle('highlight',String(pin.number)===number);
  }
  function setPins(tags){
    for(const pin of session.pins){pin.el.remove();pin.line.remove();}
    session.pins=tags.filter(t=>t.number).sort((a,b)=>a.number-b.number).map(t=>{
      const layer=nearestFloor(session.levels,t.anchorPosition.z);
      const id=t.id.slice('category:overviewpoi:'.length);
      const el=button(t.number,()=>details(t.id));
      el.className='stack-pin';el.title=t.label;el.hidden=true;
      el.dataset.floor=layer.id;el.dataset.poi=id;
      el.setAttribute('aria-label',t.number+' '+t.label);
      el.onpointerenter=el.onfocus=()=>notify('highlight',t.number);
      el.onpointerleave=el.onblur=()=>notify('highlight',null);
      const line=document.createElement('i');
      line.className='stack-leader';line.hidden=true;
      overlay.append(line,el);
      return {id,el,line,layer,number:t.number,anchor:t.anchorPosition};
    });
    if(session.selected)syncLevel();
    redraw();
  }
  async function open(value,tagId,floorId,tags){
    const ticket=++revision;
    await fetchCatalog;
    if(ticket!==revision)return;
    const record=Object.entries(catalog||{}).find(([key,b])=>key===value||b.name===value);
    if(!record||record[1].floors.length<2){if(tagId)details(tagId);return;}
    const [key,building]=record;
    if(tags&&session?.key===key&&session.linked&&!floorId){setPins(tags);return;}
    close(false);
    const state=start(key,{building,tagId,linked:!!tags});
    state.root.position.set(...building.center,ground);
    const coords=building.rings.flat().map(([x,y])=>V(x,-y,0));
    const box=new T.Box3().setFromPoints(coords);
    const size=box.getSize(V());state.box=box;
    const gap=Math.max(22,size.y*.49+size.x*.08+3);
    mapFloors(key,building).forEach((floor,i)=>{
      const level=addLevel(state,building,floor,3+i*gap);
      level.tag=button('Open '+floor.name,()=>select(level));
      level.tag.className='stack-keyboard';overlay.append(level.tag);
    });
    if(tags)setPins(tags);
    const selected=state.levels.find(l=>l.id===floorId);
    select(selected||null);
    loadScans(state);
  }
  // Inline route interiors never move the camera or take over the directory.
  // Keep decoded floors for the active route so crossing a facade is cheap.
  function createInteriors(){
    const cache=new Map();
    let layouts=[],ends=[],path=[],keys=[],hovered,editing,preview,active,level;
    function visibleAt(point){
      return previewInterior(layouts,point,ends);
    }
    function paint(){
      const hover=layouts.find(l=>l.building.name===hovered);
      const edit=ends.find(e=>e.role===editing);
      const layout=hover || (edit && layouts.find(l=>l.key===edit.key)) || visibleAt(preview);
      const point=layout && (visibleAt(preview)===layout ? preview :
        edit?.key===layout.key ? edit : ends.find(e=>e.key===layout.key));
      const floor=layout && layout.levelAt(point || path.find(p=>containsPoint(layout.building,p)) || {z:layout.floors[0].elevation});
      if(active===layout && level===floor)return;
      active=layout;level=floor;
      for(const entry of cache.values())entry.root.visible=false;
      if(!layout){showInterior(null);return;}
      if(!cache.has(layout.key)){
        const root=new T.Group(),abort=new AbortController();
        root.position.set(...layout.building.center,ground);
        root.visible=false;scene.add(root);
        const entry={root,abort,levels:[]};
        cache.set(layout.key,entry);
        for(const f of layout.floors){
          addLevel(entry,layout.building,f,layout.lift(f.elevation));
        }
        Promise.all(entry.levels.map(async layer=>{
          const data=await read(new URL('./'+layer.id+'.bin',catalogUrl),abort.signal,true);
          if(!abort.signal.aborted)layer.photo.add(decodeFloor(data));
        })).then(()=>{
          if(abort.signal.aborted)return;
          entry.ready=true;
          if(active===layout)display(entry);
        }).catch(error=>{
          if(abort.signal.aborted)return;
          console.warn('Keeping campus exterior:',error.message);
          abort.abort();dispose(root);cache.delete(layout.key);
        });
      }
      const entry=cache.get(layout.key);
      if(entry.ready)display(entry);
      else showInterior(null);
    }
    function display(entry){
      // Expose the occupied story through the higher stories without separating them.
      for(const layer of entry.levels){
        const above=layer.elevation>level.elevation;
        layer.group.traverse(obj=>{
          if(!obj.material)return;
          for(const m of [obj.material].flat()){
            m.transparent=above;
            m.opacity=above ? (obj.isLine ? .48 : .075) : 1;
            m.depthWrite=!above;
            m.needsUpdate=true;
          }
        });
      }
      entry.root.visible=true;
      showInterior(active.building.name);
    }
    function configure(){
      if(!catalog)return;
      const next=[];
      for(const [key,b] of Object.entries(catalog)){
        if(keys.includes(key)||(!path.length && ends.some(e=>e.key===key))||
           path.some(p=>containsPoint(b,p))){
          next.push(layouts.find(l=>l.key===key)||interiorLayout(key,b));
        }
      }
      layouts=next;
      for(const [key,entry] of cache)if(!layouts.some(l=>l.key===key)){
        entry.abort.abort();dispose(entry.root);cache.delete(key);
      }
      paint();
    }
    fetchCatalog.then(configure);
    return {
      route(next,buildings){
        path=next;keys=buildings;hovered=preview=editing=null;
        configure();
      },
      endpoints(tags){
        ends=tags.filter(t=>t.endpoint).map(t=>({...t.anchorPosition,key:t.stackKey,role:t.endpoint}));
        if(!ends.length)editing=null;
        configure();
      },
      edit(role){
        if(role===editing)return;
        if(role)hovered=null;
        editing=role;
        paint();
      },
      hover(name){
        if(hovered!==name){hovered=name;paint();}
        return !!name && layouts.some(l=>l.building.name===name);
      },
      progress(value){
        const point=value&&!value.finished?value.stops?.[value.index]:null;
        if(point===preview || (point && preview && point.x===preview.x && point.y===preview.y && point.z===preview.z))return;
        if(point&&!preview)hovered=null;
        preview=point;
        paint();
      },
      height(p){
        if(!active || !cache.get(active.key)?.root.visible ||
           (!containsPoint(active.building,p) && !ends.some(e=>e.key===active.key&&Math.hypot(e.x-p.x,e.y-p.y)<7)))return ground;
        return ground+active.lift(active.levelAt(p).elevation)+1.35;
      }
    };
  }
  const interiors=createInteriors();
  async function loadScans(state){
    if(!state.selected)busy('Opening floors\u2026');
    const results=await Promise.allSettled(state.levels.map(l=>loadLevel(l,state.abort.signal)));
    if(session===state&&!state.selected)busy(results.some(r=>r.status==='rejected')?'Some floor scans are unavailable.':'');
  }
  function pick(ray){
    if(!session||session.selected)return null;
    const hit=ray.intersectObjects(session.levels.map(level=>level.base),true)
      .find(h=>h.object.isMesh);
    const level=hit&&session.levels.find(l=>l.base===hit.object.parent);
    return level?{type:'stack',open:()=>select(level)}:null;
  }
  function fit(rect){
    if(!session)return false;
    const {box,selected,root,levels,plan}=session;
    const w=host.clientWidth,h=host.clientHeight;
    const r=rect||{left:8,top:8,width:w-16,height:h-16};
    viewport=r;
    const small=w<760;
    const area={left:r.left,top:r.top+48,width:r.width,height:r.height-(small?80:76)};
    toolbar.style.left=(r.left+r.width/2)+'px';toolbar.style.top=(r.top+2)+'px';
    status.style.left=(r.left+r.width/2)+'px';status.style.top=(r.top+51)+'px';
    if(area.width<60||area.height<70)return true;
    const points=[];
    const zMax=selected?4:levels.at(-1).height+4;
    const room=session.room;
    const bounds=room ? new T.Box3().setFromCenterAndSize(V(room.x,-room.z,0),
      room.name==='Swimming pool'?V(48,32,4):V(25,20,4)) : selected?.info&&plan ? new T.Box3(
      V(selected.info.origin?.[0]??-60,-(selected.info.origin?.[2]??-53)-selected.info.depth,0),
      V((selected.info.origin?.[0]??-60)+selected.info.width,-(selected.info.origin?.[2]??-53),0)):box;
    for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])
      for(const z of [0,zMax])points.push(V(x,y,z).add(root.position));
    return frameCampusMap(cam,ctl,points,area,w,h,ground+zMax/2,false,{
      heading:plan?0:selected?-.14:-.12,tilt:plan?.001:selected?.82:1.095,padding:small?4:11
    });
  }
  function position(){
    if(!session||!viewport)return;
    cam.updateMatrixWorld();
    const w=host.clientWidth,h=host.clientHeight;
    const taken=[],size=w<760?23:28;
    const rect={...viewport,top:viewport.top+45,height:viewport.height-63};
    for(const {el,line,layer,anchor} of session.pins){
      el.hidden=line.hidden=true;
      if(!layer.group.visible)continue;
      const p=V(anchor.x,anchor.y,ground+layer.group.position.z+1.6).project(cam);
      const x=(1+p.x)*w/2,y=(1-p.y)*h/2;
      if(p.z<0||p.z>1||x<rect.left||x>rect.left+rect.width||y<rect.top||y>rect.top+rect.height)continue;
      const pos=placeBadge(x,y,rect,taken,size);
      if(!pos)continue;
      const dx=x-pos.left,dy=y-pos.top;
      el.style.left=pos.left+'px';el.style.top=pos.top+'px';
      if(dx||dy){
        line.style.left=el.style.left;line.style.top=el.style.top;
        line.style.width=Math.hypot(dx,dy)+'px';
        line.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
        line.hidden=false;
      }
      el.hidden=false;
    }
    if(session.linked)return;
    const {root}=session;
    if(session.selected){
      const occupied=[];
      for(const {button,room} of session.rooms){
        const pt=V(room.x,-room.z,1.55).add(root.position).project(cam);
        const x=(1+pt.x)*w/2,y=(1-pt.y)*h/2;
        const span=room.name?Math.max(38,room.name.length*3.8+10):22;
        const hide=!room.name&&!session.plan&&cam.position.distanceTo(ctl.target)>95;
        button.hidden=hide||pt.z<0||pt.z>1||x-span<viewport.left||x+span>viewport.left+viewport.width||
          y<viewport.top+62||y>viewport.top+viewport.height-38||
          occupied.some(([u,v,d])=>Math.abs(x-u)<span+d&&Math.abs(y-v)<27);
        if(button.hidden)continue;
        occupied.push([x,y,span]);
        button.style.left=x+'px';button.style.top=y+'px';
      }
      return;
    }
  }
  host.addEventListener('keydown',event=>{if(event.key==='Escape'&&session)back();});
  return {open,interiors,close,fit,position,pick,highlight,get active(){return !!session;},get key(){return session?.key;}};

}
