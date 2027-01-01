/* NavMe Tour Player v3 — own implementation (Pannellum + three.js), Matterport-style navigation & SDK bridge. */
(function(){
'use strict';
const Q=new URLSearchParams(location.search);
const EMBED=Q.has('embed');
if(Q.get('ui')==='0') document.body.classList.add('noui');
const D2R=Math.PI/180, R2D=180/Math.PI, pad=n=>String(n).padStart(3,'0');
const TILE={path:'/%l/%s%y_%x',fallbackPath:'/1/%s0_0',extension:'webp',tileResolution:512,maxLevel:1,cubeResolution:512};
const UA=navigator.userAgent||'';
const IS_IOS=/iP(hone|od|ad)/.test(UA)||(navigator.platform==='MacIntel'&&(navigator.maxTouchPoints||0)>1);
const IS_TOUCH=('ontouchstart' in window)||((navigator.maxTouchPoints||0)>0)||(window.matchMedia&&matchMedia('(pointer:coarse)').matches);
const IS_MOBILE=IS_IOS||/Mobi|Android|iPhone|iPad|iPod/i.test(UA);
const LOW_MEM=(navigator.deviceMemory&&navigator.deviceMemory<=4)||IS_MOBILE;
function syncModeClass(m){
  if(typeof MODES==='undefined')return;
  const add=m===MODES.DOLLHOUSE?'mode-dollhouse':m===MODES.FLOORPLAN?'mode-floorplan':'mode-inside';
  for(const el of [document.documentElement,document.body]){el.classList.remove('mode-inside','mode-dollhouse','mode-floorplan');el.classList.add(add);}
}
function layoutClass(){const w=innerWidth,h=innerHeight,phone=w<700||(IS_MOBILE&&w<900)||(IS_TOUCH&&w<700);
  const tablet=!phone&&IS_TOUCH&&w<=1100;
  const cls=(el,n,on)=>el.classList.toggle(n,!!on);
  for(const el of [document.documentElement,document.body]){cls(el,'touch',IS_TOUCH);cls(el,'ios',IS_IOS);cls(el,'phone',phone);cls(el,'tablet',tablet);cls(el,'narrow',w<700);cls(el,'short',h<500);} }
layoutClass();
window.__navmeDpr=(IS_MOBILE||(IS_TOUCH&&Math.min(screen.width,screen.height)<700))?Math.min(window.devicePixelRatio||1,LOW_MEM?1:1.5):(window.devicePixelRatio||1);
if(IS_MOBILE)TILE.maxLevel=Math.min(TILE.maxLevel,3);
const MODES={INSIDE:'mode.inside',DOLLHOUSE:'mode.dollhouse',FLOORPLAN:'mode.floorplan'};
const $=s=>document.querySelector(s);
/* asset base: config.js (window.NAVME_TOUR_CONFIG.assetBase) or ?assets=<url> (same origin or allow-listed host only) */
const CFG=window.NAVME_TOUR_CONFIG||{};
let AB=CFG.assetBase||'assets/';
(()=>{const qa=Q.get('assets');if(!qa)return;try{const u=new URL(qa,location.href);
  if(u.origin===location.origin||(u.protocol==='https:'&&(CFG.allowedAssetHosts||[]).includes(u.hostname)))AB=u.href;}catch(e){}})();
if(!/\/$/.test(AB))AB+='/';
let PB=null;
if(CFG.panoramaBase){try{const u=new URL(CFG.panoramaBase,location.href);
  if(u.origin===location.origin||(u.protocol==='https:'&&(CFG.allowedAssetHosts||[]).includes(u.hostname)))PB=u.href.replace(/\/?$/,'/');
}catch(_){}}
const useVrPoses = CFG.panoramaSourceModelId === '4Lo8wcNHtxM';
const hdBase=!Q.has('assets') && Q.get('hd')!=='0' &&
  !navigator.connection?.saveData && window.NAVME_HD_BASE;
function detailPath(scan){
  if(!hdBase || !scan?.matterport_id)return null;
  return hdBase+(scan.source||'uncc-main-campus')+'/'+scan.matterport_id+'/'+(scan.tile??scan.id);
}
// Prepare only a settled view and a likely destination. Never wait on HD
// imagery when starting a move or swap an active projector mid-flight.
let detailScan=-1;
const detailedFaces=new Map();
function prepareDetail(id){
  const base=detailPath(S[id]);
  if(!base || LOW_MEM || detailedFaces.has(id))return;
  const controller=new AbortController();
  const entry={controller};
  detailedFaces.set(id,entry);
  while(detailedFaces.size>2){
    const oldest=detailedFaces.keys().next().value;
    detailedFaces.get(oldest).controller.abort();detailedFaces.delete(oldest);
  }
  Promise.all([...'frblud'].map(async face=>{
    const response=await fetch(base+'/full/'+face+'0_0.webp',{signal:controller.signal,priority:'low'});
    if(!response.ok)throw Error('HD unavailable');
    return response.blob();
  })).then(blobs=>{entry.blobs=blobs;}).catch(()=>{
    controller.abort();
    if(detailedFaces.get(id)===entry)detailedFaces.delete(id);
  });
}
const vrTiles = new Map();
function A(path) {
  if (!path.startsWith('tiles/')) return AB + path;
  const [, scan, suffix] = /^tiles\/(\d+)(.*)$/.exec(path);
  if (!S?.[Number(scan)]) throw new Error('Unavailable panorama ' + scan);
  const supplemental=S[Number(scan)];
  if(supplemental.source)return 'https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/'+supplemental.source+'/tiles/'+pad(supplemental.tile)+suffix;
  if(hdBase)return AB+path;
  if (!useVrPoses) return (PB || AB) + path;
  const tile = vrTiles.get(Number(scan));
  if (!PB || tile === undefined) throw new Error('Missing VR panorama for scan ' + scan);
  return PB + 'tiles/' + pad(tile) + suffix;
}

/* ---------- observables + events ---------- */
class Obs{constructor(v){this.v=v;this.s=new Set();}get(){return this.v}set(v){this.v=v;this.s.forEach(f=>{try{f(v)}catch(e){console.error(e)}})}sub(f){this.s.add(f);try{f(this.v)}catch(e){}return()=>this.s.delete(f)}}
const evh={};
function on(n,f){(evh[n]=evh[n]||new Set()).add(f);return()=>evh[n].delete(f)}
function emit(n,d){(evh[n]||[]).forEach(f=>{try{f(d)}catch(e){console.error(e)}});bridge.event(n,d);}
const OB={'sweep.current':new Obs(null),'sweep.data':new Obs([]),'camera.pose':new Obs(null),'mode.current':new Obs(MODES.INSIDE),
  'room.current':new Obs(null),'room.data':new Obs([]),'floor.current':new Obs(null),'floor.data':new Obs([]),'tag.data':new Obs([]),'trim.data':new Obs([]),
  'measurement.data':new Obs([]),'measurement.mode':new Obs(false),'pointer.intersection':new Obs(null),'label.data':new Obs([]),
  'tour.current':new Obs({index:-1,playing:false}),'tour.data':new Obs([]),'voice.state':new Obs(null)};

/* ---------- vector helpers ---------- */
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const len=a=>Math.hypot(a[0],a[1],a[2]), norm=a=>{const l=len(a)||1;return[a[0]/l,a[1]/l,a[2]/l]};
const dirYP=(yaw,pitch)=>{const y=yaw*D2R,p=pitch*D2R;return[Math.cos(p)*Math.cos(y),-Math.cos(p)*Math.sin(y),Math.sin(p)]};
const yawOf=v=>Math.atan2(-v[1],v[0])*R2D, pitchOf=v=>Math.asin(Math.max(-1,Math.min(1,v[2]/len(v))))*R2D;
// Matterport skybox yaw is local to each scan; the map uses model XY coordinates.
const worldYaw=(local,id=cur)=>local+(S?.[id]?.panoYaw||0);
const panoYaw=(world,id=cur)=>world-(S?.[id]?.panoYaw||0);
const xyz=p=>Array.isArray(p)?p:[p.x,p.y,p.z], obj=p=>({x:+p[0].toFixed(3),y:+p[1].toFixed(3),z:+p[2].toFixed(3)});
function fmtImperial(m){let inch=m/0.0254,ft=Math.floor(inch/12);inch=Math.round((inch-ft*12)*4)/4;if(inch>=12){ft++;inch-=12}
  const fr={0:'',0.25:'¼',0.5:'½',0.75:'¾'}[inch%1]||'';return `${ft}′ ${Math.floor(inch)}${fr}″`;}
const fmtDist=m=>`${m.toFixed(2)} m · ${fmtImperial(m)}`;

/* ---------- state ---------- */
let M,S,activeScans,NB={},ROOMS=[],ROOM_BY_ID={},ROOM_OF={},FLOORS=[],viewer,cur=-1,mode=MODES.INSIDE,PLAN,TOUR=[];
layoutClass();syncModeClass(mode);
const cam=()=>{const s=S[cur];return[s.x,s.y,s.z]};

/* ---------- depth maps (deflate-compressed, row-delta uint16) ---------- */
const depthLo=new Map(), depthHi=new Map(), depthPending=new Map();
function loadDepth(id,hi){
  const cache=hi?depthHi:depthLo,key=(hi?'h':'l')+id;
  if(cache.has(id))return Promise.resolve(cache.get(id));
  if(depthPending.has(key))return depthPending.get(key);
  const W=hi?1024:512,H=W/2,unit=hi?0.001:0.01;
  const p=Promise.all([
    fetch(A(`depth/${pad(id)}_${hi?'hi':'lo'}.bin`)).then(r=>{if(!r.ok)throw new Error('depth '+r.status);return r.blob();}),
    import('./media-decode.js?v=depthhq1')
  ]).then(([blob,decoder])=>decoder.decodeDepth(blob,W,H)).then(({d,hasDepth,hasHoles})=>{
    const D={W,H,d,unit,hasDepth,hasHoles};cache.set(id,D);depthPending.delete(key);
    if(cache.size>(hi?4:20)){for(const k of cache.keys()){if(k!==cur){cache.delete(k);break;}}}
    return D;}).catch(error=>{depthPending.delete(key);throw error;});
  depthPending.set(key,p);return p;}
function sampleDepth(D,dir){
  const lon=Math.atan2(-dir[1],dir[0]),lat=Math.asin(Math.max(-1,Math.min(1,dir[2])));
  const u=Math.floor((lon+Math.PI)/(2*Math.PI)*D.W)%D.W,v=Math.min(D.H-1,Math.max(0,Math.floor((Math.PI/2-lat)/Math.PI*D.H)));
  let x=D.d[v*D.W+u];
  if(!x){for(const[du,dv] of [[1,0],[-1,0],[0,1],[0,-1]]){const y=D.d[Math.min(D.H-1,Math.max(0,v+dv))*D.W+(u+du+D.W)%D.W];if(y){x=y;break;}}}
  return x*D.unit;}
function pixDir(D,u,v){const lon=(u+0.5)/D.W*2*Math.PI-Math.PI,lat=Math.PI/2-(v+0.5)/D.H*Math.PI;return[Math.cos(lat)*Math.cos(lon),-Math.cos(lat)*Math.sin(lon),Math.sin(lat)];}
/* raycast from the current sweep along dir -> {position,normal,floor,distance} */
function raycast(dir,preferHi){
  if(cur<0)return null;const D=(preferHi&&depthHi.get(cur))||depthLo.get(cur)||depthHi.get(cur);if(!D)return null;
  const d=sampleDepth(D,dir);if(!d)return null;const c=cam(),P=add(c,mul(dir,d));
  const lon=Math.atan2(-dir[1],dir[0]),lat=Math.asin(dir[2]);
  const u=Math.floor((lon+Math.PI)/(2*Math.PI)*D.W)%D.W,v=Math.min(D.H-2,Math.max(1,Math.floor((Math.PI/2-lat)/Math.PI*D.H)));
  const pt=(uu,vv)=>{const r=D.d[vv*D.W+((uu+D.W)%D.W)]*D.unit;return r?add(c,mul(pixDir(D,(uu+D.W)%D.W,vv),r)):null};
  const k=2,a=pt(u-k,v),b=pt(u+k,v),e=pt(u,v-k),f=pt(u,v+k);
  let n=[0,0,1];if(a&&b&&e&&f){n=norm(cross(sub(b,a),sub(f,e)));if(dot(n,dir)>0)n=mul(n,-1);}
  const fl=S[cur].floor,floor=(n[2]>0.75&&P[2]<fl+0.35)||P[2]<fl+0.08;
  if(floor)n=[0,0,1];
  return{position:P,normal:n,floor,distance:d};}

/* ---------- view projection (matches Pannellum's rectilinear renderer) ---------- */
const ov=$('#ov'),ctx=ov.getContext('2d');
function basis(){const y=worldYaw(viewer.getYaw())*D2R,p=viewer.getPitch()*D2R;
  return{F:[Math.cos(p)*Math.cos(y),-Math.cos(p)*Math.sin(y),Math.sin(p)],R:[-Math.sin(y),-Math.cos(y),0],U:[-Math.cos(y)*Math.sin(p),Math.sin(y)*Math.sin(p),Math.cos(p)],
    W:ov.clientWidth,H:ov.clientHeight,f:(ov.clientWidth/2)/Math.tan(viewer.getHfov()*D2R/2)};}
function project(P,B){B=B||basis();const v=sub(P,cam()),z=dot(v,B.F);if(z<0.05)return null;return[B.W/2+B.f*dot(v,B.R)/z,B.H/2-B.f*dot(v,B.U)/z,z];}
function unproject(sx,sy,B){B=B||basis();return norm(add(B.F,add(mul(B.R,(sx-B.W/2)/B.f),mul(B.U,-(sy-B.H/2)/B.f))));}

/* ---------- overlay drawing: floor cursor, measurements, tag stems ---------- */
let hover=null,mouse=null,dragging=false,dirty=true,measureStart=null;
let scanHits=[];
let breadcrumbLeg=null;
let upcomingLeg=null;
let walkEntry=null;
const breadcrumbLogo=new Image();
breadcrumbLogo.src=new URL('../img/navme-blue-arrow.png',document.currentScript.src).href;
breadcrumbLogo.onload=()=>{dirty=true;};
// Both floor marks belong to the current scan. Only the immediate next
// scan supplies a direction and a hard limit on how far they can extend.
function breadcrumbPath(scans,leg){
  if(!leg)return null;
  const from=Number(leg.from),to=Number(leg.to),start=scans[from],end=scans[to];
  if(!start||!end)return null;
  const dx=end.x-start.x,dy=end.y-start.y,length=Math.hypot(dx,dy);
  if(!(length>.35)||Math.abs(end.z-start.z)>=Math.max(1.5,length))return null;
  const forward=[dx/length,dy/length,0];
  return {from,to,start,length,forward,right:[forward[1],-forward[0],0],inset:leg.inset||0};
}
window.navmeWalkthroughBreadcrumbs=leg=>{
  walkEntry=null;
  const previous=breadcrumbLeg?.from;
  const prepared=upcomingLeg?.from===Number(leg?.from) && upcomingLeg.to===Number(leg.to) && upcomingLeg.inset===leg.inset;
  breadcrumbLeg=prepared?upcomingLeg:breadcrumbPath(S,leg);
  upcomingLeg=leg?.after!=null?breadcrumbPath(S,{from:leg.to,to:leg.after,inset:leg.inset}):null;
  if(breadcrumbLeg && previous!==breadcrumbLeg.from && !navigator.connection?.saveData){
    loadDepth(breadcrumbLeg.to,false).catch(()=>{});
    prefetchNeighbors(breadcrumbLeg.from,breadcrumbLeg.to);
  }
  renderBreadcrumbs();
  dirty=true;
};

// Maximum pitch at which a mark still fits on this scan's floor above
// the controls. Use only for automatic walkthrough framing, never on pan.
function walkPitchLimit(path,height,B){
  const room=Math.max(1,B.H/2-path.inset-18);
  return Math.max(-Math.PI/4,Math.atan2(room,B.f)-Math.atan2(height,path.length*.70));
}

function breadcrumbFootprints(path,floor,B){
  const {start,length,forward,right,inset}=path;
  const span=Math.min(length,5);
  // Clear the bottom bar in the level view where possible. If the whole
  // step is below it, keep the marks on this floor for a downward look.
  const pitch=Math.asin(Math.max(-1,Math.min(1,B.F[2])));
  const down=Math.atan2(Math.max(1,B.H/2-inset-12),B.f)-pitch;
  const near=(start.z-floor)/Math.tan(Math.min(Math.PI/2,Math.max(.01,down)));
  const lower=near+.1<length ? near : 0;
  const available=length-lower;
  const half=Math.min(B.W<B.H ? .43 : .36,span*.15,available/(available<.85?2.4:4.6));
  const gap=Math.min(available-2*half,Math.max(half*2.25,span*.34));
  const first=Math.min(length-half-gap,Math.max(lower+half,span*.38));
  const distances=available<.85 ? [lower+available/2] : [first,first+gap];
  return distances.map(d=>({
    point:[start.x+forward[0]*d,start.y+forward[1]*d,floor],forward,right,half
  }));
}

// Position the logo plane once per scan. The measured floor remains fixed
// while the visitor pans, zooms, or moves to the next scan.
function floorAnchors(path,B){
  const depth=depthLo.get(path.from)||depthHi.get(path.from);
  if(path.anchors&&path.depth===depth&&path.width===B.W&&path.height===B.H)return path.anchors;
  if(cur!==path.from)return [];
  const floor=walkFloor(path.start);
  const anchors=[];
  for(const marker of breadcrumbFootprints(path,floor,B)){
    const hit=raycast(norm(sub(marker.point,cam())),false);
    if(hit && Math.abs(hit.position[2]-floor)<.22){
      // Noisy normals and depth holes shouldn't erase a known floor mark.
      marker.point[2]=hit.position[2]+.035;
    }else if(hit && !hit.floor && hit.position[2]>floor+.35){
      // An obstacle really is closer than the floor. Try a point on this
      // same segment before it instead of projecting through a wall.
      const d=Math.hypot(hit.position[0]-path.start.x,hit.position[1]-path.start.y);
      if(d<.5 || anchors.length)continue;
      const shorter=breadcrumbFootprints({...path,length:d-.08},floor,B).at(-1);
      const check=raycast(norm(sub(shorter.point,cam())),false);
      if(check && !check.floor && check.position[2]>floor+.35)continue;
      anchors.push(shorter);
      continue;
    }
    anchors.push(marker);
  }
  path.depth=depth;path.width=B.W;path.height=B.H;
  path.anchors=anchors;
  return anchors;
}
function walkFloor(scan){
  const floor=scanRingHeight(scan);
  // Floor IDs can refer to the base of a whole staircase, several meters
  // below the tread. Use the local capture height in that case.
  return scan.z-floor>.6 && scan.z-floor<2.1 ? floor : scan.z-1.35;
}

// Project the entire square onto the floor. CSS divides each corner by its
// own camera depth, so its far edge narrows and the tip follows the route.
const logoSize=192;
function floorProjection({point,forward,right,half},B,eye){
  const center=sub(point,eye),depth=dot(center,B.F);
  if(depth<=.05)return null;
  const x=B.W/2+B.f*dot(center,B.R)/depth;
  const y=B.H/2-B.f*dot(center,B.U)/depth;
  if(x<0||x>B.W||y<0||y>B.H)return null;
  const side=mul(right,half),ahead=mul(forward,half);
  if(depth-Math.abs(dot(side,B.F))-Math.abs(dot(ahead,B.F))<=.05)return null;
  function column(v){
    const z=dot(v,B.F)/depth;
    return [B.W/2*z+B.f*dot(v,B.R)/depth,B.H/2*z-B.f*dot(v,B.U)/depth,0,z];
  }
  return [...column(mul(side,2/logoSize)),...column(mul(ahead,-2/logoSize)),
    0,0,1,0,...column(add(sub(center,side),ahead))];
}

const breadcrumbIcons=[0,1].map(()=>{
  const icon=new Image();
  icon.alt='';icon.src=breadcrumbLogo.src;icon.hidden=true;
  icon.className='walkthrough-arrow';
  icon.width=icon.height=logoSize;
  icon.style.cssText='position:absolute;left:0;top:0;transform-origin:0 0;z-index:6;pointer-events:none;object-fit:contain';
  $('#inside').append(icon);
  return icon;
});
function renderBreadcrumbs(){
  let planes=[];
  const leg=!surfacePose && cur===upcomingLeg?.from ? upcomingLeg : breadcrumbLeg;
  if(leg&&mode===MODES.INSIDE&&viewer&&cur>=0&&!panoramaInset){
    const B=basis();
    const eye=surfacePose?.position;
    if(eye){
      const yaw=surfacePose.worldRotation.y*D2R,pitch=surfacePose.worldRotation.x*D2R;
      B.F=[Math.cos(pitch)*Math.cos(yaw),-Math.cos(pitch)*Math.sin(yaw),Math.sin(pitch)];
      B.R=[-Math.sin(yaw),-Math.cos(yaw),0];
      B.U=cross(B.R,B.F);
      B.f=B.W/2/Math.tan(surfacePose.hfov*D2R/2);
    }
    if(B.W&&B.H&&(eye||cur===leg.from)){
      const camera=eye?[eye.x,eye.y,eye.z]:cam();
      planes=floorAnchors(leg,B).map(anchor=>floorProjection(anchor,B,camera));
    }
  }
  breadcrumbIcons.forEach((el,i)=>{
    const matrix=planes[i];
    el.hidden=!matrix;
    if(matrix)el.style.transform='matrix3d('+matrix.join(',')+')';
  });
}

const ringSamples=Array.from({length:41},(_,i)=>{
  const t=i/40*2*Math.PI;return [Math.cos(t),Math.sin(t)];
});
function ring(P,n,r,B,style){
  let a=Math.abs(n[2])<0.9?norm(cross(n,[0,0,1])):[1,0,0];const b=cross(n,a);const pts=[];
  const origin=sub(P,cam());
  const projectAxis=v=>[dot(v,B.R),dot(v,B.U),dot(v,B.F)];
  const o=projectAxis(origin),x=projectAxis(a),y=projectAxis(b);
  for(const [cos,sin] of ringSamples){
    const u=r*cos,v=r*sin,z=o[2]+x[2]*u+y[2]*v;
    if(z<.05)return;
    pts.push([B.W/2+B.f*(o[0]+x[0]*u+y[0]*v)/z,B.H/2-B.f*(o[1]+x[1]*u+y[1]*v)/z]);
  }
  ctx.beginPath();pts.forEach((q,i)=>i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]));ctx.closePath();
  if(style.fill){ctx.fillStyle=style.fill;ctx.fill();}
  ctx.lineWidth=style.w||2;ctx.strokeStyle=style.stroke;ctx.stroke();}
