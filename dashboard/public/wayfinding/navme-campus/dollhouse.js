// Dollhouse view v2: dense voxelised scan points (1.5-2 cm, true colours, normals) drawn as lit round splats,
// ceiling cut, scan floor texture + architectural plan lines underneath, progressive chunk loading,
// decluttered room labels, clickable sweep markers and tags. Falls back to legacy dollhouse.bin if dh2.json is missing.
import * as THREE from './vendor/three.module.min.js';
import {createOverheadRoute} from './overhead-route.js?v=walkfast1';
import {followCamera} from './navigation-heading.js?v=walkfast1';
import {addEsriOverview} from './esri-overview.js?v=walkfast1';
import {frameCampusOverview,frameMarkersInViewport,frameCampusMap,frameCampusHome} from './campus-geometry.js?v=picker2';
import {groupMapPoints} from './marker-groups.js';
import {createPinCluster} from './pin-cluster.js?v=walkfast1';
import {loadCampusOverview} from './campus-overview.js';
import {createLiveStack} from './live-stack.js?v=walkfast1';
import {OrbitControls} from './vendor/OrbitControls.js';
async function inflate(buf){const ds=new DecompressionStream('deflate');return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer());}
const VS=`uniform float uSize,uScale,uCut,uFloor,uMin,uMax;uniform int uTrimN;uniform vec3 uTMin[32];uniform vec3 uTMax[32];attribute vec3 nrm;varying vec3 vC;
void main(){
 if(position.z<uMin||position.z>uMax){gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;vC=vec3(0.0);return;}
 for(int i=0;i<32;i++){if(i>=uTrimN)break;if(all(greaterThanEqual(position,uTMin[i]))&&all(lessThanEqual(position,uTMax[i]))){gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;vC=vec3(0.0);return;}}
 vec4 mv=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mv;
 gl_PointSize=clamp(uSize*uScale/max(-mv.z,0.1),1.5,28.0);
 vec3 n=normalize(nrm*2.0-1.0+1e-4);float up=abs(n.z);
 float l=0.55+0.30*abs(dot(n,normalize(vec3(0.45,-0.75,0.5))))+0.15*abs(dot(n,normalize(vec3(-0.7,0.4,0.6))));
 l=mix(l,1.0,smoothstep(0.75,0.95,up));
 float h=position.z-uFloor;float ao=0.78+0.22*smoothstep(0.0,1.4,h);
 vec3 c=pow(color,vec3(0.92))*l*ao*1.06;
 vC=c;}`;
