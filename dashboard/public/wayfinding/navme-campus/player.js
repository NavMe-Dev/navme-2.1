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
const vrTiles = new Map();
function A(path) {
  if (!path.startsWith('tiles/')) return AB + path;
  const [, scan, suffix] = /^tiles\/(\d+)(.*)$/.exec(path);
  if (!S?.[Number(scan)]) throw new Error('Unavailable panorama ' + scan);
  const supplemental=S[Number(scan)];
  if(supplemental.source)return 'https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/'+supplemental.source+'/tiles/'+pad(supplemental.tile)+suffix;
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
async function inflate(buf){const ds=new DecompressionStream('deflate');return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer());}
function loadDepth(id,hi){
  const cache=hi?depthHi:depthLo,key=(hi?'h':'l')+id;
  if(cache.has(id))return Promise.resolve(cache.get(id));
  if(depthPending.has(key))return depthPending.get(key);
  const W=hi?1024:512,H=W/2,unit=hi?0.001:0.01;
  const p=fetch(A(`depth/${pad(id)}_${hi?'hi':'lo'}.bin`)).then(r=>{if(!r.ok)throw new Error('depth '+r.status);return r.arrayBuffer()}).then(inflate).then(u8=>{
    const d=new Uint16Array(u8.buffer,u8.byteOffset,W*H);
    for(let r=0;r<H;r++){let acc=0;const o=r*W;for(let c=0;c<W;c++){acc=(acc+d[o+c])&0xffff;d[o+c]=acc;}}
    const D={W,H,d,unit};cache.set(id,D);depthPending.delete(key);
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
const breadcrumbLogo=new Image();
breadcrumbLogo.src=new URL('../img/navme-blue-arrow.png',document.currentScript.src).href;
breadcrumbLogo.onload=()=>{dirty=true;};
window.navmeWalkthroughBreadcrumbs=leg=>{
  breadcrumbLeg=leg && S[Number(leg.to)] ? {from:Number(leg.from),to:Number(leg.to)} : null;
  dirty=true;
};

// Two local floor footprints, always directed from the occupied scan to the next stop.
function breadcrumbFootprints(current,target,floor){
  const dx=target.x-current.x,dy=target.y-current.y,length=Math.hypot(dx,dy);
  if(length<.8)return [];
  const forward=[dx/length,dy/length,0],right=[forward[1],-forward[0],0];
  return [.38,.72].map(t=>({
    point:[current.x+forward[0]*Math.min(length,5)*t,current.y+forward[1]*Math.min(length,5)*t,floor],
    forward,right,half:Math.min(.42,length*.13)
  }));
}

// Project a subdivided floor image, rather than stretching three corners of a
// screen-space rectangle. Its top edge (arrow tip) is always the forward edge.
function drawFloorBreadcrumb(point,forward,right,half,B){
  if(!breadcrumbLogo.complete||!breadcrumbLogo.naturalWidth)return;
  const grid=4,points=[];
  for(let v=0;v<=grid;v++)for(let u=0;u<=grid;u++){
    const q=project(add(point,add(mul(right,(u/grid*2-1)*half),mul(forward,(1-v/grid*2)*half))),B);
    if(!q)return;
    points.push(q);
  }
  function triangle(ids,uv){
    const [a,b,c]=ids.map(i=>points[i]),[[u0,v0],[u1,v1],[u2,v2]]=uv;
    const det=(u1-u0)*(v2-v0)-(u2-u0)*(v1-v0);
    const ax=((b[0]-a[0])*(v2-v0)-(c[0]-a[0])*(v1-v0))/det;
    const ay=((b[1]-a[1])*(v2-v0)-(c[1]-a[1])*(v1-v0))/det;
    const bx=((c[0]-a[0])*(u1-u0)-(b[0]-a[0])*(u2-u0))/det;
    const by=((c[1]-a[1])*(u1-u0)-(b[1]-a[1])*(u2-u0))/det;
    ctx.save();ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(c[0],c[1]);ctx.closePath();ctx.clip();
    ctx.transform(ax,ay,bx,by,a[0]-ax*u0-bx*v0,a[1]-ay*u0-by*v0);
    ctx.drawImage(breadcrumbLogo,0,0,1,1);ctx.restore();
  }
  for(let v=0;v<grid;v++)for(let u=0;u<grid;u++){
    const a=v*(grid+1)+u,b=a+1,c=a+grid+1,d=c+1;
    triangle([a,b,c],[[u/grid,v/grid],[(u+1)/grid,v/grid],[u/grid,(v+1)/grid]]);
    triangle([b,d,c],[[(u+1)/grid,v/grid],[(u+1)/grid,(v+1)/grid],[u/grid,(v+1)/grid]]);
  }
}

function ring(P,n,r,B,style){
  let a=Math.abs(n[2])<0.9?norm(cross(n,[0,0,1])):[1,0,0];const b=cross(n,a);const pts=[];
  for(let i=0;i<=40;i++){const t=i/40*2*Math.PI;const q=project(add(P,add(mul(a,r*Math.cos(t)),mul(b,r*Math.sin(t)))),B);if(!q)return;pts.push(q);}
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
  if(breadcrumbLeg && cur===breadcrumbLeg.from && cur!==breadcrumbLeg.to){
    const current=S[cur],target=S[breadcrumbLeg.to];
    for(const footprint of breadcrumbFootprints(current,target,scanRingHeight(current))){
      let {point,forward,right,half}=footprint;
      // Use the current panorama's measured surface when available. Never lerp
      // toward a distant floor height: that puts nearby arrows in mid-air.
      const hit=raycast(norm(sub(point,cam())),false);
      if(hit){
        if(!hit.floor || Math.hypot(hit.position[0]-point[0],hit.position[1]-point[1])>.65)continue;
        point=[...hit.position];point[2]+=.035;
      }
      const q=project(point,B);
      if(!q||q[0]<0||q[0]>W||q[1]<0||q[1]>H)continue;
      drawFloorBreadcrumb(point,forward,right,half,B);
    }
  }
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
function visibleFromCur(s){if(NB[cur]&&NB[cur].includes(s.id))return true;const D=depthLo.get(cur);if(!D)return false;
  const v=sub([s.x,s.y,s.z],cam()),d=len(v);if(d>25)return false;const dd=sampleDepth(D,norm(v));return dd>0&&dd>d-0.5;}
function sweepForPoint(P){const c=S[cur],dc=Math.hypot(c.x-P[0],c.y-P[1]);let best=null,bs=1e9;
  for(const s of activeScans){if(s.id===cur)continue;const d=Math.hypot(s.x-P[0],s.y-P[1]);if(d>dc-0.25)continue;
    if(!visibleFromCur(s))continue;const score=d+0.08*Math.hypot(s.x-c.x,s.y-c.y);if(score<bs){bs=score;best=s.id;}}
  if(best==null){ // click between camera and the next sweep: step to the visible neighbour best aligned with the click direction
    const dir=norm([P[0]-c.x,P[1]-c.y,0]);let ba=40;
    for(const n of NB[cur]){const s=S[n],v=norm([s.x-c.x,s.y-c.y,0]);const ang=Math.acos(Math.max(-1,Math.min(1,dot(v,dir))))*R2D;if(ang<ba){ba=ang;best=n;}}}
  return best;}
let goChain=Promise.resolve(),goPending=0,moveGeneration=0,activeMove,previewPlaybackRate=1;
let previewGlide=null;
function setPlaybackRate(rate){
  if(Number.isFinite(rate)&&rate>=.5&&rate<=2){
    previewPlaybackRate=rate;
    previewGlide?.forEach(animation=>animation.updatePlaybackRate(rate));
  }
}
function cancelMove(){
  moveGeneration++;
  activeMove?.abort(new DOMException('Panorama movement cancelled','AbortError'));
}
window.addEventListener('pagehide',cancelMove);
function goTo(id,opts={}){
  const generation=moveGeneration;
  goPending++;
  const p=goChain.then(async()=>{
    if(generation!==moveGeneration)throw new DOMException('Panorama movement cancelled','AbortError');
    const move=new AbortController();
    activeMove=move;
    try{return await goTo1(id,opts,move.signal);}
    finally{activeMove=null;}
  }).finally(()=>{goPending--;});
  goChain=p.catch(()=>{});
  return p;
}
const reduceMotion=window.matchMedia?matchMedia('(prefers-reduced-motion: reduce)'):{matches:false};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let xf=null,xfx=null,xfCss=null,frozenFrame=null,heldScan=null,confirmedView=null;
function xfCanvas(){
  if(!xf){
    xf=document.createElement('canvas');xf.id='xfade';
    xf.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;opacity:0';
    $('#pano').after(xf);xfx=xf.getContext('2d',{alpha:false});
  }
  return xf;
}
function cover(visible){
  if(!frozenFrame)return;
  frozenFrame.style.transition='none';
  frozenFrame.style.opacity=visible?'1':'0';
}
function panoramaView(){
  return {pitch:viewer.getPitch(),yaw:viewer.getYaw(),hfov:viewer.getHfov()};
}
function frameStatus(id){
  if(viewer.getScene()!=='s'+id)return 'pending';
  if(viewer.handoffLoadFailed?.())return 'load-error';
  if(!viewer.isLoaded())return 'pending';
  return viewer.getRenderer()?.baseFrameStatus()??'pending';
}
function drawCurrentFrame(id){
  const status=frameStatus(id);
  if(status==='context-lost'||status==='tile-error'||status==='load-error')return status;
  if(!viewer.isLoaded() || viewer.getScene()!=='s'+id)return 'pending';
  const {pitch,yaw,hfov}=panoramaView();
  viewer.getRenderer().render(pitch*D2R,yaw*D2R,hfov*D2R);
  return frameStatus(id);
}
function completeFrame(status){return status==='tiles'||status==='cubemap';}
function panoramaError(reason){
  return Object.assign(new Error('Panorama unavailable. Try moving again.'),{code:'PANORAMA_UNAVAILABLE',reason});
}
async function waitDrawn(id,signal,capMs=12000){
  const start=performance.now();
  while(true){
    signal?.throwIfAborted();
    if(viewer.getScene()==='s'+id && viewer.isLoaded()){
      const canvas=viewer.getRenderer()?.getCanvas();
      if(canvas && (!canvas.width||!canvas.height) && canvas.clientWidth && canvas.clientHeight)viewer.resize();
    }
    const current=frameStatus(id);
    const status=completeFrame(current)?drawCurrentFrame(id):current;
    if(completeFrame(status))return status;
    if(status==='context-lost'||status==='tile-error'||status==='load-error')throw panoramaError(status);
    if(performance.now()-start>=capMs)throw panoramaError('readiness-timeout');
    await sleep(40);
  }
}
function snapshot(id){
  if(!completeFrame(drawCurrentFrame(id)))return false;
  const renderer=viewer.getRenderer(),fallback=renderer.getFallbackView?.();
  if(fallback){
    if(!xfCss){
      xfCss=document.createElement('div');
      xfCss.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2;opacity:0';
      xfCss.setAttribute('aria-hidden','true');
      $('#pano').after(xfCss);
    }
    const clone=fallback.cloneNode(true),faces=fallback.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((canvas,index)=>canvas.getContext('2d').drawImage(faces[index],0,0));
    xfCss.replaceChildren(clone);frozenFrame=xfCss;
  }else{
    const gl=renderer.getCanvas();
    if(!gl?.width || !gl.height)return false;
    const c=xfCanvas(),scale=Math.min(1,(IS_MOBILE||LOW_MEM?960:1600)/Math.max(gl.width,gl.height));
    c.width=Math.max(1,Math.round(gl.width*scale));c.height=Math.max(1,Math.round(gl.height*scale));
    xfx.drawImage(gl,0,0,c.width,c.height);frozenFrame=c;
  }
  confirmedView=panoramaView();heldScan=id;
  return true;
}
async function surfaceWithin(deadline,signal){
  let timer,abort;
  try{
    return await Promise.race([ensureSurfaceTravel(),new Promise((_,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>reject(Object.assign(new Error('Surface preparation timed out'),{
        code:'SURFACE_UNAVAILABLE'
      })),Math.max(0,deadline-performance.now()));
    })]);
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
  }
}
function routeBearing(from,to){
  if(!from||!to)return null;
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z,flat=Math.hypot(dx,dy);
  if(!Number.isFinite(dz)||!Number.isFinite(flat)||flat<.25||Math.abs(dz)>flat*1.5)return null;
  // Ignore small floor reconstruction errors. Look farther down when
  // descending so the near treads stay visible, and up toward the landing.
  const grade=Math.atan2(Math.max(0,Math.abs(dz)-.22),flat)/D2R;
  const pitch=-4+(dz<0 ? -Math.min(24,grade) : Math.min(21,grade*.84));
  return {yaw:Math.atan2(-dy,dx)/D2R,pitch};
}
function glideFocus(pano,view,bearing){
  if(!bearing)return [50,50];
  const yaw=(bearing.yaw-view.yaw)*D2R,pitch=bearing.pitch*D2R,tilt=view.pitch*D2R;
  const forward=Math.cos(yaw)*Math.cos(pitch);
  const depth=forward*Math.cos(tilt)+Math.sin(pitch)*Math.sin(tilt);
  if(depth<=.15)return [50,50];
  const span=depth*Math.tan(view.hfov*D2R/2);
  const x=Math.sin(yaw)*Math.cos(pitch)/span;
  const y=(Math.sin(pitch)*Math.cos(tilt)-forward*Math.sin(tilt))/span;
  const aspect=pano.clientWidth/Math.max(1,pano.clientHeight)||1;
  return [Math.max(28,Math.min(72,50+50*x)),Math.max(34,Math.min(66,50-50*y*aspect))];
}
// Prepare static layers once so software WebGL never filters a moving backdrop.
function softwareLayers(source,glide){
  const scale=Math.min(1,960/Math.max(source.width,source.height));
  const width=Math.max(1,Math.round(source.width*scale));
  const height=Math.max(1,Math.round(source.height*scale));
  const x=width*glide.focus[0]/100,y=height*glide.focus[1]/100;
  function prepare(image){
    const layer=document.createElement('canvas');
    layer.width=width;layer.height=height;
    const ctx=layer.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0,width,height);
    if(!glide.softening)return layer;
    const small=document.createElement('canvas');
    small.width=Math.ceil(width/5);small.height=Math.ceil(height/5);
    small.getContext('2d',{willReadFrequently:true}).drawImage(layer,0,0,small.width,small.height);
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(width*.42,height*.75);
    const mask=ctx.createRadialGradient(0,0,.46,0,0,1);
    mask.addColorStop(0,'transparent');mask.addColorStop(1,'black');
    ctx.globalCompositeOperation='destination-out';
    ctx.fillStyle=mask;
    ctx.fillRect(-4,-4,8,8);
    ctx.restore();
    ctx.globalCompositeOperation='destination-over';
    ctx.drawImage(small,0,0,width,height);
    return layer;
  }
  const from=prepare(source),to=prepare(glide.destination);
  from.style.cssText=to.style.cssText=source.style.cssText;
  source.after(to,from);
  return {from,to};
}
async function revealCover(outgoing,duration,signal,glide){
  signal.throwIfAborted();
  if(!outgoing?.animate||!duration)return;
  const animations=[];
  let blur,layers;
  const cancel=()=>{
    animations.forEach(animation=>animation.cancel());
    blur?.remove();
    layers?.from.remove();
    layers?.to.remove();
  };
  const animate=(layer,frames,easing='linear')=>{
    const animation=layer.animate(frames,{duration,easing,fill:'both'});
    animations.push(animation);
    return animation;
  };
  const easeOut='cubic-bezier(0.23, 1, 0.32, 1)';
  signal.addEventListener('abort',cancel,{once:true});
  try{
    if(glide){
      if(glide.destination)layers=softwareLayers(outgoing,glide);
      const {focus,overscan,rate,preview,softening}=glide;
      const pano=layers?.to||glide.pano;
      const origin=focus.map(value=>value+'%').join(' ');
      animate(layers?.from||outgoing,[
        {offset:0,opacity:1,transform:'scale(1)',transformOrigin:origin},
        {offset:.40,opacity:1,transform:'scale(1.07)',transformOrigin:origin},
        {offset:.60,opacity:0,transform:'scale(1.16)',transformOrigin:origin},
        {offset:1,opacity:0,transform:'scale(1.26)',transformOrigin:origin}
      ],'ease-in-out');
      if(overscan>1.005)animate(pano,[
        {transform:'scale(1)',transformOrigin:'center'},
        {transform:`scale(${overscan})`,transformOrigin:'center'}
      ],'ease-in-out');
      if(softening&&!layers){
        blur=document.createElement('div');
        blur.setAttribute('aria-hidden','true');
        const mask=`radial-gradient(ellipse 42% 75% at ${origin},transparent 46%,black 100%)`;
        blur.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:2;opacity:0;'
          +'-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);'
          +`-webkit-mask-image:${mask};mask-image:${mask}`;
        outgoing.after(blur);
        animate(blur,[{opacity:0},{offset:.5,opacity:1},{opacity:0}],'ease-in-out');
      }
      for(const animation of animations)animation.playbackRate=rate;
      if(preview)previewGlide=animations;
    }else animate(outgoing,[{opacity:1},{opacity:0}],easeOut);
    await Promise.all(animations.map(animation=>animation.finished));
  }catch(error){
    cancel();
    throw error;
  }
  finally{
    signal.removeEventListener('abort',cancel);
    if(previewGlide===animations)previewGlide=null;
  }
  return {cancel};
}
/* tiles Pannellum will request for a view: same level rule as the renderer, view frustum sampled onto the cube */
function viewTiles(id,yaw,pitch,hfov){const pc=$('#pano canvas');const dpr=window.__navmeDpr||window.devicePixelRatio||1;
  const W=(pc&&pc.width)||Math.round(innerWidth*dpr),H=(pc&&pc.height)||Math.round(innerHeight*dpr);
  const hf=hfov*D2R;let L=1;while(L<TILE.maxLevel&&W>TILE.tileResolution*Math.pow(2,L-1)*Math.tan(hf/2)*0.707)L++;
  const ps=yaw*D2R,th=pitch*D2R,F=[Math.sin(ps)*Math.cos(th),Math.sin(th),Math.cos(ps)*Math.cos(th)],R=[Math.cos(ps),0,-Math.sin(ps)],U=[-Math.sin(ps)*Math.sin(th),Math.cos(th),-Math.cos(ps)*Math.sin(th)];
  const tx=Math.tan(hf/2)*1.3,ty=tx*H/W;const set=new Set();const base=A('tiles/'+pad(id));
  for(let i=0;i<=20;i++)for(let j=0;j<=14;j++){const a=(i/20*2-1)*tx,b=(j/14*2-1)*ty;
    const d=[F[0]+a*R[0]+b*U[0],F[1]+a*R[1]+b*U[1],F[2]+a*R[2]+b*U[2]];const X=d[0],Y=d[1],Z=d[2],ax=Math.abs(X),ay=Math.abs(Y),az=Math.abs(Z);let f,u,v;
    if(az>=ax&&az>=ay){if(Z>0){f='f';u=X/az;v=-Y/az;}else{f='b';u=-X/az;v=-Y/az;}}
    else if(ax>=ay){if(X>0){f='r';u=-Z/ax;v=-Y/ax;}else{f='l';u=Z/ax;v=-Y/ax;}}
    else{if(Y>0){f='u';u=X/ay;v=Z/ay;}else{f='d';u=X/ay;v=-Z/ay;}}
    for(let l=1;l<=L;l++){const n=1<<(l-1);const x=Math.min(n-1,Math.max(0,Math.floor((u+1)/2*n))),y=Math.min(n-1,Math.max(0,Math.floor((v+1)/2*n)));set.add(`${base}/${l}/${f}${y}_${x}.webp`);}}
  const lv=u=>+u.slice(base.length+1).split('/')[0];
  return{level:L,urls:[...set].sort((a,b)=>lv(a)-lv(b))};} // coarse levels first: they are what the reveal waits for
const tileWarm=new Map();
function prefetchView(id,yaw,pitch,hfov){
  const urls=useVrPoses||S[id].source
    ? [...'frblud'].map(face=>A('tiles/'+pad(id)+'/1/'+face+'0_0.webp'))
    : viewTiles(id,yaw,pitch,hfov).urls;
  let n=0;
  for(const u of urls){if(tileWarm.has(u)){const im=tileWarm.get(u);tileWarm.delete(u);tileWarm.set(u,im);continue;}
    const im=new Image();im.crossOrigin='anonymous';im.decoding='async';
    im.onerror=()=>{if(tileWarm.get(u)===im)tileWarm.delete(u);};
    tileWarm.set(u,im);im.src=u;n++;}
  while(tileWarm.size>600){const k=tileWarm.keys().next().value;tileWarm.delete(k);}
  return n;}
window.__navmeViewTiles=viewTiles;
let transitioning=false;window.__xfStats=[];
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

async function goTo1(id,opts,signal){
  id=+id;
  if(!Number.isInteger(id)||!S[id])throw new Error('Unavailable sweep '+id);
  if(opts.path?.some(scan=>!S[scan]) || opts.plannedVisits?.some(stop=>!S[stop.id] || (stop.photoId!=null && !S[stop.photoId])) ||
     opts.scanStops?.some(stop=>!S[stop.id]))throw new Error('Route contains an unavailable sweep');
  const requested=String(opts.transition||'fly').replace(/^transition\./,'');
  if(mode===MODES.DOLLHOUSE&&!opts.fromDollhouse&&(requested!=='instant'||opts.source==='click'))
    return enterWalkthroughFromDollhouse(id,opts,signal);
  const fromMode=mode,fromOther=mode!==MODES.INSIDE||cur<0;
  if(fromOther&&useVrPoses&&!opts.worldRotation&&!opts.rotation)
    opts={...opts,rotation:{x:0,y:0},zoom:opts.zoom??(EMBED?120:100)};
  const kind=requested==='instant'?'instant':requested==='fade'||reduceMotion.matches?'fade':'fly';
  const fadeMs=kind==='instant'?0:reduceMotion.matches?120:220;
  const suppliedRate=Number(opts.playbackRate);
  const initialRate=Number.isFinite(suppliedRate)&&suppliedRate>0?suppliedRate:1;
  const currentRate=()=>opts.preview?previewPlaybackRate:initialRate;
  // Preview already scales the requested SDK duration. Recover its 1× duration for WAAPI.
  const nominalMs=(Number(opts.transitionTime)||0)*(opts.preview?initialRate:1);
  const T=Number.isFinite(opts.routeMs)?Math.max(350,Math.min(4600,opts.routeMs)):Math.max(350,Math.min(800,nominalMs||550));
  const rot=opts.worldRotation?{...opts.worldRotation,y:panoYaw(opts.worldRotation.y,id)}:(opts.rotation||{});
  const prev=cur,t0=performance.now(),pano=$('#pano');
  if(opts.routeEntry && opts.nextVia?.length){
    void ensureSurfaceTravel().then(surface=>{
      if(!signal.aborted)surface.warmViews(opts.nextVia);
    }).catch(()=>{});
  }
  const st={from:prev,id,kind,rate:currentRate(),mode:'panorama-fade'};
  const startView=heldScan===prev&&confirmedView?confirmedView:panoramaView();
  const {hfov:h0,yaw:yaw0,pitch:p0}=startView;
  const arrival={pitch:rot.x??p0,yaw:rot.y??panoYaw(worldYaw(yaw0,prev),id),
    hfov:opts.zoom||((opts.routeEntry||opts.levelLift||opts.elevatorRide||Number.isInteger(opts.guidanceIndex))?routeFov():h0)};
  const routeLeg=Number.isInteger(opts.guidanceIndex)&&!opts.lockHeading&&!opts.elevatorRide&&!opts.levelLift;
  const travel=routeLeg&&id!==prev
    ? routeBearing({x:0,y:0,z:0},opts.travelBearing)||routeBearing(opts.ground?.[0],opts.ground?.at(-1))||routeBearing(S[prev],S[id])
    : null;
  const authoredBearing=routeLeg&&opts.routeBearing?routeBearing({x:0,y:0,z:0},opts.routeBearing):null;
  const onward=authoredBearing||(routeLeg&&opts.nextPhoto!=null?routeBearing(S[id],S[opts.nextPhoto]):null);
  // Preview the grade from the landing, then follow its full slope during travel.
  if(onward && (onward.pitch>6 || onward.pitch< -12))onward.pitch*=.72;
  let surface,releaseSurface,animation,destinationReady,swapped=false;
  const pointerEvents=pano.style.pointerEvents;
  const setPose=view=>viewer.lookAt(view.pitch,view.yaw,view.hfov,false);
  const showSource=()=>{if(!fromOther&&heldScan===prev)cover(true);};
  const startDestination=()=>{
    if(destinationReady)return destinationReady;
    showSource();
    if(viewer.getScene()!=='s'+id || !viewer.isLoaded()){
      swapped=true;
      viewer.loadSceneForHandoff('s'+id,arrival.pitch,arrival.yaw,arrival.hfov);
    }else setPose(arrival);
    destinationReady=waitDrawn(id,signal).then(status=>{
      st.firstDestinationDraw=Math.round(performance.now()-t0);
      return status;
    });
    destinationReady.catch(()=>{});
    return destinationReady;
  };
  const prepareArrival=view=>{
    arrival.pitch=rot.x??view.pitch;
    arrival.yaw=rot.y??panoYaw(view.yaw,id);
    arrival.hfov=opts.zoom||view.hfov;
    return startDestination();
  };
  const onContextLost=event=>{
    if(event.target!==viewer.getRenderer()?.getCanvas()||(!swapped&&id!==prev))return;
    showSource();
    activeMove?.abort(panoramaError('context-lost'));
  };
  transitioning=true;dirty=true;
  pano.style.pointerEvents='none';
  pano.addEventListener('webglcontextlost',onContextLost,true);
  viewer.stopMovement();
  closeTag();hover=null;measureStart=null;$('#tags').style.visibility='hidden';
  try{
    if(!fromOther&&heldScan!==prev){
      await waitDrawn(prev,signal,800);
      if(!snapshot(prev))throw panoramaError('outgoing-unavailable');
    }
    signal.throwIfAborted();
    if(travel){
      if(rot.x==null)arrival.pitch=travel.pitch;
      if(rot.y==null)arrival.yaw=panoYaw(travel.yaw,id);
    }
    if(id!==prev)st.prefetched=prefetchView(id,arrival.yaw,arrival.pitch,arrival.hfov);
    if(!opts.panoramaOnly&&id!==prev&&kind==='fly'&&!fromOther&&heldScan===prev&&viewer.getScene()==='s'+prev){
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
    if(path&&path.length>1){try{
      const singleHop=path.length===2&&!(opts.plannedVisits?.length>2);
      const prepareDeadline=performance.now()+(singleHop?350:3500);
      surface=await surfaceWithin(prepareDeadline,signal);
      surface.warmPhoto?.(opts.nextPhoto);
      signal.throwIfAborted();
      const planned=opts.plannedVisits;
      const startAt=planned?.findIndex(stop=>stop.id===prev) ?? -1;
      const cameraPath=startAt>=0 && planned.at(-1).id===id
        ? planned.slice(startAt).map(stop=>surface.capturePose({...S[stop.id],...stop}))
        : previewCameraPath(surface,path,opts.scanStops,Number.isInteger(opts.guidanceIndex));
      // Start at the actually visible pose. The surface turns along the route
      // after its geometry is verified, so a rejected flight cannot swivel the source.
      const flightYaw=worldYaw(viewer.getYaw(),prev),flightPitch=viewer.getPitch();
      st.mode='textured-flight';st.travelWorldYaw=flightYaw;
      const departureView=()=>({yaw:worldYaw(viewer.getYaw(),prev),
        pitch:viewer.getPitch(),hfov:viewer.getHfov()});
      if(singleHop&&surface.flyPanoramas){
        const facing=onward||travel;
        const destination={
          yaw:rot.y==null&&facing?facing.yaw:worldYaw(arrival.yaw,id),
          pitch:rot.x??facing?.pitch??arrival.pitch,hfov:arrival.hfov
        };
        st.mode='panorama-flight';
        releaseSurface=await surface.flyPanoramas(prev,id,{
          ...departureView(),routeHeading:travel,arrival:destination,currentRate,signal,
          ground:routeLeg?opts.ground:null,via:routeLeg?opts.via:null,nextVia:opts.nextVia,peripheralSoftening:opts.peripheralSoftening
        },T,st,prepareArrival);
      }else releaseSurface=await surface.flyRoute(path,{
        yaw:flightYaw,pitch:flightPitch,hfov:h0,cameraPath,departureView,
        nextPhoto:opts.nextPhoto,routeHeading:travel,arrivalBearing:onward,playbackRate:currentRate(),currentRate,glideMs:opts.scanPick?Math.max(950,opts.glideMs||0):opts.glideMs,
        levelLift:opts.levelLift,elevatorRide:opts.elevatorRide,lockHeading:!!(opts.scanPick||opts.elevatorRide||opts.lockHeading),
        peripheralSoftening:opts.peripheralSoftening,prepareDeadline,signal
      },T,st,prepareArrival);
      releaseSurface.assertReady();
    }catch(error){
      signal.throwIfAborted();
      releaseSurface?.();releaseSurface=null;
      viewer.stopMovement();
      st.fallbackReason=error.code==='SURFACE_UNAVAILABLE'?error.message:'surface-renderer';
      st.mode='panorama-fade';
    }}
    else st.fallbackReason='no-surface-path';
    }
    signal.throwIfAborted();
    if(!destinationReady&&surface?.flyDepthHop&&travel&&kind==='fly'&&!fromOther
      &&rot.x==null&&rot.y==null
      &&st.fallbackReason!=='Panorama lighting changed substantially'){
      try{
        const departure={yaw:worldYaw(viewer.getYaw(),prev),pitch:viewer.getPitch(),hfov:h0};
        releaseSurface=await surface.flyDepthHop(prev,id,departure,{
          ...travel,onward,rate:currentRate,softening:opts.peripheralSoftening
        },signal,st,prepareArrival,()=>cover(false));
        st.mode='depth-flight';
      }catch(error){
        signal.throwIfAborted();
        showSource();
        st.depthFallbackReason=error.code==='SURFACE_UNAVAILABLE'?error.message:'surface-renderer';
      }
    }
    if(!destinationReady){
      if(onward){
        if(rot.x==null)arrival.pitch=onward.pitch;
        if(rot.y==null)arrival.yaw=panoYaw(onward.yaw,id);
      }
      startDestination();
    }
    st.readiness=await destinationReady;
    // The viewport may have resized while the 3D layer was moving.
    if(releaseSurface)st.readiness=await waitDrawn(id,signal);
    if(releaseSurface){
      try{releaseSurface.assertReady();}
      catch(error){showSource();releaseSurface();releaseSurface=null;st.mode='panorama-fade';st.fallbackReason='surface-context-lost';}
    }

    if(fromOther)await setMode(MODES.INSIDE,{transition:'instant'},true);
    signal.throwIfAborted();
    // Surface and the frozen panorama are opaque above the loading renderer.
    // When the surface is valid, start its fade from the rendered arrival pose.
    if(releaseSurface)cover(false);
    const outgoing=releaseSurface?.canvas||((!fromOther&&heldScan===prev)||opts.dhSnap?frozenFrame:null);
    let glide;
    if(!releaseSurface&&outgoing?.animate&&!fromOther&&kind==='fly'&&id!==prev){
      const bearing=travel||routeBearing(S[prev],S[id]);
      const focus=glideFocus(pano,{...startView,yaw:worldYaw(yaw0,prev)},bearing);
      let overscan=1;
      if(pano.animate){
        // A wider arrival frame lets both images move forward through the blend.
        const end=panoramaView(),span=Math.tan(end.hfov*D2R/2);
        setPose({...end,hfov:2*Math.atan(span*1.12)/D2R});
        if(completeFrame(drawCurrentFrame(id))){
          overscan=Math.tan(viewer.getHfov()*D2R/2)/span;
          if(overscan>1.005)Object.assign(arrival,end);
          else setPose(end);
        }else{
          setPose(end);
          await waitDrawn(id,signal);
        }
      }
      glide={pano,focus,overscan,rate:currentRate(),preview:opts.preview,
        softening:opts.peripheralSoftening!==false&&Q.get('travelBlur')!=='0'};
      if(surface?.software&&outgoing===xf&&overscan>1.005){
        glide.destination=viewer.getRenderer().getCanvas();
      }
      st.mode='panorama-glide';
    }
    st.revealMs=Math.round(performance.now()-t0);
    const revealDuration=st.mode==='panorama-flight'?100:fadeMs;
    if(!releaseSurface?.revealed)animation=await revealCover(outgoing,glide?Math.max(650,T):revealDuration,signal,glide);
    signal.throwIfAborted();
    if(glide?.overscan>1.005)setPose(arrival);
    if(!completeFrame(drawCurrentFrame(id)))throw panoramaError('arrival-frame-lost');
    releaseSurface?.();releaseSurface=null;
    cover(false);heldScan=null;confirmedView=null;xfCss?.replaceChildren();
    if(id!==prev){
      emit('sweep.exit',{from:prev,to:id});
      commitScene(id);
      emit('transition.end',{to:id,from:prev,kind,pending:Math.max(0,goPending-1)});
    }
    return id;
  }catch(error){
    animation?.cancel();animation=null;
    showSource();
    releaseSurface?.();releaseSurface=null;
    viewer.stopMovement();
    st.readiness=signal.aborted?(signal.reason.reason||'cancelled'):error.reason||'load-error';
    if(!fromOther&&heldScan===prev){
      try{
        if(swapped||!completeFrame(frameStatus(prev))){
          viewer.loadSceneForHandoff('s'+prev,confirmedView.pitch,confirmedView.yaw,confirmedView.hfov);
        }else setPose(confirmedView);
        await waitDrawn(prev,null,1200);
        cover(false);heldScan=null;confirmedView=null;xfCss?.replaceChildren();
      }catch{ /* Keep the last verified frame available for a retry. */ }
    }else if(fromOther){
      cover(false);
      if(mode===MODES.INSIDE)await setMode(fromMode,{transition:'instant'});
    }
    if(signal.aborted&&signal.reason.name==='AbortError')throw signal.reason;
    emit('transition.error',{from:prev,to:id,reason:st.readiness,retryable:true});
    throw error.code==='PANORAMA_UNAVAILABLE'?error:panoramaError(st.readiness);
  }finally{
    animation?.cancel();
    pano.removeEventListener('webglcontextlost',onContextLost,true);
    pano.style.pointerEvents=pointerEvents;
    transitioning=false;dirty=true;lastPose='';
    $('#tags').style.visibility=heldScan===null?'':'hidden';
    st.totalMs=Math.round(performance.now()-t0);window.__xfStats.push(st);
    if(window.__xfStats.length>60)window.__xfStats.shift();
  }
}
function routeFov(){return IS_TOUCH && Math.min(screen.width,screen.height)<700 ? 95 : 120;}
function commitScene(id){
  const prev=cur;cur=id;const s=S[id];
  OB['sweep.current'].set(sweepInfo(id));
  OB['floor.current'].set(FLOORS.find(f=>f.id===s.floorId)||FLOORS[0]||null);
  emit('sweep.enter',{from:prev,to:id});
  const r=ROOM_OF[id]||null,pr=OB['room.current'].get();if(!pr||!r||pr.id!==r)
    {OB['room.current'].set(r?roomInfo(ROOM_BY_ID[r]):null);emit('room.enter',r?roomInfo(ROOM_BY_ID[r]):null);}
  $('#hroom').textContent=r?`${ROOM_BY_ID[r].name} (${ROOM_BY_ID[r].number})`:(OB['floor.current'].get()?.name||'—');$('#hpos').textContent=`position ${id+1}/${S.length}`;
  loadDepth(id,false).then(()=>{dirty=true;layoutTags();}).catch(()=>{});
  if(measureMode)loadDepth(id,true).catch(()=>{});
  idle(()=>{if(cur===id&&!transitioning&&!document.hidden)prefetchNeighbors(id);});mapUpdate();fpUpdateCur();dh&&dh.setCurrent(id);dirty=true;}
const idle=window.requestIdleCallback?f=>requestIdleCallback(f,{timeout:800}):f=>setTimeout(f,200);
function moveDirectional(sign){const B=basis();const F=[B.F[0],B.F[1],0];const c=S[cur];let best=null,ba=50;
  for(const n of NB[cur]){const s=S[n],v=norm([s.x-c.x,s.y-c.y,0]);const ang=Math.acos(Math.max(-1,Math.min(1,dot(v,norm(F))*sign)))*R2D;if(ang<ba){ba=ang;best=n;}}
  if(best!=null)goTo(best).catch(()=>{});}

/* ---------- prefetch (v2 behaviour: base tile levels of neighbours, max 4 in flight, LRU 14) ---------- */
const pcache=new Map(),pq=[];let inflight=0;const PREFETCH_LEVELS=Array.from({length:Math.min(TILE.maxLevel,(IS_MOBILE||LOW_MEM)?1:2)},(_,i)=>i+1),CACHE_CAP=(IS_MOBILE||LOW_MEM)?8:14,FACES='frbldu';
function pump(){while(inflight<((IS_MOBILE||LOW_MEM)?2:4)&&pq.length){const job=pq.shift();if(job.dead)continue;inflight++;
  const done=()=>{inflight--;setTimeout(pump,25)};
  if(job.depth!=null){loadDepth(job.depth,false).then(done,done);}else{const im=job.img;im.onload=im.onerror=done;im.src=job.u;}}}
function prefetchNeighbors(id){
  const c=S[id];
  const neighbors=[...NB[id]].sort((a,b)=>Math.hypot(S[a].x-c.x,S[a].y-c.y)-Math.hypot(S[b].x-c.x,S[b].y-c.y)).slice(0,(IS_MOBILE||LOW_MEM)?2:4);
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
  clearTimeout(hpTimer);hpTimer=setTimeout(()=>{hpLast=id;prefetchView(id,panoYaw(worldYaw(viewer.getYaw()),id),viewer.getPitch(),viewer.getHfov());},120);}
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
function navOnce(id,opts){if(id==null)return;const n=performance.now();if(n-lastNavTap<120)return;lastNavTap=n;goTo(id,opts||{}).catch(()=>{});}
function sweepInCone(dir,maxAng){
  if(cur<0||!dir)return null;
  const c=S[cur],dxy=norm([dir[0],dir[1],0]);
  if(!dxy||(Math.abs(dxy[0])+Math.abs(dxy[1])<1e-6))return null;
  const maxA=(maxAng!=null?maxAng:40)*D2R;
  let best=null,bs=1e9;
  const neigh=new Set(NB[cur]||[]);
  for(const s of activeScans){
    if(s.id===cur)continue;
    if(!neigh.has(s.id)&&!visibleFromCur(s))continue;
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
    button.style.cssText='grid-area:'+cell+';width:44px;height:44px;border:1px solid #ccd3dd;border-radius:12px;background:white;color:#1769df;font-size:24px;touch-action:manipulation;cursor:pointer';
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

  const el=$('#inside');let g=null;
  const down=e=>{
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
    if(!dragging){updateHover();hoverPrefetch();}
  };
  const up=e=>{
    const ok=isShortTap(g,e);const origin=g;g=null;dragging=false;
    if(!ok){const p=eventXY(e);setMouseAt(p.x,p.y,el);updateHover();return;}
    if(e.target&&e.target.closest&&e.target.closest('.tagpin,.pnlm-controls-container,.pnlm-control'))return;
    setMouseAt(origin.x,origin.y,el);
    handlePanoTap(mouse[0],mouse[1]);
  };
  const cancel=()=>{g=null;dragging=false;};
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
  for(const s of activeScans){const c=svgEl('circle',{cx:s.x,cy:-s.y,r:R,class:'sd'},sg);dots[s.id]=c;c.style.cursor='pointer';c.addEventListener('click',e=>{e.stopPropagation();goTo(s.id,{}).catch(()=>{});});}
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
window.navmeOverviewMode=()=>mode===MODES.DOLLHOUSE && !!dh;
window.navmeOverheadRoute=(route,steps)=>dh?.setOverheadRoute(route,steps);
window.navmeOverheadProgress=progress=>dh?.overhead?.setProgress(progress);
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
    $('#dh').style.removeProperty('z-index');$('#dh').style.removeProperty('pointer-events');
    setMode(MODES.DOLLHOUSE,{transition:'instant'});
  }
};
window.navmeOverviewViewport=rect=>{
  if(mode===MODES.DOLLHOUSE)dh?.fitViewport?.(rect);
};
window.navmeOverviewMarkers=markers=>{
  overviewMarkers=markers;
  if(dh)dh.setTags(markers);
};

function snapshotDh(){if(!dh||!dh.renderer)return false;const gl=dh.renderer.domElement;if(!gl||!gl.width)return false;
  const c=xfCanvas();if(c.width!==gl.width||c.height!==gl.height){c.width=gl.width;c.height=gl.height;}
  cover(false);heldScan=null;confirmedView=null;xfCss?.replaceChildren();
  xfx.drawImage(gl,0,0,c.width,c.height);frozenFrame=c;cover(true);return true;}
async function enterWalkthroughFromDollhouse(id,info={},signal){id=+id;if(!Number.isInteger(id)||!S[id])throw new Error('Unavailable sweep '+id);
  if(!signal)return goTo(id,{...info,fromDollhouse:false});
  if(dhEntering)throw new DOMException('Panorama movement already in progress','AbortError');
  dhEntering=true;
  try{await ensureDollhouse();signal?.throwIfAborted();const s=S[id];const point=info.point||{x:s.x,y:s.y,z:s.floor};
    emit('dollhouse.pick',{sweep:id,point,source:info.source||'click',hitType:info.hitType||info.type||'sweep',screen:info.screen||null});
    const ms=reduceMotion.matches?0:(info.flyMs!=null?+info.flyMs:800);
    const entryRotation=info.rotation ?? (useVrPoses ? {x:0,y:0} : null);
    const desired=info.worldRotation || (entryRotation?{...entryRotation,y:worldYaw(entryRotation.y??viewer.getYaw(),id)}:null);
    // Warm the panorama while the overview is still visible; hand off before entering coarse geometry.
    prefetchView(id,panoYaw(desired?.y??worldYaw(viewer.getYaw()),id),desired?.x??0,viewer.getHfov());
    if(dh.flyToSweep)await dh.flyToSweep(id,{ms:ms*.65,stopProgress:.55,handoff:true,hfov:viewer.getHfov(),worldRotation:desired});
    signal?.throwIfAborted();
    const dhRot=dh.viewRotation?dh.viewRotation():undefined;
    const rot=dhRot?{...dhRot,y:panoYaw(dhRot.y,id)}:undefined;
    const snap=snapshotDh();
    const options={...info,transition:'fade',rotation:entryRotation||rot,fromDollhouse:true,dhSnap:snap};
    return await goTo1(id,options,signal);}
  finally{dh?.finishEntry?.();dhEntering=false;}}
let surfaceTravelLoading=null,surfacePose=null;
function ensureSurfaceTravel(){
  if(!surfaceTravelLoading)surfaceTravelLoading=import('./surface-travel.js?v=walk3')
    .then(mod=>mod.createSurfaceTravel({host:$('#inside'),assetUrl:A,S,mobile:IS_MOBILE,loadScanDepth:loadDepth,preferPanoramaTiles:!!PB,onPose:(point,view)=>{surfacePose=point?{sweep:cur,mode,position:point,rotation:{x:view.pitch,y:panoYaw(view.yaw,cur)},worldRotation:{x:view.pitch,y:view.yaw},hfov:view.hfov}:null;lastPose='';}}))
    .catch(error=>{surfaceTravelLoading=null;throw error;});
  return surfaceTravelLoading;
}
function ensureDollhouse(){if(dh)return Promise.resolve(dh);if(dhLoading)return dhLoading;
  const dhFile=/^dh[2345]$/.test(Q.get('dh')||'')?Q.get('dh'):undefined;
  dhLoading=import('./dollhouse.js?v=route-card1').then(mod=>mod.createDollhouse($('#dh'),{assetUrl:A,M,S,ROOMS,PLAN,dhFile,mobile:IS_MOBILE,touch:IS_TOUCH,onSweep:(id,info)=>enterWalkthroughFromDollhouse(id,Object.assign({source:'click'},info||{})),
    onTag:id=>String(id).startsWith('category:overviewpoi:')?window.parent.dispatchEvent(new CustomEvent('navme-overview-poi',{detail:String(id).slice(21)})):String(id).startsWith('category:')?emit('category.select',{id:String(id).slice(9)}):navigateTag(id),onTrimDrawn:b=>{trimAdd([Object.assign(b,{label:'Trim '+(OB['trim.data'].get().length+1)})]);}})).then(d=>{dh=d;d.setCurrent(cur);d.setTags(overviewMarkers||OB['tag.data'].get());d.setLabelsVisible(labelsVisible);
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
async function setMode(m,opts={},verifiedPanorama=false){if(typeof m==='string'&&MODES[m.toUpperCase()])m=MODES[m.toUpperCase()];if(!Object.values(MODES).includes(m))throw new Error('unknown mode '+m);
  if(m===mode){syncModeClass(m);return m;}
  if(m===MODES.INSIDE&&cur<0&&!verifiedPanorama&&!followingRouteOnMap){
    if(transitioning)throw panoramaError('movement-in-progress');
    const id=Number(viewer.getScene().slice(1));
    await waitDrawn(id);
    if(transitioning)throw panoramaError('movement-in-progress');
    if(cur<0)commitScene(id);
  }
  const from=mode;mode=m;syncModeClass(m);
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
  Model:{getData:()=>({sid:'kQBN52JqFE9',panoramaSourceModelId:CFG.panoramaSourceModelId||'kQBN52JqFE9',name:'UNCC Main Campus',
      sweeps:activeScans.map(s=>sweepInfo(s.id)),rooms:ROOMS.map(roomInfo),floors:OB['floor.data'].get(),bounds:M.bounds,
      plan:{alignment:{m_per_pt:PLAN.m_per_pt,rot_deg:PLAN.rot_deg,median_residual_m:PLAN.median_resid_m},source:PLAN.source},units:'metres, z-up'})},
  Sweep:{moveTo:(id,o)=>goTo(id,o||{}),cancelMove,setPlaybackRate,current:()=>OB['sweep.current'].get(),getData:()=>activeScans.map(s=>sweepInfo(s.id)),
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
  Camera:{getPose:async(options={})=>{
    if(options.thumbnail)return {image:await renderCardPhoto(options.thumbnail)};
    const pose=OB['camera.pose'].get();
    if(!options.capture || mode!==MODES.INSIDE || transitioning || heldScan!==null || surfacePose || !viewer.isLoaded())return pose;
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
    rotateTo:(yaw,pitch,o={})=>new Promise(r=>{let done=false;const finish=()=>{if(!done){done=true;r(OB['camera.pose'].get());}};const ms=o.speed===0?0:(o.speed||800);viewer.lookAt(pitch!=null?pitch:viewer.getPitch(),yaw,undefined,ms||false,finish);if(!ms)finish();else setTimeout(finish,ms+150);}),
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
      observables:Object.keys(OB),modes:MODES});
    if(ready)send();
    else{
      if(!p.connectPending)readyQ.push(()=>{const respond=p.connectPending;p.connectPending=null;respond();});
      p.connectPending=send;
    }
    return;
  }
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
  if(followingRouteOnMap)dh.overhead.follow(surfacePose?.position||S[cur]);
  if(surfacePose){const now=performance.now();if(now-lastSurfaceBroadcast>=(IS_MOBILE?100:50)){lastSurfaceBroadcast=now;OB['camera.pose'].set(surfacePose);emit('camera.move',surfacePose);}return;}
  if(viewer.getScene()!=='s'+cur || heldScan!==null)return;
  const key=viewer.getYaw().toFixed(2)+':'+viewer.getPitch().toFixed(2)+':'+viewer.getHfov().toFixed(1)+':'+cur+':'+mode+':'+Boolean(pickingScan())+':'+(pickingScan()?window.frameElement.dataset.replacedScans+':'+window.frameElement.dataset.scanScope:'');
  if(key!==lastPose){lastPose=key;const s=S[cur];const pose={sweep:cur,mode,position:{x:s.x,y:s.y,z:s.z},rotation:{x:+viewer.getPitch().toFixed(2),y:+viewer.getYaw().toFixed(2)},worldRotation:{x:+viewer.getPitch().toFixed(2),y:+worldYaw(viewer.getYaw(),cur).toFixed(2)},hfov:+viewer.getHfov().toFixed(1)};
    OB['camera.pose'].set(pose);emit('camera.move',pose);dirty=true;wedgeUpdate(mini,2.2);if(mode===MODES.FLOORPLAN)wedgeUpdate(fpv,2.5);
    if(mouse&&!dragging&&mode===MODES.INSIDE)updateHover();}
  if(dirty&&mode===MODES.INSIDE){dirty=false;layoutTags();drawOverlay();}}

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
    Object.assign(scan, {z:pose.z, panoYaw:pose.panoYaw, hasCapturePose:true,
      floor:levels.get(plan.id), floorId:plan.id, floorSequence:plan.sequence});
  }
}
const sources = ['meta.json','rooms.json','plan.json','tour.json'].map(A);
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
  let tags=null;try{tags=JSON.parse(localStorage.getItem(TAG_KEY)||'null');}catch(e){}
  if(!Array.isArray(tags))tags=await fetch(A('tags.json')).then(r=>r.json()).catch(()=>[]);
  const scenes={};
  activeScans.forEach(a=>{const n0=NB[a.id].length?S[NB[a.id][0]]:null;
    scenes['s'+a.id]={type:'multires',multiRes:Object.assign({basePath:A('tiles/'+pad(a.id))},TILE),hfov:EMBED?routeFov():105,minHfov:EMBED?((IS_TOUCH && Math.min(screen.width,screen.height)<700)?70:100):25,maxHfov:EMBED?routeFov():120,pitch:-5,northOffset:0,
      yaw:n0?panoYaw(yawOf([n0.x-a.x,n0.y-a.y,0]),a.id):0,hotSpots:[]};
    if (useVrPoses || a.source) {
      const scene = scenes['s'+a.id];
      delete scene.multiRes;
      Object.assign(scene, {type:'cubemap', pitch:0, yaw:0, hfov:EMBED?routeFov():100,
        cubeMap:[...'frblud'].map(face=>A('tiles/'+pad(a.id)+'/1/'+face+'0_0.webp'))});
    }
  });
  const requested=Number(Q.get('s') ?? Q.get('scan') ?? 0);
  const first=S[requested]?.id ?? activeScans[0].id;
  // Decode nearby transition geometry while the startup map and chooser load.
  const warmInitialGeometry=()=>ensureSurfaceTravel().then(surface=>surface.warmStart(first)).catch(error=>{
    window.navmeGeometryWarmup={ready:false,error:String(error.message||error)};
  });
  if(IS_MOBILE || IS_TOUCH){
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
  if(!EMBED){mini=planSVG($('#map'),{small:true});bindSvgTap(mini,{radius:IS_TOUCH?5.5:4});}
  setTags(tags,false);
  initInput();initTrimButton();initTrims();
  if(window.NavmeVoice&&!Q.has('novoice')){const V=window.NavmeVoice({A,emit,on,roomOf:id=>ROOM_OF[id]||null,currentSweep:()=>cur,
    getTag:id=>OB['tag.data'].get().find(t=>t.id===id),setState:v=>OB['voice.state'].set(v)});API.Voice=V.api;V.ready.then(()=>refreshVoiceStrings());on('voice.language',()=>refreshVoiceStrings());}
  document.querySelectorAll('#modes [data-m]').forEach(b=>b.onclick=()=>setMode(b.dataset.m,{}).catch(error=>emit('transition.error',{reason:error.reason||'load-error',retryable:true})));
  const btour=$('#btour');if(btour)btour.onclick=()=>tourPlaying?tourStop():tourStart(0);
  window.addEventListener('resize',()=>{layoutClass();syncModeClass(mode);dirty=true;if(openTagId)placeTagPop($('#tagpop'),openTagEl);});
  loop();
  const startMode=Q.get('mode');
  const overviewFirst=EMBED&&startMode==='dollhouse'&&Q.get('basemap')==='esri';
  const initial=waitDrawn(first,null,18000).then(()=>{
    if(cur<0&&!transitioning)commitScene(first);
  });
  if(overviewFirst)initial.catch(error=>{
    if(cur<0)window.__xfStats.push({id:first,mode:'initial-panorama',readiness:error.reason||'load-error'});
  });
  else await initial;

  if(startMode&&MODES[startMode.toUpperCase()]){
    try{await setMode(MODES[startMode.toUpperCase()],{transition:'instant'});}
    catch(error){
      if(MODES[startMode.toUpperCase()]!==MODES.DOLLHOUSE)throw error;
      await initial;
      console.warn('Campus overview unavailable; opening the loaded panorama.');
      window.navmeOverviewFirstFrame=undefined;
      dhLoading=null;
      await setMode(MODES.INSIDE,{transition:'instant'});
    }
  }
  ready=true;readyQ.splice(0).forEach(f=>f());window.navmeReady=true;
}).catch(error=>{
  console.error('Campus viewer startup failed', error);
  const message = document.createElement('p');
  message.setAttribute('role','alert');
  message.textContent = 'Unable to open the campus tour. ' + error.message;
  document.body.prepend(message);
});
})();