function drawOverlay(){
  scanHits=[];
  const dpr=window.devicePixelRatio||1,W=ov.clientWidth,H=ov.clientHeight;
  if(ov.width!==Math.round(W*dpr)||ov.height!==Math.round(H*dpr)){ov.width=Math.round(W*dpr);ov.height=Math.round(H*dpr);}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
  if(mode!==MODES.INSIDE||cur<0||!viewer||!viewer.isLoaded()||transitioning)return;
  const B=basis();
  // measurements
  ctx.font='600 13px system-ui';
  const Dl=depthLo.get(cur),seen=P=>{if(!Dl)return false;const v=sub(P,cam()),d=len(v),dd=sampleDepth(Dl,norm(v));return !dd||dd>d-0.3;};
  const lines=OB['measurement.data'].get().filter(m=>m.sweep===cur||(seen(xyz(m.points[0]))&&seen(xyz(m.points[1])))).map(m=>({a:xyz(m.points[0]),b:xyz(m.points[1]),t:fmtDist(m.distance)}));
  if(measureStart&&hover)lines.push({a:measureStart,b:hover.position,t:fmtDist(len(sub(hover.position,measureStart))),live:true});
  else if(measureStart)lines.push({a:measureStart,b:measureStart,t:'',live:true});
  for(const L of lines){const p=project(L.a,B),q=project(L.b,B);if(!p||!q)continue;
    ctx.lineWidth=3;ctx.strokeStyle='rgba(0,0,0,.5)';ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();
    ctx.lineWidth=2;ctx.strokeStyle=L.live?'#ffd54f':'#ffc107';ctx.setLineDash(L.live?[6,4]:[]);ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();ctx.setLineDash([]);
    for(const e of [p,q]){ctx.fillStyle='#ffc107';ctx.beginPath();ctx.arc(e[0],e[1],4,0,7);ctx.fill();}
    if(L.t){const mx=(p[0]+q[0])/2,my=(p[1]+q[1])/2,w=ctx.measureText(L.t).width+12;ctx.fillStyle='rgba(0,0,0,.75)';ctx.fillRect(mx-w/2,my-11,w,22);ctx.fillStyle='#ffc107';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(L.t,mx,my);}}
  // tag stems
  if(tagsVisible){for(const t of OB['tag.data'].get()){const s=tagScreen[t.id];if(!s||!s.vis)continue;ctx.lineWidth=1.5;ctx.strokeStyle='rgba(255,255,255,.85)';ctx.beginPath();ctx.moveTo(s.a[0],s.a[1]);ctx.lineTo(s.t[0],s.t[1]);ctx.stroke();ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(s.a[0],s.a[1],2.5,0,7);ctx.fill();}}
  // Small rings at the actual neighbouring scan positions.
  scanHits=[];
  const editing=pickingScan();
  const candidates=editing ? editableScans() : nearbyFloorScans();
  for(const id of candidates){const s=S[id];if(!s||id===cur||(!editing&&Math.abs(s.z-S[cur].z)>=1.5))continue;
    const P=[s.x,s.y,scanRingHeight(s)],q=project(P,B);if(!q||q[0]<0||q[0]>W||q[1]<0||q[1]>H||(Dl&&!seen(P)))continue;
    if(editing){
      const radius=Math.min(.18,Math.max(.09,8*q[2]/B.f));
      ring(P,[0,0,1],radius,B,{stroke:'rgba(0,0,0,.38)',w:3});
      ring(P,[0,0,1],radius,B,{stroke:'rgba(255,255,255,.52)',w:1.5});
      scanHits.push({id,x:q[0],y:q[1]});
      continue;
    }
    const radius=Math.min(.09,6*q[2]/B.f);
    ring(P,[0,0,1],radius,B,{stroke:'rgba(210,218,230,.52)',fill:'rgba(20,30,45,.08)',w:1.25});
    scanHits.push({id,x:q[0],y:q[1]});
  }
  // Small surface cursor
  if(hover&&!dragging&&!transitioning){
    const r=hover.floor?0.08:0.06;
    ring(hover.position,hover.normal,r*1.04,B,{stroke:'rgba(0,0,0,.25)',w:4});
    ring(hover.position,hover.normal,r,B,{stroke:measureMode?'rgba(255,193,7,.95)':'rgba(255,255,255,.92)',fill:measureMode?'rgba(255,193,7,.12)':'rgba(255,255,255,.14)',w:2.2});
    if(hover.floor&&!measureMode)ring(hover.position,hover.normal,r*0.45,B,{stroke:'rgba(255,255,255,.55)',w:1.5});
  }}

/* ---------- tags ---------- */
let tagsVisible=!EMBED;const tagScreen={};const tagEls={};
const TAG_KEY='navme.tags.v1:'+location.pathname;
function persistTags(){try{localStorage.setItem(TAG_KEY,JSON.stringify(OB['tag.data'].get().filter(t=>!String(t.id).startsWith('category:'))))}catch(e){}}
function setTags(list,persist=true){OB['tag.data'].set(list);if(persist)persistTags();renderTagEls();fpUpdateTags();dh&&dh.setTags(overviewMarkers||list);}
function renderTagEls(){const box=$('#tags');const ids=new Set(OB['tag.data'].get().map(t=>t.id));
  for(const id in tagEls)if(!ids.has(id)){tagEls[id].remove();delete tagEls[id];}
  for(const t of OB['tag.data'].get()){let el=tagEls[t.id];if(!el){el=document.createElement('div');el.className='tagpin';el.innerHTML='<span class="tt"></span>';
      el.addEventListener('pointerdown',e=>{e.stopPropagation();el._tap={x:e.clientX,y:e.clientY,t:performance.now()};},true);
      const tagTap=e=>{e.stopPropagation();const d=el._tap;el._tap=null;const p=eventXY(e);
        if(!d||Math.hypot(p.x-d.x,p.y-d.y)>TAP_PX||performance.now()-d.t>TAP_MS)return;
        if(performance.now()-(el._opened||0)<120)return;el._opened=performance.now();openTag(t.id,el);};
      el.addEventListener('pointerup',tagTap,true);el.addEventListener('touchend',tagTap,{capture:true,passive:true});
      el.addEventListener('click',e=>{e.stopPropagation();e.preventDefault();if(performance.now()-(el._opened||0)<120)return;el._opened=performance.now();openTag(t.id,el);});box.appendChild(el);tagEls[t.id]=el;}
    el.style.background=t.color||'#1e88e5';el.querySelector('.tt').textContent=t.label;el.dataset.id=t.id;}}
function layoutTags(){const B=mode===MODES.INSIDE&&viewer&&viewer.isLoaded()?basis():null;
  for(const t of OB['tag.data'].get()){const el=tagEls[t.id];if(!el)continue;let vis=false;
    if(B&&tagsVisible){const A=xyz(t.anchorPosition),st=t.stemVector?xyz(t.stemVector):[0,0,0.3],top=add(A,st);
      const a=project(A,B),p=project(top,B);
      if(a&&p&&p[0]>-20&&p[0]<B.W+20&&p[1]>-20&&p[1]<B.H+20){const D=depthLo.get(cur);const v=sub(A,cam()),dist=len(v);
        const dd=D?sampleDepth(D,norm(v)):0;vis=!D||!dd||dd>dist-0.35;
        if(vis){el.style.left=p[0]+'px';el.style.top=p[1]+'px';tagScreen[t.id]={a,t:p,vis:true};}}}
    if(!vis)tagScreen[t.id]={vis:false};el.style.display=vis?'block':'none';}}
let openTagId=null,openTagEl=null,voiceStrings=null,voiceLang=null;
function closeTag(){const pop=$('#tagpop');if(pop)pop.style.display='none';openTagId=null;openTagEl=null;const v=$('#vcap');if(v)v.style.visibility='';}
function tagCardCopy(t){
  const lang=(API.Voice&&API.Voice.getLanguage&&API.Voice.getLanguage())||voiceLang||'en';
  const key='tag.'+t.id;const tr=voiceStrings&&voiceStrings[key];
  // only replace the card with a narration string when one exists for the selected language and it is not English (English already matches the tag record)
  if(tr&&lang&&lang!=='en')return{title:'',body:tr};
  return{title:t.label||'',body:t.description||''};}
function visibleBox(id){
  const e=$('#'+id);if(!e)return null;
  let p=e;while(p){const st=getComputedStyle(p);if(st.display==='none'||st.visibility==='hidden'||p.classList.contains('off'))return null;p=p.parentElement;}
  const st=getComputedStyle(e);if(st.opacity==='0')return null;
  const b=e.getBoundingClientRect();if(b.width<2||b.height<2)return null;return b;}
function placeTagPop(pop,el){
  pop.style.display='block';
  const w=pop.offsetWidth||280,h=pop.offsetHeight||120;
  const gap=16;
  const tops=['hud','voice','vcap'].map(visibleBox).filter(Boolean);
  const bots=['modes','map'].map(visibleBox).filter(Boolean);
  const topMin=gap+Math.max(gap,...tops.map(b=>b.bottom),0);
  const botMin=gap+(bots.length?innerHeight-Math.min(...bots.map(b=>b.top)):gap);
  const leftMin=10,rightMin=10;
  const r=el?el.getBoundingClientRect():null;
  const on=r&&r.bottom>topMin&&r.top<innerHeight-botMin&&r.right>0&&r.left<innerWidth;
  let left,top;
  if(on){left=Math.min(innerWidth-w-rightMin,Math.max(leftMin,r.left+20));top=Math.min(innerHeight-h-botMin,Math.max(topMin,r.top-10));}
  else{left=Math.max(leftMin,Math.round((innerWidth-w)/2));top=topMin;}
  if(left+w>innerWidth-rightMin)left=Math.max(leftMin,innerWidth-w-rightMin);
  if(top+h>innerHeight-botMin)top=Math.max(topMin,innerHeight-h-botMin);
  const map=visibleBox('map');
  if(map){
    const close=()=>left<map.right+gap&&left+w>map.left-gap&&top<map.bottom+gap&&top+h>map.top-gap;
    if(close()){const leftOf=map.left-gap-w;if(leftOf>=leftMin)left=leftOf;
      else{const above=map.top-gap-h;if(above>=topMin)top=above;}}
  }
  pop.style.left=left+'px';pop.style.top=top+'px';}
function openTag(id,el){const t=OB['tag.data'].get().find(x=>x.id===id);if(!t)return;const pop=$('#tagpop');
  const copy=tagCardCopy(t);const h4=pop.querySelector('h4');h4.textContent=copy.title;h4.style.display=copy.title?'':'none';h4.style.borderColor=t.color||'#1e88e5';
  pop.querySelector('.d').textContent=copy.body;const m=pop.querySelector('.m');m.innerHTML='';
  if(t.media&&/^https?:/i.test(new URL(t.media,location.href).protocol)){if(/\.(png|jpe?g|webp|gif)(\?|$)/i.test(t.media)){const i=document.createElement('img');i.src=t.media;m.appendChild(i);}
    else{const a=document.createElement('a');a.href=t.media;a.target='_blank';a.rel='noopener';a.textContent='Open media ↗';m.appendChild(a);}}
  openTagId=t.id;openTagEl=el||openTagEl;const v=$('#vcap');if(v)v.style.visibility='hidden';placeTagPop(pop,openTagEl);emit('tag.click',{id:t.id,label:t.label});}
$('#tagpop .x').onclick=()=>closeTag();
async function refreshVoiceStrings(){if(!API.Voice||!API.Voice.getStrings)return;try{voiceLang=API.Voice.getLanguage();voiceStrings=await API.Voice.getStrings(voiceLang);if(openTagId)$('#tagpop').style.display!=='none'&&openTag(openTagId,openTagEl);}catch(e){}}
const uid=()=>'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
async function bestViewSweep(P){ // nearest sweep with clear line of sight to P
  const cand=activeScans.map(s=>({s,d:Math.hypot(s.x-P[0],s.y-P[1])})).sort((a,b)=>a.d-b.d).slice(0,8);
  for(const {s,d} of cand){if(d>10)break;try{const D=await loadDepth(s.id,false);const v=sub(P,[s.x,s.y,s.z]);const dd=sampleDepth(D,norm(v));if(!dd||dd>len(v)-0.35)return s.id;}catch(e){}}
  return cand[0].s.id;}

/* ---------- navigation ---------- */
let moving=null;
function visibleFromCur(s){if(NB[cur]&&NB[cur].includes(s.id))return true;const D=depthLo.get(cur);if(!D)return false;
  const v=sub([s.x,s.y,s.z],cam()),d=len(v);if(d>25)return false;const dd=sampleDepth(D,norm(v));return dd>0&&dd>d-0.5;}
let visibilityScan=-1,visibilityDepth,visibleScans=[];
function visibleCandidates(){
  const depth=depthLo.get(cur);
  if(visibilityScan!==cur || visibilityDepth!==depth){
    visibilityScan=cur;visibilityDepth=depth;
    // Keep the same scan order for tied picks. Only the pointer changes
    // between events at a fixed capture, so reuse the line-of-sight tests.
    const neighbors=new Set(NB[cur]);
    visibleScans=activeScans.filter(s=>s.id!==cur && (neighbors.has(s.id) ||
      (depth && depth.hasDepth!==false && visibleFromCur(s))));
  }
  return visibleScans;
}
function sweepForPoint(P){const c=S[cur],dc=Math.hypot(c.x-P[0],c.y-P[1]);let best=null,bs=1e9;
  for(const s of visibleCandidates()){const d=Math.hypot(s.x-P[0],s.y-P[1]);if(d>dc-0.25)continue;
    const score=d+0.08*Math.hypot(s.x-c.x,s.y-c.y);if(score<bs){bs=score;best=s.id;}}
  if(best==null){ // click between camera and the next sweep: step to the visible neighbour best aligned with the click direction
    const dir=norm([P[0]-c.x,P[1]-c.y,0]);let ba=40;
    for(const n of NB[cur]){const s=S[n],v=norm([s.x-c.x,s.y-c.y,0]);const ang=Math.acos(Math.max(-1,Math.min(1,dot(v,dir))))*R2D;if(ang<ba){ba=ang;best=n;}}}
  return best;}
