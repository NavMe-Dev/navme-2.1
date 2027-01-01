import * as THREE from './vendor/three.module.min.js';
import {loadBuildings} from './campus-buildings.js?v=walkmap1';
import {campusHomeCorners} from './campus-geometry.js?v=picker2';

const aliases = {
  'Popp Martin Student Union': /^(Student Union)$/i,
  'University Recreation Center': /^(UREC|UREC Building|University Recreation Center)$/i,
  'College of Health and Human Services': /^(CHHS Center|101 CHHS)$/i,
  'Mebane Hall': /^Mebane (Hall|Building)$/i,
  'Woodward Hall': /^Woodward (Hall|Building)$/i,
  'Friday Hall': /^Friday (Hall|Building)$/i,
  'Lynch Hall': /Lynch Hall/i,
  'Atkins Library': /Atkins Library/i,
};

// Roof outlines match the visible imagery; geographic footprints remain intact.
// Neither dataset changes POI positions, scan points, alignment, or routing.
export async function createBuildingSelection(scene, host, camera, project, z, onSelect) {
  const [response, roofs] = await Promise.all([
    fetch(new URL('./building-footprints.json', import.meta.url)),
    fetch(new URL('./building-roof-outlines.json?v=wayback-20261118', import.meta.url))
      .then(response => response.ok ? response.json() : null).catch(() => null),
  ]);
  if (!response.ok) throw new Error('Building outlines unavailable');
  const data = await response.json();
  const roofNames = new Set((roofs?.buildings || []).map(b => b.name));
  const selectionOutlines = [
    ...data.buildings.filter(b => !roofNames.has(b.name)),
    ...(roofs?.buildings || []),
  ];
  const group = new THREE.Group();
  const entries = [], tags = new Map();
  let selected = null, hovered = null, dirty = true, lastTap = null;
  // The appearance setting lives on the wayfinding page, outside the map iframe.
  const themeBody=window.parent.document.body;
  let dark=themeBody.classList.contains('dark');
  // The campus marker layer owns the visible icon and label. Keep this
  // selection layer free of duplicate tooltips and photo-credit overlays.
  for (const building of selectionOutlines) {
    const points = building.ring.map(([lon, lat]) => project(lon, lat));
    const shape = new THREE.Shape(points.map(p => new THREE.Vector2(p.x, p.y)));
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({
      color:0xf3faf5, transparent:true, opacity:.88, depthTest:false, depthWrite:false, side:THREE.DoubleSide,
    }));
    fill.position.z = z + .1; fill.renderOrder = 30;
    const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(p.x,p.y,z+.12))),
      new THREE.LineBasicMaterial({color:0xffffff, transparent:true, opacity:.32, depthTest:false, depthWrite:false}));
    outline.renderOrder = 31;
    // A single offset silhouette gives the roof relief at overview scale.
    // Only the original footprint participates in picking.
    const shadow = new THREE.Mesh(fill.geometry,new THREE.MeshBasicMaterial({
      color:0x77978a,transparent:true,opacity:.55,depthTest:false,depthWrite:false,side:THREE.DoubleSide
    }));
    shadow.position.set(2,-3,z+.05);
    shadow.renderOrder=29;
    group.add(shadow);
    const entry = {name:building.name, fill, outline, shadow, center:new THREE.Box3().setFromObject(fill).getCenter(new THREE.Vector3())};
    fill.userData.buildingEntry = entry;
    entries.push(entry); group.add(fill,outline);
  }
  scene.add(group);
  // Screen-space strokes keep their width on high-density phone displays.
  // Project the model footprint at roof height, leaving all picking to Three.
  const ns='http://www.w3.org/2000/svg';
  const borders=document.createElementNS(ns,'svg');
  borders.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  borders.setAttribute('aria-hidden','true');
  const rim=document.createElementNS(ns,'path');
  rim.setAttribute('fill','none');
  rim.setAttribute('stroke-linejoin','round');
  rim.setAttribute('stroke','#003c28');
  rim.setAttribute('stroke-width','3.5');
  const line=rim.cloneNode();
  line.setAttribute('stroke','#94efbb');
  line.setAttribute('stroke-width','1.9');
  borders.append(rim,line);
  host.insertBefore(borders,host.querySelector('#dhlabels'));
  const roofs3d=data.buildings.map(b=>({name:b.name,ring:b.ring.map(ll=>{
    const p=project(...ll);
    return new THREE.Vector3(p.x,p.y,z);
  })}));
  const footprints=new Map();
  for(const {name,ring} of roofs3d){
    if(!footprints.has(name))footprints.set(name,[]);
    footprints.get(name).push(...ring.map(p=>[p.x,p.y]));
  }
  const linked=new Set(),centers=new Map();
  let borderView='';
  function drawBorders(){
    const show=linked.size>0&&!route.length&&!openBuilding;
    if(dirty)borders.style.display=show?'':'none';
    if(!show)return;
    const w=host.clientWidth,h=host.clientHeight;
    const key=[w,h,...camera.matrixWorld.elements,camera.zoom,camera.fov].join(',');
    if(key===borderView&&!dirty)return;
    borderView=key;
    camera.updateMatrixWorld();
    const v=new THREE.Vector3();
    let d='';
    for(const {name,ring} of roofs3d){
      if(!linked.has(name))continue;
      const points=[];
      for(const p of ring){
        v.copy(p).project(camera);
        if(v.z>1||v.z<-1)break;
        points.push(((1+v.x)*w/2).toFixed(1)+','+((1-v.y)*h/2).toFixed(1));
      }
      if(points.length===ring.length)d+='M'+points.join('L')+'Z';
    }
    rim.setAttribute('d',d);line.setAttribute('d',d);
  }
  let models=null,route=[],openBuilding=null,glass=false;
  loadBuildings(project,z,data.buildings).then(layer=>{
    models=layer;
    layer.layers.forEach((mesh,i)=>{
      const roof=mesh.geometry.boundingBox.max.z-1.6;
      for(const p of roofs3d[i].ring)p.z=roof;
      const box=mesh.geometry.boundingBox;
      const size=box.getSize(new THREE.Vector3()),area=size.x*size.y;
      if(!centers.has(mesh.name)||area>centers.get(mesh.name).area){
        const center=box.getCenter(new THREE.Vector3());
        center.z=roof;
        centers.set(mesh.name,{area,center});
      }
    });
    scene.add(layer.group);
    paint();
  }).catch(error=>console.warn('Using flat building outlines:',error.message));
  function paint() {
    const active = route.length?null:hovered || selected;
    models?.setGlass(glass);
    const light=glass || !dark || !!hovered;
    models?.highlight(active?.name,light);
    for(const mesh of models?.layers||[])mesh.visible=mesh.name!==openBuilding;
    for (const entry of entries) {
      const enabled = !models && entry.name!==openBuilding && tags.has(entry.name);
      entry.fill.visible = entry.outline.visible = entry.shadow.visible = enabled;
      const highlight = active?.name === entry.name;
      entry.fill.material.color.setHex(highlight ? (light ? 0xbdeed3 : 0x005035) : 0xf3faf5);
      entry.fill.material.opacity = highlight ? .87 : .75;
      entry.outline.material.opacity = highlight ? 1 : .85;
    }
    dirty = true;
  }
  function tap(entry, point, keyboard = false) {
    selected=entry; hovered=null; paint();
    if (!entry) { lastTap=null; return; }
    const now=performance.now();
    const repeat=lastTap && lastTap.name===entry.name && now-lastTap.at<=450 &&
      Math.hypot(point.x-lastTap.x,point.y-lastTap.y)<=24;
    lastTap=repeat||keyboard ? null : {name:entry.name,at:now,...point};
    onSelect(tags.get(entry.name).id,{building:entry.name,walkthrough:!!repeat});
  }
  return {
    homeCorners:campusHomeCorners(data.buildings,project),
    setGlass(value){
      if(glass===value)return;
      glass=value;paint();
    },
    selectedCorners(){return footprints.get(selected?.name)},
    roofCenter(id){
      for(const name of linked)if(tags.get(name)?.id===id)return centers.get(name)?.center;
    },
    open(name){
      if(openBuilding===name)return;
      openBuilding=name;paint();
    },
    setRoute(points){
      route=points;hovered=null;
      if(route.length)selected=null;
      paint();
    },
    cancelTap() { lastTap=null; },
    setTags(next) {
      linked.clear();
      const label=next[0]?.selectedBuilding;
      selected=label ? entries.find(e=>aliases[e.name]?.test(label)) : null;
      hovered=null;
      // Keep building targets when the directory replaces markers with room POIs.
      for (const tag of next.filter(t => t.campusLandmark)) {
        for (const [name, pattern] of Object.entries(aliases)) if (pattern.test(tag.sourceLabel || tag.label)) {
          tags.set(name,tag);
          linked.add(name);
        }
      }
      paint();
    },
    pick(ray) {
      if(models){
        const hit=ray.intersectObjects(models.layers,false)[0];
        if(hit&&(route.length||tags.has(hit.object.name)))return entries.find(e=>e.name===hit.object.name);
      }
      const hit = ray.intersectObjects(entries.filter(e=>route.length||tags.has(e.name)).map(e=>e.fill),false)[0];
      return hit?.object.userData.buildingEntry || null;
    },
    hover(entry) { if (hovered !== entry) { hovered=entry; paint(); } },
    select(entry, point) { tap(entry, point); },
    tapTag(id, event) {
      const entry=entries.find(e=>tags.get(e.name)?.id===id);
      if(!entry)return false;
      tap(entry,{x:event.clientX,y:event.clientY},event.detail===0);
      return true;
    },
    selectTag(id) { const entry=entries.find(e=>tags.get(e.name)?.id===id); selected=entry||null; hovered=null; paint(); },
    update() {
      const nextDark=themeBody.classList.contains('dark');
      if(nextDark!==dark){dark=nextDark;paint();}
      drawBorders();
      const changed=dirty;dirty=false;return changed;
    },
  };
}
