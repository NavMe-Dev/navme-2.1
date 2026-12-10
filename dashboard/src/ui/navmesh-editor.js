import * as THREE from 'three';
import { surfaceBrush } from './navmesh-brush.mjs';
import { createSurfaceIndex } from './navmesh-surface-index.mjs';
import { init, importNavMesh, getNavMeshPositionsAndIndices } from 'recast-navigation';
import { getCanvas, getMultisetAnchor, raycastMapPoint } from '../ar/scene.js';
import { fetchAllMedia, updateMediaRow } from '../services/supabase.js';
import { compressNavmeshFile, uploadProjectMedia } from '../services/media-storage.js';
import { navmeshProfile, resolveMediaDisplayUrl, isNavmeshMediaRow } from '../ar/media.js';
import { getPoiType } from '../config/poi-session.js';

// Clip against each side of the convex brush, retaining the outside pieces.
function subtract(triangle, brush) {
  let inside = triangle;
  const keep = [];
  for (let i = 0; i < brush.length && inside.length; i++) {
    const a = brush[i], b = brush[(i + 1) % brush.length];
    const side = p => (b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
    const next = [], outside = [];
    for (let j = 0; j < inside.length; j++) {
      const p = inside[j], q = inside[(j+1)%inside.length], d = side(p), e = side(q);
      (d >= 0 ? next : outside).push(p);
      if ((d >= 0) !== (e >= 0)) {
        const cross = p.clone().lerp(q,d/(d-e));
        next.push(cross); outside.push(cross);
      }
    }
    for (let j=2;j<outside.length;j++) keep.push([outside[0],outside[j-1],outside[j]]);
    inside = next;
  }
  return inside.length ? keep : [triangle];
}

function elevatorLinks(mesh) {
  const links = [];
  for (let i=0;i<mesh.getMaxTiles();i++) {
    const tile=mesh.getTile(i), header=tile.header();
    for (let j=0;j<(header?.offMeshConCount() || 0);j++) {
      const link=tile.offMeshCons(j), poly=tile.polys(link.poly());
      const point=k=>({x:link.pos(k),y:link.pos(k+1),z:link.pos(k+2)});
      links.push({startPosition:point(0),endPosition:point(3),radius:link.rad(),bidirectional:!!(link.flags()&1),userId:link.userId(),flags:poly.flags(),area:poly.areaAndType()&63});
    }
  }
  return links;
}

export function mountNavmeshEditor(mapReady = Promise.resolve()) {
  const selected=JSON.parse(sessionStorage.getItem('navme-edit-mesh') || 'null');
  if (!selected || document.querySelector('#navmesh-editor')) return;
  const panel=document.createElement('section');
  panel.id='navmesh-editor';
  panel.style.cssText='position:fixed;z-index:1001;right:12px;top:12px;background:white;color:#172033;padding:12px;border-radius:12px;max-width:300px;box-shadow:0 2px 14px #0003';
  panel.innerHTML='<strong>Update navigation mesh</strong><p><label>Route mesh <select data-profile disabled><option value="default">Normal route (stairs allowed)</option><option value="step_free">No stairs (accessible route)</option></select></label></p><p><select aria-label="Action"><option>Orbit</option><option>Draw</option><option>Erase</option><option>Set start</option><option>Set end</option></select> <select aria-label="Shape"><option>Pencil</option><option>Rectangle</option><option>Circle</option></select> <label>Radius (m) <input type="number" value="0.6" min=".1" max="10" step=".1" style="width:4em"></label></p><div style="border-top:1px solid #ddd;padding:8px 0"><strong>Test route</strong><p style="display:flex;gap:6px;margin:6px 0"><button data-start disabled>Set Start</button><button data-end disabled>Set End</button><button data-navigate disabled>Navigate</button></p><small data-endpoints>Choose Start and End on the mesh.</small><p data-route-status aria-live="polite" style="margin:6px 0"></p></div><button data-undo disabled>Undo</button> <button data-save disabled>Save mesh</button> <button data-close>Close</button><p role="status"></p>';
  document.body.append(panel);
  const [action,shape]=panel.querySelectorAll('select:not([data-profile])'), status=panel.querySelector('[role=status]');
  const undo=panel.querySelector('[data-undo]'),save=panel.querySelector('[data-save]');
  let row, overlay, outline, canvas, triangles, links, clearance, climb, start, last, snapshot, busy=false;
  const history=[], events=new AbortController();
  const navigate=panel.querySelector('[data-navigate]'),routeStatus=panel.querySelector('[data-route-status]');
  let routeStart=null,routeEnd=null,startMarker=null,endMarker=null,routeLine=null,revision=0;
  let worker=null,jobId=0,builtRevision=-1;
  const jobs=new Map();
  function clearRoute(){
    if(routeLine){routeLine.removeFromParent();routeLine.geometry.dispose();routeLine.material.dispose();routeLine=null;}
  }
  function invalidateRoute(){revision++;clearRoute();if(routeStart&&routeEnd)routeStatus.textContent='Mesh changed. Click Navigate to check the new route.';}
  function marker(point,label,color,previous){
    if(previous){previous.removeFromParent();previous.material.map.dispose();previous.material.dispose();}
    const image=document.createElement('canvas');image.width=256;image.height=96;
    const ctx=image.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,256,96);ctx.fillStyle='white';ctx.font='bold 48px sans-serif';ctx.textAlign='center';ctx.fillText(label,128,65);
    const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(image),depthTest:false}));
    sprite.position.copy(point);sprite.position.y+=.5;sprite.scale.set(1.5,.56,1);sprite.renderOrder=110;getMultisetAnchor().add(sprite);return sprite;
  }
  function endpoint(which,point){
    clearRoute();
    if(which==='start'){routeStart=point.clone();startMarker=marker(point,'Start','#15803d',startMarker);}
    else{routeEnd=point.clone();endMarker=marker(point,'End','#dc2626',endMarker);}
    const coords=p=>p?[p.x,p.y,p.z].map(n=>n.toFixed(1)).join(', '):'not set';
    panel.querySelector('[data-endpoints]').textContent='Start: '+coords(routeStart)+' · End: '+coords(routeEnd);
    navigate.disabled=!(routeStart&&routeEnd);routeStatus.textContent=routeStart&&routeEnd?'Click Navigate to test the edited mesh.':'Choose the other endpoint.';
    action.value='Orbit';outline.visible=false;
  }
  for(const which of ['start','end'])panel.querySelector('[data-'+which+']').onclick=()=>{
    if(busy||!overlay)return;action.value=which==='start'?'Set start':'Set end';outline.visible=false;routeStatus.textContent='Click the mesh to place '+which+'.';
  };
  function showBuiltMesh(preview){
    if(!preview||!overlay)return;
    overlay.geometry.dispose();overlay.geometry=new THREE.BufferGeometry();
    overlay.geometry.setAttribute('position',new THREE.BufferAttribute(preview.positions,3));
    overlay.geometry.setIndex(new THREE.BufferAttribute(preview.indices,1));
    overlay.geometry.setDrawRange(0,preview.indices.length);
    overlay.frustumCulled=false;
  }
  function runMeshJob(kind){
    if(!worker){
      worker=new Worker(new URL('./navmesh-editor-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{const job=jobs.get(data.id);if(!job)return;jobs.delete(data.id);if(job.revision===revision)showBuiltMesh(data.preview);if(data.error)job.reject(Error(data.error));else{builtRevision=job.revision;job.resolve(data);}};
      worker.onerror=()=>{for(const job of jobs.values())job.reject(Error('Mesh processing failed. Try again.'));jobs.clear();worker.terminate();worker=null;builtRevision=-1;};
    }
    const id=++jobId,data={id,action:kind,revision,profile:navmeshProfile(row),from:routeStart,to:routeEnd,clearance,climb,links};
    const transfers=[];
    if(builtRevision!==revision){
      // The overlay may show the baked/indexed result; always build from edits.
      data.positions=new Float32Array(triangles.length*9);let at=0;
      for(const tri of triangles)for(const p of tri){data.positions[at++]=p.x;data.positions[at++]=p.y;data.positions[at++]=p.z;}
      transfers.push(data.positions.buffer);
    }
    return new Promise((resolve,reject)=>{jobs.set(id,{resolve,reject,revision});worker.postMessage(data,transfers);});
  }
  function setBusy(value){
    busy=value;action.disabled=shape.disabled=value;panel.querySelector('[data-profile]').disabled=value;
    for(const which of ['start','end'])panel.querySelector('[data-'+which+']').disabled=value||!overlay;
    navigate.disabled=value||!routeStart||!routeEnd;
    undo.disabled=save.disabled=value||!history.length;
  }
  navigate.onclick=async()=>{
    if(busy||!routeStart||!routeEnd)return;setBusy(true);clearRoute();routeStatus.textContent='Checking the edited mesh…';
    try{
      const result=await runMeshJob('route');if(events.signal.aborted)return;
      const points=result.path.map(p=>new THREE.Vector3(p.x,p.y+.08,p.z));
      // Tube width is visible on mobile, unlike platform-dependent line widths.
      if(points.length>1){const path=new THREE.CurvePath();for(let i=1;i<points.length;i++)path.add(new THREE.LineCurve3(points[i-1],points[i]));
        routeLine=new THREE.Mesh(new THREE.TubeGeometry(path,Math.min(4096,Math.max(points.length*3,Math.ceil(result.metres*4))),.05,6,false),new THREE.MeshBasicMaterial({color:0x2563eb,depthTest:false}));
        routeLine.renderOrder=105;getMultisetAnchor().add(routeLine);}
      startMarker=marker(new THREE.Vector3(result.start.x,result.start.y,result.start.z),'Start','#15803d',startMarker);
      endMarker=marker(new THREE.Vector3(result.end.x,result.end.y,result.end.z),'End','#dc2626',endMarker);
      routeStatus.textContent='Connected route · '+result.metres.toFixed(1)+' m · '+(navmeshProfile(row)==='step_free'?'Without stairs':'Stairs allowed')+'. Save mesh to publish these edits.';
    }catch(error){routeStatus.textContent=error.message;}finally{if(!events.signal.aborted)setBusy(false);}
  };

  function repaint() {
    invalidateRoute();
    overlay.geometry.setIndex(null);
    const count=triangles.length*3;
    let attr=overlay.geometry.getAttribute('position');
    if(!attr || attr.count<count){
      overlay.geometry.dispose();overlay.geometry=new THREE.BufferGeometry();
      attr=new THREE.BufferAttribute(new Float32Array(Math.max(count,Math.ceil((attr?.count||0)*1.5))*3),3);
      attr.setUsage(THREE.DynamicDrawUsage);overlay.geometry.setAttribute('position',attr);
    }
    let offset=0;
    for(const tri of triangles)for(const v of tri){attr.array[offset++]=v.x;attr.array[offset++]=v.y;attr.array[offset++]=v.z;}
    attr.needsUpdate=true;overlay.geometry.setDrawRange(0,count);
    overlay.frustumCulled=false;
    undo.disabled=save.disabled=!history.length;
  }
  function hit(e) {
    const world = raycastMapPoint(e.clientX,e.clientY,{mapOnly:true});
    return world && getMultisetAnchor().worldToLocal(world);
  }
  let surfaceIndex, dragFrame=0, pendingMove=null;
  async function indexSurface(){
    const anchor=getMultisetAnchor(),map=anchor.getObjectByName('MapMesh');
    anchor.updateWorldMatrix(true,true);
    const inverse=anchor.matrixWorld.clone().invert(),meshes=[];
    map.traverse(object=>{if(object.isMesh && object.geometry?.attributes.position)meshes.push(object);});
    surfaceIndex=createSurfaceIndex();
    let budget=performance.now();
    for(const mesh of meshes){
      const matrix=new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld);
      const pos=mesh.geometry.attributes.position,indices=mesh.geometry.index;
      const count=indices?indices.count:pos.count;
      for(let i=0;i<count;i+=3){
        const vertices=[0,1,2].map(k=>new THREE.Vector3().fromBufferAttribute(pos,indices?indices.getX(i+k):i+k).applyMatrix4(matrix));
        surfaceIndex.add(...vertices);
        if(i%768===0 && performance.now()-budget>8){
          await new Promise(resolve=>setTimeout(resolve,0));
          if(events.signal.aborted)return;
          budget=performance.now();
        }
      }
    }
  }
  function projectSurface(point) {
    const projected=surfaceIndex?.project(point);
    return projected?new THREE.Vector3(projected.x,projected.y,projected.z):null;
  }
  function brushOutline(center,end) {
    const r=shape.value==='Circle'?Math.max(.1,Math.hypot(end.x-center.x,end.z-center.z)):Math.max(.1,Math.min(10,Number(panel.querySelector('input').value)||.6));
    let brush=[];
    if(shape.value==='Rectangle'){
      const x=Math.min(center.x,end.x),z=Math.min(center.z,end.z),X=Math.max(center.x,end.x),Z=Math.max(center.z,end.z);
      if(X-x<.02 || Z-z<.02)return [];
      brush=[[x,z],[X,z],[X,Z],[x,Z]].map(([a,b])=>new THREE.Vector3(a,center.y,b));
    }else for(let i=0;i<24;i++){const a=i*Math.PI/12;brush.push(new THREE.Vector3(center.x+r*Math.cos(a),center.y,center.z+r*Math.sin(a)));}
    const dx=end.x-center.x,dz=end.z-center.z,length2=dx*dx+dz*dz;
    // The dragged endpoints select the floor/elevation, even across a staircase.
    if(length2>.0001)for(const p of brush){
      const t=Math.max(0,Math.min(1,((p.x-center.x)*dx+(p.z-center.z)*dz)/length2));
      p.y=center.y+(end.y-center.y)*t;
    }
    return brush;
  }
  function stamp(center,end) {
    const brush=brushOutline(center,end);
    if(!brush.length)return;
    const drawn=action.value==='Draw'?surfaceBrush(brush,projectSurface):null;
    if(drawn){
      if(!drawn.length)return;
      // Painting is additive. Never clip existing triangles: a partial surface
      // hit must not erase the rest of the brush footprint or nearby geometry.
      // Use a new array so Undo retains the untouched pre-stroke snapshot.
      triangles=triangles.concat(drawn);
      return;
    }
    const box=new THREE.Box3().setFromPoints(brush);
    box.min.y-=.45;box.max.y+=.45;
    const triBox=new THREE.Box3();
    triangles=triangles.flatMap(t=>box.intersectsBox(triBox.setFromPoints(t))?subtract(t,brush):[t]);
  }
  function pointer(e) {
    if(busy || action.value==='Orbit' || !overlay)return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.type==='pointermove'){
      pendingMove={type:e.type,clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,stopImmediatePropagation(){},preventDefault(){}};
      if(!dragFrame)dragFrame=requestAnimationFrame(()=>{dragFrame=0;const move=pendingMove;pendingMove=null;if(move)processPointer(move);});
      return;
    }
    cancelAnimationFrame(dragFrame);dragFrame=0;pendingMove=null;
    processPointer(e);
  }
  function processPointer(e) {
    if(busy || action.value==='Orbit' || !overlay)return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.type==='pointercancel'){if(start){triangles=snapshot;start=null;repaint();}return;}
    const point=hit(e);
    if(action.value==='Set start'||action.value==='Set end'){
      if(e.type==='pointerdown'&&point)endpoint(action.value==='Set start'?'start':'end',point);
      return;
    }
    if(e.type==='pointerdown' && point){canvas.setPointerCapture(e.pointerId);start=last=point;snapshot=triangles;}
    if(point){
      outline.geometry.dispose();
      outline.geometry=new THREE.BufferGeometry().setFromPoints(brushOutline(start||point,point));
      outline.visible=true;
    }
    if(!start)return;
    if(point && shape.value==='Pencil' && (e.type!=='pointermove' || last.distanceTo(point)>=Math.max(.1,Number(panel.querySelector('input').value)*.3))){
      const count=Math.max(1,Math.ceil(last.distanceTo(point)/Math.max(.1,Number(panel.querySelector('input').value)*.6)));
      for(let i=1;i<=count;i++){const p=last.clone().lerp(point,i/count);stamp(p,p);}
      last=point;repaint();
    }
    if(e.type==='pointerup'){
      if(point && shape.value!=='Pencil')stamp(start,point);
      if(snapshot!==triangles){history.push(snapshot);if(history.length>12)history.shift();}
      start=null;outline.visible=false;repaint();
    }
  }
  undo.onclick=()=>{if(history.length){triangles=history.pop();repaint();}};
  function dispose(){events.abort();worker?.terminate();for(const job of jobs.values())job.reject(Error('Editor closed'));jobs.clear();clearRoute();for(const m of [startMarker,endMarker])if(m){m.removeFromParent();m.material.map.dispose();m.material.dispose();}cancelAnimationFrame(dragFrame);pendingMove=null;surfaceIndex=null;overlay?.removeFromParent();overlay?.geometry.dispose();overlay?.material.dispose();outline?.removeFromParent();outline?.geometry.dispose();outline?.material.dispose();panel.remove();}
  const mayLeave=()=>!history.length || confirm('Discard unsaved mesh edits?');
  panel.querySelector('[data-close]').onclick=()=>{if(!busy && mayLeave()){dispose();location.assign('/access');}};
  async function load(){
    status.textContent='Loading MultiSet and the uploaded mesh…';
    await mapReady;
    if(events.signal.aborted)return;
    if(!getMultisetAnchor()?.getObjectByName('MapMesh'))throw Error('The MultiSet map is unavailable.');
    if(getPoiType()!==selected.project)throw Error('Open this mesh from its project in Access.');
    const meshes=(await fetchAllMedia({poiType:selected.project})).filter(isNavmeshMediaRow);
    row=meshes.find(item=>String(item.id)===String(selected.id));
    if(!row)throw Error('Selected upload could not be found.');
    const selector=panel.querySelector('[data-profile]');
    selector.value=navmeshProfile(row);
    for(const option of selector.options){
      option.disabled=!meshes.some(item=>navmeshProfile(item)===option.value);
      if(option.disabled)option.textContent+=' · not uploaded';
    }
    selector.onchange=()=>{
      if(busy || !mayLeave()){selector.value=navmeshProfile(row);return;}
      const matches=meshes.filter(item=>navmeshProfile(item)===selector.value);
      const next=matches.find(item=>item.is_active!==false)||matches[0];
      sessionStorage.setItem('navme-edit-mesh',JSON.stringify({...selected,id:next.id}));
      dispose();
      mountNavmeshEditor();
    };
    selector.disabled=false;
    const response=await fetch(resolveMediaDisplayUrl(row)||row.media_url);
    if(!response.ok)throw Error('Could not download the selected mesh.');
    let bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes[0]===31 && bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    await init();
    const mesh=importNavMesh(bytes).navMesh;
    try{
      links=elevatorLinks(mesh);
      for(let i=0;i<mesh.getMaxTiles();i++){
        const header=mesh.getTile(i).header();
        if(header){clearance=header.walkableHeight();climb=header.walkableClimb();break;}
      }
      const [pos,idx]=getNavMeshPositionsAndIndices(mesh,65535);
      triangles=[];
      for(let i=0;i<idx.length;i+=3)triangles.push(idx.slice(i,i+3).map(k=>new THREE.Vector3().fromArray(pos,3*k)));
    }finally{mesh.destroy();}
    if(events.signal.aborted)return;
    status.textContent='Preparing surface drawing…';
    await indexSurface();
    if(events.signal.aborted)return;
    overlay=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:0x19d59d,transparent:true,opacity:.62,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-3}));
    outline=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffc247,depthTest:false}));
    outline.renderOrder=100;
    action.onchange=()=>{outline.visible=false;};
    getMultisetAnchor().add(overlay,outline);repaint();
    setBusy(false);
    canvas=getCanvas();
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])canvas.addEventListener(type,pointer,{capture:true,signal:events.signal});
    status.textContent='Draw follows the building surface, including stairs and ramps. Drag along the stairs to extend the mesh. Orbit to change the view.';
  }
  save.onclick=async()=>{
    if(busy||!overlay)return;
    setBusy(true);
    try{
      status.textContent='Building the edited mesh…';
      const {bytes}=await runMeshJob('save');
      const file=new File([bytes],'edited-'+Date.now()+'.navmesh');
      const packed=await compressNavmeshFile(file);
      const uploaded=await uploadProjectMedia(packed.file,selected.project,navmeshProfile(row)==='step_free'?'navmesh_stepfree':'navmesh');
      const current=(await fetchAllMedia({poiType:selected.project})).find(r=>String(r.id)===String(row.id));
      if(!current || current.media_url!==row.media_url)throw Error('This mesh was replaced. Reopen it from Access.');
      const updated=await updateMediaRow(row.id,{media_url:uploaded.publicUrl,metadata:{...current.metadata,compression:packed.compressed?'gzip':'none',original_file_name:file.name}});
      if(!updated?.length)throw Error('The mesh update was not saved. Check project access and retry.');
      row.media_url=uploaded.publicUrl;
      history.length=0;status.textContent='Updated the selected mesh. Showing the rebuilt walkable surface.';
    }catch(e){status.textContent=e.message;}finally{if(!events.signal.aborted)setBusy(false);}
  };
  load().catch(e=>status.textContent=e.message);
}