let goChain=Promise.resolve();
let goPending=0;
const flights=new Map();
function goTo(id,opts={}){
  const control=opts.flightId?{rate:opts.playbackRate}:null;
  if(control)flights.set(opts.flightId,control);
  goPending++;
  const p=goChain.then(()=>control?.cancel?cur:goTo1(id,{...opts,control})).finally(()=>{
    if(control)flights.delete(opts.flightId);
    goPending--;
  });
  goChain=p.catch(()=>{});
  return p;
}
/* Panorama-only scan changes: retain the old image while the next loads,
   then glide toward the target and blend into the loaded destination. One panorama renderer, no travel mesh. */
const reduceMotion=window.matchMedia?matchMedia('(prefers-reduced-motion: reduce)'):{matches:false};
let xf=null,xfx=null,xfToken=0;
function xfCanvas(){if(!xf){xf=document.createElement('canvas');xf.id='xfade';
    xf.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;opacity:0;transform-origin:50% 50%;will-change:opacity,transform;background:#000';
    $('#pano').after(xf);xfx=xf.getContext('2d');}return xf;}
function snapshot(){const r=viewer.getRenderer();if(!r)return false;const gl=r.getCanvas();if(!gl.width||!gl.height)return false;const c=xfCanvas();
  if(c.width!==gl.width||c.height!==gl.height){c.width=gl.width;c.height=gl.height;}
  r.render(viewer.getPitch()*D2R,viewer.getYaw()*D2R,viewer.getHfov()*D2R); // the drawing buffer is valid until this task ends
  xfx.drawImage(gl,0,0,c.width,c.height);c.style.transition='none';c.style.transformOrigin='50% 50%';c.style.transform='none';c.style.opacity='1';return true;}
const FACE_ORDER=['f','r','b','l','u','d'];
const previewFaceCache=new Map();
function loadFaceImg(url){return new Promise(res=>{const i=new Image();let settled=false;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);i.onload=i.onerror=null;res(value);};
  const timer=setTimeout(()=>finish(null),12000);
  i.crossOrigin='anonymous';i.decoding='async';i.onload=()=>finish(i);i.onerror=()=>finish(null);i.src=url;
});}
async function loadPreviewFaces(id){
  if(previewFaceCache.has(id))return previewFaceCache.get(id);
  const base=A('tiles/'+pad(id));
  const promise=Promise.all(FACE_ORDER.map(f=>loadFaceImg(`${base}/1/${f}0_0.webp`))).then(faces=>{
    if(!faces.every(Boolean))previewFaceCache.delete(id);
    return faces.some(Boolean)?faces:null;
  });
  previewFaceCache.set(id,promise);
  while(previewFaceCache.size>((IS_MOBILE||LOW_MEM)?3:6))previewFaceCache.delete(previewFaceCache.keys().next().value);
  return promise;
}
function sampleCube(faces,bufs,d){
  const ax=Math.abs(d[0]),ay=Math.abs(d[1]),az=Math.abs(d[2]);let f,z,u,v;
  if(ax>=ay&&ax>=az){if(d[0]>0){f=0;z=d[0];u=-d[1];v=d[2];}else{f=2;z=-d[0];u=d[1];v=d[2];}}
  else if(ay>=az){if(d[1]<0){f=1;z=-d[1];u=-d[0];v=d[2];}else{f=3;z=d[1];u=d[0];v=d[2];}}
  else{if(d[2]>0){f=4;z=d[2];u=-d[1];v=-d[0];}else{f=5;z=-d[2];u=-d[1];v=d[0];}}
  const b=bufs[f];if(!b||z<=1e-8)return [8,8,8];
  let pu=(u/z*0.5+0.5)*(b.w-1),pv=((1-v/z)*0.5)*(b.h-1);
  pu=Math.max(0,Math.min(b.w-1,pu));pv=Math.max(0,Math.min(b.h-1,pv));
  const x=pu|0,y=pv|0,i=(y*b.w+x)*4;return [b.data[i],b.data[i+1],b.data[i+2]];}
async function drawPreview(c,faces,yaw,pitch,hfov){
  if(!faces||!faces.some(Boolean)||!c)return false;
  const bufs=faces.map(im=>{if(!im)return null;const cv=document.createElement('canvas');cv.width=im.naturalWidth||im.width;cv.height=im.naturalHeight||im.height;const g=cv.getContext('2d');g.drawImage(im,0,0);try{return{w:cv.width,h:cv.height,data:g.getImageData(0,0,cv.width,cv.height).data};}catch(e){return null;}});
  if(!bufs.some(Boolean))return false;
  const W=c.width,H=c.height;if(!W||!H)return false;
  const y=yaw*D2R,p=pitch*D2R,cs=Math.cos(p),sn=Math.sin(p);
  const F=[cs*Math.cos(y),-cs*Math.sin(y),sn],R=[-Math.sin(y),-Math.cos(y),0],U=[-Math.cos(y)*sn,Math.sin(y)*sn,Math.cos(p)];
  const tx=Math.tan(hfov*D2R/2),ty=tx*H/W;
  const tw=Math.max(160,Math.min(640,W>>1)),th=Math.max(90,Math.round(tw*H/W));
  const tmp=document.createElement('canvas');tmp.width=tw;tmp.height=th;const tctx=tmp.getContext('2d');const id=tctx.createImageData(tw,th),data=id.data;
  for(let j=0;j<th;j++){if(j && j%16===0)await new Promise(resolve=>setTimeout(resolve,0));const ny=1-(2*(j+0.5)/th);
    for(let i=0;i<tw;i++){const nx=2*(i+0.5)/tw-1;const dx=F[0]+R[0]*nx*tx+U[0]*ny*ty,dy=F[1]+R[1]*nx*tx+U[1]*ny*ty,dz=F[2]+R[2]*nx*tx+U[2]*ny*ty;
      const rgb=sampleCube(faces,bufs,[dx,dy,dz]),o=4*(j*tw+i);data[o]=rgb[0];data[o+1]=rgb[1];data[o+2]=rgb[2];data[o+3]=255;}}
  tctx.putImageData(id,0,0);xfx.imageSmoothingEnabled=true;xfx.drawImage(tmp,0,0,W,H);
  c.style.transition='none';c.style.transformOrigin='50% 50%';c.style.transform='none';c.style.opacity='1';return true;}

const ease=t=>t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const raf2=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
function tileStats(){const r=viewer&&viewer.getRenderer();return r&&r.tileStats?r.tileStats():null;}
/* resolves when the current scene is drawn: 'full' (every visible tile at the display level), 'low' (lower levels complete, after fullMs), or 'cap' */
function waitDrawn(fullMs,capMs){return new Promise(res=>{const t0=performance.now();
  const chk=()=>{const el=performance.now()-t0,r=viewer.getRenderer(),s=tileStats();
    if(r&&viewer.isLoaded()){
      if(s){if(s.n>0&&s.loaded===s.n)return res({how:'full',ms:el,s});
            if(el>=fullMs&&s.n>0&&s.low>0&&s.lowLoaded===s.low)return res({how:'low',ms:el,s});}
      else if(!r.isLoading())return res({how:'full',ms:el});}
    if(el>=capMs)return res({how:'cap',ms:el,s});setTimeout(chk,30);};chk();});}
/* tiles Pannellum will request for a view: same level rule as the renderer, view frustum sampled onto the cube */
function viewTiles(id,yaw,pitch,hfov,detail=null){const pc=$('#pano canvas');const dpr=window.__navmeDpr||window.devicePixelRatio||1;
  const W=(pc&&pc.width)||Math.round(innerWidth*dpr),H=(pc&&pc.height)||Math.round(innerHeight*dpr);
  const hf=hfov*D2R;let L=1;while(L<(detail?3:TILE.maxLevel)&&W>TILE.tileResolution*Math.pow(2,L-1)*Math.tan(hf/2)*0.707)L++;
  const ps=yaw*D2R,th=pitch*D2R,F=[Math.sin(ps)*Math.cos(th),Math.sin(th),Math.cos(ps)*Math.cos(th)],R=[Math.cos(ps),0,-Math.sin(ps)],U=[-Math.sin(ps)*Math.sin(th),Math.cos(th),-Math.cos(ps)*Math.sin(th)];
  const tx=Math.tan(hf/2)*1.3,ty=tx*H/W;const set=new Set();const base=detail||A('tiles/'+pad(id));
  for(let i=0;i<=20;i++)for(let j=0;j<=14;j++){const a=(i/20*2-1)*tx,b=(j/14*2-1)*ty;
    const d=[F[0]+a*R[0]+b*U[0],F[1]+a*R[1]+b*U[1],F[2]+a*R[2]+b*U[2]];const X=d[0],Y=d[1],Z=d[2],ax=Math.abs(X),ay=Math.abs(Y),az=Math.abs(Z);let f,u,v;
    if(az>=ax&&az>=ay){if(Z>0){f='f';u=X/az;v=-Y/az;}else{f='b';u=-X/az;v=-Y/az;}}
    else if(ax>=ay){if(X>0){f='r';u=-Z/ax;v=-Y/ax;}else{f='l';u=Z/ax;v=-Y/ax;}}
    else{if(Y>0){f='u';u=X/ay;v=Z/ay;}else{f='d';u=X/ay;v=-Z/ay;}}
    for(let l=1;l<=L;l++){const n=1<<(l-1);const x=Math.min(n-1,Math.max(0,Math.floor((u+1)/2*n))),y=Math.min(n-1,Math.max(0,Math.floor((v+1)/2*n)));set.add(`${base}/${l}/${f}${y}_${x}.webp`);}}
  const lv=u=>+u.slice(base.length+1).split('/')[0];
  return{level:L,urls:[...set].sort((a,b)=>lv(a)-lv(b))};} // coarse levels first: they are what the reveal waits for
const tileWarm=new Map();
function prefetchView(id,yaw,pitch,hfov,detail=null){
  const {urls}=viewTiles(id,yaw,pitch,hfov,detail);let n=0;
  // Warm the first visible HD tiles without competing with the active map.
  const targets=detail?urls.slice(0,LOW_MEM?6:12):urls;
  for(const u of targets){if(tileWarm.has(u)){const im=tileWarm.get(u);tileWarm.delete(u);tileWarm.set(u,im);continue;}
    const im=new Image();im.crossOrigin='anonymous';im.decoding='async';
    if(detail)im.fetchPriority='low';
    im.src=u;tileWarm.set(u,im);n++;}
  // Each decoded 512px tile can pin 1 MiB. Keep the next views hot,
  // and let the browser's HTTP cache handle older scans.
  while(tileWarm.size>(LOW_MEM?12:36)){const k=tileWarm.keys().next().value;tileWarm.delete(k);}
  return n;}
window.__navmeViewTiles=viewTiles;
let transitioning=false;window.__xfStats=[];
// A continuous directional glide, using compositor transforms on two images.
// The incoming panorama is already rendered before this starts; never expose blank tiles.
async function flyPanoramaTransition(outgoing,incoming,target,duration,token,fly){
  const W=outgoing.clientWidth||innerWidth,H=outgoing.clientHeight||innerHeight;
  const ox=target?Math.max(.15,Math.min(.85,target[0]/W)):.5;
  const oy=target?Math.max(.15,Math.min(.85,target[1]/H)):.5;
  outgoing.style.background='transparent';outgoing.style.transition='none';
  outgoing.style.transformOrigin=`${ox*100}% ${oy*100}%`;
  const oldTransform=incoming?.style.transform||'',oldOrigin=incoming?.style.transformOrigin||'';
  try{
    if(duration>0)await new Promise(resolve=>{
      const start=performance.now();
      const frame=now=>{
        if(token!==xfToken){resolve();return;}
        const t=Math.min(1,Math.max(0,(now-start)/duration)),e=t*t*(3-2*t);
        outgoing.style.transform=fly?`scale(${1+.18*e})`:'none';
        outgoing.style.opacity=String(1-Math.max(0,Math.min(1,(e-.15)/.85)));
        if(incoming&&fly){incoming.style.transformOrigin=`${ox*100}% ${oy*100}%`;incoming.style.transform=`scale(${1+.055*(1-e)})`;}
        if(t===1)resolve();else requestAnimationFrame(frame);
      };requestAnimationFrame(frame);
    });
  }finally{
    outgoing.style.opacity='0';outgoing.style.transform='none';
    if(incoming){incoming.style.transform=oldTransform;incoming.style.transformOrigin=oldOrigin;}
  }
}
function scanFlightPath(from,to){
  if(visibleFromCur(S[to]))return [from,to];
  const queue=[from],parents=new Map([[from,null]]);
  for(let i=0;i<queue.length;i++){
    const id=queue[i];if(id===to){const path=[];for(let n=to;n!=null;n=parents.get(n))path.push(n);return path.reverse();}
    for(const next of NB[id]||[])if(!parents.has(next)){parents.set(next,id);queue.push(next);}
  }
  return null;
}
// The route chooses the visits. The campus model supplies every camera pose.
function flightCameraPath(ids,scanStops){
  let visit=0;
  return ids.map(id=>{
    const stop=scanStops?.[visit];
    if(!stop || Number(stop.id)!==id)return S[id];
    visit++;
    return stop.holdMs>0?{...S[id],pause:true,holdMs:stop.holdMs,photoId:id}:S[id];
  });
}
// Preview movement and timing share the same scan-to-scan camera path.
function previewCameraPath(surface,ids,stops,distancePauses=false,reserved=new Set(ids.map(Number))){
  const photos=flightCameraPath(ids,stops).map(surface.capturePose);
  return photos;

}

