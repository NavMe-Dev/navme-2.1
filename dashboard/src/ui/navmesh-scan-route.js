import * as THREE from 'three';
import { campusScans, scanChoices, scanDraft, replaceScan, serializeScans } from './navmesh-scan-plan.mjs';

const loadPublic=url=>import(/* @vite-ignore */ location.origin+url);
let catalog;
async function readCatalog(){
  const read=async url=>{
    const response=await fetch(url);
    if(!response.ok)throw Error('Could not load the campus scan catalog.');
    return response.json();
  };
  const [main,overview,extra]=await Promise.all([
    read('/wayfinding/navme-campus/vr-scan-poses.json'),read('/campus-model/overview/manifest.json'),
    read('/triple/catalog.json'),loadPublic('/wayfinding/navme-campus/uncc-scan-exclusions.js'),
    loadPublic('/wayfinding/scan-route-planner.js?v=onroute1')
  ]);
  const scans=campusScans(main,overview,extra,window.UnccScanExclusions);
  if(!scans.length)throw Error('No scan points are available for this campus.');
  return scans;
}

export async function scanInputs(fromPoi,toPoi){
  catalog??=readCatalog().catch(error=>{catalog=null;throw error;});
  return {fromPoi,toPoi,scans:await catalog};
}

function drawMarkers(anchor,canvas,camera,stops,byId,selected,choices,walkingLine=[]){
  const group=new THREE.Group();
  const point=id=>{
    const scan=byId.get(id),p=scan.landing||scan.position;
    return new THREE.Vector3(p.x,p.y+.26,p.z);
  };
  const segments=[],gaps=[];
  const at=p=>p?walkingLine.findIndex(v=>v.x===p.x && v.y===p.y && v.z===p.z):-1;
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1],b=stops[i];
    if(b.gapFrom!==a.id){segments.push(point(a.id),point(b.id));continue;}
    // Show the walking connection without suggesting a camera flight
    // through a wall. These points are only for the editor overlay.
    const start=at(a.anchor),end=at(b.anchor);
    if(start<0 || end<start)continue;
    const path=walkingLine.slice(start,end+1).map(p=>new THREE.Vector3(p.x,p.z+.32,-p.y));
    const gap=new THREE.Line(new THREE.BufferGeometry().setFromPoints([point(a.id),...path,point(b.id)]),
      new THREE.LineDashedMaterial({color:0xffb543,dashSize:.3,gapSize:.16,transparent:true,depthTest:false,depthWrite:false}));
    gap.computeLineDistances();gap.renderOrder=112;group.add(gap);gaps.push(gap);
  }
  const geometry=new THREE.BufferGeometry().setFromPoints(segments);
  const line=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0x36f4ff,transparent:true,depthTest:false,depthWrite:false}));
  line.renderOrder=112;group.add(line);
  const markers=[];
  const unit=2/((canvas.clientHeight||600)*camera.projectionMatrix.elements[5]);
  function add(id,label,color,size,order,data){
    const icon=document.createElement('canvas');
    icon.width=icon.height=96;
    const ctx=icon.getContext('2d');
    ctx.beginPath();ctx.arc(48,48,43,0,Math.PI*2);
    ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=6;ctx.stroke();
    ctx.font='bold '+(label.length>2?35:45)+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='white';ctx.fillText(label,48,47);
    const map=new THREE.CanvasTexture(icon);map.colorSpace=THREE.SRGBColorSpace;
    const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map,depthTest:false,depthWrite:false,sizeAttenuation:false,toneMapped:false}));
    sprite.position.copy(point(id));sprite.scale.set(size*unit,size*unit,1);
    sprite.renderOrder=order;sprite.userData=data;
    markers.push(sprite);group.add(sprite);
  }
  stops.forEach((s,i)=>add(s.id,String(i+1),i===selected?'#bc4c04':s.gapFrom?'#985006':'#07506d',i===selected?37:28,i===selected?116:113,{index:i}));
  choices.forEach((c,i)=>add(c.id,String.fromCharCode(65+i),'#087858',27,115,{replacement:c.id}));
  anchor.add(group);
  return {
    hit(e){
      const r=canvas.getBoundingClientRect(),ray=new THREE.Raycaster();
      camera.updateMatrixWorld();group.updateWorldMatrix(true,true);
      ray.setFromCamera(new THREE.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),camera);
      return ray.intersectObjects(markers,false).sort((a,b)=>b.object.renderOrder-a.object.renderOrder)[0]?.object.userData;
    },
    position:i=>anchor.localToWorld(point(stops[i].id)),
    dispose(){
      group.removeFromParent();geometry.dispose();line.material.dispose();
      for(const gap of gaps){gap.geometry.dispose();gap.material.dispose();}
      for(const m of markers){m.material.map.dispose();m.material.dispose();}
    }
  };
}

