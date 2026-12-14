// Scan positions and headings use the editor's Z-up, metre-scale coordinate frame.
import * as THREE from '../maps/uncc-main-campus/vendor/three.module.min.js';
import {kitRoot,tourRoot,vrRoot,vrRegistry} from './asset-paths.js';
import {transformMapsetPoint} from './place.js';

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const up = new THREE.Vector3(0, 0, 1);

export function direction(yaw, pitch) {
  const h = rad(yaw), v = rad(pitch);
  return new THREE.Vector3(Math.cos(h)*Math.cos(v), -Math.sin(h)*Math.cos(v), Math.sin(v));
}

export function angles(vector) {
  return {yaw:deg(Math.atan2(-vector.y, vector.x)),
    pitch:deg(Math.atan2(vector.z, Math.hypot(vector.x, vector.y)))};
}

async function json(url, signal) {
  const r = await fetch(url, {signal});
  if (!r.ok) throw Error('Could not load '+url+' ('+r.status+')');
  return r.json();
}

// Version 1 saves made before movingPivot was recorded rotate about the STL bounds centre.
async function meshPivot(slug, signal) {
  const r = await fetch('./meshes/'+slug+'.stl.gz', {signal});
  if (!r.ok) throw Error('Could not load the saved map rotation pivot.');
  let buf = await r.arrayBuffer();
  if (new Uint8Array(buf)[0] === 31)
    buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const view = new DataView(buf), n = view.getUint32(80,true);
  if (!n || buf.byteLength !== 84+50*n) throw Error('Invalid alignment mesh.');
  const bounds = new THREE.Box3(), vertex = new THREE.Vector3();
  for (let i=0;i<n;i++) for(let j=0;j<3;j++) {
    const p = 84+i*50+12+j*12;
    bounds.expandByPoint(vertex.set(view.getFloat32(p,true),view.getFloat32(p+4,true),view.getFloat32(p+8,true)));
  }
  return bounds.getCenter(vertex).toArray();
}

async function readTour(slug, signal) {
  const root = tourRoot(slug);
  const vr = slug === 'uncc-main-campus';
  const panoRoot = vr ? vrRoot : root;
  const [meta,registry] = await Promise.all([json(root+'meta.json',signal), vr ? json(vrRegistry,signal) : null]);
  if (vr && registry.model !== '4Lo8wcNHtxM') throw Error('UNCC VR panorama source mismatch.');
  const poses = registry && new Map(registry.scans.map(s=>[s.matterport_id,s]));
  const scans = meta.sweeps.map(s=>{
    const pose = vr ? poses.get(s.matterport_id) : s;
    if (!pose || ![pose.x,pose.y,pose.z,pose.panoYaw].every(Number.isFinite)) throw Error('Missing capture pose for '+slug+' scan '+s.id);
    return {id:s.id, matterportId:s.matterport_id,tile:pose.id, x:pose.x,y:pose.y,z:pose.z,yaw:pose.panoYaw, floorId:pose.floor?.id || s.floorId};
  });
  return {slug,root,panoRoot,compact:['8844-craver-rd','uncc-lift-ramp'].includes(slug),scans,edges:meta.edges,plans:meta.floorplans,
    levels:new Map(meta.sweeps.map(s=>[s.floorId,s.floor]))};
}

export async function loadMapset(state, signal) {
  if (!state.reference || !/^[a-z0-9-]+$/.test(state.reference) ||
      (state.moving && (!/^[a-z0-9-]+$/.test(state.moving) || state.reference===state.moving)))
    throw Error('Invalid mapset buildings.');
  const vector = v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite);
  if (![state.rotation,state.offset].every(vector) || (state.movingPivot && !vector(state.movingPivot))) throw Error('Invalid mapset alignment.');
  const slugs=[state.reference,state.moving].filter(Boolean);
  if(state.kitMatrices){
    if(slugs.join(',')!=='uncc-main-campus,8844-craver-rd' || !Array.isArray(state.kitMatrices) || state.kitMatrices.length!==2 ||
      !state.kitMatrices.every(m=>Array.isArray(m)&&m.length===16&&m.every(Number.isFinite)))throw Error('Invalid kit registration.');
    slugs.push('uncc-lift-ramp');
  }
  const [sources,pivot] = await Promise.all([Promise.all(slugs.map(s=>readTour(s,signal))),
    state.moving && !state.movingPivot && state.rotation.some(Boolean) ? meshPivot(state.moving,signal) : state.movingPivot]);
  const alignment={...state,movingPivot:pivot || [0,0,0]};
  const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(...state.rotation.map(rad)));
  const kitPoses=state.kitMatrices ? await json(kitRoot+'triple/poses.json',signal) : null;
  const scans=new Map();
  for (const [side,source] of sources.entries()) {
    source.matrix=new THREE.Matrix4();
    if(side && state.kitMatrices)source.matrix.set(...state.kitMatrices[side-1]);
    else if(side)source.matrix.makeRotationFromQuaternion(rotation).setPosition(...transformMapsetPoint([0,0,0],alignment));
    source.transform=point=>new THREE.Vector3(...point).applyMatrix4(source.matrix).toArray();
    const orientation=new THREE.Quaternion().setFromRotationMatrix(source.matrix);
    source.nodes=source.scans.map(s=>{
      const key=side+':'+s.id;
      const frame=new THREE.Quaternion().setFromAxisAngle(up,-rad(s.yaw));
      if(side) frame.premultiply(orientation);
      const position=new THREE.Vector3(...source.transform([s.x,s.y,s.z]));
      if(kitPoses){
        const pose=kitPoses[source.slug]?.[s.matterportId];
        if(!pose || pose.length!==7)throw Error('Missing kit pose for '+source.slug+' scan '+s.id);
        position.fromArray(pose);frame.fromArray(pose,3).normalize();
      }
      const node={...s,key,side,source,frame,position,neighbors:new Set()};
      scans.set(key,node);
      return node;
    });
    for(const [u,v] of source.edges) {
      const a=scans.get(side+':'+u), b=scans.get(side+':'+v);
      if(a && b && a!==b){a.neighbors.add(b);b.neighbors.add(a);}
    }
  }
  const joins=[];
  for(let i=0;i<sources.length;i++)for(let j=i+1;j<sources.length;j++)joins.push(...connectMaps(sources[i].nodes,sources[j].nodes));
  return {sources,scans,joins};
}

// Cross only between mutual nearest captures at similar heights. Keep distinct entrances.
function connectMaps(reference,moving) {
  const bestA=new Map(),bestB=new Map();
  for(const a of reference) for(const b of moving) {
    if(Math.abs(a.position.z-b.position.z)>.8) continue;
    const d=a.position.distanceToSquared(b.position);
    if(d>9) continue;
    if(d<(bestA.get(a)?.d ?? Infinity)) bestA.set(a,{a,b,d});
    if(d<(bestB.get(b)?.d ?? Infinity)) bestB.set(b,{a,b,d});
  }
  const candidates=[...bestA.values()].filter(p=>bestB.get(p.b)?.a===p.a).sort((p,q)=>p.d-q.d);
  const joins=[];
  for(const p of candidates) {
    if(joins.some(q=>q.a.position.distanceToSquared(p.a.position)<36 && Math.abs(q.a.position.z-p.a.position.z)<1.5))continue;
    p.a.neighbors.add(p.b);p.b.neighbors.add(p.a);joins.push(p);
  }
  return joins;
}