async function goTo1(id,opts={}){
  id=+id;if(!Number.isInteger(id)||!S[id])throw new Error('Unavailable sweep '+id);
  if(opts.path?.some(scan=>!S[scan]) || opts.plannedVisits?.some(stop=>!S[stop.id] || (stop.photoId!=null && !S[stop.photoId])) ||
     opts.scanStops?.some(stop=>!S[stop.id])) throw new Error('Route contains an unavailable sweep');
  if(walkingView){
    viewer.getConfig().maxHfov=walkingView.maxHfov;
    if(opts.zoom==null)opts={...opts,zoom:walkingView.hfov};
    walkingView=null;
  }
  if(mode===MODES.DOLLHOUSE&&!opts.fromDollhouse&&!['instant','transition.instant'].includes(opts.transition))
    return enterWalkthroughFromDollhouse(id,{...opts,queued:true});
  let kind=String(opts.transition||'fly').replace(/^transition\./,'');
  kind=kind==='instant'||reduceMotion.matches?'instant':kind==='fade'?'fade':'fly';
  const fromOther=mode!==MODES.INSIDE;
  if (fromOther && useVrPoses && !opts.worldRotation && !opts.rotation)
    opts = {...opts, rotation:{x:0,y:0}, zoom:opts.zoom ?? (EMBED?120:100)};
  if(reduceMotion.matches&&kind==='fly')kind='fade';
  const T=kind==='instant'?0:Math.max(350,Math.min(800,Number(opts.transitionTime)||550));
  const rot=opts.worldRotation ? {...opts.worldRotation,y:panoYaw(opts.worldRotation.y,id)} : (opts.rotation||{});
  if(id===cur){if(rot.x!=null||rot.y!=null)await new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;resolve();}};viewer.lookAt(rot.x!=null?rot.x:viewer.getPitch(),rot.y!=null?rot.y:viewer.getYaw(),opts.zoom||undefined,kind==='instant'?false:600,finish);setTimeout(finish,750);});
    if(fromOther){if(opts.dhSnap){setMode(MODES.INSIDE,{transition:'instant'});const c=xfCanvas();c.style.transition='opacity 400ms ease-out';c.style.opacity='0';await sleep(430);}
      else setMode(MODES.INSIDE,{transition:opts.transition||'fade'});}return id;}
  const token=++xfToken;const t0=performance.now();const st={id,kind,T};
  const prev=cur;emit('sweep.exit',{from:prev,to:id});closeTag();
  hover=null;measureStart=null;transitioning=true;dirty=true;$('#tags').style.visibility='hidden'; // pins would sit on the frozen old frame
  viewer.getConfig().sceneFadeDuration=0; // our overlay replaces Pannellum's own fade (which reveals the cleared canvas on GPUs)
  const h0=viewer.getHfov(),yaw0=viewer.getYaw(),p0=viewer.getPitch();
  const arrivalPitch=rot.x!=null?rot.x:p0,arrivalYaw=rot.y!=null?rot.y:panoYaw(worldYaw(yaw0,prev),id);
  const holdAngle=kind==='fly'&&!fromOther;
  const targetScreen=!fromOther?project([S[id].x,S[id].y,S[id].z]):null;
  const pitch=holdAngle?p0:arrivalPitch,yaw=holdAngle?panoYaw(worldYaw(yaw0,prev),id):arrivalYaw,hf=opts.zoom||h0;
  st.holdAngle=holdAngle;st.travelWorldYaw=worldYaw(yaw0,prev);st.travelPitch=p0;
  st.prefetched=prefetchView(id,yaw,pitch,hf); // 1. parallel fetch of the target view
  // From floor plan / dollhouse: paint a low-res preview of B onto the overlay *before* showing the inside layer, so a black or stale pano is never visible.
  if(fromOther){const c=xfCanvas();
    if(opts.fromDollhouse&&opts.dhSnap){st.preview=true;st.mode='dollhouse-fly';setMode(MODES.INSIDE,{transition:'instant'});if(kind==='fly')kind='fade';st.kind=kind;}
    else{const facesP=loadPreviewFaces(id,800);
    if(c.width<16){const r=viewer.getRenderer(),gl=r&&r.getCanvas();if(gl&&gl.width){c.width=gl.width;c.height=gl.height;}else{const dpr=window.__navmeDpr||1;c.width=Math.max(16,Math.round((c.clientWidth||innerWidth)*dpr));c.height=Math.max(16,Math.round((c.clientHeight||innerHeight)*dpr));}}
    const faces=await facesP;st.preview=await drawPreview(c,faces,yaw,pitch,hf);
    setMode(MODES.INSIDE,{transition:'instant'});if(kind==='fly')kind='fade';st.kind=kind;}}
  let done=false;
  if(kind==='fly'&&!fromOther&&cur>=0&&T>0){
    let path;
    if(Array.isArray(opts.path)&&opts.path.length){
      // The navigation service already supplied this route; the sparse scan graph
      // must not reject it or substitute a different route between its vertices.
      let visits=opts.path.map(Number);
      if(Number.isInteger(opts.guidanceIndex) && visits[0]!==cur){
        // A resumed leg can still include its old departure scan.
        const currentIndex=visits.indexOf(cur);
        visits=currentIndex>=0?visits.slice(currentIndex):visits.slice(1);
      }
      const requested=[cur,...visits,id].filter((n,i,a)=>i===0||n!==a[i-1]);
      if(requested.every(n=>Number.isInteger(n)&&S[n])){path=requested;st.pathSource='navigation';}
      else{path=null;st.pathError='Invalid scan in navigation route';}
    }else{path=opts.scanPick ? [cur,id] : scanFlightPath(cur,id);st.pathSource='scan-selection';}
    if(path&&path.length>1){let releaseSurface,turn;try{
      const surface=await ensureSurfaceTravel();
      const planned=opts.plannedVisits;
      const startAt=planned?.findIndex(stop=>stop.id===prev) ?? -1;
      const cameraPath=startAt>=0 && planned.at(-1).id===id
        ? planned.slice(startAt).map(stop=>surface.capturePose({...S[stop.id],...stop}))
        : previewCameraPath(surface,path,opts.scanStops,Number.isInteger(opts.guidanceIndex));
      // Translate directly between captures and hold the heading during flight.
      const routeLeg=Number.isInteger(opts.guidanceIndex);
      // Match the stationary arrival turn, which uses the SDK scan positions.
      // The textured model's capture positions can differ from those scans.
      const a=routeLeg?S[prev]:cameraPath[0],b=routeLeg?S[id]:cameraPath[1],flightYaw=(opts.elevatorRide||opts.lockHeading)?worldYaw(yaw0,prev):Math.atan2(-(b.y-a.y),b.x-a.x)*180/Math.PI;
      const scanEye=s=>(Number.isFinite(s.z)?s.z:(Number.isFinite(s.floor)?s.floor:0));
      const flightPitch=opts.levelLift?0:(opts.elevatorRide||opts.lockHeading)?p0:Math.atan2(scanEye(b)-scanEye(a),Math.hypot(b.x-a.x,b.y-a.y))*180/Math.PI;
      const first=cameraPath[0],second=cameraPath[1];
      const flat=Math.hypot(second.x-first.x,second.y-first.y);
      const vertical=opts.levelLift && Math.abs(second.z-first.z)>flat*1.5;
      const initialYaw=opts.lockHeading||opts.elevatorRide||vertical||flat<.12?worldYaw(yaw0,prev):
        Math.atan2(first.y-second.y,second.x-first.x)*180/Math.PI;
      const initialPitch=opts.lockHeading||opts.elevatorRide?p0:opts.levelLift?0:
        Math.max(-.32,Math.min(.32,Math.atan2(Math.sign(second.z-first.z)*Math.max(0,Math.abs(second.z-first.z)-.09),flat)))*180/Math.PI;
      const difference=Math.abs(Math.atan2(Math.sin((initialYaw-worldYaw(yaw0,prev))*Math.PI/180),Math.cos((initialYaw-worldYaw(yaw0,prev))*Math.PI/180)))*180/Math.PI;
      turn=opts.scanPick || difference<.2&&Math.abs(initialPitch-p0)<.2?Promise.resolve():
        API.Camera.rotateTo(panoYaw(initialYaw,prev),initialPitch,{speed:Math.min(1400,450+difference*6)});
      turn.catch(()=>{});
      st.mode='textured-flight';st.travelWorldYaw=flightYaw;
      let destinationReady;
      const departureView=()=>({yaw:worldYaw(viewer.getYaw(),prev),
        pitch:viewer.getPitch(),hfov:viewer.getHfov()});
      const nextLeg=upcomingLeg?.from===id && upcomingLeg.to===opts.nextPhoto ? upcomingLeg : null;
      const pitchLimit=nextLeg ? walkPitchLimit(nextLeg,S[id].z-walkFloor(S[id]),basis()) : undefined;
      releaseSurface=await surface.flyRoute(path,{walkPitchLimit:pitchLimit,yaw:flightYaw,pitch:flightPitch,hfov:h0,cameraPath,turn,departureView,flightId:opts.flightId,control:opts.control,scanTiming:opts.scanTiming,scanHoldMs:opts.scanHoldMs,cabin:opts.cabin,nextPhoto:opts.nextPhoto,playbackRate:opts.playbackRate,glideMs:opts.scanPick?Math.max(950,opts.glideMs||0):opts.glideMs,levelLift:opts.levelLift,lockHeading:!!(opts.scanPick||opts.elevatorRide||opts.lockHeading)},T,st,shown=>{
        const localYaw=panoYaw(shown.yaw,id);
        const localPitch=shown.pitch;
        // Prepare the destination behind the opaque mesh while the flight is moving.
        destinationReady=new Promise(res=>{moving={id,res};setTimeout(()=>{if(moving&&moving.id===id){moving=null;res(id);}},15000);viewer.loadScene('s'+id,localPitch,localYaw,routeLeg?shown.hfov:h0);})
          .then(()=>waitDrawn(0,10000)).then(()=>raf2());
      });
      const arrivalWait=performance.now();if(!opts.control?.cancel)await destinationReady;st.arrivalWaitMs=Math.round(performance.now()-arrivalWait);done=true;st.surfaceFlight=true;
    }catch(error){if(turn)await turn.catch(()=>{});st.pathError=String(error.message||error);
      if(opts.flightId){
        // Never replace a failed walking stretch with a jump to its end.
        transitioning=false;dirty=true;$('#tags').style.visibility='';
        throw error;
      }
    }
    finally{if(releaseSurface)releaseSurface();}}
  }

  if(!done){
  // Keep the old panorama visible until the destination has actually rendered.
  const c=xfCanvas();let snap=fromOther?!!st.preview:false;
  if(!fromOther){snap=snapshot();if(!snap){await waitDrawn(0,350);snap=snapshot();}}
  await new Promise(res=>{moving={id,res};setTimeout(()=>{if(moving&&moving.id===id){moving=null;res(id);}},15000);
    viewer.loadScene('s'+id,pitch,yaw,hf);});
  const drawn=await waitDrawn(0,10000);st.drawn=drawn.how;
  await raf2();
  if(snap&&token===xfToken){
    await flyPanoramaTransition(c,viewer.getRenderer()?.getCanvas(),targetScreen,T,token,kind==='fly'&&!fromOther);
    st.mode=kind==='fly'?'panorama-fly':'panorama-fade';
  }
  }
  if(token===xfToken&&!st.surfaceFlight&&holdAngle&&(rot.x!=null||rot.y!=null)){
    await API.Camera.rotateTo(arrivalYaw,arrivalPitch,{speed:650});st.arrivalTurn=true;
  }
  if(token===xfToken)$('#tags').style.visibility='';
  transitioning=false;dirty=true;st.totalMs=Math.round(performance.now()-t0);window.__xfStats.push(st);
  if(token===xfToken)emit('transition.end',{to:id,from:prev,kind,pending:Math.max(0,goPending-1)}); // voice narration queues on this
  return id;}
let mobileWalkthroughZoomed=false,walkingView=null;
function onSceneLoaded(){
  const id=+viewer.getScene().slice(1),prev=cur;cur=id;const s=S[id];
  // Start mobile walkthrough panoramas at a 2× framing, then preserve user zoom
  // through later scan-point transitions.
  if(!mobileWalkthroughZoomed&&IS_TOUCH&&Math.min(screen.width,screen.height)<700&&viewer.getHfov&&viewer.setHfov){
    mobileWalkthroughZoomed=true;
    const hfov=viewer.getHfov();
    if(Number.isFinite(hfov)&&hfov>42) viewer.setHfov(Math.max(25,hfov/2),0);
  }
  OB['sweep.current'].set(sweepInfo(id));
  OB['floor.current'].set(FLOORS.find(f=>f.id===s.floorId)||FLOORS[0]||null);
  emit('sweep.enter',{from:prev,to:id});
  const r=ROOM_OF[id]||null,pr=OB['room.current'].get();if(!pr||!r||pr.id!==r)
    {OB['room.current'].set(r?roomInfo(ROOM_BY_ID[r]):null);emit('room.enter',r?roomInfo(ROOM_BY_ID[r]):null);}
  $('#hroom').textContent=r?`${ROOM_BY_ID[r].name} (${ROOM_BY_ID[r].number})`:(OB['floor.current'].get()?.name||'—');$('#hpos').textContent=`position ${id+1}/${S.length}`;
  loadDepth(id,false).then(()=>{dirty=true;layoutTags();}).catch(()=>{});
  if(measureMode)loadDepth(id,true).catch(()=>{});
  if(moving&&moving.id===id){moving.res(id);moving=null;}
  idle(()=>{
    if(cur!==id || transitioning || document.hidden || mode!==MODES.INSIDE)return;
    const entry=walkEntry?.from===id ? walkEntry : null;
    prefetchNeighbors(id,entry?.to);
  });
  mapUpdate();fpUpdateCur();dh&&dh.setCurrent(id);dirty=true;}
const idle=window.requestIdleCallback?f=>requestIdleCallback(f,{timeout:800}):f=>setTimeout(f,200);
function moveDirectional(sign){const B=basis();const F=[B.F[0],B.F[1],0];const c=S[cur];let best=null,ba=50;
  for(const n of NB[cur]){const s=S[n],v=norm([s.x-c.x,s.y-c.y,0]);const ang=Math.acos(Math.max(-1,Math.min(1,dot(v,norm(F))*sign)))*R2D;if(ang<ba){ba=ang;best=n;}}
  if(best!=null)goTo(best);}

/* ---------- prefetch (v2 behaviour: base tile levels of neighbours, max 4 in flight, LRU 14) ---------- */
const pcache=new Map(),pq=[];let inflight=0;const PREFETCH_LEVELS=Array.from({length:Math.min(TILE.maxLevel,(IS_MOBILE||LOW_MEM)?1:2)},(_,i)=>i+1),CACHE_CAP=(IS_MOBILE||LOW_MEM)?8:14,FACES='frbldu';
function pump(){while(inflight<((IS_MOBILE||LOW_MEM)?2:4)&&pq.length){const job=pq.shift();if(job.dead)continue;inflight++;
  const done=()=>{inflight--;setTimeout(pump,25)};
  if(job.depth!=null){loadDepth(job.depth,false).then(done,done);}else{const im=job.img;im.onload=im.onerror=done;im.src=job.u;}}}
function prefetchNeighbors(id,next){
  if(!S[id] && next==null)return;
  const c=S[id];
  const target=next??(breadcrumbLeg?.from===id?breadcrumbLeg.to:null);
  const neighbors=target!=null?[target]:[...NB[id]].sort((a,b)=>Math.hypot(S[a].x-c.x,S[a].y-c.y)-Math.hypot(S[b].x-c.x,S[b].y-c.y)).slice(0,(IS_MOBILE||LOW_MEM)?2:4);
  const keep=new Set([id,...neighbors]);
  for(const [k,jobs] of pcache)if(!keep.has(k)){jobs.forEach(j=>{j.dead=1;});pcache.delete(k);}
  for(let i=pq.length-1;i>=0;i--)if(pq[i].dead)pq.splice(i,1);
  neighbors.forEach(n=>{
    if(pcache.has(n)){const e=pcache.get(n);pcache.delete(n);pcache.set(n,e);return;}
    const jobs=[];const base=A('tiles/'+pad(n));
    // Depth is fetched on entry; background work only warms nearby photos.
    for(const l of PREFETCH_LEVELS){const k=1<<(l-1);for(const f of FACES)for(let y=0;y<k;y++)for(let x=0;x<k;x++){const im=new Image();im.crossOrigin='anonymous';im.decoding='async';jobs.push({img:im,u:`${base}/${l}/${f}${y}_${x}.webp`});}}
    jobs.forEach(j=>pq.push(j));pcache.set(n,jobs);});
  for(const [k,jobs] of pcache){if(pcache.size<=CACHE_CAP)break;if(keep.has(k))continue;jobs.forEach(j=>{j.dead=1;if(j.img&&j.img.src)j.img.src='';});pcache.delete(k);}
  pump();}

/* warm the exact tiles of the sweep under the cursor, so a click usually finds them cached */
let hpTimer=null,hpLast=-1;
function hoverPrefetch(){if(!hover||transitioning||mode!==MODES.INSIDE)return;const id=sweepForPoint(hover.position);if(id==null||id===hpLast||id===cur)return;
  clearTimeout(hpTimer);hpTimer=setTimeout(()=>{hpLast=id;prefetchView(id,panoYaw(worldYaw(viewer.getYaw()),id),viewer.getPitch(),viewer.getHfov());prepareDetail(id);},250);}
/* ---------- input on the panorama ---------- */
let measureMode=false;
/* Tap detection: do not depend on a synthetic click (iOS Safari suppresses click after
   Pannellum preventDefault on pointerdown, and often never fires pointermove on a still tap).
   Record the point on pointerdown/touchstart, allow ~10 px / ~350 ms (500 ms for mouse). */
const TAP_PX=10,TAP_MS=350,TAP_MS_MOUSE=500;
function eventXY(e){
  const t=(e.changedTouches&&e.changedTouches[0])||(e.touches&&e.touches[0]);
  return t?{x:t.clientX,y:t.clientY}:{x:e.clientX,y:e.clientY};}
function setMouseAt(cx,cy,host){const r=(host||$('#inside')).getBoundingClientRect();mouse=[cx-r.left,cy-r.top];}
function tapWindow(e){return (e.pointerType==='mouse'||e.type==='mouseup'||e.type==='click')?TAP_MS_MOUSE:TAP_MS;}
function isShortTap(g,e){
  if(!g||g.drag||g.pinch)return false;
  if(e.touches&&e.touches.length>1)return false;
  const p=eventXY(e);
  return Math.hypot(p.x-g.x,p.y-g.y)<=TAP_PX && (performance.now()-g.t)<=tapWindow(e);}
let lastNavTap=0;
function navOnce(id,opts){if(id==null)return;const n=performance.now();if(n-lastNavTap<120)return;lastNavTap=n;goTo(id,opts||{});}
function sweepInCone(dir,maxAng){
  if(cur<0||!dir)return null;
  const c=S[cur],dxy=norm([dir[0],dir[1],0]);
  if(!dxy||(Math.abs(dxy[0])+Math.abs(dxy[1])<1e-6))return null;
  const maxA=(maxAng!=null?maxAng:40)*D2R;
  let best=null,bs=1e9;
  for(const s of visibleCandidates()){
    const v=norm([s.x-c.x,s.y-c.y,0]);
    const ang=Math.acos(Math.max(-1,Math.min(1,dot(v,dxy))));
    if(ang>maxA)continue;
    const score=Math.hypot(s.x-c.x,s.y-c.y)*(1+1.2*ang);
    if(score<bs){bs=score;best=s.id;}
  }
  return best;}