const FS=`varying vec3 vC;void main(){vec2 d=gl_PointCoord-0.5;float r=dot(d,d);if(r>0.25)discard;gl_FragColor=vec4(vC*(1.0-r*0.6),1.0);}`;
function categoryIcon(key){
  const pin='M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0';
  const paths={
    collapse:'M6 6l12 12 M18 6L6 18',
    categories:'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
    atm:'M2 5h20v14H2z M2 10h20 M6 15h4',
    parking:'M3 3h18v18H3z M9 17V7h4a3 3 0 1 1 0 6H9',
    tools:'M14 6l4 4 4-4a6 6 0 0 1-8 8L6 22l-4-4 8-8a6 6 0 0 1 8-8z',
    landmark:'M2 9l10-6 10 6H2 M5 11v8 M10 11v8 M15 11v8 M19 11v8 M2 22h20',
    fitness:'M2 9v6 M5 6v12 M8 8v8 M8 12h8 M16 8v8 M19 6v12 M22 9v6',
    building2:'M4 22V2h12v20 M16 8h4v14 M8 6h4 M8 10h4 M8 14h4 M9 22v-4h3v4',
    'book-open':'M12 5v16 M12 5C8 2 4 3 2 4v16c4-2 7-1 10 1 3-2 6-3 10-1V4c-2-1-6-2-10 1',
    coffee:'M3 8h14v7a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6V8Z M17 8h2a3 3 0 0 1 0 6h-2 M6 2v3 M10 2v3 M14 2v3',
    utensils:'M4 2v7c0 3 6 3 6 0V2 M7 2v20 M20 22V2c-5 3-5 10 0 10',
    users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4',
    store:'M3 10v12h18V10 M2 10l2-8h16l2 8 M2 10h20 M9 22v-8h6v8',
    accessibility:'M14 3a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M4 7l8 2 8-2 M12 9v6 M8 22l4-7 4 7',
    'move-vertical':'M8 6l4-4 4 4 M12 2v20 M8 18l4 4 4-4',
    'graduation-cap':'M2 8l10-5 10 5-10 5-10-5 M6 10v7c4 3 8 3 12 0v-7 M22 8v8',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 11v6 M12 7v1'
  };
  const aliases={apartment:'building2',building:'building2',menu_book:'book-open',local_cafe:'coffee',restaurant:'utensils',groups:'users',storefront:'store',accessible:'accessibility',elevator:'move-vertical',school:'graduation-cap',school2:'graduation-cap'};
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [k,v]of Object.entries({viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[aliases[key]||key]||pin);svg.appendChild(path);svg.style.flexShrink='0';return svg;
}

export async function createDollhouse(host,{assetUrl,M,S,ROOMS,PLAN,onSweep,onTag,dhFile,onTrimDrawn,mobile,touch}){
  const activeScans=S.filter(Boolean);
  const instanceById=new Map(activeScans.map((scan,index)=>[scan.id,index]));
  const A=assetUrl||(p=>'assets/'+p);const t0=performance.now();const stats={points:0,bytes:0};window.__dhStats=stats;
  const mobileDH=!!mobile;
  const coarse=!!(touch!=null?touch:mobileDH);
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:!mobileDH,preserveDrawingBuffer:true,powerPreference:mobileDH?'low-power':'high-performance'});renderer.setPixelRatio(Math.min(mobileDH?1.25:2, window.__navmeDpr||devicePixelRatio));
  renderer.domElement.style.touchAction='none';
  host.insertBefore(renderer.domElement,host.firstChild);
  const scene=new THREE.Scene();
  // Keep the overview visually tied to the host application's theme.  The
  // viewer can be embedded in the dashboard or standalone map, so read the
  // shared theme attribute/variables and react when the user toggles theme.
  const themeBackground=()=>{
    const root=document.documentElement, css=getComputedStyle(root);
    const theme=root.dataset.theme||'';
    if (new URLSearchParams(location.search).get('basemap') === 'esri') {
      return theme === 'dark' ? '#18352a' : '#d6e2db';
    }
    const custom=css.getPropertyValue('--dollhouse-bg').trim();
    const token=custom||css.getPropertyValue('--bg-app-gradient').trim();
    const dark=theme==='dark'||document.body.classList.contains('dark')||(!theme&&!document.body.classList.contains('light'));
    const color=/^(#|rgb|hsl|oklch|color\()/i.test(token)?token:(dark?'#000000':'#eff5f1');
    return color;
  };
  const syncTheme=()=>{if(host.dataset.globe==="ready"){scene.background=null;return;}try{scene.background=new THREE.Color(themeBackground());}catch(_){scene.background=new THREE.Color(0x000000);}};
  syncTheme();
  window.addEventListener('navme-theme-change',syncTheme);
  const themeObserver=new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','style','class']});
  themeObserver.observe(document.body,{attributes:true,attributeFilter:['class','style']});
  const cam=new THREE.PerspectiveCamera(45,1,0.1,3000);cam.up.set(0,0,1);
  const ctl=new OrbitControls(cam,renderer.domElement);ctl.enableDamping=true;ctl.maxPolarAngle=Math.PI*0.47;ctl.screenSpacePanning=!!mobile;ctl.zoomToCursor=!mobile;ctl.enablePan=true;
  const floorLevels=[];
  for(const z of [...new Set(activeScans.map(s=>s.floor))].sort((a,b)=>a-b)){
    if(!floorLevels.length||z-floorLevels[floorLevels.length-1]>1)floorLevels.push(z);
  }
  let floorZ=floorLevels[0],allFloors=true;
  const upperFor=z=>Math.min(z+4,(floorLevels.find(next=>next>z+1)||z+4)-0.35);
  const uni={uSize:{value:0.03},uScale:{value:500},uCut:{value:upperFor(floorZ)},uFloor:{value:floorZ},uMin:{value:floorZ-0.3},uMax:{value:upperFor(floorZ)},uTrimN:{value:0},
    uTMin:{value:Array.from({length:32},()=>new THREE.Vector3())},uTMax:{value:Array.from({length:32},()=>new THREE.Vector3())}};
  const mat=new THREE.ShaderMaterial({uniforms:uni,vertexShader:VS,fragmentShader:FS,vertexColors:true});
  const ptsGroup=new THREE.Group();scene.add(ptsGroup);
  // dh5 spans the whole campus and distributes each progressive chunk across it.
  const satellite=new URLSearchParams(location.search).get('basemap')==='esri' &&
    window.parent.WF?.building?.slug==='uncc-main-campus';
  let overview,updateSatellite,finishFirstFrame,buildingTags=[],credit;
  let street=false,markerViewport=null;
  function creditPosition(rect){
    host.style.setProperty('--floor-top',Math.max(14,rect.top+4)+'px');
    const small=rect.width<500;
    credit.style.left=rect.left+(small?0:rect.width/2)+'px';
    credit.style.transform=small?'none':'translateX(-50%)';
    credit.style.bottom=small?'auto':Math.max(2,host.clientHeight-rect.top-rect.height)+'px';
    credit.style.top=small?rect.top+4+'px':'auto';
    credit.style.fontSize=small?'9px':'10px';
    credit.textContent=small?'© Esri · © OpenStreetMap':
      (street?'Map':'Imagery')+' © Esri and contributors · Buildings © OpenStreetMap contributors';
    credit.title=credit.textContent;
  }
  window.navmeOverviewFirstFrame=new Promise(resolve=>{finishFirstFrame=resolve;});
  if(satellite){
    // The public scan catalog already contains the extent needed for framing.
    const bounds=new THREE.Box3();
    for(const scan of activeScans)bounds.expandByPoint(new THREE.Vector3(scan.x,scan.y,scan.floor));
    overview={bounds,home:(camera,controls)=>frameCampusOverview(camera,controls,bounds,[bounds])};
    ctl.enableRotate=true;
    ctl.mouseButtons.LEFT=THREE.MOUSE.PAN;ctl.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
    ctl.touches.ONE=THREE.TOUCH.PAN;ctl.touches.TWO=THREE.TOUCH.DOLLY_ROTATE;
    ctl.maxPolarAngle=1.13;ctl.minDistance=44;
    ctl.zoomToCursor=false;
    ctl.maxDistance=90000000;
    ctl.screenSpacePanning=false;
    Object.assign(host.style,{inset:'0',width:'100%',height:'100%'});
    credit=document.createElement('small');
    credit.textContent='Imagery © Esri and contributors · Buildings © OpenStreetMap contributors';
    credit.title=credit.textContent;
    credit.style.cssText='position:absolute;z-index:2;pointer-events:none;bottom:2px;left:50%;transform:translateX(-50%);padding:2px 5px;background:#12202abd;border-radius:4px;color:white;font:10px system-ui;white-space:nowrap';
    host.append(credit);
    const fallback=()=>{
      if(!finishFirstFrame)return;
      finishFirstFrame(true);finishFirstFrame=null;
      window.navmeShowPanorama?.();
    };
    // The map is optional. Never hold the startup screen for unavailable tiles.
    const timeout=setTimeout(fallback,12000);
    window.navmeOverviewFirstFrame.then(()=>clearTimeout(timeout));
    window.navmeHighlightPin=number=>{
      buildingCluster.highlight(number);
      for(const label of labels)if(label.number)label.el.classList.toggle('pin-focus',String(label.number)===number);
      for(const button of clusterButtons)button.classList.toggle('pin-focus',!!number && button.numbers?.includes(number));
    };
    addEsriOverview(scene,overview,host,cam,(id,options)=>{
      const key=buildingTags.find(t=>t.id===id)?.buildingKey;
      if(key&&options?.building&&!options.walkthrough&&!buildingTags.some(t=>t.endpoint)){
        window.parent.dispatchEvent(new CustomEvent('navme-building-category',{detail:key}));
      }
      else onTag(id,options);
    }).then(update=>{
      if(!update)throw Error('Missing campus georeference');
      updateSatellite=update;
      update.setStreet(street);
      update.open(indoor?.buildingName||null);
      update.setTags(buildingTags);
      update.setRoute(routeFramePoints);
    }).catch(error=>{
      console.warn('Campus basemap unavailable:',error.message);
      fallback();
    });
  }else if(!dhFile){
    overview=await loadCampusOverview(scene,S,uni,stats).catch(error=>{console.warn(error);return null;});
  }
  const overhead=satellite?createOverheadRoute(host,cam,ctl,overview.bounds.min.z-.25):null;
  const indoor=satellite?createLiveStack(host,renderer,{
    scene,cam,ctl,ground:overview.bounds.min.z-.25,
    open(name){updateSatellite?.open(name)},
    fit(points,rect,options){
      homeMotion=null;
      frameCampusMap(cam,ctl,points,rect,host.clientWidth,host.clientHeight,
        overview.bounds.min.z-.25,true,options);
    },
    restore(){if(visible&&!flying)home()}
  }):null;
  if(satellite){
    const syncMap=()=>{
      street=window.parent.document.documentElement.dataset.campusMap==='street';
      host.dataset.mapStyle=street?'street':'satellite';
      updateSatellite?.setStreet(street);
      indoor.setStreet(street);
      if(markerViewport)creditPosition(markerViewport);
    };
    window.parent.addEventListener('wf-campus-map',syncMap);
    window.addEventListener('pagehide',event=>{
      if(!event.persisted)window.parent.removeEventListener('wf-campus-map',syncMap);
    });
    syncMap();
  }
  let info=null;if(!overview)for(const f of (dhFile?[dhFile]:(mobileDH?['dh5','dh4m','dh4','dh3','dh2']:['dh5','dh4','dh3','dh2']))){try{const r=await fetch(A(f+'.json'));if(r.ok){info=await r.json();stats.file=f;break;}}catch(e){}}
  const bb=new THREE.Box3();
  function addChunk(u8,n,origin,scale){const q=new Uint16Array(u8.buffer,u8.byteOffset,n*3),col=new Uint8Array(u8.buffer,u8.byteOffset+n*6,n*3),nr=new Uint8Array(u8.buffer,u8.byteOffset+n*9,n*3);
    const pos=new Float32Array(n*3);for(let i=0;i<n;i++){pos[3*i]=origin[0]+q[3*i]*scale[0];pos[3*i+1]=origin[1]+q[3*i+1]*scale[1];pos[3*i+2]=origin[2]+q[3*i+2]*scale[2];}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(col),3,true));
    g.setAttribute('nrm',new THREE.BufferAttribute(new Uint8Array(nr),3,true));g.computeBoundingBox();bb.union(g.boundingBox);
    const p=new THREE.Points(g,mat);p.frustumCulled=false;ptsGroup.add(p);stats.points+=n;}
  let rest=Promise.resolve();
  if(overview){
    stats.file=satellite?'esri-world-imagery':'campus-overview';stats.firstChunkMs=Math.round(performance.now()-t0);
    bb.copy(overview.bounds);if(overview.ready)rest=overview.ready;
    cam.fov=satellite?34:64;cam.updateProjectionMatrix();
  }else if(info){
    // Slightly larger splats close small gaps between sampled cloud points on
    // touch devices while retaining the source colour and normal detail.
    uni.uSize.value=(info.splatSize||info.voxel*1.9)*(mobileDH?1.2:1);
    const planar=info.layout==='planar-delta';
    function unplanar(u8,n){ // dx,dy,dz as lo/hi byte planes of u16 deltas, then r,g,b, nx,ny,nz planes -> interleaved chunk
      const out=new Uint8Array(n*12),q=new Uint16Array(out.buffer,0,n*3),col=new Uint8Array(out.buffer,n*6,n*3),nr=new Uint8Array(out.buffer,n*9,n*3);
      for(let a=0;a<3;a++){const lo=a*2*n,hi=lo+n;let acc=0;for(let i=0;i<n;i++){acc=(acc+(u8[lo+i]|(u8[hi+i]<<8)))&0xffff;q[3*i+a]=acc;}}
      for(let a=0;a<3;a++){const o=6*n+a*n,o2=9*n+a*n;for(let i=0;i<n;i++){col[3*i+a]=u8[o+i];nr[3*i+a]=u8[o2+i];}}
      return out;}
    const lowMem=mobileDH||(navigator.deviceMemory&&navigator.deviceMemory<=4)||/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    // The old mobile cap stopped after roughly four chunks, leaving visible
    // holes in the dollhouse. Keep five million points resident on phones so
    // the building reads as one continuous cloud without loading the full 13M.
    const budget=mobileDH?5000000:(lowMem?5000000:Infinity);let loadedPts=0;
    const load=c=>{if(loadedPts>=budget)return Promise.resolve();loadedPts+=c.n;
      return fetch(A(c.file)).then(r=>{if(!r.ok)throw new Error(c.file+' '+r.status);return r.arrayBuffer();}).then(b=>{stats.bytes+=b.byteLength;return inflate(b);}).then(u8=>{addChunk(planar?unplanar(u8,c.n):u8,c.n,info.origin,info.scale);});};
    await load(info.chunks[0]);stats.firstChunkMs=Math.round(performance.now()-t0);
    // scan floor texture
    const tl=new THREE.TextureLoader();tl.setCrossOrigin('anonymous');
    const ft=info.floorTex;if(ft&&info.cut>0)tl.load(A(ft.file),tex=>{tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=8;const w=ft.w*ft.res,h=ft.h*ft.res;
      const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,color:0xd8d8d8}));
      m.position.set(ft.x0+w/2,ft.y1-h/2,info.floor+0.004);m.renderOrder=-1;scene.add(m);});
    // architectural plan lines (shows unscanned rooms too)
    if(PLAN&&ROOMS?.length){tl.load(A('dh_plan_lines.webp'),tex=>{tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=8;const w=PLAN.w*PLAN.res,h=PLAN.h*PLAN.res;
      const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tex,transparent:true,opacity:0.55,depthWrite:false}));
      m.position.set(PLAN.x0+w/2,PLAN.y1-h/2,info.floor-0.01);m.renderOrder=-2;scene.add(m);});}
  }else{ // legacy v1 file
    const buf=await fetch(A('dollhouse.bin')).then(r=>r.arrayBuffer());stats.bytes=buf.byteLength;const dv=new DataView(buf);const n=dv.getUint32(4,true);const f=new Float32Array(buf.slice(8,32));
    const u8=new Uint8Array(n*12);u8.set(new Uint8Array(buf,32,n*9));addChunk(u8,n,[f[0],f[1],f[2]],[f[3],f[4],f[5]]);uni.uSize.value=0.06;stats.firstChunkMs=Math.round(performance.now()-t0);
  }
  window.__dhRest=rest;
  const c=new THREE.Vector3();bb.getCenter(c);const sz=new THREE.Vector3();bb.getSize(sz);
  // sweep markers: larger floor rings, plus a still larger invisible hit disc (especially on touch)
  const marker={inner:coarse?0.28:0.20,radius:coarse?0.50:0.36,hitRadius:coarse?0.90:0.55};
  const hitOpts={screenRadius:56,touchScreenRadius:80,clickToWalkthrough:true};
  function makeRingG(){return new THREE.RingGeometry(marker.inner,marker.radius,28);}
  function makeHitG(){return new THREE.CircleGeometry(marker.hitRadius,24);}
  const ringG=makeRingG();const mmat=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.78,side:THREE.DoubleSide,depthWrite:false});
  const marks=new THREE.InstancedMesh(ringG,mmat,activeScans.length);const m4=new THREE.Matrix4();
  activeScans.forEach((s,i)=>{m4.makeTranslation(s.x,s.y,s.floor+0.03);marks.setMatrixAt(i,m4);marks.setColorAt(i,new THREE.Color(0xffffff));});
  marks.instanceColor.needsUpdate=true;marks.renderOrder=2;scene.add(marks);
  const hmat=new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide,colorWrite:false});
  const hits=new THREE.InstancedMesh(makeHitG(),hmat,activeScans.length);
  activeScans.forEach((s,i)=>{m4.makeTranslation(s.x,s.y,s.floor+0.04);hits.setMatrixAt(i,m4);});
  // These meshes only participate in raycasts. Avoid drawing two invisible
  // faces of every scan disc on each Esri frame.
  hits.instanceMatrix.needsUpdate=true;hits.visible=false;scene.add(hits);
  const curMark=new THREE.Mesh(new THREE.ConeGeometry(0.3,0.8,20),new THREE.MeshBasicMaterial({color:0xe53935}));curMark.rotation.x=-Math.PI/2;scene.add(curMark);
  const hoverDisc=new THREE.Mesh(new THREE.CircleGeometry(1,32),new THREE.MeshBasicMaterial({color:0xffb300,transparent:true,opacity:0.32,depthWrite:false,side:THREE.DoubleSide}));
  hoverDisc.visible=false;hoverDisc.renderOrder=3;scene.add(hoverDisc);
  const tagGroup=new THREE.Group();scene.add(tagGroup);
  // invisible extruded room volumes for click-anywhere hit testing (not the 4M-point cloud)
  const proxy=new THREE.Group();const pmat=new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false,side:THREE.DoubleSide});
  const wallH=Math.max(1.6,(uni.uCut.value||floorZ+2.25)-floorZ);
  for(const r of (ROOMS||[])){const poly=r.polygon;if(!poly||poly.length<3)continue;
    try{const sh=new THREE.Shape();sh.moveTo(poly[0][0],poly[0][1]);for(let i=1;i<poly.length;i++)sh.lineTo(poly[i][0],poly[i][1]);sh.closePath();
      const g=new THREE.ExtrudeGeometry(sh,{depth:wallH,bevelEnabled:false});const mesh=new THREE.Mesh(g,pmat);mesh.position.z=floorZ;mesh.userData.room=r.id;proxy.add(mesh);}catch(err){}}
  proxy.visible=false;scene.add(proxy);
  // labels: scanned rooms by size; unscanned only when close; greedy collision avoidance
  const lh=host.querySelector('#dhlabels');
  const buildingCluster = createPinCluster(lh, categoryIcon);
  window.navmeResetCluster = () => buildingCluster.reset();
  const tooltip=document.createElement('div');
  tooltip.className='map-place-tooltip';
  tooltip.hidden=true;
  tooltip.setAttribute('aria-hidden','true');
  tooltip.style.cssText='position:absolute;z-index:2;pointer-events:none;max-width:min(240px,calc(100% - 16px));width:max-content;box-sizing:border-box;padding:6px 10px;border-radius:8px;background:#202124;color:#fff;box-shadow:0 2px 8px #0004;font:600 13px/1.35 system-ui;';
  lh.appendChild(tooltip);
  let activeTooltip=null;
  const clusterButtons=[];
  function clusterButton(i){
    if(clusterButtons[i])return clusterButtons[i];
    const button=document.createElement('button');
    button.type='button';
    button.className='dhl map-place-cluster';
    button.style.cssText='box-sizing:border-box;pointer-events:auto;transform:translate(-50%, -50%);width:32px;height:32px;border:2px solid #f1f5f2;border-radius:10px;background:#23443b;color:#fff;text-shadow:none;box-shadow:0 1px 4px #13282055;font:650 13px system-ui;cursor:pointer;';
    lh.appendChild(button);
    clusterButtons.push(button);
    return button;
  }
  function positionTooltip(){
    const marker=activeTooltip;
    tooltip.hidden=!marker || marker.style.display==='none' || !marker.querySelector('span').hidden;
    if(tooltip.hidden)return;
    const margin=8;
    const x=parseFloat(marker.style.left),y=parseFloat(marker.style.top);
    if(!Number.isFinite(x) || !Number.isFinite(y)){tooltip.hidden=true;return;}
    const width=tooltip.offsetWidth,height=tooltip.offsetHeight;
    tooltip.style.left=Math.max(margin,Math.min(x-width/2,host.clientWidth-width-margin))+'px';
    const above=y-marker.offsetHeight/2-height-8;
    tooltip.style.top=(above>=margin ? above : y+marker.offsetHeight/2+8)+'px';
  }
  const labels=ROOMS.map(r=>{const el=document.createElement('div');el.className='dhl'+(r.scanned?'':' un');el.textContent=r.name;
    if(r.number){const s=document.createElement('span');s.className='no';s.textContent=r.number;el.appendChild(s);}el.style.display='none';lh.appendChild(el);
    return{el,r,pri:(r.scanned?1e6:0)+(r.sf||0),p:new THREE.Vector3(r.label[0],r.label[1],floorZ+0.2),w:0,h:0};}).sort((a,b)=>b.pri-a.pri);
  let labelsOn=true,visible=false,hovered=-1,current=-1,lastKey='',flying=false;
  // default camera: oblique view from the south fitted to the model
  function endpointFrame() {
    const points = labels.filter(label => label.endpoint).map(label => label.p);
    if (!points.length || !markerViewport) return false;
    const bounds = new THREE.Box3().setFromPoints(points);
    const z = points[0].z;
    for (const point of routeFramePoints) bounds.expandByPoint(new THREE.Vector3(point.x,point.y,z));
    // Keep the surrounding building and paths visible for a single destination.
    const margin = points.length === 1 ? 65 : satellite ? 57 : 9;
    const corners = [new THREE.Vector3(bounds.min.x-margin,bounds.min.y-margin,z),
      new THREE.Vector3(bounds.max.x+margin,bounds.max.y+margin,z)];
    if(satellite){
      corners.push(new THREE.Vector3(bounds.min.x-margin,bounds.max.y+margin,z),
        new THREE.Vector3(bounds.max.x+margin,bounds.min.y-margin,z));
      for(const corner of corners.slice())corners.push(corner.clone().add(new THREE.Vector3(0,0,26)));
      return frameCampusMap(cam,ctl,corners,markerViewport,host.clientWidth,host.clientHeight,z+13,true,
        {tilt:.84,heading:-.16,padding:host.clientWidth<600?9:24});
    }
    return frameMarkersInViewport(cam,ctl,corners.map(p => ({p})),markerViewport,host.clientWidth,host.clientHeight);
  }
  let routeFramePoints = [];
  function snapHome(){
    if (endpointFrame()) return;
    const poiLabels=labels.filter(label=>label.directoryPlace||satellite&&label.campusLandmark);
    if(satellite){
      const z=overview.bounds.min.z-.25;
      const campus=!poiLabels.length || poiLabels.some(l=>l.campusLandmark);
      if(campus){
        // Approximate the four main buildings while the aligned footprints load.
        const corners=overview.homeCorners || [
          [-10,-43],[-10,0],[130,55],[241,55],
          [128,-138],[198,-181],[255,-181],[255,-62]
        ];
        if(frameCampusHome(cam,ctl,corners,markerViewport,host.clientWidth,host.clientHeight,z))return;
      }else{
        // Fit every wing of the selected building, including entrances with no pins.
        const outline=buildingTags.length>1 && buildingTags[0].selectedBuilding && updateSatellite?.selectedCorners?.();
        if(outline && frameCampusHome(cam,ctl,outline,markerViewport,host.clientWidth,host.clientHeight,z))return;
        if(frameCampusMap(cam,ctl,poiLabels.map(l=>l.p),markerViewport,host.clientWidth,host.clientHeight,z))return;
      }
    }
    if(poiLabels.length){
      if(markerViewport && frameMarkersInViewport(cam,ctl,poiLabels,markerViewport,host.clientWidth,host.clientHeight))return;
      const area=new THREE.Box3();
      poiLabels.forEach(label=>area.expandByPoint(label.p));
      area.expandByScalar(10);
      frameCampusOverview(cam,ctl,area,[area]);
      return;
    }
    if(overview && allFloors){overview.home(cam,ctl);return;}
    const asp=Math.max(0.5,host.clientWidth/Math.max(1,host.clientHeight));const tilt=89.9*Math.PI/180;
    const local=allFloors?activeScans:activeScans.filter(s=>Math.abs(s.floor-floorZ)<0.75);
    const xs=local.map(s=>s.x),ys=local.map(s=>s.y);
    const minX=xs.length?Math.min(...xs):c.x-sz.x/2,maxX=xs.length?Math.max(...xs):c.x+sz.x/2;
    const minY=ys.length?Math.min(...ys):c.y-sz.y/2,maxY=ys.length?Math.max(...ys):c.y+sz.y/2;
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    const minZ=allFloors?Math.min(...activeScans.map(s=>s.floor)):floorZ;
    const maxZ=allFloors?Math.max(...activeScans.map(s=>s.z))+2:floorZ+4;
    const midZ=(minZ+maxZ)/2;
    const half=Math.max((maxX-minX)/asp,(maxY-minY)*1.25,(maxZ-minZ)*1.4,20)*0.5;
    const dist=half/Math.tan(cam.fov*Math.PI/360)*1.2;
    ctl.target.set(cx,cy,midZ);cam.position.set(cx,cy-Math.sin(tilt)*dist,midZ+Math.cos(tilt)*dist);ctl.update();}
  let homeMotion=null,viewportMotion=null;
  let followPose=null,followZoom=1,zoomStart=0;
  ctl.addEventListener('start',()=>{
    if(followPose)zoomStart=cam.position.distanceTo(ctl.target);
  });
  ctl.addEventListener('change',()=>{
    if(!zoomStart)return;
    const distance=cam.position.distanceTo(ctl.target);
    followZoom=Math.max(.4,Math.min(4,followZoom*distance/zoomStart));
    zoomStart=distance;
  });
  ctl.addEventListener('end',()=>{zoomStart=0;});
  function home(animate=false,duration=700){
    const start=cam.position.clone(),target=ctl.target.clone(),q=cam.quaternion.clone();
    homeMotion=null;snapHome();
    if(!animate||!visible||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    homeMotion={start,target,q,end:cam.position.clone(),endTarget:ctl.target.clone(),endQ:cam.quaternion.clone(),duration,at:performance.now()};
    cam.position.copy(start);ctl.target.copy(target);cam.quaternion.copy(q);
  }
  ctl.addEventListener('start',()=>{homeMotion=null;});
  const ray=new THREE.Raycaster();const v2=new THREE.Vector2();const proj=new THREE.Vector3();
  const fplane=new THREE.Plane(new THREE.Vector3(0,0,1),-floorZ);const hitP=new THREE.Vector3();
  function inPoly(x,y,poly){let n=0;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const yi=poly[i][1],yj=poly[j][1],xi=poly[i][0],xj=poly[j][0];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/((yj-yi)||1e-12)+xi))n++;}return n%2===1;}
  function nearestSweep(x,y){let best=-1,bd=Infinity;for(const scan of activeScans){if(!allFloors&&Math.abs(scan.floor-floorZ)>=0.75)continue;
    const d=(scan.x-x)*(scan.x-x)+(scan.y-y)*(scan.y-y);if(d<bd){bd=d;best=scan.id;}}return{id:best,dist:Math.sqrt(bd)};}
  let bminX=Infinity,bminY=Infinity,bmaxX=-Infinity,bmaxY=-Infinity;
  for(const r of (ROOMS||[])){for(const p of (r.polygon||[])){if(p[0]<bminX)bminX=p[0];if(p[0]>bmaxX)bmaxX=p[0];if(p[1]<bminY)bminY=p[1];if(p[1]>bmaxY)bmaxY=p[1];}}
  function onModel(x,y){for(const r of (ROOMS||[])){if(r.polygon&&r.polygon.length>=3&&inPoly(x,y,r.polygon))return true;}
    if(nearestSweep(x,y).dist<1.25)return true;
    return x>=bminX-1&&x<=bmaxX+1&&y>=bminY-1&&y<=bmaxY+1;}
  function nearestSweepScreen(e,radiusPx){const r=renderer.domElement.getBoundingClientRect();let best=-1,bd=radiusPx*radiusPx;cam.updateMatrixWorld();
    for(const scan of activeScans){if(!allFloors&&Math.abs(scan.floor-floorZ)>=0.75)continue;proj.set(scan.x,scan.y,scan.floor+0.03).project(cam);if(proj.z<0||proj.z>1)continue;
      const sx=(proj.x+1)/2*r.width+r.left,sy=(1-proj.y)/2*r.height+r.top;const d=(sx-e.clientX)*(sx-e.clientX)+(sy-e.clientY)*(sy-e.clientY);if(d<bd){bd=d;best=scan.id;}}
    return best>=0?{id:best,dist:Math.sqrt(bd)}:null;}
  function eventRect(e){const r=renderer.domElement.getBoundingClientRect();return{r,nx:(e.clientX-r.left)/Math.max(1,r.width),ny:(e.clientY-r.top)/Math.max(1,r.height)};}
  function pick(e,hover=false){const {r,nx,ny}=eventRect(e);v2.set(nx*2-1,-(ny*2-1));ray.setFromCamera(v2,cam);
    if(satellite&&overhead?.active)return null;
    if(satellite&&!overhead?.active){
      const building=updateSatellite?.pickBuilding?.(ray);
      if(hover)updateSatellite?.hoverBuilding?.(building||null);
      if(building)return{type:'building',building};
    }
    const screen={x:e.clientX,y:e.clientY,nx,ny};
    const mh=null;
    if(mh&&mh.instanceId!=null){const s=activeScans[mh.instanceId];return{type:'sweep',hitType:'marker',id:s.id,point:{x:s.x,y:s.y,z:s.floor},screen};}
    const th=ray.intersectObjects(tagGroup.children)[0];
    if(th)return{type:'tag',hitType:'tag',id:th.object.userData.id,point:{x:th.point.x,y:th.point.y,z:th.point.z},screen};
    if(hitOpts.clickToWalkthrough){
      if(overview?.group && !hover){
        const hit=ray.intersectObjects(overview.group.children,false).find(h=>{
          const p=h.point;
          if(p.z<uni.uMin.value || p.z>uni.uMax.value)return false;
          for(let i=0;i<uni.uTrimN.value;i++){
            const lo=uni.uTMin.value[i],hi=uni.uTMax.value[i];
            if(p.x>=lo.x&&p.x<=hi.x&&p.y>=lo.y&&p.y<=hi.y&&p.z>=lo.z&&p.z<=hi.z)return false;
          }
          return true;
        });
        if(hit){
          const p=hit.point;let id=-1,distance=Infinity;
          for(const s of activeScans){
            if(!allFloors && Math.abs(s.floor-floorZ)>=.75)continue;
            const d=(s.x-p.x)**2+(s.y-p.y)**2+(s.z-p.z)**2;
            if(d<distance){distance=d;id=s.id;}
          }
          if(id>=0)return{type:'sweep',hitType:'model',id,point:{x:p.x,y:p.y,z:p.z},screen};
        }
      }
      const ph=ray.intersectObject(proxy,true)[0];
      if(ph){const ns=nearestSweep(ph.point.x,ph.point.y);return{type:'sweep',hitType:'model',id:ns.id,point:{x:ph.point.x,y:ph.point.y,z:ph.point.z},screen,dist:ns.dist};}
      if(ray.ray.intersectPlane(fplane,hitP)&&onModel(hitP.x,hitP.y)){const ns=nearestSweep(hitP.x,hitP.y);return{type:'sweep',hitType:'floor',id:ns.id,point:{x:hitP.x,y:hitP.y,z:hitP.z},screen,dist:ns.dist};}
      const rad=coarse?hitOpts.touchScreenRadius:hitOpts.screenRadius;
      const ss=nearestSweepScreen(e,rad);
      if(ss){const s=S[ss.id];return{type:'sweep',hitType:'screen',id:ss.id,point:{x:s.x,y:s.y,z:s.floor},screen,pixelDist:ss.dist};}
    }
    return null;}
  function pickAt(nx,ny){const r=renderer.domElement.getBoundingClientRect();return pick({clientX:r.left+nx*r.width,clientY:r.top+ny*r.height});}
  function showHover(id){if(id!==hovered){if(hovered>=0&&hovered!==current)marks.setColorAt(hovered,new THREE.Color(0xffffff));if(id>=0&&id!==current)marks.setColorAt(instanceById.get(id),new THREE.Color(0xffb300));marks.instanceColor.needsUpdate=true;hovered=id;}
    if(id>=0){const s=S[id];hoverDisc.position.set(s.x,s.y,s.floor+0.045);hoverDisc.scale.setScalar(Math.max(marker.radius*1.65,0.5));hoverDisc.visible=true;}
    else hoverDisc.visible=false;}
  let down=null;
  // ---- manual trim tool: in trim mode a drag draws a floor rectangle; the box spans floor..ceiling cut
  let trimMode=false,trimDrag=null;const trimGroup=new THREE.Group();scene.add(trimGroup);
  function floorAt(e){const r=renderer.domElement.getBoundingClientRect();v2.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(v2,cam);
    return ray.ray.intersectPlane(fplane,hitP)?hitP.clone():null;}
  const dragBox=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0xff5252,transparent:true,opacity:0.18,depthWrite:false}));dragBox.visible=false;scene.add(dragBox);
  function boxFrom(a,b){const zmin=floorZ-0.15,zmax=uni.uCut.value+0.3;return{min:{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),z:zmin},max:{x:Math.max(a.x,b.x),y:Math.max(a.y,b.y),z:zmax}};}
  function showBox(m,bx){m.position.set((bx.min.x+bx.max.x)/2,(bx.min.y+bx.max.y)/2,(bx.min.z+bx.max.z)/2);m.scale.set(Math.max(.01,bx.max.x-bx.min.x),Math.max(.01,bx.max.y-bx.min.y),Math.max(.01,bx.max.z-bx.min.z));}
  renderer.domElement.addEventListener('pointerdown',e=>{if(trimMode&&e.button===0){const p=floorAt(e);if(p){trimDrag={a:p};ctl.enabled=false;e.preventDefault();return;}}},true);
  renderer.domElement.addEventListener('pointermove',e=>{if(!trimDrag)return;const p=floorAt(e);if(!p)return;trimDrag.b=p;showBox(dragBox,boxFrom(trimDrag.a,p));dragBox.visible=true;},true);
  window.addEventListener('pointerup',e=>{if(!trimDrag)return;const d=trimDrag;trimDrag=null;ctl.enabled=true;dragBox.visible=false;down=null;
    if(d.b&&Math.abs(d.b.x-d.a.x)>0.05&&Math.abs(d.b.y-d.a.y)>0.05&&onTrimDrawn)onTrimDrawn(boxFrom(d.a,d.b));},true);
  const TAP_PX=10,TAP_MS=350,TAP_MS_MOUSE=500;
  function evXY(e){const t=(e.changedTouches&&e.changedTouches[0])||(e.touches&&e.touches[0]);return t?{x:t.clientX,y:t.clientY}:{x:e.clientX,y:e.clientY};}
  let lastPick=0;
  const startTap=e=>{if(flying){down=null;return;}if(e.pointerType==='mouse'&&e.button!==0)return;if(e.touches&&e.touches.length>1){down=null;return;}const p=evXY(e);
    down={x:p.x,y:p.y,t:performance.now(),cx:cam.position.x,cy:cam.position.y,cz:cam.position.z};};
  const endTap=e=>{if(trimMode||flying){down=null;return;}
    const d=down;down=null;if(!d)return;
    const p=evXY(e);const ms=(e.pointerType==='mouse')?TAP_MS_MOUSE:TAP_MS;
    if(Math.hypot(p.x-d.x,p.y-d.y)>TAP_PX||performance.now()-d.t>ms){updateSatellite?.cancelBuildingTap?.();return;}
    if(Math.hypot(cam.position.x-d.cx,cam.position.y-d.cy,cam.position.z-d.cz)>0.12){updateSatellite?.cancelBuildingTap?.();return;}
    const hit=pick({clientX:d.x,clientY:d.y});
    if(hit?.type==='building'){updateSatellite?.selectBuilding?.(hit.building,p);return;}
    updateSatellite?.cancelBuildingTap?.();
    if(performance.now()-lastPick<120)return;lastPick=performance.now();
    if(!hit)return;
    if(hit.type==='sweep')onSweep(hit.id,hit);else onTag(hit.id);};
  renderer.domElement.addEventListener('pointerdown',startTap);
  renderer.domElement.addEventListener('pointermove',e=>{if(trimMode||trimDrag||flying)return;const p=pick(e,true);const id=p&&p.type==='sweep'?p.id:-1;
    renderer.domElement.style.cursor=p?'pointer':'grab';showHover(id);});
  renderer.domElement.addEventListener('pointerup',endTap);
  renderer.domElement.addEventListener('pointercancel',()=>{down=null;});
  renderer.domElement.addEventListener('pointerleave',()=>{updateSatellite?.hoverBuilding?.(null);if(!flying&&!trimMode)showHover(-1);renderer.domElement.style.cursor=trimMode?'crosshair':'grab';});
  renderer.domElement.addEventListener('touchstart',startTap,{passive:true});
  renderer.domElement.addEventListener('touchend',endTap,{passive:true});
  renderer.domElement.addEventListener('touchcancel',()=>{down=null;},{passive:true});
  renderer.domElement.addEventListener('gesturestart',()=>{down=null;});
  let renderWidth=0,renderHeight=0,renderDpr=0;
  function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    const dpr=renderer.getPixelRatio();
    if(w!==renderWidth||h!==renderHeight||dpr!==renderDpr){renderer.setSize(w,h);renderWidth=w;renderHeight=h;renderDpr=dpr;}
    cam.aspect=w/h;cam.updateProjectionMatrix();
    uni.uScale.value=h*renderer.getPixelRatio()/(2*Math.tan(cam.fov*Math.PI/360));lastKey='';}
  let ctxLost=false;
  renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();ctxLost=true;visible=false;const el=host.querySelector('#loading');if(el){el.style.display='flex';el.textContent='Restoring dollhouse…';}});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{ctxLost=false;try{mat.needsUpdate=true;ptsGroup.children.forEach(p=>{if(p.material)p.material.needsUpdate=true;});}catch(err){}
    const el=host.querySelector('#loading');if(el)el.style.display='none';resize();if(host.offsetParent!==null){visible=true;lastKey='';frame();}});
  window.addEventListener('resize',()=>{
    resize();

  });resize();home();
  const tmp=new THREE.Vector3();
  const overlaps = (a,b) => a[0]<b[2] && a[2]>b[0] && a[1]<b[3] && a[3]>b[1];
  const labelBounds = (x,y,w,h) => [x-w/2,y-h/2,x+w/2,y+h/2];
  // Try the nearest clear space first. Only campus buildings can move this far.
  const landmarkOffsets=[];
  for(let dx=-72;dx<=72;dx+=12)for(let dy=-72;dy<=72;dy+=12){
    if(Math.hypot(dx,dy)<=76)landmarkOffsets.push([dx,dy]);
  }
  landmarkOffsets.sort(([x,y],[u,v])=>x*x+y*y-u*u-v*v);
  function layoutLabels(){
    const w=host.clientWidth,h=host.clientHeight;
    const placed=[], projected=[], pins=[];
    for(const button of clusterButtons)button.style.display='none';
    const map=satellite && markerViewport;
    if(map && credit){
      const {left,top,right,bottom}=credit.getBoundingClientRect();
      placed.push([left-2,top-2,right+2,bottom+2]);
    }
    const left=map ? map.left : 0, top=map ? map.top : 0;
    const right=map ? left+map.width : w, bottom=map ? top+map.height : h;
    if(map && map.mobile)placed.push([right-48,bottom-48,right,bottom]);
    const pinSize=labels.some(l=>l.number) ? 28 : 24;
    const slots=[];
    if(labels.some(label=>label.directoryPlace || label.campusLandmark)){
      for(let y=top+pinSize/2;y<=bottom-pinSize/2;y+=pinSize){
        for(let x=left+pinSize/2;x<=right-pinSize/2;x+=pinSize){
          slots.push({x,y});
        }
      }
    }
    const camD=cam.position.distanceTo(ctl.target);
    const dark=document.documentElement.dataset.theme==='dark'||document.body.classList.contains('dark');
    const endpoints = labels.some(label => label.endpoint);
    for(const label of labels){
      const el=label.el;
      if (label.endpoint) {
        tmp.copy(label.p);
        tmp.project(cam);
        const x = (tmp.x + 1) * w / 2, y = (1 - tmp.y) * h / 2;
        el.hidden = walkthrough || tmp.z < -1 || tmp.z > 1 || x < 0 || y < 0 || x > w || y > h;
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        // Give nearby endpoints opposite sides of the route for their names.
        const other = labels.find(item=>item.endpoint && item!==label);
        const otherX = other ? (other.p.clone().project(cam).x + 1) * w / 2 : null;
        const placeLeft = other && Math.abs(otherX-x) < 180
          ? x < otherX || (x === otherX && label.endpoint === 'from')
          : x > (left+right)/2;
        el.classList.toggle('name-left', placeLeft && x-left > 175 || right-x < 175);
        const inset=Math.min(w*.19,72)+10;
        el.style.setProperty('--label-offset',Math.max(inset-x,Math.min(0,w-inset-x))+'px');
        continue;
      }
      if (endpoints) { el.style.display='none'; continue; }
      if(!labelsOn || overhead?.active ||
          (!label.r.scanned && cam.position.distanceTo(label.p)>Math.max(22,camD*0.45))){
        el.style.display='none';
        continue;
      }
      const roof=label.campusLandmark && updateSatellite?.roofCenter?.(label.id);
      tmp.copy(roof||label.p).project(cam);
      if(!(tmp.z<1&&tmp.x>-1.05&&tmp.x<1.05&&tmp.y>-1.05&&tmp.y<1.05)){
        el.style.display='none';
        continue;
      }
      const x=(tmp.x+1)/2*w,y=(1-tmp.y)/2*h;
      if(map && label.campusLandmark && (x<left || x>right || y<top || y>bottom)){
        el.style.display='none';
        continue;
      }
      if(!label.w){
        if(label.name) label.name.hidden=false;
        el.style.display=label.category?'flex':'block';
        label.w=el.offsetWidth+6;
        label.h=el.offsetHeight+4;
      }
      const item={label,x,y};
      projected.push(item);
    }

    const compactMap=w<640 || right-left<460 || bottom-top<220;
    const buildingPoints = projected.filter(item => item.label.number && item.label.directoryPlace);
    if (buildingCluster.layout(buildingPoints, {left,top,right,bottom})) {
      for (const item of buildingPoints) {
        item.clustered = true;
        item.label.el.style.display = 'none';
      }
    }
    const groups=groupMapPoints(projected.filter(item=>item.label.directoryPlace && !item.clustered),
      compactMap ? 58 : 43, compactMap ? 5 : Infinity);
    let clusterIndex=0;
    for(const group of groups){
      if(group.length<2)continue;
      for(const item of group){
        item.clustered=true;
        item.label.el.style.display='none';
      }
      const avg=(axis)=>group.reduce((sum,item)=>sum+item[axis],0)/group.length;
      const clamp=(value,min,max)=>max<min ? (min+max)/2 : Math.max(min,Math.min(value,max));
      const x=clamp(avg('x'),left+17,right-17),y=clamp(avg('y'),top+17,bottom-17);
      const box=labelBounds(x,y,36,36);
      // Keep cluster targets apart when several groups converge at the map edge.
      let center={x,y};
      if(placed.some(other=>overlaps(box,other))){
        let distance=Infinity;
        for(const point of slots){
          const candidate=labelBounds(point.x,point.y,36,36);
          if(candidate[0]<left || candidate[1]<top || candidate[2]>right || candidate[3]>bottom ||
            placed.some(other=>overlaps(candidate,other)))continue;
          const squared=(point.x-x)**2+(point.y-y)**2;
          if(squared<distance){center=point;distance=squared;}
        }
      }
      placed.push(labelBounds(center.x,center.y,36,36));
      const button=clusterButton(clusterIndex++);
      button.numbers=group.map(item=>String(item.label.number));
      button.classList.toggle('pin-focus',group.some(item=>item.label.el.classList.contains('pin-focus')));
      button.textContent=String(group.length);
      button.setAttribute('aria-label','Show '+group.length+' nearby places');
      button.title=group.length+' nearby places';
      button.style.display='grid';
      button.style.placeItems='center';
      button.style.left=center.x+'px';
      button.style.top=center.y+'px';
      button.onclick=event=>{
        event.stopPropagation();
        const ids=group.map(item=>item.label.id.slice('category:overviewpoi:'.length));
        window.parent.dispatchEvent(new CustomEvent('navme-overview-cluster',{detail:ids}));
      };
    }

    // Reserve room for the named landmark before assigning compact markers.
    const clamp=(value,min,max)=>max<min ? (min+max)/2 : Math.max(min,Math.min(value,max));
    const named=projected.find(({label})=>label.preferName && label.w<=right-left && label.h<=bottom-top);
    if(named){
      const {label,x,y}=named;
      const cx=clamp(x,left+label.w/2,right-label.w/2);
      const cy=clamp(y,top+label.h/2,bottom-label.h/2);
      named.bounds=labelBounds(cx,cy,label.w,label.h);
      placed.push(named.bounds);
    }
    // Edge labels have fewer valid positions. Place them before the flexible
    // center labels, without changing directory numbering or hit targets.
    if(projected.every(item=>item.label.campusLandmark)){
      const clearance=({x,label})=>Math.min(x-left,right-x)-label.w/2;
      projected.sort((a,b)=>clearance(a)-clearance(b));
    }
    for(const item of projected){
      const {label,x,y}=item;
      if(item.clustered || item.bounds || !(label.directoryPlace || label.campusLandmark)) continue;
      let nearest=-1, distance=Infinity;
      for(let i=0;i<slots.length;i++){
        const slot=slots[i];
        if(placed.some(box=>overlaps(labelBounds(slot.x,slot.y,pinSize,pinSize),box))) continue;
        const squared=(slot.x-x)**2+(slot.y-y)**2;
        if(squared<distance){nearest=i;distance=squared;}
      }
      if(nearest<0){label.el.style.display='none';item.clustered=true;continue;}
      const slot=slots.splice(nearest,1)[0];
      item.pin=labelBounds(slot.x,slot.y,pinSize,pinSize);
      pins.push(item.pin);
    }
    for(const item of projected){
      if(item.clustered)continue;
      const {label,x,y,pin}=item, el=label.el;
      // Nearby campus landmarks can share a footprint, so try placing their names beside it.
      const offsets=label.campusLandmark ? landmarkOffsets : pin ? [[0,0],[0,-24],[0,24],[-38,0],[38,0]] : [[0,0]];
      let bounds=item.bounds;
      for(const [dx,dy] of offsets){
        if(bounds)break;
        const cx=label.campusLandmark ? clamp(x+dx,left+label.w/2,right-label.w/2) : x+dx;
        const cy=label.campusLandmark ? clamp(y+dy,top+label.h/2,bottom-label.h/2) : y+dy;
        const box=labelBounds(cx,cy,label.w,label.h);
        if(pin && (box[0]<left || box[1]<top || box[2]>right || box[3]>bottom))continue;
        if(!placed.some(other=>overlaps(box,other)) &&
           !pins.some(other=>other!==pin && overlaps(box,other)))bounds=box;
      }
      const full=Boolean(bounds);
      if(full && pin)pins.splice(pins.indexOf(pin),1);
      if(!full && !pin){
        el.style.display='none';
        continue;
      }
      if(label.category){
        el.style.color=dark?'#effff5':'#003c28';
        el.style.background=dark?'linear-gradient(145deg,#22503d,#102a21)':'linear-gradient(145deg,#fff,#f0f8f3)';
        el.style.border=dark?'1px solid #59826b':'1px solid #ccdfd5';
        el.style.textShadow='none';
        el.style.transform='translate(-50%, -50%)';
        label.name.hidden=!full;
        el.style.padding=full?'6px 8px':label.number?'5px':'2px';
        el.style.borderRadius=full?'18px':'50%';
      }
      if(full && !item.bounds)placed.push(bounds);
      el.style.display=label.category?'flex':'block';
      const box=bounds || pin;
      el.style.left=(box[0]+box[2])/2+'px';
      el.style.top=(box[1]+box[3])/2+'px';
    }
    positionTooltip();
  }
  let frameId=0,lastSatellitePaint=0;
  function frame(){if(!visible)return;frameId=requestAnimationFrame(frame);
    if(!flying){
      if(viewportMotion){
        const a=viewportMotion,t=Math.min(1,(performance.now()-a.at)/a.duration),u=t*t*(3-2*t);
        const rect={};for(const k of ['left','top','width','height'])rect[k]=a.start[k]+(a.end[k]-a.start[k])*u;
        applyViewport(rect);
        if(t===1)viewportMotion=null;
      }
      if(homeMotion){const a=homeMotion,t=Math.min(1,(performance.now()-a.at)/(a.duration||700)),u=t*t*(3-2*t);
        cam.position.lerpVectors(a.start,a.end,u);ctl.target.lerpVectors(a.target,a.endTarget,u);cam.quaternion.slerpQuaternions(a.q,a.endQ,u);
        if(t===1){homeMotion=null;ctl.update();}
      }else ctl.update();
    }marks.visible=false;curMark.visible=false;hoverDisc.visible=false;
    if(!flying&&followPose&&overhead?.active){
      const inside=indoor.follow(followPose);
      if(!inside)overhead.follow(followPose);
      const full=!host.classList.contains('preview-inset');
      const viewport=full?{width:host.clientWidth,height:host.clientHeight,rect:markerViewport}:null;
      followCamera(cam,ctl,followPose,overview.bounds.min.z-.25+(inside?1.9:0),viewport,followZoom);
    }
    if(!flying&&indoor?.frame(markerViewport))lastKey='';
    if(!host.dataset.indoor)overhead?.frame(markerViewport);
    const tilesChanged=updateSatellite?.();
    const key=cam.position.toArray().map(v=>v.toFixed(2)).join()+labelsOn+
      (followPose?cam.quaternion.toArray().map(v=>v.toFixed(5)).join():'');
    const changed=key!==lastKey;
    const now=performance.now();
    if(!satellite || changed || tilesChanged || flying || (!host.dataset.indoor && now-lastSatellitePaint>=1000)){
      renderer.render(scene,cam);lastSatellitePaint=now;
      const boot=window.parent.NavmeExperienceBoot;
      if(boot?.wantsMapFrame && !homeMotion && !viewportMotion && (!satellite || updateSatellite?.ready)){
        boot.setMapFrame();
      }
      if(finishFirstFrame && (!satellite || updateSatellite?.hasImagery || updateSatellite?.ready)){
        finishFirstFrame(true);finishFirstFrame=null;
      }
    }
    if(changed){lastKey=key;layoutLabels();}}
  function easeInOut(t){return t<0.5?2*t*t:1-Math.pow(-2*t+2,2)/2;}
  function viewRotation(){const d=ctl.target.clone().sub(cam.position);const L=Math.hypot(d.x,d.y,d.z)||1;
    return{x:Math.asin(Math.max(-1,Math.min(1,d.z/L)))*180/Math.PI,y:Math.atan2(-d.y,d.x)*180/Math.PI};}
  let restoreEntry=null;
  function finishEntry(){
    if(restoreEntry){restoreEntry();restoreEntry=null;}
  }
  async function flyToSweep(id,opts={}){
    id=+id;if(!Number.isInteger(id)||!S[id])throw new Error('unknown sweep '+id);
    homeMotion=null;viewportMotion=null;finishEntry();
    const scan=S[id],eye=new THREE.Vector3(scan.x,scan.y,scan.z);
    const start=cam.position.clone(),startTarget=ctl.target.clone();
    const startQ=cam.quaternion.clone(),startFov=cam.fov;
    const horizontal=eye.clone().sub(start);horizontal.z=0;
    if(horizontal.lengthSq()<1e-6){cam.getWorldDirection(horizontal);horizontal.z=0;}
    if(horizontal.lengthSq()<1e-6)horizontal.set(0,1,0);
    horizontal.normalize();
    if(Number.isFinite(opts.worldRotation?.y)){
      const yaw=opts.worldRotation.y*Math.PI/180,pitch=(opts.worldRotation.x||0)*Math.PI/180;
      horizontal.set(Math.cos(yaw)*Math.cos(pitch),-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch));
    }
    const endTarget=eye.clone().add(horizontal);
    const endQ=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye,endTarget,cam.up));
    const endFov=Number.isFinite(opts.hfov)?2*Math.atan(Math.tan(opts.hfov*Math.PI/360)/cam.aspect)*180/Math.PI:startFov;
    const ms=Math.max(0,Math.min(2000,opts.ms??800));
    const enabled=ctl.enabled;
    restoreEntry=()=>{
      cam.position.copy(start);cam.quaternion.copy(startQ);ctl.target.copy(startTarget);
      cam.fov=startFov;cam.updateProjectionMatrix();ctl.enabled=enabled;flying=false;
    };
    hoverDisc.visible=false;flying=true;ctl.enabled=false;
    const started=performance.now();
    await new Promise(resolve=>{
      function step(now){
        const t=ms?Math.min(1,(now-started)/ms):1;
        const progress=t*Math.max(.1,Math.min(1,opts.stopProgress??1));
        const u=progress*progress*progress*(progress*(6*progress-15)+10);
        cam.position.lerpVectors(start,eye,u);
        cam.quaternion.slerpQuaternions(startQ,endQ,u);
        cam.fov=startFov+(endFov-startFov)*u;cam.updateProjectionMatrix();
        if(t<1)requestAnimationFrame(step);
        else{ctl.target.copy(cam.position).add(new THREE.Vector3(0,0,-1).applyQuaternion(cam.quaternion));renderer.render(scene,cam);resolve();}
      }
      step(started);
    });
    if(!opts.handoff){restoreEntry=null;ctl.enabled=enabled;flying=false;ctl.update();}
    return id;
  }
  // Eye-level route flight uses the same world cloud as the overview, without orbit controls.
  async function flyRoute(ids,pose,T,stat){
    if(ids.length<2||ids.some(id=>!S[id]))throw new Error('Invalid cloud route');
    // Start with loaded coverage; slow detail downloads must not stall navigation.
    await Promise.race([rest,new Promise(resolve=>setTimeout(resolve,5000))]);
    if(ctxLost||!stats.points)throw new Error('Dollhouse cloud unavailable');
    const saved={pos:cam.position.clone(),q:cam.quaternion.clone(),target:ctl.target.clone(),
      fov:cam.fov,near:cam.near,min:uni.uMin.value,max:uni.uMax.value,enabled:ctl.enabled,flying};
    // Keep only the nearby world cloud on the GPU during an eye-level flight.
    const routeCloud=new THREE.Group(),bounds=new THREE.Box3();
    ids.forEach(id=>bounds.expandByPoint(new THREE.Vector3(S[id].x,S[id].y,S[id].z)));
    bounds.expandByScalar(18);let routePoints=0;
    for(const chunk of ptsGroup.children){const attrs=chunk.geometry.attributes,pos=attrs.position.array,indices=[];
      for(let i=0;i<attrs.position.count;i++){const j=i*3;
        if(pos[j]>=bounds.min.x&&pos[j]<=bounds.max.x&&pos[j+1]>=bounds.min.y&&pos[j+1]<=bounds.max.y&&pos[j+2]>=bounds.min.z&&pos[j+2]<=bounds.max.z)indices.push(i);}
      if(!indices.length)continue;const g=new THREE.BufferGeometry();
      for(const name of ['position','color','nrm']){const attr=attrs[name],values=new attr.array.constructor(indices.length*3);
        indices.forEach((index,i)=>values.set(attr.array.subarray(index*3,index*3+3),i*3));
        g.setAttribute(name,new THREE.BufferAttribute(values,3,attr.normalized));}
      routeCloud.add(new THREE.Points(g,mat));routePoints+=indices.length;
    }
    if(!routePoints)throw new Error('No cloud coverage near route');
    const objects=scene.children.map(obj=>[obj,obj.visible]);
    objects.forEach(([obj])=>{obj.visible=false;});scene.add(routeCloud);
    flying=true;ctl.enabled=false;uni.uMin.value=-1e6;uni.uMax.value=1e6;
    const lengths=[0];for(let i=1;i<ids.length;i++){
      const a=S[ids[i-1]],b=S[ids[i]];lengths.push(lengths[i-1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));}
    const total=lengths.at(-1),duration=Math.max(T,Math.min(20000,total/2*1000));
    const yaw=pose.yaw*Math.PI/180,pitch=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(pitch)*Math.cos(yaw),-Math.cos(pitch)*Math.sin(yaw),Math.sin(pitch));
    host.classList.add('route-flight');resize();
    cam.fov=2*Math.atan(Math.tan(pose.hfov*Math.PI/360)/cam.aspect)*180/Math.PI;
    cam.near=0.03;resize();
    // Some exports store scan anchors at floor level, rather than optical camera height.
    const eyeZ=s=>!s.hasCapturePose&&Number.isFinite(s.floor)&&s.z-s.floor<0.75?s.floor+1.6:s.z;
    const target=new THREE.Vector3();
    const draw=distance=>{let k=0;while(k<ids.length-2&&distance>=lengths[k+1])k++;
      const u=Math.min(1,(distance-lengths[k])/(lengths[k+1]-lengths[k]||1));
      const a=S[ids[k]],b=S[ids[k+1]];
      cam.position.set(a.x+(b.x-a.x)*u,a.y+(b.y-a.y)*u,eyeZ(a)+(eyeZ(b)-eyeZ(a))*u);
      cam.lookAt(target.copy(cam.position).add(direction));renderer.render(scene,cam);};
    let released=false;
    const release=()=>{if(released)return;released=true;host.classList.remove('route-flight');
      scene.remove(routeCloud);routeCloud.children.forEach(obj=>obj.geometry.dispose());
      objects.forEach(([obj,on])=>{obj.visible=on;});cam.position.copy(saved.pos);cam.quaternion.copy(saved.q);
      ctl.target.copy(saved.target);cam.fov=saved.fov;cam.near=saved.near;
      uni.uMin.value=saved.min;uni.uMax.value=saved.max;ctl.enabled=saved.enabled;flying=saved.flying;resize();};
    try{draw(0);stat.renderer='three-point-cloud';stat.path=ids.slice();stat.cloudPoints=routePoints;stat.availableCloudPoints=stats.points;
      stat.travelYaw=pose.yaw;stat.travelPitch=pose.pitch;
      await new Promise((resolve,reject)=>{const start=performance.now();let frames=0;
        const tick=()=>{try{if(ctxLost)throw new Error('Cloud context lost');
          const t=Math.min(1,(performance.now()-start)/duration);draw(total*easeInOut(t));frames++;
          if(t<1)requestAnimationFrame(tick);else{stat.frames=frames;stat.flightMs=duration;resolve();}
        }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return release; // Keep the final cloud frame until the destination panorama is ready.
    }catch(error){release();throw error;}
  }
  function layoutMarks(){activeScans.forEach((s,i)=>{if(!allFloors&&Math.abs(s.floor-floorZ)>=0.75){m4.makeScale(0,0,0);marks.setMatrixAt(i,m4);hits.setMatrixAt(i,m4);return;}
    m4.makeTranslation(s.x,s.y,s.floor+0.03);marks.setMatrixAt(i,m4);m4.makeTranslation(s.x,s.y,s.floor+0.04);hits.setMatrixAt(i,m4);});
    marks.instanceMatrix.needsUpdate=true;hits.instanceMatrix.needsUpdate=true;}
  const picker=document.createElement('label');picker.className='dhfloor-picker';picker.textContent='Dollhouse floor ';
  const floorSelect=document.createElement('select');floorSelect.setAttribute('aria-label','Dollhouse floor');
  floorSelect.add(new Option('All levels','all'));
  floorLevels.forEach((z,i)=>floorSelect.add(new Option(`Level ${i+1}`,String(i))));
  picker.appendChild(floorSelect);host.appendChild(picker);
  function setFloor(z,recenter=true){allFloors=z==null;floorZ=allFloors?floorLevels[0]:z;
    uni.uFloor.value=floorZ;uni.uMin.value=allFloors?-1e5:floorZ-0.3;
    uni.uMax.value=allFloors?1e5:upperFor(floorZ);
    uni.uCut.value=allFloors?1e5:upperFor(floorZ);
    fplane.constant=-floorZ;floorSelect.value=allFloors?'all':String(floorLevels.indexOf(floorZ));layoutMarks();curMark.visible=current>=0&&(allFloors||Math.abs(S[current].floor-floorZ)<0.75);
    if(recenter)home();lastKey='';}
  floorSelect.addEventListener('change',()=>setFloor(floorSelect.value==='all'?null:floorLevels[+floorSelect.value]));
  setFloor(null,false);
  function setMarkerSize(o={}){if(o.radius!=null)marker.radius=+o.radius;if(o.inner!=null)marker.inner=+o.inner;else if(o.radius!=null)marker.inner=marker.radius*(0.20/0.36);
    if(o.hitRadius!=null)marker.hitRadius=+o.hitRadius;else if(o.radius!=null)marker.hitRadius=Math.max(marker.radius*1.5,marker.hitRadius);
    marks.geometry.dispose();marks.geometry=makeRingG();hits.geometry.dispose();hits.geometry=makeHitG();layoutMarks();return getMarkerSize();}
  function getMarkerSize(){return{inner:marker.inner,radius:marker.radius,hitRadius:marker.hitRadius};}
  function setHitOptions(o={}){if(o.screenRadius!=null)hitOpts.screenRadius=+o.screenRadius;if(o.touchScreenRadius!=null)hitOpts.touchScreenRadius=+o.touchScreenRadius;
    if(o.clickToWalkthrough!=null)hitOpts.clickToWalkthrough=!!o.clickToWalkthrough;return getHitOptions();}
  function getHitOptions(){return{screenRadius:hitOpts.screenRadius,touchScreenRadius:hitOpts.touchScreenRadius,clickToWalkthrough:!!hitOpts.clickToWalkthrough};}
  let firstShow=true;
  window.__dh={cam,ctl,marks,hits,S,home,stats,pick,pickAt,flyToSweep,viewRotation,setMarkerSize,getMarkerSize,setHitOptions,getHitOptions,renderer};
  function applyViewport(rect){
    Object.assign(host.style,{left:rect.left+'px',top:rect.top+'px',right:'auto',bottom:'auto',width:rect.width+'px',height:rect.height+'px'});
    resize();
  }
  let viewportBounds='';
  let baseRoute,baseSteps,livePath,walkthrough=false;
  function displayRoute(route,steps){
    routeFramePoints=route?.navPath?.length ? route.navPath : (route?.smoothed || []);
    updateSatellite?.setRoute?.(routeFramePoints);
    overhead.set(route,steps);
    indoor?.setRoute(route,routeFramePoints);
    host.toggleAttribute('data-route',overhead.active);
    lastKey='';
  }
  return{
    setOverheadRoute(route,steps){
      if(!overhead)return;
      homeMotion=null;
      baseRoute=route;baseSteps=steps;livePath=null;walkthrough=false;
      displayRoute(route,steps);
      if (overhead.active) endpointFrame();
      lastKey='';
    },
    setMapProgress(progress){
      if(!overhead)return;
      const scans=progress?.scanPath?.length>1?progress.scanPath:null;
      const walking=!!progress?.walkthrough;
      if(scans!==livePath || walkthrough!==walking){
        livePath=scans;
        walkthrough=walking;
        if(scans)displayRoute({navPath:scans,scanPath:scans,walkthrough},[]);
        else if(walking && baseRoute)displayRoute({...baseRoute,walkthrough},baseSteps);
        else displayRoute(baseRoute,baseSteps);
      }
      overhead?.setProgress(progress);
      indoor?.progress(progress);
    },
    indoor,
    inset(rect){
      const mini=!!rect;
      host.classList.toggle('preview-inset',mini);
      if(mini){
        applyViewport(rect);
        markerViewport={left:0,top:0,width:host.clientWidth,height:host.clientHeight};
        creditPosition(markerViewport);
      }else{
        Object.assign(host.style,{inset:'0',width:'100%',height:'100%'});
        resize();markerViewport=null;
      }
      viewportBounds='';lastKey='';homeMotion=null;
    },
    followMap(point){
      followPose=point;
      if(point)homeMotion=null;
      else{
        followZoom=1;zoomStart=0;
        overhead?.follow(null);
        indoor?.progress(null);
      }
    },
    overhead,
    fitViewport(rect){
      if(satellite){
        const key=[rect.left,rect.top,rect.width,rect.height,host.clientWidth,host.clientHeight].map(Math.round).join(',');
        if(viewportBounds===key)return;
        resize();
        viewportBounds=key;markerViewport=rect;lastKey='';
        creditPosition(rect);
        if(visible&&!flying&&!followPose) {
          if (labels.some(label=>label.endpoint)) home(); else home(true,220);
        }
        return;
      }
      const key=[rect.left,rect.top,rect.width,rect.height].map(Math.round).join(',');
      if(key===viewportBounds || flying)return;
      const start={left:host.offsetLeft,top:host.offsetTop,width:host.clientWidth,height:host.clientHeight};
      const animate=!!viewportBounds && visible && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      viewportBounds=key;viewportMotion=null;
      applyViewport(rect);
      home(animate,320);
      if(animate){
        viewportMotion={start,end:{...rect},at:performance.now(),duration:320};
        applyViewport(start);
      }
      lastKey='';
    },
    show(){if(visible)return;visible=true;resize();if(firstShow && overview)home();firstShow=false;lastKey='';frame();},
    hide(){visible=false;indoor?.suspend();updateSatellite?.hide?.();cancelAnimationFrame(frameId);},
    setCurrent(id){if(current>=0)marks.setColorAt(instanceById.get(current),new THREE.Color(0xffffff));current=id;if(id>=0){marks.setColorAt(instanceById.get(id),new THREE.Color(0xe53935));const s=S[id];curMark.position.set(s.x,s.y,s.floor+0.6);
      const nearest=floorLevels.reduce((best,z)=>Math.abs(z-s.floor)<Math.abs(best-s.floor)?z:best,floorLevels[0]);
      if(!allFloors&&nearest!==floorZ)setFloor(nearest);}curMark.visible=id>=0&&(allFloors||Math.abs(S[id].floor-floorZ)<0.75);marks.instanceColor.needsUpdate=true;},
    setTags(tags){
      lastKey='';
      buildingCluster.set(tags);
      buildingTags=tags;
      updateSatellite?.setTags?.(tags);
      activeTooltip=null;
      tooltip.hidden=true;
      for(let i=labels.length-1;i>=0;i--)if(labels[i].category){labels[i].el.remove();labels.splice(i,1);}
      for(const t of tags.filter(t=>String(t.id).startsWith('category:'))){
        const a=t.anchorPosition;
        if (t.endpoint) {
          const el=document.createElement('div');
          el.className='endpoint-pin '+t.endpoint;
          const name=document.createElement('span');
          name.textContent=t.label;
          el.append(name);
          lh.append(el);
          labels.push({el, category:true, directoryPlace:true, endpoint:t.endpoint,
            p:new THREE.Vector3(a.x,a.y,overview.bounds.min.z-.25)});
          continue;
        }
        const el=document.createElement('button');el.className='dhl';el.type='button';el.setAttribute('aria-label',t.label);
        const icon=t.number?document.createElement('span'):categoryIcon(t.icon);
        if(t.number){
          el.dataset.number=t.number;el.dataset.poi=t.id.slice('category:overviewpoi:'.length);
          icon.className='map-place-number';icon.textContent=t.number;
          el.setAttribute('aria-label',t.number+' '+t.label);
          const highlight=detail=>window.parent.dispatchEvent(new CustomEvent('navme-pin-highlight',{detail}));
          el.addEventListener('pointerenter',()=>highlight(t.number));
          el.addEventListener('pointerleave',()=>highlight(null));
        }
        icon.style.color='currentColor';el.appendChild(icon);
        const name=document.createElement('span');name.textContent=t.label;el.appendChild(name);
        el.classList.add('building-map-label');
        if(t.directoryPlace || t.campusLandmark){
          const show=()=>{
            activeTooltip=el;
            tooltip.textContent=t.label;
            positionTooltip();
          };
          const hide=()=>{
            if(activeTooltip!==el)return;
            activeTooltip=null;
            tooltip.hidden=true;
          };
          el.addEventListener('pointerenter',show);
          el.addEventListener('pointerleave',()=>{if(!el.matches(':focus-visible'))hide();});
          el.addEventListener('focus',show);
          el.addEventListener('blur',()=>{if(!el.matches(':hover'))hide();});
          el.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
        }else{
          el.title=t.name || t.label;
        }
        el.style.cssText='display:flex;align-items:center;gap:5px;pointer-events:auto;border-radius:10px;box-shadow:0 1px 4px #13282040;padding:6px 8px;font:550 12px system-ui;white-space:nowrap;cursor:pointer;';
        icon.style.cssText+=';width:16px;height:16px;flex:0 0 16px';
        el.style.width='max-content';
        name.style.cssText='max-width:155px;white-space:normal;overflow-wrap:break-word';
        if(t.campusLandmark){
          el.classList.add('campus-link');
          el.title='View places in '+t.label;
          el.style.touchAction='manipulation';
        }
        el.onclick=e=>{e.stopPropagation();activeTooltip=null;tooltip.hidden=true;if(updateSatellite?.tapBuildingTag?.(t.id,e))return;updateSatellite?.selectBuildingTag?.(t.id);onTag(t.id);};el.style.display='none';lh.appendChild(el);
        labels.unshift({el,r:{scanned:true},category:true,id:t.id,number:t.number,endpointChoice:t.endpointChoice,name,directoryPlace:!!t.directoryPlace,campusLandmark:!!t.campusLandmark,preferName:!!t.preferName,p:new THREE.Vector3(a.x,a.y,a.z),w:0,h:0});
      }
      if(visible&&!flying&&!host.dataset.indoor) {
        home(!labels.some(label=>label.endpoint));
      }
      lastKey='';for(const m of tagGroup.children){m.geometry.dispose();m.material.dispose();}tagGroup.clear();for(const t of tags){if(t.directoryPlace || t.campusLandmark)continue;const a=t.anchorPosition;const m=new THREE.Mesh(new THREE.SphereGeometry(0.18,16,12),new THREE.MeshBasicMaterial({color:t.color||'#1e88e5'}));
      m.position.set(a.x,a.y,a.z);m.userData.id=t.id;tagGroup.add(m);}},
    setLabelsVisible(v){labelsOn=!!v;lastKey='';},
    setTrims(list,showBoxes){const L=(list||[]).filter(t=>t.enabled!==false).slice(0,32);uni.uTrimN.value=L.length;
      L.forEach((t,i)=>{uni.uTMin.value[i].set(t.min.x,t.min.y,t.min.z);uni.uTMax.value[i].set(t.max.x,t.max.y,t.max.z);});
      trimGroup.clear();if(showBoxes)for(const t of L){const m=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0xffb300,transparent:true,opacity:0.12,depthWrite:false}));
        showBox(m,t);trimGroup.add(m);const e=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),new THREE.LineBasicMaterial({color:0xffb300}));showBox(e,t);trimGroup.add(e);}},
    setTrimMode(on){trimMode=!!on;renderer.domElement.style.cursor=on?'crosshair':'grab';},
    flyRoute,finishEntry,home,camera:cam,controls:ctl,renderer,pick,pickAt,flyToSweep,viewRotation,setMarkerSize,getMarkerSize,setHitOptions,getHitOptions};
}
