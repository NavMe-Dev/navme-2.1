import { scanInputs, openScanEditor } from './navmesh-scan-route.js';
import * as THREE from 'three';
import { showToast } from './toast.js';
import { vegetationColor } from './navmesh-obstacles.mjs';
import { stepFreeSurface, stepFreeLinks } from './navmesh-step-free.mjs';
import { buildBridge, subtract } from './navmesh-bridge.mjs';
import { paintConnectedBrush } from './navmesh-brush.mjs';
import { createSurfaceIndex } from './navmesh-surface-index.mjs';
import { init, importNavMesh, getNavMeshPositionsAndIndices } from 'recast-navigation';
import { flyTo, getCanvas, getCamera, frameCameraToBounds, getMultisetAnchor, raycastMapPoint } from '../ar/scene.js';
import { fetchAllMedia, updateMediaRow, insertNavmeshRow } from '../services/supabase.js';
import { saveEditedMesh } from '../services/media-storage.js';
import { navmeshProfile, resolveMediaDisplayUrl, isNavmeshMediaRow } from '../ar/media.js';
import { getPoiType } from '../config/poi-session.js';

function getEditableMapRoot() {
  const anchor = getMultisetAnchor();
  return anchor?.getObjectByName('MapMesh') || anchor?.getObjectByName('triple-mapset');
}