let ringSweep=-1,ringIds=[];
function nearbyFloorScans(){
  if(ringSweep!==cur){
    const current=S[cur];
    ringIds=activeScans.filter(s=>s.id!==cur&&Math.abs(s.z-current.z)<1.5)
      .map(s=>({id:s.id,d:Math.hypot(s.x-current.x,s.y-current.y,s.z-current.z)}))
      .filter(s=>s.d>.4&&s.d<10).sort((a,b)=>a.d-b.d).slice(0,8).map(s=>s.id);
    ringSweep=cur;
  }
  return ringIds;
}
function scanRingHeight(scan){
  const depth=depthLo.get(scan.id);
  const below=depth && sampleDepth(depth,[0,0,-1]);
  if(below>0.3 && below<3)return scan.z-below+0.04;
  if(Number.isFinite(scan.floor) && scan.floor<scan.z-0.3)return scan.floor+0.04;
  const currentDepth=depthLo.get(cur);
  const eyeHeight=currentDepth && sampleDepth(currentDepth,[0,0,-1]);
  return scan.z-(eyeHeight>0.3 && eyeHeight<3?eyeHeight:1.3)+0.04;
}
function pickingScan(){return window.frameElement?.classList.contains('scanpoint-picker');}
let candidateSweep=-1,candidateDepth=null,candidateIds=[],candidateExclusions='',candidateScope='';
function editableScans(){
  const depth=depthLo.get(cur);
  const exclusions=window.frameElement?.dataset.replacedScans || '[]';
  const scope=pickingScan() ? (window.frameElement?.dataset.scanScope || 'nearby') : 'browse';
  if(candidateSweep!==cur || candidateDepth!==depth || exclusions!==candidateExclusions || scope!==candidateScope){
    candidateExclusions=exclusions;candidateScope=scope;
    const hidden=new Set(JSON.parse(exclusions));
    const neighbors=new Set(NB[cur]||[]);
    candidateIds=activeScans.filter(s=>s.id!==cur && !hidden.has(String(s.id)) && !hidden.has('s'+s.id) && !hidden.has(String(s.matterport_id)) && ((scope!=='browse' && Math.abs(s.floor-S[cur].floor)<=3 && Math.abs(s.z-S[cur].z)<=3 && Math.hypot(s.x-S[cur].x,s.y-S[cur].y)<=8 && visibleFromCur(s)) ||
      (scope==='browse' && (neighbors.has(s.id) || (Math.abs(s.floor-S[cur].floor)<=0.7 && visibleFromCur(s)))))).map(s=>s.id);
    if(scope!=='browse'){
      candidateIds.sort((a,b)=>Math.hypot(S[a].x-S[cur].x,S[a].y-S[cur].y)-Math.hypot(S[b].x-S[cur].x,S[b].y-S[cur].y));
      // Keep nearby candidates in every direction, not just the closest one.
    }
    candidateSweep=cur;candidateDepth=depth;
  }
  return candidateIds;
}
// Directions are relative to the camera, independent of scan panorama yaw.
function adjacentInDirection(candidates, origin, direction){
  let best=null,score=Infinity;
  for(const scan of candidates){
    const dx=scan.x-origin.x,dy=scan.y-origin.y,distance=Math.hypot(dx,dy);
    if(distance<0.05)continue;
    const alignment=(dx*direction[0]+dy*direction[1])/distance;
    if(alignment<Math.cos(50*D2R))continue;
    const rank=distance*(1+2*(1-alignment));
    if(rank<score){score=rank;best=scan.id;}
  }
  return best;
}
// When the local rings offer no match, search the connected same-level scans
// without a distance cap. Keep removed/replaced scans out of the entire path.
function distantEditStep(direction){
  const origin=S[cur];
  const hidden=new Set(JSON.parse(window.frameElement?.dataset.replacedScans||'[]'));
  const allowed=scan=>scan && !hidden.has(String(scan.id)) && !hidden.has('s'+scan.id) && !hidden.has(String(scan.matterport_id)) && Math.abs(scan.z-origin.z)<=3 && Math.abs(scan.floor-origin.floor)<=3;
  const queue=[cur],parents=new Map([[cur,null]]);
  for(let i=0;i<queue.length;i++){
    for(const next of NB[queue[i]]||[]){
      if(!parents.has(next)&&allowed(S[next])){parents.set(next,queue[i]);queue.push(next);}
    }
  }
  const id=adjacentInDirection(queue.slice(1).map(id=>S[id]),origin,direction);
  if(id==null){
    // Sparse scan exports can omit links across a doorway or raised landing.
    // Allow a nearby panorama pick, but never fabricate a flight through geometry.
    const nearby=activeScans.filter(scan=>scan.id!==cur && allowed(scan) && Math.hypot(scan.x-origin.x,scan.y-origin.y)<=25);
    const spatialId=adjacentInDirection(nearby,origin,direction);
    return spatialId==null?null:{id:spatialId,unlinked:true};
  }
  const path=[];for(let n=id;n!=null;n=parents.get(n))path.push(n);
  return {id,path:path.reverse()};
}
let editStepBusy=false;
async function moveEditDirection(direction){
  if(!pickingScan()||!viewer||cur<0||mode!==MODES.INSIDE||transitioning||editStepBusy)return;
  const yaw=worldYaw(viewer.getYaw()),pitch=viewer.getPitch();
  const offset={up:0,down:180,left:-90,right:90}[direction];
  const heading=dirYP(yaw+offset,0);
  let id=adjacentInDirection(editableScans().map(id=>S[id]),S[cur],heading);
  const distant=id==null?distantEditStep(heading):null;
  if(distant)id=distant.id;
  const status=document.getElementById('scan-direction-status');
  if(id==null){if(status)status.textContent='No available scan in that direction';return;}
  if(status)status.textContent='';
  editStepBusy=true;
  try{await goTo(id,{transition:'fly',scanPick:true,lockHeading:true,path:distant?.path,worldRotation:{x:pitch,y:yaw}});}
  catch(error){if(status)status.textContent='Unable to open scan. Try again.';console.warn('Scan step failed',error);}
  finally{editStepBusy=false;}
}
function initScanDirections(){
  const panel=document.createElement('div');panel.id='scan-directions';
  panel.style.cssText='position:fixed;right:12px;bottom:80px;z-index:1000;display:none;grid-template-columns:repeat(3,44px);gap:3px;pointer-events:auto';
  for(const [direction,label,cell] of [['up','↑','1 / 2'],['left','←','2 / 1'],['down','↓','2 / 2'],['right','→','2 / 3']]){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.title=button.ariaLabel='Move '+({up:'forward',down:'backward',left:'left',right:'right'}[direction])+' to adjacent scan';
    button.style.cssText='grid-area:'+cell+';width:44px;height:44px;border:1px solid #ccd3dd;border-radius:12px;background:white;color:#005035;font-size:24px;touch-action:manipulation;cursor:pointer';
    button.addEventListener('click',()=>moveEditDirection(direction));panel.append(button);
  }
  const status=document.createElement('div');status.id='scan-direction-status';status.setAttribute('role','status');
  status.style.cssText='grid-column:1 / -1;font:12px system-ui;color:white;text-shadow:0 1px 3px black';panel.append(status);document.body.append(panel);
  const sync=()=>{panel.style.display=pickingScan()&&mode===MODES.INSIDE?'grid':'none';};
  if(window.frameElement)new MutationObserver(sync).observe(window.frameElement,{attributes:true,attributeFilter:['class']});
  OB['mode.current'].sub(sync);sync();
}
function scanAtSurface(point, candidates=editableScans()){
  if(!point || cur<0)return null;
  let nearest=null,distance=Infinity;
  for(const id of candidates){
    const s=S[id],d=Math.hypot(s.x-point[0],s.y-point[1],s.floor-point[2]);
    if(d<distance){nearest=id;distance=d;}
  }
  return nearest;
}
function scanAtClick(sx,sy){
  const view=basis();
  const visible=editableScans().map(id=>{
    const scan=S[id];
    const q=project([scan.x,scan.y,scanRingHeight(scan)],view);
    return q && q[0]>=0 && q[0]<=view.W && q[1]>=0 && q[1]<=view.H
      ? {id,x:q[0],y:q[1],distance:Math.hypot(q[0]-sx,q[1]-sy)} : null;
  }).filter(Boolean).sort((a,b)=>a.distance-b.distance);
  if(visible[0]?.distance<=18)return visible[0].id;
  let point=hover?.position;
  if(!point){
    const ray=unproject(sx,sy,view),origin=cam();
    const t=(S[cur].floor-origin[2])/ray[2];
    if(ray[2]<-0.01 && t>0 && t<40) point=add(origin,mul(ray,t));
  }
  return scanAtSurface(point,visible.map(scan=>scan.id)) ?? visible[0]?.id ?? null;
}
function handlePanoTap(sx,sy){
  mouse=[sx,sy];updateHover();
  if(measureMode){if(hover)measureClick(hover.position);return;}
  if(tagPlacement){if(hover){const cb=tagPlacement;tagPlacement=null;cb(hover);}return;}
  closeTag();
  if(transitioning)return;
  if(pickingScan()){
    drawOverlay();
    const ringHit=scanHits.find(hit=>Math.hypot(hit.x-sx,hit.y-sy)<=18);
    const selected=ringHit?.id ?? scanAtClick(sx,sy);
    if(selected!=null)navOnce(selected,{transition:'fly',scanPick:true});
    return;
  }
  drawOverlay();
  const ringHit=scanHits.find(hit=>Math.hypot(hit.x-sx,hit.y-sy)<=18);
  const selected=ringHit?.id ?? scanAtClick(sx,sy);
  if(selected!=null && selected!==cur){
    navOnce(selected,{transition:'fly',scanPick:true});
  }
}
function nearestSweepWorld(view,cx,cy,radius){
  if(!view||!view.svg||!view.g)return null;
  const ctm=view.g.getScreenCTM();if(!ctm)return null;
  const pt=view.svg.createSVGPoint();pt.x=cx;pt.y=cy;
  const w=pt.matrixTransform(ctm.inverse());const P=[w.x,-w.y];
  let best=null,bd=radius;
  for(const s of activeScans){if(view.floorSeq!=null&&s.floorSequence!==view.floorSeq)continue;
    const dd=Math.hypot(s.x-P[0],s.y-P[1]);if(dd<bd){bd=dd;best=s.id;}}
  return best;}
function bindSvgTap(view,opts){
  const host=view.svg;let g=null;
  const rad=()=>(opts&&opts.radius!=null)?opts.radius:(IS_TOUCH?5.5:4);
  const down=e=>{if(e.pointerType==='mouse'&&e.button!==0)return;if(e.touches&&e.touches.length>1){if(g)g.pinch=true;return;}
    const p=eventXY(e);g={x:p.x,y:p.y,t:performance.now(),drag:false,pinch:false};};
  const move=e=>{if(!g)return;if(e.touches&&e.touches.length>1){g.pinch=true;return;}
    const p=eventXY(e);if(Math.hypot(p.x-g.x,p.y-g.y)>TAP_PX)g.drag=true;};
  const up=e=>{const ok=isShortTap(g,e);const p=eventXY(e);g=null;if(!ok)return;
    navOnce(nearestSweepWorld(view,p.x,p.y,rad()));};
  host.addEventListener('pointerdown',down);host.addEventListener('pointermove',move);
  host.addEventListener('pointerup',up);host.addEventListener('pointercancel',()=>{g=null;});
  host.addEventListener('touchstart',down,{passive:true});host.addEventListener('touchmove',move,{passive:true});
  host.addEventListener('touchend',up,{passive:true});host.addEventListener('touchcancel',()=>{g=null;},{passive:true});
}
function initInput(){
  initScanDirections();
  document.addEventListener('touchmove',e=>{if(!e.cancelable)return;if(e.target.closest('#trimpanel,#tagpop,select,input,textarea,a'))return;if(e.target.closest('#pano,#dh,#fp,#map,canvas,svg'))return;e.preventDefault();},{passive:false});
  let lastTap=0;document.addEventListener('touchend',e=>{const t=Date.now();if(t-lastTap<300&&!e.target.closest('input,select,textarea,button,a,#tagpop')){e.preventDefault();}lastTap=t;},{passive:false});

  const el=$('#inside');let g=null,hoverFrame=0;
  function cancelHover(){
    if(hoverFrame)cancelAnimationFrame(hoverFrame);
    hoverFrame=0;
  }
  const down=e=>{
    cancelHover();
    if(e.pointerType==='mouse'&&e.button!==0)return;
    if(e.touches&&e.touches.length>1){if(g)g.pinch=true;dragging=true;return;}
    const p=eventXY(e);
    g={x:p.x,y:p.y,t:performance.now(),src:e.type,drag:false,pinch:false};
    dragging=false;setMouseAt(p.x,p.y,el);updateHover();
  };
  const move=e=>{
    const p=eventXY(e);setMouseAt(p.x,p.y,el);
    if(e.touches&&e.touches.length>1){if(g)g.pinch=true;dragging=true;return;}
    if(g&&Math.hypot(p.x-g.x,p.y-g.y)>TAP_PX){g.drag=true;dragging=true;}
    if(!dragging && !hoverFrame)hoverFrame=requestAnimationFrame(()=>{
      hoverFrame=0;
      if(mouse && !dragging && !transitioning && mode===MODES.INSIDE){updateHover();hoverPrefetch();}
    });
  };
  const up=e=>{
    cancelHover();
    const ok=isShortTap(g,e);const origin=g;g=null;dragging=false;
    if(!ok){const p=eventXY(e);setMouseAt(p.x,p.y,el);updateHover();return;}
    if(e.target&&e.target.closest&&e.target.closest('.tagpin,.pnlm-controls-container,.pnlm-control'))return;
    setMouseAt(origin.x,origin.y,el);
    handlePanoTap(mouse[0],mouse[1]);
  };
  const cancel=()=>{cancelHover();g=null;dragging=false;};
  el.addEventListener('pointerdown',down,true);
  el.addEventListener('pointermove',move,true);
  el.addEventListener('pointerup',up,true);
  el.addEventListener('pointercancel',cancel,true);
  el.addEventListener('touchstart',down,{capture:true,passive:true});
  el.addEventListener('touchmove',move,{capture:true,passive:true});
  el.addEventListener('touchend',up,{capture:true,passive:true});
  el.addEventListener('touchcancel',cancel,{capture:true,passive:true});
  // iOS Safari pinch uses gesture* events; treat them as not-a-tap so a pinch does not navigate
  el.addEventListener('gesturestart',()=>{if(g)g.pinch=true;dragging=true;},true);
  el.addEventListener('pointerleave',()=>{if(g)return;mouse=null;hover=null;dirty=true;OB['pointer.intersection'].set(null);});
  window.addEventListener('keydown',e=>{if(mode!==MODES.INSIDE||e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA')return;
    if(pickingScan()){
      const direction={ArrowUp:'up',w:'up',ArrowDown:'down',s:'down',ArrowLeft:'left',a:'left',ArrowRight:'right',d:'right'}[e.key];
      if(direction){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)moveEditDirection(direction);return;}
    }
    if(e.key==='ArrowUp'||e.key==='w'){moveDirectional(1);e.preventDefault();}
    else if(e.key==='ArrowDown'||e.key==='s'){moveDirectional(-1);e.preventDefault();}
    else if(e.key==='ArrowLeft'||e.key==='a'){viewer.setYaw(viewer.getYaw()-20,300);e.preventDefault();}
    else if(e.key==='ArrowRight'||e.key==='d'){viewer.setYaw(viewer.getYaw()+20,300);e.preventDefault();}
    else if(e.key==='Escape'){measureStart=null;tagPlacement=null;dirty=true;}},true);
  el.addEventListener('dblclick',e=>{if(pickingScan()||!hover||measureMode)return;viewer.lookAt(pitchOf(sub(hover.position,cam())),panoYaw(yawOf(sub(hover.position,cam()))),Math.max(30,viewer.getHfov()/2),500);});
}
let tagPlacement=null;
function updateHover(){if(!mouse||!viewer||!viewer.isLoaded()){hover=null;return;}
  const h=raycast(unproject(mouse[0],mouse[1]),measureMode);hover=h;dirty=true;
  OB['pointer.intersection'].set(h?{position:obj(h.position),normal:obj(h.normal),floor:h.floor,distance:+h.distance.toFixed(3),sweep:cur}:null);
  if(measureMode&&measureStart&&h)$('#measinfo').textContent='Distance: '+fmtDist(len(sub(h.position,measureStart)))+' — click to finish (Esc cancels)';}
function measureClick(P){if(!measureStart){measureStart=P;$('#measinfo').textContent='Click the second point…';}
  else{addMeasurement(measureStart,P);measureStart=null;$('#measinfo').textContent='Measure mode: click two points (Esc cancels)';}dirty=true;}
function addMeasurement(a,b){a=xyz(a);b=xyz(b);const d=len(sub(b,a));const m={id:'m'+(OB['measurement.data'].get().length+1)+'_'+Date.now().toString(36),points:[obj(a),obj(b)],distance:+d.toFixed(4),
  metric:d.toFixed(2)+' m',imperial:fmtImperial(d),sweep:cur};OB['measurement.data'].set([...OB['measurement.data'].get(),m]);emit('measurement.add',m);dirty=true;return m;}
function setMeasureMode(on){measureMode=!!on;OB['measurement.mode'].set(measureMode);const bm=$('#bmeasure');if(bm)bm.classList.toggle('on',measureMode);
  $('#measinfo').style.display=measureMode?'block':'none';$('#measinfo').textContent='Measure mode: click two points (Esc cancels)';measureStart=null;
  if(measureMode&&cur>=0)loadDepth(cur,true).catch(()=>{});dirty=true;}

/* ---------- minimap & floor plan (SVG, world metres, y flipped) ---------- */
const NS='http://www.w3.org/2000/svg';
function svgEl(t,a,p){const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e;}
function planSVG(host,opts){
  const svg=svgEl('svg',{preserveAspectRatio:'xMidYMid meet'},host);
  const g=svgEl('g',{},svg);
  const scan=svgEl('image',{preserveAspectRatio:'none'},g);
  const rg=svgEl('g',{},g),lg=svgEl('g',{},g),links=svgEl('g',{class:'scan-links'},g),sg=svgEl('g',{},g),tg=svgEl('g',{},g),me=svgEl('g',{},g);
  const polys={};
  for(const r of ROOMS){polys[r.id]=svgEl('polygon',{points:r.polygon.map(p=>p[0]+','+(-p[1])).join(' '),class:'rm'+(r.scanned?'':' un')},rg);
    const ti=svgEl('title',{},polys[r.id]);ti.textContent=`${r.name} ${r.number}${r.sf?' · '+r.sf+' SF':''}${r.scanned?'':' (not scanned)'}`;
    if(!opts.small){const t=svgEl('text',{x:r.label[0],y:-r.label[1],class:'rl'+(r.scanned?'':' un')},lg);t.textContent=r.name;
      const n=svgEl('tspan',{x:r.label[0],dy:0.6,class:'n'},t);n.textContent=r.number+(r.scanned?'':' · not scanned');}}
  const dots={};const R=opts.small?(IS_TOUCH?0.42:0.28):(IS_TOUCH?1.05:0.8);
  for(const s of activeScans){const c=svgEl('circle',{cx:s.x,cy:-s.y,r:R,class:'sd'},sg);dots[s.id]=c;c.style.cursor='pointer';c.addEventListener('click',e=>{e.stopPropagation();goTo(s.id,{});});}
  const wedge=svgEl('path',{fill:'rgba(229,57,53,.35)'},me),dot=svgEl('circle',{r:opts.small?0.55:1.5,class:'me'},me);
  return{svg,g,polys,dots,wedge,dot,scan,lg,tg,links,R,floorSeq:null};}
let mini,fpv,fpVB;
function setPlanFloor(v,seq){const f=M.floorplans?.find(p=>p.sequence===seq);if(!v||!f||v.floorSeq===seq)return;
  v.floorSeq=seq;v.scan.setAttribute('href',A(f.image));
  for(const k of ['x','y','width','height'])v.scan.setAttribute(k,f[k]);
  for(const s of activeScans)v.dots[s.id].style.display=s.floorSequence===seq?'':'none';
  v.dot.style.display=cur>=0&&S[cur].floorSequence===seq?'':'none';
  v.wedge.style.display=v.dot.style.display;
  if(v===fpv){const points=activeScans.filter(s=>s.floorSequence===seq);if(points.length){
    const xs=points.map(s=>s.x),ys=points.map(s=>-s.y),pad=8;
    fpVB=[Math.min(...xs)-pad,Math.min(...ys)-pad,Math.max(...xs)-Math.min(...xs)+2*pad,Math.max(...ys)-Math.min(...ys)+2*pad];
  }else fpVB=[f.x,f.y,f.width,f.height];
    v.svg.setAttribute('viewBox',fpVB.join(' '));
    const select=$('#fp-floor');if(select)select.value=String(seq);
  }}
function mapUpdate(){if(!mini||cur<0)return;const s=S[cur];setPlanFloor(mini,s.floorSequence);mini.dot.setAttribute('cx',s.x);mini.dot.setAttribute('cy',-s.y);
  updatePlanLinks(mini);
  const r=ROOM_OF[cur];for(const id in mini.polys)mini.polys[id].classList.toggle('cur',id===r);
  const w=26,h=10.5;mini.svg.setAttribute('viewBox',`${s.x-w/2} ${-s.y-h/2} ${w} ${h}`);wedgeUpdate(mini,2.2);}