export async function openScanEditor({panel,input,route,profile,copies,anchor,canvas,camera,focus,options,onClose,signal}){
  const paired=!!(input.fromPoi?.id && input.toPoi?.id);
  const byId=new Map(input.scans.map(s=>[s.sid,s]));
  const localKey='navme:mesh-scan-draft:'+route.key;
  let saved,storage;
  if(paired){
    await loadPublic('/wayfinding/wf-config.js');
    storage=await loadPublic('/combined-scanpoints.js?v=route-pair3');
    const identity=JSON.parse(route.key.slice('navme-route-scans:v2:'.length)).slice(0,5);
    const latest=copies?.['navme-route-scans:latest:'+JSON.stringify(identity)];
    saved=await storage.readCombinedScans(route.key,{publishLocal:false}) || copies?.[latest] || copies?.[route.key];
  }else{
    try{saved=JSON.parse(localStorage.getItem(localKey));}catch{}
  }
  if(signal.aborted)return;
  const planner=globalThis.NavmeScanPlanner;
  const positions=planner.routeScanPositions(route.walkingLine,planner.routeSweeps(input.scans,{
    _fromPoi:input.fromPoi,_toPoi:input.toPoi
  }));
  const stale=!!saved && !planner.matchesScanRoute(saved.stops,positions);
  if(stale)saved=null;
  const view=document.createElement('section');
  view.dataset.scanView='';
  view.innerHTML=`<style>
    #navmesh-editor[data-scanning] > :not([data-scan-view]){display:none!important}
    #navmesh-editor [data-scan-view]{font:14px/1.4 system-ui;color:#173646;display:grid;gap:10px}
    #navmesh-editor [data-scan-view] button{border:1px solid #cbdee5;background:#f3f8fa;color:#123b4e;min-height:35px;padding:6px 9px;border-radius:8px;cursor:pointer;font:inherit}
    #navmesh-editor [data-scan-view] button:disabled{opacity:.48;cursor:default}
    #navmesh-editor [data-scan-view] [data-save-stops]{background:#064e69;color:white;font-weight:600}
    #navmesh-editor [data-scan-view] [aria-pressed="true"]{background:#fff1e6;border-color:#bc4c04;color:#903b05}
    #navmesh-editor [data-stop-list],#navmesh-editor [data-near-list]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;overflow:auto;max-height:25dvh}
    #navmesh-editor [data-near-list] button{color:#06583d;background:#e7f7f0;border-color:#acdaca}
    #navmesh-editor [data-scan-view] header{display:flex;align-items:center;justify-content:space-between;gap:6px}
    #navmesh-editor [data-scan-view] small{font-size:12px;color:#46606c}
  </style>
  <header><strong>Scan point route</strong><button data-done>Close</button></header>
  <b data-name></b><small data-count></small>
  <div data-stop-list aria-label="Route stops"></div>
  <header><strong data-active>Choose a numbered stop</strong><button data-focus disabled>Focus</button></header>
  <div data-message role="status"></div>
  <div data-near-list aria-label="Nearby scans"></div>
  <small data-scope></small>
  <header><button data-undo-scan disabled>Undo</button><button data-save-stops disabled>Save scan route</button></header>`;
  const el=name=>view.querySelector('[data-'+name+']');
  const list=el('stop-list'),near=el('near-list'),message=el('message'),undo=el('undo-scan'),save=el('save-stops');
  el('name').textContent=(input.fromPoi?.name||'Start')+' \u2192 '+(input.toPoi?.name||'End');
  el('scope').textContent=paired?'Saving updates this direction and route profile in wayfinding. The mesh stays unchanged.':'Picked endpoints are saved in this browser only. Choose two POIs to update wayfinding.';
  if(!paired)save.textContent='Save locally';
  const history=[];
  let stops=scanDraft(route.stops,saved,byId),current=-1,choices=[],markers,request=0,saving=false;
  function button(text,click){
    const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=click;return b;
  }
  function render(){
    markers?.dispose();
    markers=drawMarkers(anchor,canvas,camera,stops,byId,current,choices,route.walkingLine);
    el('count').textContent=stops.length+' stops \u00b7 '+(profile==='step_free'?'No stairs':'Stairs allowed');
    el('active').textContent=current<0?'Choose a numbered stop':'Stop '+(current+1)+' \u00b7 Scan '+stops[current].id;
    el('focus').disabled=current<0;
    if(stops.some(s=>s.gapFrom))el('count').textContent+=' \u00b7 Amber marks a possible obstruction. The camera still moves between these scans.';
    const scroll=list.scrollTop;
    list.replaceChildren(...stops.map((s,i)=>{
      const b=button((i+1)+' \u00b7 Scan '+s.id,()=>select(i));
      if(s.gapFrom){
        b.style.borderColor='#c5781a';
        b.title='No clear mesh connection from scan '+s.gapFrom;
        b.setAttribute('aria-label',b.textContent+'. '+b.title);
      }
      b.setAttribute('aria-pressed',String(i===current));return b;
    }));
    list.scrollTop=scroll;
    near.replaceChildren(...choices.map((c,i)=>button(String.fromCharCode(65+i)+' \u00b7 '+c.id+' \u00b7 '+c.distance.toFixed(1)+' m',()=>shift(c.id))));
    save.disabled=undo.disabled=!history.length;
  }
  async function select(i){
    if(saving)return;
    const ticket=++request;
    current=i;choices=[];render();message.textContent='Finding nearby scans...';
    const selected=list.children[i];
    selected.scrollIntoView({block:'nearest'});
    try{
      const result=await options(scanChoices(input.scans,stops,i,positions));
      if(ticket!==request || signal.aborted)return;
      choices=result.choices;render();
      message.textContent=choices.length?'Select a green letter on the mesh or below to replace this stop.':'No unused, reachable scans nearby on this level.';
    }catch(error){if(ticket===request)message.textContent=error.message;}
  }
  function shift(id){
    if(saving)return;
    const next=replaceScan(stops,current,id,choices);
    if(next===stops)return;
    history.push({stops,current});stops=next;choices=[];render();
    message.textContent='Stop '+(current+1)+' moved to scan '+id+'. Select a stop to edit again.';
  }
  undo.onclick=()=>{
    if(saving || !history.length)return;
    request++;({stops,current}=history.pop());choices=[];render();message.textContent='Last change undone.';
  };
  el('focus').onclick=()=>focus(markers.position(current));
  save.onclick=async()=>{
    if(saving || !history.length)return;
    request++;saving=true;view.inert=true;message.textContent='Saving scan route...';
    try{
      const copy=serializeScans(stops,saved);
      if(paired)await storage.saveRouteScans('uncc-main-campus',route.key,copy);
      else localStorage.setItem(localKey,JSON.stringify(copy));
      saved=copy;history.length=0;choices=[];render();
      message.textContent=paired?'Saved. Start a new preview to see your stops.':'Saved in this browser.';
    }catch(error){message.textContent='Could not confirm save. '+error.message;}
    finally{view.inert=false;saving=false;}
  };
  function close(){
    request++;markers?.dispose();view.remove();delete panel.dataset.scanning;
    signal.removeEventListener('abort',close);onClose();
  }
  el('done').onclick=()=>{if(!saving && (!history.length || confirm('Discard your unsaved scan changes?')))close();};
  panel.append(view);panel.dataset.scanning='';panel.scrollTop=0;
  signal.addEventListener('abort',close,{once:true});
  render();message.textContent=stale?'Saved stops no longer match this path. Showing nearby scans for the current route.':'Tap a numbered marker or a stop above. The cyan line connects scan points.';
  return {
    pick(e){
      const hit=markers.hit(e);if(!hit)return false;
      if(hit.replacement)shift(hit.replacement);else void select(hit.index);
      return true;
    }
  };
}
