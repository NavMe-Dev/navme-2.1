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
  const label = document.createElement('div');
  label.setAttribute('role', 'status');
  label.style.cssText = 'position:absolute;z-index:5;pointer-events:none;background:#fff;color:#172a32;border:1px solid #1976f3;border-radius:6px;padding:6px 9px;font:600 12px system-ui;box-shadow:0 2px 8px #0004;max-width:200px';
  label.hidden = true;
  host.appendChild(label);
  const credits = document.createElement('div');
  credits.style.cssText = 'position:absolute;bottom:2px;left:4px;z-index:4;font:10px system-ui;color:#333;background:#fffd;padding:1px 3px';
  const imageryCredit = document.createElement('a');
  imageryCredit.href = 'https://www.arcgis.com/home/item.html?id=83b1b21c156f4c62a6dc0d90b088879c';
  imageryCredit.target = '_blank'; imageryCredit.rel = 'noopener';
  imageryCredit.textContent = 'Imagery: Esri, Vantor and contributors';
  imageryCredit.title = 'Esri World Imagery Wayback, November 18, 2026. UNC Charlotte imagery captured April 22, 2026.';
  const footprintCredit = document.createElement('a');
  footprintCredit.href = data.sourceUrl; footprintCredit.target = '_blank'; footprintCredit.rel = 'noopener';
  footprintCredit.textContent = 'Footprints: © OpenStreetMap';
  credits.append(imageryCredit, ' · ', footprintCredit);
  host.appendChild(credits);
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
      entry.fill.material.opacity = highlight ? .38 : .015;
      entry.outline.material.opacity = highlight ? 1 : .32;
    }
    label.hidden = !active || !tags.has(active.name);
    if (!label.hidden) label.textContent = tags.get(active.name).label;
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
      if(active && !label.hidden) {
        const p=active.center.clone().project(camera);
        label.style.visibility=p.z>1||p.z< -1?'hidden':'visible';
        label.style.left=Math.max(4,Math.min(host.clientWidth-label.offsetWidth-4,(p.x+1)*host.clientWidth/2+10))+'px';
        label.style.top=Math.max(4,Math.min(host.clientHeight-label.offsetHeight-4,(1-p.y)*host.clientHeight/2))+'px';
      }
      const changed=dirty;dirty=false;return changed;
    },
  };
}
