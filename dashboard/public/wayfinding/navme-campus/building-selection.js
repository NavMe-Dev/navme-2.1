import * as THREE from './vendor/three.module.min.js';
import {loadBuildings} from './campus-buildings.js?v=theme-selection1';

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
      color:0xf4faff, transparent:true, opacity:.88, depthTest:false, depthWrite:false, side:THREE.DoubleSide,
    }));
    fill.position.z = z + .1; fill.renderOrder = 30;
    const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(p.x,p.y,z+.12))),
      new THREE.LineBasicMaterial({color:0xffffff, transparent:true, opacity:.32, depthTest:false, depthWrite:false}));
    outline.renderOrder = 31;
    // A single offset silhouette gives the roof relief at overview scale.
    // Only the original footprint participates in picking.
    const shadow = new THREE.Mesh(fill.geometry,new THREE.MeshBasicMaterial({
      color:0x789bac,transparent:true,opacity:.55,depthTest:false,depthWrite:false,side:THREE.DoubleSide
    }));
    shadow.position.set(2,-3,z+.05);
    shadow.renderOrder=29;
    group.add(shadow);
    const entry = {name:building.name, fill, outline, shadow, center:new THREE.Box3().setFromObject(fill).getCenter(new THREE.Vector3())};
    fill.userData.buildingEntry = entry;
    entries.push(entry); group.add(fill,outline);
  }
  scene.add(group);
  let models=null,route=[],openBuilding=null;
  loadBuildings(project,z,data.buildings).then(layer=>{
    models=layer;
    scene.add(layer.group);
    paint();
  }).catch(error=>console.warn('Using flat building outlines:',error.message));
  function paint() {
    const active = route.length?null:hovered || selected;
    const light=!dark || !!hovered;
    models?.highlight(active?.name,light);
    for(const mesh of models?.layers||[])mesh.visible=mesh.name!==openBuilding;
    for (const entry of entries) {
      const enabled = !models && entry.name!==openBuilding && tags.has(entry.name);
      entry.fill.visible = entry.outline.visible = entry.shadow.visible = enabled;
      const highlight = active?.name === entry.name;
      entry.fill.material.color.setHex(highlight ? (light ? 0xc9eeff : 0x00516e) : 0xf4faff);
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
    homeCorners:data.buildings.filter(b=>b.name==='Popp Martin Student Union'||b.name==='Friday Hall')
      .flatMap(b=>b.ring.map(ll=>{const {x,y}=project(...ll);return [x,y];})),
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
      const label=next[0]?.selectedBuilding;
      selected=label ? entries.find(e=>aliases[e.name]?.test(label)) : null;
      hovered=null;
      // Keep building targets when the directory replaces markers with room POIs.
      for (const tag of next.filter(t => t.campusLandmark)) {
        for (const [name, pattern] of Object.entries(aliases)) if (pattern.test(tag.sourceLabel || tag.label)) tags.set(name, tag);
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
      const changed=dirty;dirty=false;return changed;
    },
  };
}
