import * as THREE from 'three';
import { init, importNavMesh, exportNavMesh, getNavMeshPositionsAndIndices } from 'recast-navigation';
import { generateTiledNavMesh } from '@recast-navigation/generators';
import { getCanvas, getMultisetAnchor, raycastMapPoint } from '../ar/scene.js';
import { fetchAllMedia, updateMediaRow } from '../services/supabase.js';
import { compressNavmeshFile, uploadProjectMedia } from '../services/media-storage.js';
import { navmeshProfile, resolveMediaDisplayUrl } from '../ar/media.js';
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

export function mountNavmeshEditor() {
  const selected=JSON.parse(sessionStorage.getItem('navme-edit-mesh') || 'null');
  if (!selected || document.querySelector('#navmesh-editor')) return;
  const panel=document.createElement('section');
  panel.id='navmesh-editor';
  panel.style.cssText='position:fixed;z-index:1001;right:12px;top:75px;background:white;color:#172033;padding:12px;border-radius:12px;max-width:300px;box-shadow:0 2px 14px #0003';
  panel.innerHTML='<strong>Update navigation mesh</strong><p><select aria-label="Action"><option>Orbit</option><option>Draw</option><option>Erase</option></select> <select aria-label="Shape"><option>Pencil</option><option>Rectangle</option><option>Circle</option></select> <label>Radius (m) <input type="number" value="0.6" min=".1" max="10" step=".1" style="width:4em"></label></p><button data-undo disabled>Undo</button> <button data-save disabled>Save mesh</button> <button data-close>Close</button><p role="status"></p>';
  document.body.append(panel);
  const [action,shape]=panel.querySelectorAll('select'), status=panel.querySelector('[role=status]');
  const undo=panel.querySelector('[data-undo]'),save=panel.querySelector('[data-save]');
  let row, overlay, outline, canvas, triangles, links, clearance, climb, start, last, snapshot, busy=false;
  const history=[], events=new AbortController();
  function repaint() {
    const coords=[];
    for (const tri of triangles) for (const v of tri) coords.push(v.x,v.y,v.z);
    overlay.geometry.dispose(); overlay.geometry=new THREE.BufferGeometry();
    overlay.geometry.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    undo.disabled=save.disabled=!history.length;
  }
  function hit(e) {
    const world = raycastMapPoint(e.clientX,e.clientY,{mapOnly:true});
    return world && getMultisetAnchor().worldToLocal(world);
  }
  function brushOutline(center,end) {
    const r=shape.value==='Circle'?Math.max(.1,Math.hypot(end.x-center.x,end.z-center.z)):Math.max(.1,Math.min(10,Number(panel.querySelector('input').value)||.6));
    let brush=[];
    if(shape.value==='Rectangle'){
      const x=Math.min(center.x,end.x),z=Math.min(center.z,end.z),X=Math.max(center.x,end.x),Z=Math.max(center.z,end.z);
      if(X-x<.02 || Z-z<.02)return [];
      brush=[[x,z],[X,z],[X,Z],[x,Z]].map(([a,b])=>new THREE.Vector3(a,center.y,b));
    }else for(let i=0;i<24;i++){const a=i*Math.PI/12;brush.push(new THREE.Vector3(center.x+r*Math.cos(a),center.y,center.z+r*Math.sin(a)));}
    return brush;
  }
  function stamp(center,end) {
    const brush=brushOutline(center,end);
    if(!brush.length)return;
    const box=new THREE.Box3().setFromPoints(brush);
    box.min.y-=.45;box.max.y+=.45;
    const triBox=new THREE.Box3();
    triangles=triangles.flatMap(t=>box.intersectsBox(triBox.setFromPoints(t))?subtract(t,brush):[t]);
    if(action.value==='Draw')for(let i=2;i<brush.length;i++)triangles.push([brush[0],brush[i],brush[i-1]]);
  }
  function pointer(e) {
    if(busy || action.value==='Orbit' || !overlay)return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.type==='pointercancel'){if(start){triangles=snapshot;start=null;repaint();}return;}
    const point=hit(e);
    if(e.type==='pointerdown' && point){canvas.setPointerCapture(e.pointerId);start=last=point;snapshot=triangles;}
    if(point){
      outline.geometry.dispose();
      outline.geometry=new THREE.BufferGeometry().setFromPoints(brushOutline(start||point,point));
      outline.visible=true;
    }
    if(!start)return;
    if(point && shape.value==='Pencil'){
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
  panel.querySelector('[data-close]').onclick=()=>{if(busy)return;events.abort();overlay?.removeFromParent();overlay?.geometry.dispose();overlay?.material.dispose();outline?.removeFromParent();outline?.geometry.dispose();outline?.material.dispose();panel.remove();};
  async function load(){
    status.textContent='Loading MultiSet and the uploaded mesh…';
    const deadline=Date.now()+120000;
    while(!getMultisetAnchor()?.getObjectByName('MapMesh') || !getPoiType()){
      if(events.signal.aborted)return;
      if(Date.now()>deadline)throw Error('The MultiSet mesh did not load. Check the project map code and reopen Update mesh.');
      await new Promise(resolve=>setTimeout(resolve,350));
    }
    if(getPoiType()!==selected.project)throw Error('Open this mesh from its project in Access.');
    row=(await fetchAllMedia({poiType:selected.project})).find(item=>String(item.id)===String(selected.id));
    if(!row)throw Error('Selected upload could not be found.');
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
    overlay=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:0x19d59d,transparent:true,opacity:.62,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-3}));
    outline=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffc247,depthTest:false}));
    outline.renderOrder=100;
    action.onchange=()=>{outline.visible=false;};
    getMultisetAnchor().add(overlay,outline);repaint();
    canvas=getCanvas();
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])canvas.addEventListener(type,pointer,{capture:true,signal:events.signal});
    status.textContent='Drag on the floor to draw or erase. Orbit to change the view.';
  }
  save.onclick=async()=>{
    busy=true;save.disabled=undo.disabled=true;
    try{
      status.textContent='Building the edited mesh…';
      await new Promise(resolve=>setTimeout(resolve,30));
      const pos=overlay.geometry.attributes.position.array;
      if(!pos.length)throw Error('The mesh needs a walkable surface.');
      const result=generateTiledNavMesh(pos,Uint32Array.from({length:pos.length/3},(_,i)=>i),{cs:.15,ch:.05,tileSize:64,walkableRadius:0,walkableHeight:Math.max(3,Math.round(clearance/.05)),walkableClimb:Math.max(0,Math.round(climb/.05)),minRegionArea:0,offMeshConnections:links});
      if(!result.success)throw Error(result.error);
      let bytes;
      try{if(!getNavMeshPositionsAndIndices(result.navMesh)[1].length)throw Error('No walkable surface in result.');if(elevatorLinks(result.navMesh).length!==links.length)throw Error('An elevator or off-mesh connection lost its landing. Undo the edit near the landing before saving.');bytes=exportNavMesh(result.navMesh);}finally{result.navMesh.destroy();}
      const file=new File([bytes],'edited-'+Date.now()+'.navmesh');
      const packed=await compressNavmeshFile(file);
      const uploaded=await uploadProjectMedia(packed.file,selected.project,navmeshProfile(row)==='step_free'?'navmesh_stepfree':'navmesh');
      const current=(await fetchAllMedia({poiType:selected.project})).find(r=>String(r.id)===String(row.id));
      if(!current || current.media_url!==row.media_url)throw Error('This mesh was replaced. Reopen it from Access.');
      const updated=await updateMediaRow(row.id,{media_url:uploaded.publicUrl,metadata:{...current.metadata,compression:packed.compressed?'gzip':'none',original_file_name:file.name}});
      if(!updated?.length)throw Error('The mesh update was not saved. Check project access and retry.');
      row.media_url=uploaded.publicUrl;
      history.length=0;status.textContent='Updated the selected mesh.';
    }catch(e){status.textContent=e.message;}finally{busy=false;undo.disabled=save.disabled=!history.length;}
  };
  load().catch(e=>status.textContent=e.message);
}