function elevatorLinks(mesh) {
  const links = [];
  for (let i=0;i<mesh.getMaxTiles();i++) {
    const tile=mesh.getTile(i), header=tile.header();
    for (let j=0;j<(header?.offMeshConCount() || 0);j++) {
      const link=tile.offMeshCons(j), poly=tile.polys(link.poly());
      // A local layer's coincident seams belong to its strip, not elevators.
      if((poly.areaAndType()&63)===62 && link.userId()===0)continue;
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
  panel.style.cssText='position:fixed;z-index:1001;right:12px;top:12px;background:white;color:#172033;padding:12px;border-radius:12px;width:min(320px,calc(100vw - 48px));max-height:calc(100dvh - 48px);overflow:auto;box-shadow:0 2px 14px #0003';
  panel.innerHTML='<strong>Update navigation mesh</strong><p><label>Route mesh <select data-profile disabled><option value="default">Normal route (stairs allowed)</option><option value="step_free">No stairs (accessible route)</option></select></label></p><p><label><input type="checkbox" data-wireframe> Wireframe</label> <button data-generate type="button">Generate from building</button></p><p><button data-fit disabled>Fit mesh</button> <label><input data-xray type="checkbox" checked> Show through building</label></p><p><select aria-label="Action"><option>Orbit</option><option>Go to</option><option value="Bridge">Bridge</option><option>Draw</option><option>Erase</option><option>Set start</option><option>Set end</option><option>Elevator stop</option><option>Pick drawing height</option></select> <select aria-label="Shape"><option>Pencil</option><option>Rectangle</option><option>Circle</option></select> <label>Radius (m) <input type="number" value="0.6" min=".1" max="10" step=".1" style="width:4em"></label></p><button type="button" data-bridge disabled>Bridge gap</button><div data-bridge-tools hidden style="background:#e5f7fa;padding:10px;border-radius:8px;margin:8px 0"><label>Width (m) <input data-bridge-width type="number" min=".6" max="10" step=".1" value="1.2" style="width:5em"></label><p data-bridge-message aria-live="polite"></p><button type="button" data-join disabled>Join mesh</button> <button type="button" data-cancel-bridge>Cancel</button></div><p><label>Draw on <select data-draw-mode><option value="surface">Building surface</option><option value="space">Space / bridge gap</option></select></label></p><p data-plane-settings hidden><label>Height Y (m) <input data-height type="number" value="0" step=".05" style="width:5em"></label> <button data-pick-height>Pick floor height</button><br><small>Pick a floor first, then draw across the gap at that height. Use Orbit to change the viewing angle.</small></p><p><label>Generation <select data-quality><option value="fast">Fast (15 cm grid)</option><option value="detail">Detailed (7.5 cm grid)</option></select></label></p><div style="border-top:1px solid #ddd;padding:8px 0"><button type="button" data-goto disabled>Go to</button><p><strong>Test route</strong></p><div data-poi-endpoints hidden><label>From <select data-poi="start" disabled><option value="">Select POI</option></select></label> <label>To <select data-poi="end" disabled><option value="">Select POI</option></select></label></div><p style="display:flex;gap:6px;margin:6px 0"><button data-start disabled>Set Start</button><button data-end disabled>Set End</button><button data-navigate disabled>Navigate</button></p><label><input type="checkbox" data-widths> Road orientations</label><br><small data-width-key hidden>Cyan: measured width · White cross: midpoint · Orange cross: incomplete sample</small><br><small data-endpoints>Choose Start and End on the mesh.</small><p data-route-status aria-live="polite" style="margin:6px 0"></p></div><details open><summary>Elevators</summary><small>Place stops on each floor landing. Orbit to change floors, then choose Elevator stop to continue.</small><p><button data-elevator>Add elevator</button> <button data-finish-elevator disabled>Finish stops</button> <button data-cancel-elevator disabled>Cancel</button></p><div data-stops></div><div data-elevators></div></details><button data-undo disabled>Undo</button> <button data-save disabled>Save mesh</button> <button data-close>Close</button><p role="status"></p>';
  if (selected?.surface === 'uncc' || selected?.project === 'combined-local') {
    const floorEditor = document.createElement('a');
    floorEditor.href = '/campus-model/floor-editor.html';
    floorEditor.target = '_blank';
    floorEditor.rel = 'noopener';
    floorEditor.textContent = 'Open floor editor';
    panel.querySelector('strong').after(document.createElement('br'), floorEditor);
  }
  document.body.append(panel);
  const [action,shape]=panel.querySelectorAll('select[aria-label]'), status=panel.querySelector('[role=status]');
  const undo=panel.querySelector('[data-undo]'),save=panel.querySelector('[data-save]'),generate=panel.querySelector('[data-generate]'),wireframe=panel.querySelector('[data-wireframe]');
  let savedBytes, loadedMeshUrl;
  // Triangle arrays are immutable between strokes. Keep their exact
  // serialized surface for route tests, bridge additions, save and undo.
  const exactSurfaces=new WeakMap();
  function rememberSurface(bytes){
    exactSurfaces.set(triangles,{bytes,links,count:links.length});
  }
  function exactSurface(){
    const value=exactSurfaces.get(triangles);
    return value?.links===links && value.count===links.length?value.bytes:null;
  }
  let row, overlay, outline, canvas, triangles, generatedSurfaceTriangles, links=[], clearance=1.6, climb=.25, start, last, snapshot, busy=false;
  const drawMode=panel.querySelector('[data-draw-mode]'),heightInput=panel.querySelector('[data-height]'),quality=panel.querySelector('[data-quality]');
  let profileSelect, dirty=false;
  let elevators=[], draftStops=null, stairCuts=[];
  const elevatorVisuals=new THREE.Group();
  getMultisetAnchor().add(elevatorVisuals);
  const history=[], events=new AbortController();
  const navigate=panel.querySelector('[data-navigate]'),routeStatus=panel.querySelector('[data-route-status]');
  let routeStart=null,routeEnd=null,startMarker=null,endMarker=null,routeLine=null,revision=0;
  let obstacleFaces;
  let worker=null,jobId=0,builtRevision=-1,generatedPreviewRevision=-1;
  const jobs=new Map();
  const sharedCampus=selected.surface==='uncc' && selected.project==='Uncc_Navme';
  if(sharedCampus){
    const note=document.createElement('p');
    note.textContent='Save mesh publishes this profile to UNCC wayfinding. Recalculate a route to see the change.';
    undo.before(note);
  }
  const bridgeTools=panel.querySelector('[data-bridge-tools]');
  const bridgeButton=panel.querySelector('[data-bridge]');
  const bridgeWidth=panel.querySelector('[data-bridge-width]');
  const bridgeApply=panel.querySelector('[data-join]');
  const bridgeMessage=panel.querySelector('[data-bridge-message]');
  const bridgePreview=new THREE.Group();
  getMultisetAnchor().add(bridgePreview);
  let bridgeA=null, bridgeB=null, bridgePatch=null, bridgeSpan=null;

  function clearBridgePreview(){
    for(const item of [...bridgePreview.children]){
      item.removeFromParent();
      item.geometry.dispose();
      item.material.dispose();
    }
    bridgePatch=null;
    bridgeApply.disabled=true;
  }
  function previewBridge(){
    clearBridgePreview();
    for(const point of [bridgeA,bridgeB]){
      if(!point)continue;
      const dot=new THREE.Mesh(new THREE.SphereGeometry(.15,16,10),
        new THREE.MeshBasicMaterial({color:0xffffff,depthTest:false,depthWrite:false,transparent:true}));
      dot.position.copy(point);
      dot.renderOrder=112;
      bridgePreview.add(dot);
    }
    if(!bridgeA || !bridgeB){
      bridgeMessage.textContent=bridgeA ? 'Click the red surface across the gap.' :
        'Click the red walkable surface just inside the first edge.';
      return;
    }
    try{
      const patch=buildBridge(bridgeA,bridgeB,bridgeWidth.valueAsNumber,profileSelect.value,{
        surface:walkableIndex(),cellSize:quality.value==='detail'?.075:.15
      });
      bridgeSpan=patch;
      bridgePatch=patch.triangles.map(tri=>tri.map(p=>new THREE.Vector3().copy(p)));
      const strip=new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(bridgePatch.flat()),
        new THREE.MeshBasicMaterial({color:0x00d4e5,side:THREE.DoubleSide,depthTest:false,depthWrite:false,transparent:true,opacity:.83}));
      strip.renderOrder=111;
      bridgePreview.add(strip);
      bridgeMessage.textContent=patch.length.toFixed(2)+' m across, '+patch.slope.toFixed(1)+' degrees. Click again to move the far end.';
      bridgeApply.disabled=false;
    }catch(error){bridgeMessage.textContent=error.message;}
  }
  function setBridgeMode(active){
    clearBridgePreview();
    bridgeA=bridgeB=null;
    bridgeTools.hidden=!active;
    panel.querySelector('details').inert=active;
    outline.visible=false;
    if(active){
      clearRoute();
      previewBridge();
      status.textContent='Only bridge real, walkable gaps. Check for walls and floor changes.';
    }
    setBusy(false);
  }
  bridgeButton.onclick=()=>{
    action.value='Bridge';
    setBridgeMode(true);
  };
  bridgeWidth.oninput=previewBridge;
  panel.querySelector('[data-cancel-bridge]').onclick=()=>{
    action.value='Orbit';
    setBridgeMode(false);
    status.textContent='Bridge canceled.';
  };
  bridgeApply.onclick=async()=>{
    if(busy || !bridgePatch)return;
    const previous=triangles,wasDirty=dirty;
    setBusy(true);
    bridgeMessage.textContent='Checking the local bridge in both directions...';
    try{
      // Pending freehand/elevator edits need their own baseline first.
      if(!exactSurface())rememberSurface((await runMeshJob('save')).bytes);
      if(events.signal.aborted)return;
      const result=await runMeshJob('bridge-local',bridgeA,bridgeB);
      if(events.signal.aborted)return;
      history.push({triangles:previous,dirty:wasDirty,stairCuts});
      triangles=previous.concat(bridgePatch);
      rememberSurface(result.bytes);
      invalidateRoute();
      builtRevision=-1;
      if(bridgeSpan.stairCut)stairCuts=[...stairCuts,bridgeSpan.stairCut];
      if(history.length>12)history.shift();
      dirty=true;
      action.value='Orbit';
      setBridgeMode(false);
      status.textContent='Bridge joined locally. Checked in both directions. Undo to remove it or Save mesh to publish.';
    }catch(error){
      if(events.signal.aborted)return;
      bridgeMessage.textContent='Bridge not applied. '+error.message;
    }finally{if(!events.signal.aborted)setBusy(false);}
  };

  const widths=panel.querySelector('[data-widths]');
  let widthLines=null;
  widths.onchange=()=>{
    if(widthLines)widthLines.visible=widths.checked;
    panel.querySelector('[data-width-key]').hidden=!widths.checked;
  };
  function drawWidths(samples){
    const vertices=[],colors=[];
    const line=(x,z,u,v,y,color)=>{
      vertices.push(x,y,z,u,y,v);
      colors.push(...color,...color);
    };
    for(const {p,nx,nz,left,right} of samples){
      // The cross section normal is (-dz, dx), so (nz, -nx) points forward.
      for(const side of [-1,1]){
        line(p.x+.26*nz,p.z-.26*nx,p.x-.21*nz+side*.28*nx,p.z+.21*nx+side*.28*nz,p.y+.18,[1,.94,.12]);
      }
      const full=left!=null && right!=null;
      const offset=full?(left-right)/2:0;
      const x=p.x+(nx||0)*offset,z=p.z+(nz||0)*offset,y=p.y+.11;
      if(full)line(p.x+nx*left,p.z+nz*left,p.x-nx*right,p.z-nz*right,y,[0,1,1]);
      const tint=full?[1,1,1]:[1,.35,0];
      line(x-.18,z-.18,x+.18,z+.18,y,tint);
      line(x-.18,z+.18,x+.18,z-.18,y,tint);
    }
    if(!vertices.length)return;
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    widthLines=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
    widthLines.renderOrder=106;widthLines.visible=widths.checked;getMultisetAnchor().add(widthLines);
  }
  function clearRoute(){
    if(widthLines){widthLines.removeFromParent();widthLines.geometry.dispose();widthLines.material.dispose();widthLines=null;}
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
  let scanEditor=null;
  const scanButton=document.createElement('button');
  scanButton.type='button';scanButton.disabled=true;scanButton.textContent='Scan point route';
  scanButton.style.cssText='width:100%;background:#07506d;color:white;padding:8px;border:none;border-radius:8px;margin-bottom:6px';
  const routePois=new Map();
  const poiFields=panel.querySelector('[data-poi-endpoints]');
  if(selected.surface==='uncc'||selected.project==='combined-local'){
    poiFields.hidden=false;
    navigate.parentElement.after(scanButton);
    (async()=>{
      const directoryUrl='/wayfinding/department-categories.js';
      await import(/* @vite-ignore */ directoryUrl);
      const api=['localhost','127.0.0.1'].includes(location.hostname)?'/api/v1/public/':'https://wayfinding.navme.space/api/v1/public/';
      const response=await fetch(api+'dashboard/buildings/uncc-main-campus/viewer-data');
      if(!response.ok)throw Error('Could not load POIs');
      const publication=await response.json();
      const rows=[...publication.pois,...(publication.facilities||[]),...(window.WF_LOCAL_POI_ADDITIONS?.pois||[]),...(window.combinedEditorPois||[])];
      window.applyUnccPoiDirectory(rows,publication.categories||[]);
      const entries=new Map(rows.filter(p=>[p.x,p.y,p.z].every(Number.isFinite)).map(p=>[String(p.id),p]));
      for(const [id,p] of entries)routePois.set(id,{id,name:p.name,x:p.x,y:p.y,z:p.z,camera_viewpoint:p.camera_viewpoint});
      for(const field of poiFields.querySelectorAll('select')){
        field.style.maxWidth='100%';
        for(const p of [...entries.values()].sort((a,b)=>a.name.localeCompare(b.name)))field.add(new Option(p.name,p.id));
        field.onchange=()=>{const p=entries.get(field.value);if(!p)return;
          const v=window.combinedRouteEntrances?.[p.id]||p;endpoint(field.dataset.poi,new THREE.Vector3(v.x,v.y,v.z),true);};
      }
    })().catch(()=>{poiFields.append(' POIs unavailable. Pick points on the mesh.');});
  }
  function endpoint(which,point,fromPoi=false){
    if(!fromPoi)poiFields.querySelector('[data-poi="'+which+'"]').value='';
    clearRoute();
    if(which==='start'){routeStart=point.clone();startMarker=marker(point,'Start','#15803d',startMarker);}
    else{routeEnd=point.clone();endMarker=marker(point,'End','#dc2626',endMarker);}
    const coords=p=>p?[p.x,p.y,p.z].map(n=>n.toFixed(1)).join(', '):'not set';
    panel.querySelector('[data-endpoints]').textContent='Start: '+coords(routeStart)+' · End: '+coords(routeEnd);
    scanButton.disabled=!!draftStops || !(routeStart&&routeEnd);
    navigate.disabled=!(routeStart&&routeEnd);routeStatus.textContent=routeStart&&routeEnd?'Click Navigate to test the edited mesh.':'Choose the other endpoint.';
    action.value='Orbit';outline.visible=false;
  }
  panel.querySelector('[data-goto]').onclick=()=>{
    if(busy||!overlay)return;
    action.value='Go to';outline.visible=false;
    status.textContent='Click the map or navigation mesh to move the camera there.';
  };
  function goToClick(event){
    const camera=getCamera(),rect=getCanvas().getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const ray=new THREE.Raycaster();
    camera.updateMatrixWorld();overlay.updateWorldMatrix(true,false);
    ray.setFromCamera(new THREE.Vector2(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height),camera);
    const floor=ray.intersectObject(overlay,false)[0];
    const building=getEditableMapRoot();
    const surface=building&&ray.intersectObject(building,true).find(h=>h.object.isMesh && h.object.visible);
    const hit=floor&&(!surface||floor.distance<=surface.distance+.1)?floor:surface;
    if(!hit){status.textContent='Click a visible building surface or navigation mesh.';return;}
    const offset=camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-5);
    const target=hit.point;
    flyTo(target.x,target.y,target.z,{endTarget:target,endPos:target.clone().add(offset),durationMs:450});
    action.value='Orbit';status.textContent='Camera moved to the selected point.';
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
    overlay.geometry.computeBoundingBox();overlay.geometry.computeBoundingSphere();
    overlay.visible=true;overlay.frustumCulled=false;
  }
  function fitMesh(){
    if(!overlay?.geometry.getAttribute('position')?.count)return;
    overlay.geometry.computeBoundingBox();overlay.updateWorldMatrix(true,false);
    const bounds=overlay.geometry.boundingBox.clone().applyMatrix4(overlay.matrixWorld);
    frameCameraToBounds(bounds,{rightInset:panel.getBoundingClientRect().width+24});
  }
  panel.querySelector('[data-fit]').onclick=fitMesh;
  panel.querySelector('[data-xray]').onchange=e=>{if(overlay)overlay.material.depthTest=!e.target.checked;};
  function runMeshJob(kind,from=routeStart,to=routeEnd,scanInput){
    if(!worker){
      worker=new Worker(new URL('./navmesh-editor-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{const job=jobs.get(data.id);if(!job)return;jobs.delete(data.id);if(job.revision===revision)showBuiltMesh(data.preview);if(data.error)job.reject(Error(data.error));else{builtRevision=job.buildKey;job.resolve(data);}};
      worker.onerror=()=>{for(const job of jobs.values())job.reject(Error('Mesh processing failed. Try again.'));jobs.clear();worker.terminate();worker=null;builtRevision=-1;};
    }
    const id=++jobId,data={id,action:kind,scanInput,revision,profile:profileSelect.value,from,to,clearance,climb,links:kind==='build'?[]:links,cellSize:quality.value==='detail'?.075:.15,elevatorIds:elevators.flatMap(group=>group.linkIds)};
    const buildKey=revision+(kind!=='build'&&links.length?':linked':'');
    data.revision=buildKey;
    const transfers=[];
    const exact=kind==='build'?null:exactSurface();
    if(kind==='bridge-local' || (exact && builtRevision!==buildKey)){
      data.baseBytes=exact.slice();
      transfers.push(data.baseBytes.buffer);
      if(kind==='bridge-local'){
        data.bridgePatch=Float32Array.from(bridgePatch.flat().flatMap(p=>[p.x,p.y,p.z]));
        transfers.push(data.bridgePatch.buffer);
      }
    }else if(builtRevision!==buildKey){
      // The overlay may show the baked/indexed result; always build from edits.
      if(generatedPreviewRevision===revision)data.positions=generatedSurfaceTriangles.slice();
      else if(triangles instanceof Float32Array)data.positions=triangles.slice();
      else{data.positions=new Float32Array(triangles.length*9);let at=0;
        for(const tri of triangles)for(const p of tri){data.positions[at++]=p.x;data.positions[at++]=p.y;data.positions[at++]=p.z;}
      }
      if(data.positions && (triangles===generatedSurfaceTriangles || generatedPreviewRevision===revision))data.obstacleFaces=obstacleFaces;
      transfers.push(data.positions.buffer);
    }
    return new Promise((resolve,reject)=>{jobs.set(id,{resolve,reject,revision,buildKey});worker.postMessage(data,transfers);});
  }
  function setBusy(value){
    busy=value;
    const bridging=!bridgeTools.hidden;
    bridgeButton.disabled=value||!overlay||!!draftStops||bridging;
    action.querySelector('[value="Bridge"]').disabled=!!draftStops;
    bridgeWidth.disabled=panel.querySelector('[data-cancel-bridge]').disabled=value;
    bridgeApply.disabled=value||!bridgePatch;
    action.disabled=value;
    value=value||bridging;
    shape.disabled=value;panel.querySelector('[data-profile]').disabled=value;
    for(const which of ['start','end'])panel.querySelector('[data-'+which+']').disabled=value||!overlay;
    panel.querySelector('[data-goto]').disabled=value||!overlay;
    for(const field of poiFields.querySelectorAll('select'))field.disabled=value||!overlay;
    navigate.disabled=value||!routeStart||!routeEnd;
    scanButton.disabled=navigate.disabled||!!draftStops;
    undo.disabled=value||!history.length;save.disabled=value||!dirty;
    for(const button of panel.querySelectorAll('[data-elevator],[data-finish-elevator],[data-cancel-elevator]'))button.disabled=value||(button.hasAttribute('data-elevator')?!!draftStops:!draftStops);
    panel.querySelector('[data-fit]').disabled=value||!overlay?.geometry.getAttribute('position')?.count;
    generate.disabled=value;quality.disabled=value;drawMode.disabled=value;heightInput.disabled=value;panel.querySelector('[data-pick-height]').disabled=value||!overlay;
  }
  navigate.onclick=()=>navigateRoute(false);
  scanButton.onclick=()=>navigateRoute(true);
  async function navigateRoute(editScans){
    if(busy||!routeStart||!routeEnd)return;setBusy(true);clearRoute();routeStatus.textContent='Checking the edited mesh…';
    try{
      const poi=which=>routePois.get(poiFields.querySelector('[data-poi="'+which+'"]').value);
      if(editScans){action.value='Orbit';outline.visible=false;routeStatus.textContent='Finding scan stops on the route...';}
      const input=editScans?await scanInputs(poi('start'),poi('end')):undefined;
      if(events.signal.aborted)return;
      const result=await runMeshJob(editScans?'scan-route':'route',routeStart,routeEnd,input);
      if(events.signal.aborted)return;
      drawWidths(result.measurements||[]);
      const points=result.path.map(p=>new THREE.Vector3(p.x,p.y+.08,p.z));
      // Tube width is visible on mobile, unlike platform-dependent line widths.
      if(points.length>1){const path=new THREE.CurvePath();for(let i=1;i<points.length;i++)path.add(new THREE.LineCurve3(points[i-1],points[i]));
        routeLine=new THREE.Mesh(new THREE.TubeGeometry(path,Math.min(4096,Math.max(points.length*3,Math.ceil(result.metres*4))),.08,8,false),new THREE.MeshBasicMaterial({color:0xfffa72,transparent:true,opacity:1,depthTest:false,depthWrite:false,toneMapped:false}));
        routeLine.renderOrder=105;getMultisetAnchor().add(routeLine);}
      startMarker=marker(new THREE.Vector3(result.start.x,result.start.y,result.start.z),'Start','#15803d',startMarker);
      endMarker=marker(new THREE.Vector3(result.end.x,result.end.y,result.end.z),'End','#dc2626',endMarker);
      routeStatus.textContent='Connected route · '+result.metres.toFixed(1)+' m · '+(profileSelect.value==='step_free'?'Without stairs':'Stairs allowed')+(dirty?'. Save mesh to publish these edits.':'.');
      if(editScans){
        const camera=getCamera();
        scanEditor=await openScanEditor({panel,input,route:result.scanRoute,profile:profileSelect.value,
          copies:row?.metadata?.route_scan_copies,anchor:getMultisetAnchor(),canvas:getCanvas(),camera,signal:events.signal,
          options:selection=>runMeshJob('scan-options',routeStart,routeEnd,selection),
          focus:target=>{
            const offset=camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-10);
            flyTo(target.x,target.y,target.z,{endTarget:target,endPos:target.clone().add(offset),durationMs:400});
          },
          onClose:()=>{scanEditor=null;startMarker.visible=endMarker.visible=true;}
        });
        if(scanEditor)startMarker.visible=endMarker.visible=false;
      }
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
    overlay.geometry.boundingBox=null;overlay.geometry.boundingSphere=null;
    overlay.frustumCulled=false;
    undo.disabled=!history.length;save.disabled=!dirty;
  }
  function hit(e) {
    if(['Bridge','Set start','Set end','Elevator stop','Pick drawing height'].includes(action.value)&&overlay){
      const rect=getCanvas().getBoundingClientRect(),ray=new THREE.Raycaster(),camera=getCamera();
      camera.updateMatrixWorld();overlay.updateWorldMatrix(true,false);
      ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);
      let intersection=ray.intersectObject(overlay,false)[0];
      // Thin triangle tips can be smaller than a finger or a pointer. Only
      // snap to another red surface, never to the building underneath it.
      if(!intersection && action.value==='Bridge'){
        const originRay=ray.ray.clone();
        for(const radius of [4,9,15]){
          for(let k=0;k<8;k++){
            const dx=radius*Math.cos(k*Math.PI/4),dy=radius*Math.sin(k*Math.PI/4);
            ray.setFromCamera(new THREE.Vector2((e.clientX+dx-rect.left)/rect.width*2-1,
              1-(e.clientY+dy-rect.top)/rect.height*2),camera);
            const candidate=ray.intersectObject(overlay,false)[0];
            if(candidate && originRay.distanceToPoint(candidate.point)<.25){
              intersection=candidate;break;
            }
          }
          if(intersection)break;
        }
      }
      if(intersection)return getMultisetAnchor().worldToLocal(intersection.point);
      if(action.value!=='Pick drawing height')return null;
    }
    if(drawMode.value==='space'&&(action.value==='Draw'||action.value==='Erase')){
      const height=Number(heightInput.value);if(!Number.isFinite(height))return null;
      const rect=getCanvas().getBoundingClientRect(),camera=getCamera(),anchor=getMultisetAnchor();
      camera.updateMatrixWorld();anchor.updateWorldMatrix(true,false);
      const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);
      ray.ray.applyMatrix4(anchor.matrixWorld.clone().invert());
      return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-height),new THREE.Vector3());
    }
    const world=raycastMapPoint(e.clientX,e.clientY,{mapOnly:true});
    const anchor=getMultisetAnchor();
    const point=world && anchor.worldToLocal(world);
    if(action.value!=='Draw')return point;
    if(point && (!start || Math.abs(point.y-last.y)<1.5))return point;
    // Continue a stroke over missing building geometry on its current floor.
    const rect=getCanvas().getBoundingClientRect(),ray=new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),getCamera());
    if(!start){
      const landing=ray.intersectObject(overlay,false)[0];
      return landing ? anchor.worldToLocal(landing.point) : null;
    }
    ray.ray.applyMatrix4(anchor.matrixWorld.clone().invert());
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-last.y),new THREE.Vector3());
  }
  let surfaceIndex, dragFrame=0, pendingMove=null;
  async function indexSurface(){
    const anchor=getMultisetAnchor(),map=getEditableMapRoot();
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
  function applyWireframe(value) {
    const map=getEditableMapRoot();
    map?.traverse(object=>{if(object.material)for(const material of (Array.isArray(object.material)?object.material:[object.material]))if('wireframe' in material)material.wireframe=value;});
  }
  async function collectSurfaceTriangles() {
    const anchor=getMultisetAnchor(),map=getEditableMapRoot();
    if(!map)return [];
    anchor.updateWorldMatrix(true,true);
    const inverse=anchor.matrixWorld.clone().invert(),meshes=[];
    map.traverse(object=>{if(object.isMesh&&object.geometry?.attributes?.position)meshes.push(object);});
    const count=meshes.reduce((sum,object)=>sum+(object.geometry.index?.count||object.geometry.attributes.position.count),0);
    const result=new Float32Array(count*3),point=new THREE.Vector3();let at=0;
    obstacleFaces=new Uint8Array(count/3);
    let budget=performance.now();
    for(const object of meshes){
      const position=object.geometry.attributes.position,index=object.geometry.index;
      // Keep the building transform, including the campus Z-up to Y-up rotation.
      const matrix=new THREE.Matrix4().multiplyMatrices(inverse,object.matrixWorld);
      const colors=object.geometry.attributes.color;
      const materials=Array.isArray(object.material)?object.material:[object.material];
      const obstacleName=/\b(grass|lawn|turf|bush(?:es)?|shrub(?:s)?|hedge|table(?:top)?s?)\b/i;
      const namedObstacle=name=>obstacleName.test(String(name||'').replace(/[_-]/g,' '));
      const objectBlocked=namedObstacle(object.name);
      const groups=object.geometry.groups;
      let group=0;
      const count=index?index.count:position.count;
      for(let i=0;i+2<count;i+=3){
        while(group+1<groups.length && i>=groups[group].start+groups[group].count)group++;
        const face=at/9;
        let green=0;
        for(let k=0;k<3;k++){const vertex=index?index.getX(i+k):i+k;
          if(colors && vegetationColor(colors.getX(vertex),colors.getY(vertex),colors.getZ(vertex)))green++;
          point.fromBufferAttribute(position,vertex).applyMatrix4(matrix);result[at++]=point.x;result[at++]=point.y;result[at++]=point.z;}
        obstacleFaces[face]=objectBlocked || namedObstacle(materials[groups[group]?.materialIndex||0]?.name) || green>=2;
        if(i%768===0&&performance.now()-budget>8){
          await new Promise(resolve=>setTimeout(resolve,0));
          if(events.signal.aborted)throw Error('Editor closed');
          budget=performance.now();
        }
      }
    }
    // Retain walls/ceilings: Recast needs them for obstacles and headroom.
    return result;
  }
  async function readProfile(source,profile){
    let url=source && (resolveMediaDisplayUrl(source)||source.media_url);
    let groups=source?.metadata?.elevators||[];
    if(sharedCampus){
      if(source?.metadata?.mapset==='uncc-abc' && source.metadata.editor_published)url=source.media_url;
      else{
        const response=await fetch('/triple/profiles.json',{cache:'no-store'});
        if(!response.ok)throw Error('Combined mesh profiles could not load ('+response.status+').');
        const fallback=(await response.json()).find(item=>item.id===profile);
        url=fallback?.media_url;groups=fallback?.metadata?.elevators||[];
      }
    }
    if(!url)throw Error('Save the normal mesh first, then generate the no-stairs mesh.');
    const response=await fetch(url,{cache:'no-store'});
    if(!response.ok)throw Error('Could not download the selected mesh (HTTP '+response.status+').');
    if((response.headers.get('content-type')||'').includes('text/html'))throw Error('The mesh URL returned a web page instead of navigation data.');
    let bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes[0]===31 && bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    await init();
    const mesh=importNavMesh(bytes).navMesh;
    try{
      let height=1.6,step=.25;
      for(let i=0;i<mesh.getMaxTiles();i++){
        const header=mesh.getTile(i).header();
        if(header){height=header.walkableHeight();step=header.walkableClimb();break;}
      }
      const [positions,indices]=getNavMeshPositionsAndIndices(mesh,65535);
      return {url,bytes,positions,indices,height,step,links:elevatorLinks(mesh),elevators:structuredClone(groups)};
    }finally{mesh.destroy();}
  }
  function editableTriangles(positions,indices){
    const result=[];
    for(let i=0;i<indices.length;i+=3)result.push([0,1,2].map(k=>new THREE.Vector3().fromArray(positions,indices[i+k]*3)));
    return result;
  }
  async function generateMesh(){
    const noStairs=profileSelect.value==='step_free';
    const previous={triangles,links,elevators,clearance,climb,stairCuts};
    status.textContent=noStairs?'Reading the saved normal mesh and removing stairs...':'Building navigation mesh in background...';
    let normal;
    if(noStairs){
      const media=await fetchAllMedia({poiType:selected.project});
      const source=media.find(r=>isNavmeshMediaRow(r) && navmeshProfile(r)==='default' && r.is_active!==false);
      normal=await readProfile(source,'default');
      generatedSurfaceTriangles=stepFreeSurface(normal.positions,normal.indices,source?.metadata?.stair_cuts);
    }else generatedSurfaceTriangles ||= await collectSurfaceTriangles();
    if(events.signal.aborted)return;
    triangles=generatedSurfaceTriangles;
    invalidateRoute();
    let result;
    try{result=await runMeshJob('build');}catch(error){triangles=previous.triangles;repaint();throw error;}
    if(events.signal.aborted)return;
    const {positions,indices}=result.preview;
    triangles=editableTriangles(positions,indices);
    if(normal){
      // Keep elevators authored specifically for this profile, including
      // their labels, without carrying over the old no-stairs floor geometry.
      const ownIds=new Set(elevators.flatMap(group=>group.linkIds));
      const own=links.filter(l=>ownIds.has(l.userId) || l.area===63);
      const reserved=new Set(own.map(l=>l.userId));
      links=[...own,...stepFreeLinks(normal.links,normal.elevators).filter(l=>!reserved.has(l.userId))];
      elevators=[...elevators,...normal.elevators.filter(g=>!g.linkIds.some(id=>reserved.has(id)))];
      renderElevators();
    }
    if(!noStairs)stairCuts=[];
    if(previous.triangles.length){
      history.push(previous);
      if(history.length>12)history.shift();
    }
    dirty=true;
    generatedPreviewRevision=revision;
    if(links.length){revision++;generatedPreviewRevision=revision;}
    save.disabled=false;fitMesh();
    status.textContent=noStairs?'No-stairs preview from the saved normal mesh. Test routes before saving.':'Generated mesh preview. Save mesh to replace the uploaded version.';
  }
  function clearElevatorVisuals(){
    for(const child of [...elevatorVisuals.children]){child.geometry?.dispose();child.material?.map?.dispose();child.material?.dispose();elevatorVisuals.remove(child);}
  }
  function renderElevators(){
    clearElevatorVisuals();
    const groups=[...elevators,...(draftStops?[{stops:draftStops}]:[])];
    for(const group of groups){
      const points=group.stops.map(stop=>new THREE.Vector3(stop.x,stop.y,stop.z));
      if(points.length>1)elevatorVisuals.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:0xf59e0b,depthTest:false})));
      group.stops.forEach((stop,i)=>{const sprite=marker(points[i],stop.label||`Floor ${i+1}`,'#b45309');elevatorVisuals.add(sprite);});
    }
    const stops=panel.querySelector('[data-stops]');stops.replaceChildren();
    (draftStops||[]).forEach((stop,i)=>{
      const line=document.createElement('div'),input=document.createElement('input'),remove=document.createElement('button');
      input.value=stop.label;input.style.cssText='font-size:16px;width:65%;margin:3px';input.setAttribute('aria-label','Floor stop name');
      input.onchange=()=>{stop.label=input.value.trim()||`Floor ${i+1}`;renderElevators();};
      remove.textContent='Remove';remove.onclick=()=>{draftStops.splice(i,1);renderElevators();};line.append(input,remove);stops.append(line);
    });
    const list=panel.querySelector('[data-elevators]');list.replaceChildren();
    elevators.forEach((group,i)=>{const line=document.createElement('p'),remove=document.createElement('button');line.append(`Elevator ${i+1}: ${group.stops.map(s=>s.label).join(' → ')} `);remove.textContent='Delete';remove.onclick=()=>{if(busy)return;links=links.filter(link=>!group.linkIds.includes(link.userId));elevators.splice(i,1);dirty=true;invalidateRoute();renderElevators();setBusy(false);};line.append(remove);list.append(line);});
  }
  panel.querySelector('[data-elevator]').onclick=()=>{if(busy||!overlay)return;draftStops=[];action.value='Elevator stop';renderElevators();setBusy(false);status.textContent='Click the floor beside the elevator door for each stop.';};
  panel.querySelector('[data-cancel-elevator]').onclick=()=>{draftStops=null;action.value='Orbit';renderElevators();setBusy(false);};
  panel.querySelector('[data-finish-elevator]').onclick=()=>{
    if(busy||!draftStops)return;
    if(draftStops.length<2){status.textContent='Place at least two floor stops.';return;}
    const stops=[...draftStops].sort((a,b)=>a.y-b.y),linkIds=[];
    for(let i=1;i<stops.length;i++){
      if(Math.abs(stops[i].y-stops[i-1].y)<.5){status.textContent='Stops must be on different floors (at least 0.5 m apart).';return;}
    }
    let userId=Math.max(100000,...links.map(link=>link.userId||0));
    for(let i=1;i<stops.length;i++){linkIds.push(++userId);links.push({startPosition:{x:stops[i-1].x,y:stops[i-1].y,z:stops[i-1].z},endPosition:{x:stops[i].x,y:stops[i].y,z:stops[i].z},radius:.6,bidirectional:true,userId,flags:1,area:63});}
    elevators.push({stops,linkIds});draftStops=null;action.value='Orbit';dirty=true;invalidateRoute();renderElevators();setBusy(false);
    status.textContent='Elevator added. Test its route and Save mesh. Normal routes exclude these elevator connections.';
  };
  function brushOutline(center,end) {
    const r=shape.value==='Circle'?Math.max(.1,Math.hypot(end.x-center.x,end.z-center.z)):Math.max(.1,Math.min(10,Number(panel.querySelector('input[type=number]').value)||.6));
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
  let indexedTriangles,landingIndex;
  function walkableIndex(){
    if(indexedTriangles!==triangles){
      landingIndex=createSurfaceIndex();
      for(const tri of triangles)landingIndex.add(...tri);
      indexedTriangles=triangles;
    }
    return landingIndex;
  }
  function stamp(center,end) {
    const brush=brushOutline(center,end);
    if(!brush.length)return;
    if(action.value==='Draw'){
      const patch=paintConnectedBrush(brush,walkableIndex(),drawMode.value==='space'?()=>null:projectSurface,profileSelect.value==='step_free'?.075:.25);
      const drawn=patch.map(tri=>tri.map(p=>new THREE.Vector3(p.x,p.y,p.z)));
      if(!drawn.length)return;
      // Painting is additive. Never clip existing triangles: a partial surface
      // hit must not erase the rest of the brush footprint or nearby geometry.
      // Use a new array so Undo retains the untouched pre-stroke snapshot.
      triangles=triangles.concat(drawn);
      for(const tri of drawn)landingIndex.add(...tri);
      indexedTriangles=triangles;
      return;
    }
    const box=new THREE.Box3().setFromPoints(brush);
    box.min.y-=.45;box.max.y+=.45;
    const triBox=new THREE.Box3();
    triangles=triangles.flatMap(t=>box.intersectsBox(triBox.setFromPoints(t))?subtract(t,brush):[t]);
  }
  // Extend the ends of a painted stroke into nearby walkable polygons so a
  // sub-cell seam does not leave two separate islands after rasterization.
  function joinStrokeEndpoint(point, radius) {
    if(!point||!snapshot?.length)return;
    const probe=new THREE.Vector3(),face=new THREE.Triangle();
    const reach=radius+.3, maxRise=profileSelect.value==='step_free'?.07:.2;
    let landing=null,nearest=reach;
    for(const tri of snapshot){
      if(tri.every(v=>v.x<point.x-reach)||tri.every(v=>v.x>point.x+reach)||
         tri.every(v=>v.z<point.z-reach)||tri.every(v=>v.z>point.z+reach)||
         tri.every(v=>v.y<point.y-maxRise)||tri.every(v=>v.y>point.y+maxRise))continue;
      face.set(...tri).closestPointToPoint(point,probe);
      const gap=Math.hypot(probe.x-point.x,probe.z-point.z);
      if(gap<.02&&Math.abs(probe.y-point.y)<.035)return;
      if(gap>=nearest||Math.abs(probe.y-point.y)>maxRise)continue;
      nearest=gap;landing=probe.clone();
    }
    if(!landing)return;
    const dx=landing.x-point.x,dz=landing.z-point.z,len=Math.hypot(dx,dz);
    if(len<.02)return;
    const along=new THREE.Vector3(dx/len,0,dz/len);
    const side=new THREE.Vector3(-along.z,0,along.x).multiplyScalar(Math.min(radius,.45));
    const begin=point.clone().addScaledVector(along,-.15);
    const end=landing.addScaledVector(along,.2);
    const a=begin.clone().add(side),b=end.clone().add(side);
    const c=end.clone().sub(side),d=begin.clone().sub(side);
    triangles=triangles.concat([[a,b,c],[a,c,d]].map(tri=>{
      if(new THREE.Triangle(...tri).getNormal(new THREE.Vector3()).y<0)tri.reverse();
      return tri;
    }));
  }
  function pointer(e) {
    if(scanEditor){
      if(e.type==='pointerdown' && e.button===0 && e.isPrimary!==false && scanEditor.pick(e)){
        e.stopImmediatePropagation();e.preventDefault();
      }
      return;
    }
    if(busy || action.value==='Orbit' || !overlay)return;
    e.stopImmediatePropagation();e.preventDefault();
    if(action.value==='Bridge'){
      if(e.type==='pointerdown' && e.isPrimary!==false && e.button===0){
        const point=hit(e);
        if(!point){
          if(!bridgePatch)bridgeMessage.textContent='Pick the red mesh just inside the edge. Move closer for a narrow stair.';
          return;
        }
        if(!bridgeA)bridgeA=point;
        else bridgeB=point;
        previewBridge();
      }
      return;
    }
    if(action.value==='Go to'){
      if(e.type==='pointerdown' && e.isPrimary!==false && e.button===0)goToClick(e);
      return;
    }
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
    const placingEndpoint=action.value==='Set start'||action.value==='Set end';
    if(placingEndpoint&&e.type!=='pointerdown')return;
    const point=hit(e);
    if(placingEndpoint&&!point){routeStatus.textContent='Click a red walkable surface to place this endpoint.';return;}
    if(action.value==='Pick drawing height'){if(e.type==='pointerdown'&&point){heightInput.value=point.y.toFixed(3);action.value='Draw';status.textContent='Drawing plane set. Paint the gap at this floor height.';}return;}
    if(action.value==='Elevator stop'){
      if(e.type==='pointerdown'&&point&&draftStops){if(draftStops.some(p=>point.distanceTo(new THREE.Vector3(p.x,p.y,p.z))<.1))return;draftStops.push({x:point.x,y:point.y,z:point.z,label:`Floor ${draftStops.length+1}`});renderElevators();}
      return;
    }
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
    if(point && shape.value==='Pencil' && (e.type!=='pointermove' || last.distanceTo(point)>=Math.max(.1,Number(panel.querySelector('input[type=number]').value)*.3))){
      const count=Math.max(1,Math.ceil(last.distanceTo(point)/Math.max(.1,Number(panel.querySelector('input[type=number]').value)*.6)));
      for(let i=1;i<=count;i++){const p=last.clone().lerp(point,i/count);stamp(p,p);}
      last=point;repaint();
    }
    if(e.type==='pointerup'){
      if(point && shape.value!=='Pencil')stamp(start,point);
      if(snapshot!==triangles&&action.value==='Draw'&&point){
        const radius=shape.value==='Pencil'?Math.max(.1,Math.min(10,Number(panel.querySelector('input[type=number]').value)||.6)):.15;
        joinStrokeEndpoint(start,radius);joinStrokeEndpoint(point,radius);
      }
      if(snapshot!==triangles){dirty=true;history.push(snapshot);if(history.length>12)history.shift();}
      start=null;outline.visible=false;repaint();
    }
  }
  undo.onclick=()=>{
    if(!history.length)return;
    const entry=history.pop();
    triangles=entry.triangles??entry;
    if(entry.quality)quality.value=entry.quality;
    if(entry.stairCuts)stairCuts=entry.stairCuts;
    if(entry.links){
      links=entry.links;elevators=entry.elevators;clearance=entry.clearance;climb=entry.climb;
      renderElevators();
    }
    dirty=entry.dirty??true;repaint();
  };
  function dispose(){clearBridgePreview();bridgePreview.removeFromParent();clearElevatorVisuals();elevatorVisuals.removeFromParent();events.abort();worker?.terminate();for(const job of jobs.values())job.reject(Error('Editor closed'));jobs.clear();clearRoute();for(const m of [startMarker,endMarker])if(m){m.removeFromParent();m.material.map.dispose();m.material.dispose();}cancelAnimationFrame(dragFrame);pendingMove=null;surfaceIndex=null;overlay?.removeFromParent();overlay?.geometry.dispose();overlay?.material.dispose();outline?.removeFromParent();outline?.geometry.dispose();outline?.material.dispose();panel.remove();}
  const mayLeave=()=>(!dirty&&!draftStops) || confirm('Discard unsaved mesh edits?');
  panel.querySelector('[data-close]').onclick=()=>{if(!busy && mayLeave()){dispose();location.assign('/access');}};
  async function load(){
    status.textContent=selected.surface==='uncc'?'Loading UNCC Matterport mesh and navigation mesh…':'Loading MultiSet and the uploaded mesh…';
    await mapReady;
    if(events.signal.aborted)return;
    if(!getEditableMapRoot())throw Error('The combined building mesh is unavailable.');
    if(getPoiType()!==selected.project)throw Error('Open this mesh from its project in Access.');
    const meshes=(await fetchAllMedia({poiType:selected.project})).filter(isNavmeshMediaRow);
    row=meshes.find(item=>String(item.id)===String(selected.id));
    if(!row&&!selected.id)row=meshes.find(item=>navmeshProfile(item)===(selected.profile||'default')&&item.is_active!==false);
    const combined=selected.surface==='uncc' && selected.project==='Uncc_Navme';
    const requestedProfile=selected.profile || (row?navmeshProfile(row):'default');
    if(combined)row=meshes.find(item=>navmeshProfile(item)===requestedProfile && item.is_active!==false) || null;
    const generatedOnly=!row && (requestedProfile==='step_free' || (!combined && !selected.id && selected.surface==='uncc'));
    elevators=Array.isArray(row?.metadata?.elevators)?structuredClone(row.metadata.elevators):[];
    if(!row && !generatedOnly && !combined)throw Error('Selected upload could not be found.');
    stairCuts=Array.isArray(row?.metadata?.stair_cuts)?row.metadata.stair_cuts:[];
    const selector=profileSelect=panel.querySelector('[data-profile]');
    selector.value=combined?requestedProfile:generatedOnly?(selected.profile||'default'):navmeshProfile(row);
    if(selector.value==='step_free'){
      generate.textContent='Generate from normal mesh';
      generate.title='Use the latest saved stairs-allowed mesh and remove stairs. The normal mesh is unchanged.';
    }
    for(const option of selector.options){
      option.disabled=false;
      if(option.disabled)option.textContent+=' · not uploaded';
    }
    const openProfile=profile=>{
      const matches=meshes.filter(item=>navmeshProfile(item)===profile);
      const next=matches.find(item=>item.is_active!==false)||matches[0];
      sessionStorage.setItem('navme-edit-mesh',JSON.stringify({...selected,id:next?.id,profile}));
      dispose();mountNavmeshEditor();
    };
    selector.onchange=()=>{
      const target=selector.value;
      selector.value=row?navmeshProfile(row):(selected.profile||'default');
      if(busy)return;
      if(!dirty&&!draftStops){openProfile(target);return;}
      const dialog=document.createElement('dialog');
      dialog.innerHTML='<form method="dialog"><p>Save changes to the current mesh before switching?</p><button value="keep" autofocus>Keep editing</button> <button value="save">Save and switch</button> <button value="discard">Discard and switch</button></form>';
      panel.append(dialog);
      dialog.addEventListener('close',async()=>{
        const choice=dialog.returnValue;
        dialog.remove();
        if(choice==='discard'||(choice==='save'&&await saveMesh()))openProfile(target);
      },{once:true});
      dialog.showModal();
    };
    selector.disabled=false;
    if(!generatedOnly){
      const source=await readProfile(row,selector.value);
      if(events.signal.aborted)return;
      loadedMeshUrl=source.url;savedBytes=source.bytes;
      links=source.links;elevators=source.elevators;clearance=source.height;climb=source.step;
      triangles=editableTriangles(source.positions,source.indices);
      rememberSurface(savedBytes);
    } else {
      triangles=[];
      status.textContent='Reading the building surface…';
    }
    if(events.signal.aborted)return;
    status.textContent=generatedOnly?'Generating walkable surface from the building…':'Preparing surface drawing…';


    if(events.signal.aborted)return;
    overlay=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:0xef4444,transparent:true,opacity:.65,depthTest:false,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-3}));
    overlay.name='NavmeshEditorOverlay';overlay.renderOrder=90;
    outline=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffc247,depthTest:false}));
    outline.renderOrder=100;
    async function prepareDrawing(){
      outline.visible=false;
      if(action.value!=='Draw'||drawMode.value!=='surface'||surfaceIndex)return;
      setBusy(true);status.textContent='Preparing surface drawing…';
      try{await indexSurface();status.textContent='Ready to draw on building surfaces.';}catch(error){surfaceIndex=null;status.textContent=error.message;}finally{if(!events.signal.aborted)setBusy(false);}
    }
    action.onchange=()=>{
      if(action.value==='Bridge')return setBridgeMode(true);
      if(!bridgeTools.hidden){setBridgeMode(false);status.textContent='Bridge canceled.';}
      prepareDrawing();
    };
    drawMode.onchange=()=>{panel.querySelector('[data-plane-settings]').hidden=drawMode.value!=='space';prepareDrawing();};
    panel.querySelector('[data-pick-height]').onclick=()=>{if(busy)return;action.value='Pick drawing height';status.textContent='Click an existing floor to set the bridge height.';};
    quality.onchange=()=>{if(exactSurface()){status.textContent='Grid size applies to new generation. Saved surfaces stay unchanged.';return;}invalidateRoute();dirty=true;setBusy(false);status.textContent='Grid size changed. Generate again or test the current edits before saving.';};
    wireframe.onchange=()=>applyWireframe(wireframe.checked);
    generate.onclick=async()=>{if(busy)return;if(draftStops){status.textContent='Finish or cancel elevator stops before generating.';return;}setBusy(true);try{await generateMesh();}catch(error){status.textContent=error.message;}finally{if(!events.signal.aborted)setBusy(false);}};
    getMultisetAnchor().add(overlay,outline);repaint();
    applyWireframe(wireframe.checked);
    renderElevators();
    if(generatedOnly){setBusy(true);try{await generateMesh();}catch(error){status.textContent=error.message;}finally{if(!events.signal.aborted)setBusy(false);}}
    else {setBusy(false);fitMesh();}
    canvas=getCanvas();
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])canvas.addEventListener(type,pointer,{capture:true,signal:events.signal});
    if(!generatedOnly)status.textContent='Choose Bridge gap to join two walkable edges, or Draw to paint a surface.';
  }
  async function saveMesh(){
    if(busy||!overlay)return;
    if(draftStops){status.textContent='Finish or cancel the elevator stops before saving.';showToast(status.textContent,'info');return false;}
    setBusy(true);
    try{
      status.textContent='Building the edited mesh…';
      const {bytes}=await runMeshJob('save');
      const file=new File([bytes],'edited-'+Date.now()+'.navmesh');
      const profile=profileSelect.value;
      const uploaded=await saveEditedMesh(bytes,savedBytes,loadedMeshUrl,selected.project,profile,file);
      const current=row&&(await fetchAllMedia({poiType:selected.project})).find(r=>String(r.id)===String(row.id));
      if(row && (!current || current.media_url!==row.media_url))throw Error('This mesh was replaced. Reopen it from Access.');
      const replacement={poi_type:selected.project,media_url:uploaded.publicUrl,media_type:profile==='step_free'?'navmesh_stepfree':'navmesh',mime_type:'application/octet-stream',label:profile==='step_free'?'Generated no-stairs mesh':'Generated normal mesh',is_active:true,metadata:{...current?.metadata,routing_profile:profile,compression:uploaded.compressed?'gzip':'none',original_file_name:file.name,elevators}};
      if(profile==='default')replacement.metadata.stair_cuts=stairCuts;
      replacement.metadata.editor_published = true;
      if(selected.surface==='uncc' && selected.project==='Uncc_Navme')replacement.metadata.mapset='uncc-abc';
      const updated=row?await updateMediaRow(row.id,replacement,row.media_url,current.metadata?.route_scan_revision ?? null):await insertNavmeshRow(replacement);
      if(!updated?.length)throw Error('The mesh was not saved. Check project access and retry.');
      row=updated[0];dirty=false;
      sessionStorage.setItem('navme-edit-mesh',JSON.stringify({...selected,id:row.id,profile}));
      savedBytes=bytes;rememberSurface(bytes);loadedMeshUrl=row.media_url;history.length=0;status.textContent=(profile==='step_free'?'Without stairs':'Stairs allowed')+(sharedCampus?' mesh published to UNCC. Recalculate your route.':' mesh saved for this project.');
      showToast(status.textContent,'success');return true;
    }catch(e){status.textContent='Mesh save failed. '+e.message;showToast(status.textContent,'error');return false;}finally{if(!events.signal.aborted)setBusy(false);}
  };
  save.onclick=saveMesh;
  load().catch(e=>status.textContent=e.message);
}