function wedgeUpdate(v,L){if(!v||cur<0||!viewer)return;const s=S[cur],yaw=worldYaw(viewer.getYaw())*D2R,hf=viewer.getHfov()*D2R/2;
  const p=a=>[s.x+L*Math.cos(a),-(s.y-L*Math.sin(a))];const [ax,ay]=p(yaw-hf),[bx,by]=p(yaw+hf);
  v.wedge.setAttribute('d',`M${s.x},${-s.y}L${ax},${ay}A${L},${L} 0 0 1 ${bx},${by}Z`);}
function updatePlanLinks(v){v.links.replaceChildren();if(cur<0||S[cur].floorSequence!==v.floorSeq)return;
  const s=S[cur];for(const id of NB[cur]||[]){const n=S[id];if(n.floorSequence!==v.floorSeq)continue;
    svgEl('line',{x1:s.x,y1:-s.y,x2:n.x,y2:-n.y},v.links);}}
function initFloorplan(){
  fpv=planSVG($('#fp'),{small:false});const svg=fpv.svg;
  const b=M.bounds;fpVB=[b.min[0]-3,-(b.max[1]+3),b.max[0]-b.min[0]+6,b.max[1]-b.min[1]+6];
  const setVB=()=>svg.setAttribute('viewBox',fpVB.join(' '));setVB();
  const floorSelect=$('#fp-floor');for(const f of M.floorplans){const o=document.createElement('option');o.value=String(f.sequence);o.textContent=`${f.name} · ${f.scanCount} scans`;floorSelect.appendChild(o);}
  floorSelect.onchange=e=>{setPlanFloor(fpv,+e.target.value);fpUpdateCur(false);};
  setPlanFloor(fpv,cur>=0?S[cur].floorSequence:M.floorplans[0].sequence);
  let drag=null;const pointers=new Map();
  const scOf=(vb,r)=>Math.max(vb[2]/r.width,vb[3]/r.height);
  const worldOf=(x,y,vb,r)=>{const sc=scOf(vb,r);return[vb[0]+(x-r.left-(r.width-vb[2]/sc)/2)*sc, vb[1]+(y-r.top-(r.height-vb[3]/sc)/2)*sc];};
  svg.addEventListener('wheel',e=>{e.preventDefault();const r=svg.getBoundingClientRect(),k=e.deltaY>0?1.15:1/1.15;
    const [mx,my]=worldOf(e.clientX,e.clientY,fpVB,r);
    fpVB=[mx-(mx-fpVB[0])*k,my-(my-fpVB[1])*k,fpVB[2]*k,fpVB[3]*k];setVB();},{passive:false});
  svg.addEventListener('pointerdown',e=>{try{svg.setPointerCapture(e.pointerId);}catch(err){}pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===1)drag={x:e.clientX,y:e.clientY,t:performance.now(),vb:fpVB.slice(),moved:false,kind:'pan'};
    else if(pointers.size>=2){const [a,b]=[...pointers.values()];const r=svg.getBoundingClientRect();drag={kind:'pinch',cx:(a.x+b.x)/2,cy:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)||1,vb:fpVB.slice(),moved:true,wx:worldOf((a.x+b.x)/2,(a.y+b.y)/2,fpVB,r)};}e.preventDefault();});
  svg.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(!drag)return;const r=svg.getBoundingClientRect();
    if(drag.kind==='pinch'&&pointers.size>=2){const [a,b]=[...pointers.values()];const d=Math.hypot(a.x-b.x,a.y-b.y)||1,k=drag.d/d;const [mx,my]=drag.wx;
      fpVB=[mx-(mx-drag.vb[0])*k,my-(my-drag.vb[1])*k,drag.vb[2]*k,drag.vb[3]*k];
      const [nx,ny]=worldOf((a.x+b.x)/2,(a.y+b.y)/2,fpVB,r);fpVB[0]+=mx-nx;fpVB[1]+=my-ny;setVB();return;}
    if(drag.kind==='pan'){const sc=scOf(drag.vb,r);const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.hypot(dx,dy)>TAP_PX)drag.moved=true;
      if(drag.moved){fpVB=[drag.vb[0]-dx*sc,drag.vb[1]-dy*sc,drag.vb[2],drag.vb[3]];setVB();}}});
  const endPtr=e=>{pointers.delete(e.pointerId);if(pointers.size===1){const a=[...pointers.values()][0];drag={kind:'pan',x:a.x,y:a.y,t:performance.now(),vb:fpVB.slice(),moved:true};}
    else if(pointers.size===0){const d=drag;drag=null;if(!d||d.moved||d.kind!=='pan')return;
      if(d.t!=null&&performance.now()-d.t>TAP_MS)return;
      const p=eventXY(e);navOnce(nearestSweepWorld(fpv,p.x,p.y,IS_TOUCH?5.5:4),{});}};
  svg.addEventListener('pointerup',endPtr);svg.addEventListener('pointercancel',endPtr);
  // touch fallback for iOS if pointerup is missing
  let tG=null;
  svg.addEventListener('touchstart',e=>{if(e.touches.length>1){tG={pinch:true};return;}const p=eventXY(e);tG={x:p.x,y:p.y,t:performance.now(),drag:false};},{passive:true});
  svg.addEventListener('touchmove',e=>{if(!tG||tG.pinch)return;const p=eventXY(e);if(Math.hypot(p.x-tG.x,p.y-tG.y)>TAP_PX)tG.drag=true;},{passive:true});
  svg.addEventListener('touchend',e=>{const ok=isShortTap(tG,e);const p=eventXY(e);tG=null;if(!ok)return;navOnce(nearestSweepWorld(fpv,p.x,p.y,IS_TOUCH?5.5:4),{});},{passive:true});
  $('#fpscan').onchange=e=>{for(const dot of Object.values(fpv.dots))dot.classList.toggle('scan-hidden',!e.target.checked);};
  $('#fplabels').onchange=e=>setLabelsVisible(e.target.checked);
  fpUpdateCur();fpUpdateTags();}
function fpUpdateCur(follow=true){if(!fpv||cur<0)return;const s=S[cur];if(follow&&mode===MODES.FLOORPLAN)setPlanFloor(fpv,s.floorSequence);
  fpv.dot.style.display=s.floorSequence===fpv.floorSeq?'':'none';fpv.wedge.style.display=fpv.dot.style.display;
  fpv.dot.setAttribute('cx',s.x);fpv.dot.setAttribute('cy',-s.y);const r=ROOM_OF[cur];
  for(const id in fpv.polys)fpv.polys[id].classList.toggle('cur',id===r);updatePlanLinks(fpv);wedgeUpdate(fpv,7.5);}
function fpUpdateTags(){for(const v of [fpv]){if(!v)continue;v.tg.innerHTML='';for(const t of OB['tag.data'].get()){const A=xyz(t.anchorPosition);
  const c=svgEl('circle',{cx:A[0],cy:-A[1],r:0.35,fill:t.color||'#1e88e5',stroke:'#fff','stroke-width':0.08},v.tg);c.style.cursor='pointer';
  const ti=svgEl('title',{},c);ti.textContent=t.label;c.addEventListener('click',e=>{e.stopPropagation();navigateTag(t.id)});}}}
let labelsVisible=true;
function setLabelsVisible(v){labelsVisible=!!v;if(fpv)fpv.lg.style.display=v?'':'none';$('#fplabels').checked=labelsVisible;dh&&dh.setLabelsVisible(labelsVisible);return labelsVisible;}

/* ---------- dollhouse (three.js module, lazy) ---------- */
let dh=null,dhLoading=null,dhEntering=false;
// No POI markers until the visitor selects a category.
let overviewMarkers=[];
window.navmeShowOverview=()=>{
  if(mode!==MODES.DOLLHOUSE) setMode(MODES.DOLLHOUSE,{transition:'instant'}).catch(console.warn);
};
let previewInset='';
let panoramaInset='';
function showPanoramaInset(rect){
  const layer=$('#inside');
  if(!rect){
    if(!panoramaInset)return;
    panoramaInset='';
    dirty=true;
    layer.classList.remove('panorama-inset');
    layer.style.removeProperty('--inset-transform');
    layer.style.removeProperty('--inset-clip');
    return;
  }
  // Scale and crop the existing panorama, dolly and transition layers as
  // one surface. Keep their drawing buffers and camera aspect unchanged.
  const w=layer.clientWidth,h=layer.clientHeight;
  const {left,top,width,height}=rect;
  if(!(w&&h&&width>0&&height>0))return;
  const key=[w,h,left,top,width,height].join(',');
  if(key===panoramaInset)return;
  panoramaInset=key;
  dirty=true;
  const scale=Math.max(width/w,height/h);
  const x=Math.max(0,(w-width/scale)/2),y=Math.max(0,(h-height/scale)/2);
  layer.style.setProperty('--inset-transform',`translate(${left-x*scale}px,${top-y*scale}px) scale(${scale})`);
  layer.style.setProperty('--inset-clip',`inset(${y}px ${x}px round ${17/scale}px)`);
  layer.classList.add('panorama-inset');
}
window.navmeOverviewMode=()=>!!dh&&(mode===MODES.DOLLHOUSE||(followingRouteOnMap&&!previewInset));
window.navmePreviewInset=(rect,overview=false)=>{
  if(rect&&overview&&followingRouteOnMap&&!previewInset&&mode===MODES.INSIDE){
    showPanoramaInset(rect);
    return;
  }
  if(panoramaInset)showPanoramaInset(null);
  if(!rect){if(previewInset)window.navmeEndLiveMap();return}
  if(overview||!dh?.overhead||mode!==MODES.INSIDE)return;
  const signature=[rect.left,rect.top,rect.width,rect.height].join(',');
  if(signature===previewInset)return;
  previewInset=signature;followingRouteOnMap=true;
  const layer=$('#dh');
  layer.style.zIndex='100';layer.classList.remove('off');
  dh.inset(rect);dh.show();
};
window.navmeShowPanorama=()=>setMode(MODES.INSIDE,{transition:'instant'}).catch(console.warn);
// Keep the dolly clock and the underlying panorama running on the map.
// Only the displayed layer changes. Never seek, restart or skip a scan.
window.navmeLiveMap=true;
window.navmeEndLiveMap=()=>{
  if(panoramaInset)showPanoramaInset(null);
  if(!followingRouteOnMap)return;
  if(previewInset){previewInset='';dh.inset(null)}
  followingRouteOnMap=false;
  dh?.followMap(null);
  $('#dh').style.removeProperty('z-index');
  $('#dh').style.removeProperty('pointer-events');
  if(mode===MODES.INSIDE){$('#dh').classList.add('off');dh.hide()}
  OB['mode.current'].set(mode);
};
window.navmeSwitchView=async (map,live=false)=>{
  if(map && !dh)await ensureDollhouse();
  if(map&&live&&mode===MODES.INSIDE&&dh?.overhead){
    if(previewInset){previewInset='';dh.inset(null)}
    followingRouteOnMap=true;
    const layer=$('#dh');
    layer.style.zIndex='100';layer.style.pointerEvents='auto';
    layer.classList.remove('off');dh.show();
    OB['mode.current'].set(MODES.DOLLHOUSE);
    return true;
  }
  window.navmeEndLiveMap();
  await setMode(map?MODES.DOLLHOUSE:MODES.INSIDE,{transition:'instant'});
  return mode===MODES.DOLLHOUSE;
};
window.navmeOverheadRoute=(route,steps)=>dh?.setOverheadRoute(route,steps);
window.navmeOverheadProgress=progress=>dh?.setMapProgress(progress);
let followingRouteOnMap=false;
window.navmeRouteBackground=(enabled,route,steps)=>{
  if(enabled){
    if(mode!==MODES.DOLLHOUSE || !dh?.overhead)return;
    dh.setOverheadRoute(route,steps);
    if(!dh.overhead.active)return;
    followingRouteOnMap=true;
    const layer=$('#dh');
    layer.style.zIndex='100';layer.style.pointerEvents='none';
    setMode(MODES.INSIDE,{transition:'instant'});
  }else if(followingRouteOnMap){
    followingRouteOnMap=false;
    dh?.followMap(null);
    $('#dh').style.removeProperty('z-index');$('#dh').style.removeProperty('pointer-events');
    setMode(MODES.DOLLHOUSE,{transition:'instant'});
  }
};
window.navmeOverviewViewport=rect=>{
  if(mode===MODES.DOLLHOUSE||followingRouteOnMap)dh?.fitViewport?.(rect);
};
window.navmeOverviewMarkers=markers=>{
  overviewMarkers=markers;
  if(dh)dh.setTags(markers);
};

function snapshotDh(){if(!dh||!dh.renderer)return false;const gl=dh.renderer.domElement;if(!gl||!gl.width)return false;
  const c=xfCanvas();if(c.width!==gl.width||c.height!==gl.height){c.width=gl.width;c.height=gl.height;}
  xfx.drawImage(gl,0,0,c.width,c.height);c.style.transition='none';c.style.transform='none';c.style.opacity='1';return true;}
async function enterWalkthroughFromDollhouse(id,info={}){id=+id;if(!Number.isInteger(id)||!S[id])throw new Error('Unavailable sweep '+id);
  if(dhEntering)return id;dhEntering=true;
  try{await ensureDollhouse();const s=S[id];const point=info.point||{x:s.x,y:s.y,z:s.floor};
    emit('dollhouse.pick',{sweep:id,point,source:info.source||'click',hitType:info.hitType||info.type||'sweep',screen:info.screen||null});
    const ms=reduceMotion.matches?0:(info.flyMs!=null?+info.flyMs:800);
    const entryRotation=info.rotation ?? (useVrPoses ? {x:0,y:0} : null);
    const desired=info.worldRotation || (entryRotation?{...entryRotation,y:worldYaw(entryRotation.y??viewer.getYaw(),id)}:null);
    // Warm the panorama while the overview is still visible; hand off before entering coarse geometry.
    prefetchView(id,panoYaw(desired?.y??worldYaw(viewer.getYaw()),id),desired?.x??0,viewer.getHfov());
    if(dh.flyToSweep)await dh.flyToSweep(id,{ms:ms*.65,stopProgress:.55,handoff:true,hfov:viewer.getHfov(),worldRotation:desired});
    const dhRot=dh.viewRotation?dh.viewRotation():undefined;
    const rot=dhRot?{...dhRot,y:panoYaw(dhRot.y,id)}:undefined;
    const snap=snapshotDh();
    return await (info.queued?goTo1:goTo)(id,{...info,transition:'fade',rotation:entryRotation||rot,fromDollhouse:true,dhSnap:snap,transitionTime:info.fadeMs!=null?+info.fadeMs:500});}
  finally{dh?.finishEntry?.();dhEntering=false;}}
let surfaceTravelLoading=null,surfacePose=null;
function ensureSurfaceTravel(){
  if(!surfaceTravelLoading)surfaceTravelLoading=import('./surface-travel.js?v=walkfast1')
    .then(mod=>mod.createSurfaceTravel({host:$('#inside'),assetUrl:A,S,mobile:IS_MOBILE,loadScanDepth:loadDepth,detailFaces:id=>detailedFaces.get(id)?.blobs,preferPanoramaTiles:!!PB||!!hdBase,alignedTiles:!!hdBase,onPose:(point,view)=>{surfacePose=point?{flightId:view.flightId,flightProgress:view.flightProgress,segment:point.segment,sweep:view.flightId?point.scanId:cur,mode,position:point,rotation:{x:view.pitch,y:panoYaw(view.yaw,cur)},worldRotation:{x:view.pitch,y:view.yaw},hfov:view.hfov}:null;lastPose='';if(!point){const s=S[cur],pose={sweep:cur,mode,position:{x:s.x,y:s.y,z:s.z},rotation:{x:viewer.getPitch(),y:viewer.getYaw()},worldRotation:{x:viewer.getPitch(),y:worldYaw(viewer.getYaw(),cur)},hfov:viewer.getHfov()};OB['camera.pose'].set(pose);emit('camera.move',pose);}}}))
    .catch(error=>{surfaceTravelLoading=null;throw error;});
  return surfaceTravelLoading;
}
function ensureDollhouse(){if(dh)return Promise.resolve(dh);if(dhLoading)return dhLoading;
  const dhFile=/^dh[2345]$/.test(Q.get('dh')||'')?Q.get('dh'):undefined;
  dhLoading=import('./dollhouse.js?v=walkfast1').then(mod=>mod.createDollhouse($('#dh'),{assetUrl:A,M,S,ROOMS,PLAN,dhFile,mobile:IS_MOBILE,touch:IS_TOUCH,onSweep:(id,info)=>enterWalkthroughFromDollhouse(id,Object.assign({source:'click'},info||{})),
    onTag:(id,options)=>String(id).startsWith('category:overviewpoi:')?window.parent.dispatchEvent(new CustomEvent(options?.walkthrough?'navme-overview-walkthrough':'navme-overview-poi',{detail:String(id).slice(21)})):String(id).startsWith('category:')?emit('category.select',{id:String(id).slice(9)}):navigateTag(id),onTrimDrawn:b=>{trimAdd([Object.assign(b,{label:'Trim '+(OB['trim.data'].get().length+1)})]);}})).then(d=>{dh=d;d.setCurrent(cur);d.setTags(overviewMarkers||OB['tag.data'].get());d.setLabelsVisible(labelsVisible);
    d.setTrims(OB['trim.data'].get(),trimUI);$('#loading').style.display='none';return d;});
  return dhLoading;}

/* ---------- dollhouse trims: axis-aligned boxes that hide scan points (ghosts, reflections) ----------
   Stored in localStorage; seeded from assets/trims.json when present; export/import as trims.json. */
const TRIM_KEY='navme.trims.v1:'+location.pathname;let trimUI=false;
const rnd=v=>+(+v).toFixed(3);
function normTrim(t){const a=xyz(t.min),b=xyz(t.max);return{id:t.id||'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),label:String(t.label||'Trim'),
  min:{x:rnd(Math.min(a[0],b[0])),y:rnd(Math.min(a[1],b[1])),z:rnd(Math.min(a[2],b[2]))},max:{x:rnd(Math.max(a[0],b[0])),y:rnd(Math.max(a[1],b[1])),z:rnd(Math.max(a[2],b[2]))},
  enabled:t.enabled!==false,createdAt:t.createdAt||new Date().toISOString()};}
