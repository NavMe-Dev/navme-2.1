import * as THREE from './vendor/three.module.min.js';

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
    fetch(new URL('./building-roof-outlines.json?v=roof-alignment1', import.meta.url))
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
  // The campus marker layer already owns the icon and label for each building.
  // Do not create a second hover tooltip here: it appeared as a blue polygon
  // overlay plus a duplicate label when the map was zoomed or hovered.
  const credit = document.createElement('a');
  credit.href = data.sourceUrl; credit.target = '_blank'; credit.rel = 'noopener';
  credit.textContent = roofNames.size ? 'Roof outlines: Esri imagery · Footprints: © OpenStreetMap' : 'Building outlines © OpenStreetMap';
  credit.style.cssText = 'position:absolute;bottom:2px;left:4px;z-index:4;font:10px system-ui;color:#333;background:#fffd;padding:1px 3px';
  host.appendChild(credit);
  for (const building of selectionOutlines) {
    const points = building.ring.map(([lon, lat]) => project(lon, lat));
    const shape = new THREE.Shape(points.map(p => new THREE.Vector2(p.x, p.y)));
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({
      color:0x1976f3, transparent:true, opacity:0.015, depthTest:false, depthWrite:false, side:THREE.DoubleSide,
    }));
    fill.position.z = z + .1; fill.renderOrder = 30;
    const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(p.x,p.y,z+.12))),
      new THREE.LineBasicMaterial({color:0xffffff, transparent:true, opacity:.32, depthTest:false, depthWrite:false}));
    outline.renderOrder = 31;
    const entry = {name:building.name, fill, outline, center:new THREE.Box3().setFromObject(fill).getCenter(new THREE.Vector3())};
    fill.userData.buildingEntry = entry;
    entries.push(entry); group.add(fill,outline);
  }
  scene.add(group);
  function paint() {
    const active = hovered || selected;
    for (const entry of entries) {
      const enabled = tags.has(entry.name);
      entry.fill.visible = entry.outline.visible = enabled;
      const highlight = active?.name === entry.name;
      // Keep the footprint as a quiet focus cue and let the existing marker
      // label carry the readable highlight. This avoids covering the imagery.
      entry.fill.material.opacity = highlight ? .08 : .015;
      entry.outline.material.opacity = highlight ? .85 : .32;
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
    onSelect(tags.get(entry.name).id,{walkthrough:!!(repeat||keyboard)});
  }
  return {
    cancelTap() { lastTap=null; },
    setTags(next) {
      // Keep building targets when the directory replaces markers with room POIs.
      for (const tag of next.filter(t => t.campusLandmark)) {
        for (const [name, pattern] of Object.entries(aliases)) if (pattern.test(tag.sourceLabel || tag.label)) tags.set(name, tag);
      }
      paint();
    },
    pick(ray) {
      const hit = ray.intersectObjects(entries.filter(e=>tags.has(e.name)).map(e=>e.fill),false)[0];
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
      const active=hovered||selected;
      const changed=dirty;dirty=false;return changed;
    },
  };
}