function setTrims(list,persist=true){if(list.length>32)throw new Error('at most 32 trims');OB['trim.data'].set(list);if(persist){try{localStorage.setItem(TRIM_KEY,JSON.stringify(list))}catch(e){}}
  dh&&dh.setTrims(list,trimUI);renderTrimList();emit('trim.change',{count:list.length});}
function trimAdd(arr){const add=arr.map(normTrim);setTrims([...OB['trim.data'].get(),...add]);return add.map(t=>t.id);}
function trimRemove(ids){setTrims(OB['trim.data'].get().filter(t=>!ids.includes(t.id)));return ids;}
async function initTrims(){let l=null;try{l=JSON.parse(localStorage.getItem(TRIM_KEY)||'null');}catch(e){}
  if(!Array.isArray(l)){l=[];try{const r=await fetch(A('trims.json'));if(r.ok){const j=await r.json();l=(Array.isArray(j)?j:j.trims||[]).map(normTrim);}}catch(e){}}
  setTrims(l.map(normTrim),false);}
function downloadTrims(){const blob=new Blob([JSON.stringify({version:1,model:'kQBN52JqFE9',units:'metres, z-up',trims:OB['trim.data'].get()},null,1)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='trims.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},500);}
function trimPanel(){let el=$('#trimpanel');if(el)return el;el=document.createElement('div');el.id='trimpanel';
  el.innerHTML='<div class="th"><b>Trim points</b><span class="x" title="Close">×</span></div><div class="hint">Drag on the model to draw a box (floor to ceiling cut). Points inside are hidden.</div><ol id="trimlist"></ol>'+
    '<div class="tb"><button id="trexp">Export trims.json</button><label class="imp">Import<input type="file" id="trimp" accept=".json,application/json"></label></div>';
  $('#dh').appendChild(el);el.querySelector('.x').onclick=()=>setTrimUI(false);$('#trexp').onclick=downloadTrims;
  $('#trimp').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{const j=JSON.parse(t);trimAdd(Array.isArray(j)?j:j.trims||[]);}).catch(err=>alert('Import failed: '+err.message));e.target.value='';};
  return el;}
function renderTrimList(){const ol=$('#trimlist');if(!ol)return;ol.innerHTML='';
  for(const t of OB['trim.data'].get()){const li=document.createElement('li');const w=(t.max.x-t.min.x).toFixed(2),d=(t.max.y-t.min.y).toFixed(2),h=(t.max.z-t.min.z).toFixed(2);
    li.innerHTML=`<label><input type="checkbox" ${t.enabled?'checked':''}> <span></span></label> <small>${w} × ${d} × ${h} m</small> <button title="Delete">Delete</button>`;
    li.querySelector('span').textContent=t.label;
    li.querySelector('input').onchange=e=>setTrims(OB['trim.data'].get().map(x=>x.id===t.id?Object.assign({},x,{enabled:e.target.checked}):x));
    li.querySelector('button').onclick=()=>{trimRemove([t.id]);emit('trim.remove',{ids:[t.id]});};ol.appendChild(li);}}
function setTrimUI(on){trimUI=!!on;const b=$('#btrim');if(b){b.classList.toggle('on',trimUI);b.style.display=trimUI?'none':'';}document.body.classList.toggle('trim-open',trimUI);document.documentElement.classList.toggle('trim-open',trimUI);if(trimUI){trimPanel().style.display='block';renderTrimList();}else if($('#trimpanel'))$('#trimpanel').style.display='none';
  if(dh){dh.setTrimMode(trimUI);dh.setTrims(OB['trim.data'].get(),trimUI);}return trimUI;}
function initTrimButton(){const b=document.createElement('button');b.id='btrim';b.textContent='✂ Trim';b.title='Hide stray points (reflections) with boxes';
  b.onclick=()=>setTrimUI(!trimUI);$('#dh').appendChild(b);}

/* ---------- modes ---------- */
async function setMode(m,opts={}){if(typeof m==='string'&&MODES[m.toUpperCase()])m=MODES[m.toUpperCase()];if(!Object.values(MODES).includes(m))throw new Error('unknown mode '+m);
  if(m===mode){syncModeClass(m);return m;}const from=mode;mode=m;syncModeClass(m);
  const layers={[MODES.INSIDE]:'#inside',[MODES.DOLLHOUSE]:'#dh',[MODES.FLOORPLAN]:'#fp'};
  for(const k in layers){const el=$(layers[k]);el.style.transition=opts.transition==='instant'?'none':'';el.classList.toggle('off',k!==m && !(followingRouteOnMap && k===MODES.DOLLHOUSE));}
  document.querySelectorAll('#modes [data-m]').forEach(b=>b.classList.toggle('on',b.dataset.m===m));
  $('#map').style.opacity=m===MODES.INSIDE?1:0;
  if(m!==MODES.INSIDE){hover=null;$('#tagpop').style.display='none';}
  if(m===MODES.FLOORPLAN&&!fpv)initFloorplan();
  if(m===MODES.DOLLHOUSE){await ensureDollhouse();dh.show();}else{if(trimUI)setTrimUI(false);if(dh&&!followingRouteOnMap)dh.hide();}
  OB['mode.current'].set(m);emit('mode.change',{from,to:m});dirty=true;return m;}

/* ---------- guided tour ---------- */
let tourTimer=null,tourIdx=-1,tourPlaying=false;
function tourShow(i){const st=TOUR[i];if(!st)return Promise.resolve();tourIdx=i;OB['tour.current'].set({index:i,playing:tourPlaying,stop:st});emit('tour.step',{index:i,stop:st});
  $('#caption').innerHTML=`${st.title}<small>Stop ${i+1} of ${TOUR.length}${st.description?' · '+st.description:''}</small>`;$('#caption').style.display='block';
  return goTo(st.sweep,{rotation:{x:st.pitch||-5,y:st.yaw},transition:'fade'}).then(()=>{viewer.lookAt(st.pitch||-5,st.yaw,undefined,false);});}
function setTourChrome(on){const b=$('#btour');if(!b)return;b.classList.toggle('on',!!on);b.setAttribute('aria-pressed',String(!!on));b.setAttribute('aria-label',on?'Stop':'Tours');b.title=on?'Stop':'Play highlight reel';}
function tourStart(i=0){tourStop(true);tourPlaying=true;emit('tour.started',{index:i});
  const step=k=>{if(!tourPlaying)return;if(k>=TOUR.length){tourStop();emit('tour.ended',{});return;}
    tourShow(k).then(()=>{if(!tourPlaying)return;viewer.setYaw(viewer.getYaw()+35,(TOUR[k].dwell||5000)-600);tourTimer=setTimeout(()=>step(k+1),TOUR[k].dwell||5000);});};
  const go=()=>{step(i);setTourChrome(true);};
  if(mode!==MODES.INSIDE)setMode(MODES.INSIDE,{}).then(go);else go();return i;}
function tourStop(silent){tourPlaying=false;clearTimeout(tourTimer);setTourChrome(false);
  if(!silent){$('#caption').style.display='none';OB['tour.current'].set({index:tourIdx,playing:false});emit('tour.stopped',{index:tourIdx});}}

/* ---------- SDK implementation (also exposed as window.navme for same-page use) ---------- */
function sweepInfo(id){const s=S[id];return{captureSource:s.source,id:s.id,sid:'s'+s.id,matterport_id:s.matterport_id||null,position:{x:s.x,y:s.y,z:s.z},floorPosition:{x:s.x,y:s.y,z:s.floor},neighbors:NB[id].slice(),room:ROOM_OF[id]||null,floor:s.floorId};}
function roomInfo(r){return r?{id:r.id,name:r.name,number:r.number,sf:r.sf,scanned:r.scanned,floor:S[r.sweeps[0]]?.floorId,label:{x:r.label[0],y:r.label[1]},sweeps:r.sweeps.slice(),polygon:r.polygon}:null;}
async function navigateTag(id){const t=OB['tag.data'].get().find(x=>x.id===id);if(!t)throw new Error('no tag '+id);const A=xyz(t.anchorPosition);
  const sid=S[t.sweep]?t.sweep:await bestViewSweep(A);const s=S[sid],v=sub(A,[s.x,s.y,s.z]);
  await goTo(sid,{rotation:{x:pitchOf(v),y:panoYaw(yawOf(v),sid)}});emit('tag.navigate',{id});return sid;}
function renderCardPhoto(request){
  const scan=S[Number(request.scan)];
  if(!scan || !Number.isFinite(request.yaw) || !Number.isFinite(request.pitch))return Promise.resolve(null);
  return new Promise(resolve=>{
    const worker=new Worker(new URL('card-photo-worker.js',document.querySelector('script[src*="player.js"]').src));
    const finish=value=>{clearTimeout(timer);worker.terminate();resolve(value);};
    const timer=setTimeout(()=>finish(null),15000);
    worker.onmessage=e=>finish(e.data.image||null);worker.onerror=()=>finish(null);
    worker.postMessage({urls:['f','r','b','l','u','d'].map(f=>A('tiles/'+pad(scan.id)+'/1/'+f+'0_0.webp')),
      yaw:panoYaw(request.yaw,scan.id),pitch:Math.max(-89,Math.min(89,request.pitch))});
  });
}
const API={
  Model:{getData:()=>({sid:'kQBN52JqFE9',panoramaSourceModelId:hdBase?'kQBN52JqFE9':CFG.panoramaSourceModelId||'kQBN52JqFE9',name:'UNC Charlotte',
      sweeps:activeScans.map(s=>sweepInfo(s.id)),rooms:ROOMS.map(roomInfo),floors:OB['floor.data'].get(),bounds:M.bounds,
      plan:{alignment:{m_per_pt:PLAN.m_per_pt,rot_deg:PLAN.rot_deg,median_residual_m:PLAN.median_resid_m},source:PLAN.source},units:'metres, z-up'})},
  Sweep:{controlFlight:(id,command)=>{
      const state=flights.get(id);
      if(!state)return false;
      if(command.cancel)state.cancel=true;
      if(typeof command.paused==='boolean')state.paused=command.paused;
      if(Number.isFinite(command.rate)&&command.rate>0)state.rate=command.rate;
      return true;
    },moveTo:(id,o)=>goTo(id,o||{}),current:()=>OB['sweep.current'].get(),getData:()=>activeScans.map(s=>sweepInfo(s.id)),
    measureRoute:async (legs,excluded=[])=>{
      for(const leg of legs) {
        if(leg.path.some(id=>!S[id])) throw new Error('Route contains an unavailable sweep');
      }
      const surface=await ensureSurfaceTravel();
      const reserved=new Set([...excluded,...legs.flatMap(leg=>leg.path)].map(Number));
      return legs.map((leg,legIndex)=>{
        const points=previewCameraPath(surface,leg.path,leg.scanStops,true,reserved);
        const visits=points.map(({id,pause,holdMs,photoId})=>({id,pause,holdMs,photoId}));
        return {...surface.measureRoute(points,legIndex===0),visits};
      });
    }},
  Camera:{
    walkView(from,to,inset,warm=false){
      const path=breadcrumbPath(S,{from,to,inset});
      if(!path || !viewer)return null;
      const a=path.start,b=S[path.to];
      const yaw=Math.atan2(a.y-b.y,b.x-a.x)*R2D;
      const pitch=Math.min(.32,Math.max(-.32,Math.atan2(b.z-a.z,path.length)),
        walkPitchLimit(path,a.z-walkFloor(a),basis()))*R2D;
      if(!warm)walkEntry=path;
      if(warm){
        loadDepth(path.from,false).catch(()=>{});
        prefetchNeighbors(cur,path.from);
        const detail=detailPath(a);
        if(detail)prefetchView(path.from,panoYaw(yaw,path.from),pitch,viewer.getHfov(),detail);
        ensureSurfaceTravel().then(surface=>surface.warmStart(path.from)).catch(()=>{});
      }
      return {x:pitch,y:yaw};
    },
    // The initial turn can reveal faces outside the original load's frustum.
    // Let Pannellum update its visible tile list before checking readiness.
    waitForInitialView:async()=>{
      await raf2();
      const drawn=await waitDrawn(3500,10000);
      await raf2();
      return drawn.how!=='cap';
    },
    getPose:async(options={})=>{
    if(options.thumbnail)return {image:await renderCardPhoto(options.thumbnail)};
    const pose=OB['camera.pose'].get();
    if(!options.capture || mode!==MODES.INSIDE || transitioning || surfacePose || !viewer.isLoaded())return pose;
    const renderer=viewer.getRenderer(),source=renderer?.getCanvas();
    if(!source?.width || !source.height)return pose;
    try{
      // Copy only the existing panorama, at its current angle; no second renderer.
      renderer.render(viewer.getPitch()*D2R,viewer.getYaw()*D2R,viewer.getHfov()*D2R);
      const canvas=document.createElement('canvas');canvas.width=Math.min(480,source.width);
      canvas.height=Math.max(1,Math.round(canvas.width*source.height/source.width));
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      return {...pose,image:canvas.toDataURL('image/jpeg',.8)};
    }catch(_){return pose;}
  },
    rotateTo:(yaw,pitch,o={})=>new Promise(r=>{let done=false;const finish=()=>{if(!done){done=true;r(OB['camera.pose'].get());}};const ms=o.speed===0?0:(o.speed||800);
      if(o.arrivalHfov>viewer.getHfov()){
        const config=viewer.getConfig();
        walkingView??={hfov:viewer.getHfov(),maxHfov:config.maxHfov};
        config.maxHfov=Math.max(config.maxHfov,o.arrivalHfov);
      }
      viewer.lookAt(pitch!=null?pitch:viewer.getPitch(),yaw,o.arrivalHfov,ms||false,finish);if(!ms)finish();else setTimeout(finish,ms+150);}),
    rotateToWorld:(yaw,pitch,o={})=>API.Camera.rotateTo(panoYaw(yaw),pitch,o),
    rotate:(dyaw,dpitch,o={})=>API.Camera.rotateTo(viewer.getYaw()+(dyaw||0),viewer.getPitch()+(dpitch||0),o),
    zoomTo:(hfov)=>{viewer.setHfov(Math.max(25,Math.min(120,hfov)),500);return Math.max(25,Math.min(120,hfov));},
    zoomBy:(f)=>API.Camera.zoomTo(viewer.getHfov()/(f||1)),
    lookAt:(p,o={})=>{const v=sub(xyz(p),cam());return API.Camera.rotateTo(panoYaw(yawOf(v)),pitchOf(v),o);}},
  Mode:{moveTo:(m,o)=>setMode(m,o||{}),current:()=>mode,Mode:MODES},
  Floor:{getData:()=>OB['floor.data'].get(),current:()=>OB['floor.current'].get()},
  Room:{getData:()=>ROOMS.map(roomInfo),current:()=>OB['room.current'].get()},
  Tag:{getData:()=>OB['tag.data'].get(),
    add:(...tags)=>{const list=OB['tag.data'].get().slice();const ids=[];for(const t of tags.flat()){if(!t||!t.anchorPosition)throw new Error('anchorPosition required');
        const nt={id:t.id||uid(),label:t.label||'Tag',description:t.description||'',media:t.media||'',icon:t.icon||'map-pin',color:t.color||'#1e88e5',anchorPosition:obj(xyz(t.anchorPosition)),
          stemVector:t.stemVector?obj(xyz(t.stemVector)):{x:0,y:0,z:0.3},sweep:t.sweep!=null?t.sweep:null,createdAt:new Date().toISOString()};list.push(nt);ids.push(nt.id);}
      setTags(list);emit('tag.add',{ids});return ids;},
    edit:(id,props)=>{const list=OB['tag.data'].get().map(t=>t.id===id?Object.assign({},t,props,{id}):t);if(!list.some(t=>t.id===id))throw new Error('no tag '+id);setTags(list);emit('tag.edit',{id});return id;},
    remove:(...ids)=>{ids=ids.flat();setTags(OB['tag.data'].get().filter(t=>!ids.includes(t.id)));emit('tag.remove',{ids});return ids;},
    navigate:(id)=>navigateTag(id), open:(id)=>{openTag(id,tagEls[id]);return id;},
    setVisible:(v)=>{tagsVisible=!!v;const bt=$('#btags');if(bt)bt.classList.toggle('on',tagsVisible);dirty=true;layoutTags();return tagsVisible;},
    exportJSON:()=>JSON.stringify(OB['tag.data'].get(),null,1),
    importJSON:(json,o={})=>{const arr=typeof json==='string'?JSON.parse(json):json;setTags(o.replace?arr:[...OB['tag.data'].get(),...arr]);return OB['tag.data'].get().length;},
    reset:()=>{localStorage.removeItem(TAG_KEY);return fetch(A('tags.json')).then(r=>r.json()).then(l=>{setTags(l,false);return l.length;});}},
  Measurement:{toggleMode:(on)=>{setMeasureMode(on==null?!measureMode:on);return measureMode;},getData:()=>OB['measurement.data'].get(),
    add:(a,b)=>addMeasurement(a,b), distance:(a,b)=>{const d=len(sub(xyz(a),xyz(b)));return{distance:d,metric:d.toFixed(2)+' m',imperial:fmtImperial(d)};},
    clear:()=>{OB['measurement.data'].set([]);dirty=true;return 0;}},
  Pointer:{current:()=>OB['pointer.intersection'].get(),
    intersectAt:async(x,y,o={})=>{if(o.hi!==false)await loadDepth(cur,true).catch(()=>{});const W=ov.clientWidth,H=ov.clientHeight;const h=raycast(unproject(x*W,y*H),true);
      return h?{position:obj(h.position),normal:obj(h.normal),floor:h.floor,distance:+h.distance.toFixed(3),sweep:cur}:null;},
    intersectCenter:(o)=>API.Pointer.intersectAt(0.5,0.5,o)},
  Label:{getData:()=>OB['label.data'].get(),setVisible:(v)=>setLabelsVisible(v)},
  Tour:{getData:()=>TOUR,start:(i)=>tourStart(i||0),stop:()=>{tourStop();return true;},next:()=>{tourStop(true);return tourShow(Math.min(TOUR.length-1,tourIdx+1)).then(()=>tourIdx);},
    prev:()=>{tourStop(true);return tourShow(Math.max(0,tourIdx-1)).then(()=>tourIdx);},step:(i)=>{tourStop(true);return tourShow(i).then(()=>tourIdx);},current:()=>OB['tour.current'].get()},
  Trim:{list:()=>OB['trim.data'].get(),getData:()=>OB['trim.data'].get(),
    add:(...boxes)=>{const ids=trimAdd(boxes.flat());emit('trim.add',{ids});return ids;},
    remove:(...ids)=>{ids=ids.flat();trimRemove(ids);emit('trim.remove',{ids});return ids;},
    setEnabled:(id,on)=>{setTrims(OB['trim.data'].get().map(x=>x.id===id?Object.assign({},x,{enabled:!!on}):x));return !!on;},
    clear:()=>{setTrims([]);return 0;},
    exportJSON:()=>JSON.stringify({version:1,trims:OB['trim.data'].get()},null,1),
    importJSON:(json,o={})=>{const j=typeof json==='string'?JSON.parse(json):json;const arr=(Array.isArray(j)?j:j.trims||[]).map(normTrim);setTrims(o.replace?arr:[...OB['trim.data'].get(),...arr]);return OB['trim.data'].get().length;},
    setToolVisible:(v)=>setTrimUI(v)},
  Dollhouse:{
    pickAt:async(nx,ny)=>{await ensureDollhouse();if(mode===MODES.DOLLHOUSE)dh.show();return (function(){const h=dh.pickAt(nx,ny);if(!h)return null;
      return{sweep:h.type==='sweep'?h.id:null,tag:h.type==='tag'?h.id:null,point:h.point,hitType:h.hitType,screen:h.screen,type:h.type};})();},
    clickToWalkthrough:async(nx,ny,o={})=>{await ensureDollhouse();if(mode!==MODES.DOLLHOUSE)await setMode(MODES.DOLLHOUSE,o);
      dh.show();const h=dh.pickAt(nx,ny);if(!h||h.type!=='sweep'||h.id==null)return null;
      await enterWalkthroughFromDollhouse(h.id,Object.assign({source:'sdk'},h,o));return{sweep:h.id,point:h.point,hitType:h.hitType,screen:h.screen,source:'sdk'};},
    moveTo:async(id,o={})=>{await ensureDollhouse();if(mode!==MODES.DOLLHOUSE)await setMode(MODES.DOLLHOUSE,o);
      dh.show();await enterWalkthroughFromDollhouse(+id,Object.assign({source:'sdk',hitType:'sweep'},o));return +id;},
    setMarkerSize:async(o)=>{await ensureDollhouse();return dh.setMarkerSize(o||{});},
    getMarkerSize:async()=>{await ensureDollhouse();return dh.getMarkerSize();},
    setHitOptions:async(o)=>{await ensureDollhouse();return dh.setHitOptions(o||{});},
    getHitOptions:async()=>{await ensureDollhouse();return dh.getHitOptions();}}
};
window.navme={API,on,observe:(k,f)=>OB[k].sub(f),MODES};

/* ---------- postMessage bridge ---------- */
const peers=new Set();
const bridge={event(name,data){for(const p of peers)post(p,{type:'event',name,data});},
  obs(key,val){for(const p of peers)if(p.subs.has(key))post(p,{type:'observe',key,value:val});}};
function post(p,msg){try{p.win.postMessage(Object.assign({__navme:1},clone(msg)),p.origin==='null'?'*':p.origin);}catch(e){}}
function clone(x){return JSON.parse(JSON.stringify(x===undefined?null:x));}
const throttled={'camera.pose':100,'pointer.intersection':100};const lastSent={},pendingSend={};
for(const k in OB)OB[k].sub(v=>{const t=throttled[k];if(!t){bridge.obs(k,v);return;}const now=performance.now();
  if(now-(lastSent[k]||0)>=t){lastSent[k]=now;bridge.obs(k,v);}else if(!pendingSend[k]){pendingSend[k]=setTimeout(()=>{pendingSend[k]=0;lastSent[k]=performance.now();bridge.obs(k,OB[k].get());},t);}});
let ready=false;const readyQ=[];
window.addEventListener('message',async e=>{const m=e.data;if(!m||m.__navme!==1||!e.source)return;
  let p=[...peers].find(x=>x.win===e.source);
  if(m.type==='connect'){if(!p){p={win:e.source,origin:e.origin,subs:new Set()};peers.add(p);}
    const send=()=>post(p,{type:'connected',id:m.id,version:'1.1.0',namespaces:Object.fromEntries(Object.entries(API).map(([k,v])=>[k,Object.keys(v).filter(x=>typeof v[x]==='function')])),
      observables:Object.keys(OB),modes:MODES});ready?send():readyQ.push(send);return;}
  if(!p)return;
  if(m.type==='subscribe'){p.subs.add(m.key);if(OB[m.key])post(p,{type:'observe',key:m.key,value:OB[m.key].get()});return;}
  if(m.type==='unsubscribe'){p.subs.delete(m.key);return;}
  if(m.type==='call'){try{const fn=API[m.ns]&&API[m.ns][m.method];if(typeof fn!=='function')throw new Error(`unknown method ${m.ns}.${m.method}`);
      const r=await fn(...(m.args||[]));post(p,{type:'result',id:m.id,ok:true,result:r});}
    catch(err){post(p,{type:'result',id:m.id,ok:false,error:String(err&&err.message||err)});}}});

/* ---------- main loop ---------- */
let lastPose='';
let lastSurfaceBroadcast=0;
function loop(){requestAnimationFrame(loop);if(!viewer||cur<0)return;
  if(hdBase && !LOW_MEM && mode===MODES.INSIDE && !transitioning && cur!==detailScan){
    detailScan=cur;
    const id=cur;
    setTimeout(()=>{if(cur===id && mode===MODES.INSIDE && !transitioning)prepareDetail(id);},400);
  }
  if(followingRouteOnMap){
    // Surface flight positions are optical centers. The floor catalog and
    // primary scan stops use the ground datum. Do not change the dolly pose.
    const eye=surfacePose?.position,scan=S[cur];
    const yaw=surfacePose?.worldRotation.y??worldYaw(viewer.getYaw(),cur);
    const p=eye||scan;
    dh.followMap({x:p.x,y:p.y,z:p.z-(eye||scan.hasCapturePose?1.6:0),yaw});
  }
  if(surfacePose&&breadcrumbLeg)renderBreadcrumbs();
  if(surfacePose){const now=performance.now();if(now-lastSurfaceBroadcast>=(IS_MOBILE?100:50)){lastSurfaceBroadcast=now;OB['camera.pose'].set(surfacePose);emit('camera.move',surfacePose);}return;}
  const key=viewer.getYaw().toFixed(2)+':'+viewer.getPitch().toFixed(2)+':'+viewer.getHfov().toFixed(1)+':'+cur+':'+mode+':'+Boolean(pickingScan())+':'+(pickingScan()?window.frameElement.dataset.replacedScans+':'+window.frameElement.dataset.scanScope:'');
  if(key!==lastPose){lastPose=key;const s=S[cur];const pose={sweep:cur,mode,position:{x:s.x,y:s.y,z:s.z},rotation:{x:+viewer.getPitch().toFixed(2),y:+viewer.getYaw().toFixed(2)},worldRotation:{x:+viewer.getPitch().toFixed(2),y:+worldYaw(viewer.getYaw(),cur).toFixed(2)},hfov:+viewer.getHfov().toFixed(1)};
    OB['camera.pose'].set(pose);emit('camera.move',pose);dirty=true;wedgeUpdate(mini,2.2);if(mode===MODES.FLOORPLAN)wedgeUpdate(fpv,2.5);
    if(mouse&&!dragging&&mode===MODES.INSIDE)updateHover();}
  if(dirty&&mode===MODES.INSIDE){dirty=false;layoutTags();drawOverlay();if(breadcrumbLeg)renderBreadcrumbs();}}

/* ---------- boot ---------- */
async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load ' + url + ' (HTTP ' + response.status + ')');
  return response.json();
}
function registerVrPoses(meta, registry) {
  if (!PB || registry.model !== CFG.panoramaSourceModelId) throw new Error('VR panorama model mismatch');
  const poses = new Map(registry.scans.map(scan => [scan.matterport_id, scan]));
  if (poses.size !== meta.sweeps.length) throw new Error('VR scan count mismatch');
  const levels = new Map(meta.sweeps.map(scan => [scan.floorId, scan.floor]));
  const plans = new Map(meta.floorplans.map(plan => [plan.id, plan]));
  for (const scan of meta.sweeps) {
    const pose = poses.get(scan.matterport_id);
    const plan = plans.get(pose?.floorId);
    if (!plan || !Number.isFinite(levels.get(plan.id)) || !Number.isFinite(pose.z) ||
        !Number.isFinite(pose.panoYaw) || !Number.isInteger(pose.id) || pose.id < 0)
      throw new Error('Missing VR pose for scan ' + scan.id);
    if (window.UnccScanExclusions.has(scan.matterport_id)) continue;
    vrTiles.set(scan.id, pose.id);
    Object.assign(scan, {z:pose.z, panoYaw:hdBase?scan.panoYaw:pose.panoYaw, hasCapturePose:true,
      floor:levels.get(plan.id), floorId:plan.id, floorSequence:plan.sequence});
  }
}
const sources = ['meta.json','rooms.json','plan.json','tour.json'].map(A);
if(EMBED && Q.get('mode')==='dollhouse' && Q.get('basemap')==='esri'){
  import('./dollhouse.js?v=walkfast1').catch(()=>{});
}
let storedTags;
try{storedTags=JSON.parse(localStorage.getItem(TAG_KEY)||'null');}catch{}
const initialTags=Array.isArray(storedTags) ? storedTags : readJson(A('tags.json')).catch(()=>[]);
if (useVrPoses) sources.push('./vr-scan-poses.json');
Promise.all([...sources.map(readJson),readJson('/triple/catalog.json')]).then(async(results)=>{const extra=results.pop(); const [meta,rooms,plan,tour,registry]=results;
  if (useVrPoses) registerVrPoses(meta, registry);
  const levels=meta.floorplans.map(f=>({id:f.id,level:meta.sweeps.find(s=>s.floorId===f.id)?.floor}));
  for(const scan of extra.scans){
    const floor=levels.reduce((a,b)=>Math.abs(b.level-scan.floor)<Math.abs(a.level-scan.floor)?b:a);
    scan.floorId=floor.id;scan.floorSequence=meta.floorplans.find(f=>f.id===floor.id)?.sequence;
    meta.sweeps.push(scan);
  }
  meta.edges.push(...extra.edges);
  M=meta;PLAN=plan;
  activeScans=meta.sweeps.filter(scan=>!window.UnccScanExclusions.has(scan.matterport_id));
  // Saved links, tile folders and SDK callers use the original numeric IDs.
  S=new Array(meta.sweeps.length);
  for(const scan of activeScans) S[scan.id]=scan;
  ROOMS=rooms.map(room=>({...room,sweeps:room.sweeps.filter(id=>S[id])}));
  TOUR=Array.isArray(tour)?tour.filter(stop=>S[stop.sweep]):tour;
  for(const floor of meta.floorplans) floor.scanCount=activeScans.filter(scan=>scan.floorId===floor.id).length;
  activeScans.forEach(s=>NB[s.id]=[]);meta.edges.forEach(([a,b])=>{if(S[a]&&S[b]){NB[a].push(b);NB[b].push(a);}});
  ROOMS.forEach(r=>{ROOM_BY_ID[r.id]=r;r.sweeps.forEach(i=>ROOM_OF[i]=r.id);});
  const xs=activeScans.map(s=>s.x),ys=activeScans.map(s=>s.y);M.bounds={min:[Math.min(...xs),Math.min(...ys),Math.min(...activeScans.map(s=>s.floor))],max:[Math.max(...xs),Math.max(...ys),Math.max(...activeScans.map(s=>s.z))+1.6]};
  OB['sweep.data'].set(activeScans.map(s=>sweepInfo(s.id)));OB['room.data'].set(ROOMS.map(roomInfo));
  FLOORS=M.floorplans.map(f=>({id:f.id,name:f.name,sourceLabel:f.sourceLabel,sequence:f.sequence,level:activeScans.find(s=>s.floorId===f.id)?.floor}));
  OB['floor.data'].set(FLOORS);OB['floor.current'].set(FLOORS.find(f=>f.id===S[0].floorId)||FLOORS[0]);
  OB['label.data'].set(ROOMS.map(r=>({id:r.id,text:`${r.name} ${r.number}`,position:{x:r.label[0],y:r.label[1],z:S[0].floor},scanned:r.scanned})));
  OB['tour.data'].set(TOUR);
  const tags=await initialTags;
  const scenes={};
  activeScans.forEach(a=>{const n0=NB[a.id].length?S[NB[a.id][0]]:null;
    scenes['s'+a.id]={type:'multires',multiRes:Object.assign({basePath:A('tiles/'+pad(a.id))},TILE),hfov:EMBED?((IS_TOUCH && Math.min(screen.width,screen.height)<700)?81.7867892982618:120):105,minHfov:EMBED?((IS_TOUCH && Math.min(screen.width,screen.height)<700)?81.7867892982618:120):25,maxHfov:EMBED?((IS_TOUCH && Math.min(screen.width,screen.height)<700)?81.7867892982618:120):120,pitch:-5,northOffset:0,
      yaw:n0?panoYaw(yawOf([n0.x-a.x,n0.y-a.y,0]),a.id):0,hotSpots:[]};
    const detail=detailPath(a);
    if(detail){
      const scene=scenes['s'+a.id];
      Object.assign(scene.multiRes,{basePath:detail,maxLevel:3,cubeResolution:2048});
      if(useVrPoses || a.source){
        scene.pitch=0;
        scene.yaw=0;
        if(!EMBED)scene.hfov=100;
      }
    }else if (useVrPoses || a.source) {
      const scene = scenes['s'+a.id];
      delete scene.multiRes;
      Object.assign(scene, {type:'cubemap', pitch:0, yaw:0, hfov:EMBED?((IS_TOUCH && Math.min(screen.width,screen.height)<700)?81.7867892982618:120):100,
        cubeMap:[...'frblud'].map(face=>A('tiles/'+pad(a.id)+'/1/'+face+'0_0.webp'))});
    }
  });
  const requested=Number(Q.get('s') ?? Q.get('scan') ?? 0);
  const first=S[requested]?.id ?? activeScans[0].id;
  // Decode nearby transition geometry while the startup map and chooser load.
  const campusMap=EMBED && Q.get('mode')==='dollhouse' && Q.get('basemap')==='esri';
  const warmInitialGeometry=()=>ensureSurfaceTravel().then(surface=>{
    // The overview's default panorama rarely belongs to the chosen route.
    // Compile the renderer here and warm the selected origin from walkView.
    if(!campusMap)return surface.warmStart(first);
  }).catch(error=>{
    window.navmeGeometryWarmup={ready:false,error:String(error.message||error)};
  });
  if(campusMap || IS_MOBILE || IS_TOUCH){
    // Let satellite tiles and controls draw before decoding transition geometry.
    readyQ.push(()=>{
      Promise.resolve(window.navmeOverviewFirstFrame).then(()=>{
        if(window.requestIdleCallback)window.requestIdleCallback(()=>{void warmInitialGeometry();},{timeout:2500});
        else setTimeout(()=>{void warmInitialGeometry();},500);
      });
    });
  }else void warmInitialGeometry();
  viewer=pannellum.viewer('pano',{default:{firstScene:'s'+first,sceneFadeDuration:400,autoLoad:true,compass:false,keyboardZoom:false,disableKeyboardCtrl:true,mouseZoom:!EMBED,doubleClickZoom:!EMBED&&!IS_MOBILE,showZoomCtrl:!EMBED&&!IS_MOBILE,showFullscreenCtrl:!Q.has('embed')&&!IS_IOS},scenes});
  if(Q.has('debug'))window.__pv=viewer;
  viewer.on('load',onSceneLoaded);
  if(!EMBED){mini=planSVG($('#map'),{small:true});bindSvgTap(mini,{radius:IS_TOUCH?5.5:4});}
  setTags(tags,false);
  initInput();initTrimButton();initTrims();
  if(window.NavmeVoice&&!Q.has('novoice')){const V=window.NavmeVoice({A,emit,on,roomOf:id=>ROOM_OF[id]||null,currentSweep:()=>cur,
    getTag:id=>OB['tag.data'].get().find(t=>t.id===id),setState:v=>OB['voice.state'].set(v)});API.Voice=V.api;V.ready.then(()=>refreshVoiceStrings());on('voice.language',()=>refreshVoiceStrings());}
  document.querySelectorAll('#modes [data-m]').forEach(b=>b.onclick=()=>setMode(b.dataset.m,{}));
  const btour=$('#btour');if(btour)btour.onclick=()=>tourPlaying?tourStop():tourStart(0);
  window.addEventListener('resize',()=>{layoutClass();syncModeClass(mode);dirty=true;if(openTagId)placeTagPop($('#tagpop'),openTagEl);});
  loop();
  const startMode=Q.get('mode');
  let booting=false;
  const boot=async()=>{if(ready||booting)return;booting=true;
    if(startMode&&MODES[startMode.toUpperCase()]){
      try{await setMode(MODES[startMode.toUpperCase()],{transition:'instant'});}
      catch(error){
        if(MODES[startMode.toUpperCase()]!==MODES.DOLLHOUSE || !viewer.isLoaded())throw error;
        console.warn('Campus overview unavailable; opening the loaded panorama.',error);
        window.navmeOverviewFirstFrame=undefined;
        dhLoading=null;
        await setMode(MODES.INSIDE,{transition:'instant'});
      }
    }
    ready=true;readyQ.splice(0).forEach(f=>f());window.navmeReady=true;};
  // multires scenes can finish loading synchronously inside pannellum.viewer(), before listeners attach
  if(viewer.isLoaded()&&cur<0){onSceneLoaded();boot();}
  else if(EMBED && startMode==='dollhouse' && Q.get('basemap')==='esri')await boot();
  else viewer.on('load',function once(){viewer.off('load',once);boot();});
}).catch(error=>{
  console.error('Campus viewer startup failed', error);
  const message = document.createElement('p');
  message.setAttribute('role','alert');
  message.textContent = 'Unable to open the campus tour. ' + error.message;
  document.body.prepend(message);
});
})();
