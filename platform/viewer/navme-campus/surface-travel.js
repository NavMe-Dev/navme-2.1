import {meshResponse} from './mesh-cache.js';
import * as THREE from './vendor/three.module.min.js';
import {planMotion,distanceAt} from './travel-motion.js';

// Render the captured surfaces at their original world positions during travel.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose,loadScanDepth,preferPanoramaTiles=false}){
  const modelBase='/campus-model/model.local/';
  const campus=await fetch(modelBase+'model.json').then(async response=>{
    if(!response.ok||!response.headers.get('content-type')?.includes('json'))return null;
    return response.json();
  }).catch(()=>null);
  const cache=new Map();
  let sections=campus?.tiles;
  let capturePoses=campus?.scans;
  let tileWorker=null;
  let sequence=0;
  const requests=new Map();
  const packBase='/campus-model/overview/';
  if((!campus) && typeof Worker==='function'){
    try{
      const manifest=await fetch(packBase+'manifest.json?v=capture-poses1').then(r=>r.json());
      const first=S[0];
      if(first && Math.hypot(first.x-manifest.firstScan[0],first.y-manifest.firstScan[1])<.01){
        const tiles=manifest.packages.flatMap(pack=>{
          let offset=0;
          return pack.tiles.map(tile=>{
            const entry={...tile,file:pack.file,offset};
            offset+=9*tile.lod+4*tile.indices;
            return entry;
          });
        });
        tileWorker=new Worker(new URL('./surface-worker.js',import.meta.url),{type:'module'});
        tileWorker.onmessage=({data})=>{
          const job=requests.get(data.request);
          if(!job)return;
          requests.delete(data.request);
          if(data.error)job.reject(Error(data.error));else job.resolve(data);
        };
        tileWorker.onerror=()=>{
          for(const job of requests.values())job.reject(Error('Campus geometry worker stopped'));
          requests.clear();
          tileWorker.terminate();tileWorker=null;
        };
        capturePoses=manifest.capturePoses ?? capturePoses;
        sections=tiles;
      }
    }catch{/* Other maps continue using their exported surfaces. */}
  }
  if(!sections){
    const response=await fetch(assetUrl('surface-v1/manifest.json'));
    if(!response.ok)throw new Error('Campus geometry unavailable');
    const manifest=await response.json();
    sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({
      id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]
    })));
  }
  const renderer=new THREE.WebGLRenderer({antialias:!mobile,powerPreference:mobile?'low-power':'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.35:2));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene(),world=new THREE.Group();
  scene.add(world);
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0}};
  // Sample a continuous direction across face boundaries. WebGL cube order
  // is right, left, up, down, front, back with the image rows unflipped.
  const panoGLSL=`
    uniform samplerCube uNavA,uNavB;
    uniform float uYawA,uYawB,uBlend;
    vec3 navCube(samplerCube photo,float yaw,vec3 d){
      float c=cos(yaw),s=sin(yaw);
      return textureCube(photo,vec3(-s*d.x-c*d.y,d.z,c*d.x-s*d.y)).rgb;
    }
  `;
  const depthGLSL=`
    uniform sampler2D depthA,depthB;
    uniform vec2 depthMix;
    float scanRange(sampler2D depthMap,vec3 ray){
      vec2 uv=vec2(fract(.5+atan(-ray.y,ray.x)/6.2831853),acos(clamp(ray.z,-1.,1.))/3.14159265);
      return dot(texture2D(depthMap,uv).rg,vec2(255.,65280.))*.01;
    }
  `;
  const eyeA=new THREE.Vector3(),eyeB=new THREE.Vector3();
  const depthA={value:null},depthB={value:null};
  const depthMix={value:new THREE.Vector2()};
  const projectorUniforms={...panoUniforms,depthA,depthB,depthMix,eyeA:{value:eyeA},eyeB:{value:eyeB}};
  const flightMaterial=new THREE.ShaderMaterial({
    uniforms:projectorUniforms,side:THREE.DoubleSide,
    vertexShader:`varying vec3 point;void main(){
      point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`${panoGLSL} uniform vec3 eyeA,eyeB;varying vec3 point;

      ${depthGLSL}
      float confidence(sampler2D depthMap, vec3 delta, vec3 normal, float ready){
        float distanceToScan=max(length(delta),0.001);
        vec3 ray=delta/distanceToScan;
        float measured=scanRange(depthMap,ray);
        float incidence=abs(dot(normal,ray));
        float facing=mix(.08,1.,smoothstep(.015,.22,incidence));
        if(measured<.01 || ready<=0.)return facing;
        float tolerance=.16+.035*distanceToScan;
        // A nearer measured surface occludes this point. A farther sample
        // can also mean the low-resolution depth map missed a thin edge.
        float error=distanceToScan-measured;
        float visibility=1.-smoothstep(tolerance,2.*tolerance,error);
        float agreement=1.-smoothstep(tolerance,3.*tolerance,-error);
        float reliability=mix(.025,1.,visibility*mix(.3,1.,agreement));
        return facing*mix(1.,reliability,smoothstep(0.,1.,ready));
      }
      void main(){
        vec3 n=cross(dFdx(point),dFdy(point));
        vec3 normal=n/max(length(n),1.e-10);
        vec3 da=point-eyeA,db=point-eyeB;
        float a=confidence(depthA,da,normal,depthMix.x);
        float b=confidence(depthB,db,normal,depthMix.y);
        // Reliability selects the texture, never the wall's coverage.
        // Ease the handoff to shorten double edges while preserving both
        // exact capture views and the independently timed camera track.
        float t=smoothstep(0.,1.,uBlend);
        float weight=t*b/((1.-t)*a+t*b);
        vec3 color=mix(navCube(uNavA,uYawA,da),navCube(uNavB,uYawB,db),weight);
        if(distance(cameraPosition,point)<.25)discard;
        gl_FragColor=vec4(color,1.);
      }`
  });
  const bgUniforms={...projectorUniforms,
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    // Draw last at the far plane so only missing mesh pixels need repair.
    uniforms:bgUniforms,depthWrite:false,depthTest:true,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;
      ${panoGLSL}
      ${depthGLSL}
      uniform vec3 eyeA,eyeB;
      // Estimate distance along the moving camera ray from a scan's radial
      // depth. Reject silhouettes where the second sample disagrees.
      vec2 fillRange(sampler2D mapDepth,vec3 offset,vec3 ray,float ready){
        if(ready<=0.)return vec2(0.);
        float r=scanRange(mapDepth,ray);
        float alongRay=dot(offset,ray);
        float lateral2=max(0.,dot(offset,offset)-alongRay*alongRay);
        float t=sqrt(max(0.,r*r-lateral2))-alongRay;
        if(r<=0. || t<.25)return vec2(0.);
        vec3 v=offset+ray*t;
        float refined=scanRange(mapDepth,v/max(length(v),.001));
        float hit=sqrt(max(0.,refined*refined-lateral2))-alongRay;
        if(hit<.25 || refined*refined<=lateral2)return vec2(0.);
        float stable=1.-smoothstep(.08,.35,abs(refined-r)/max(r,.01));
        return vec2(hit,stable*smoothstep(0.,1.,ready));
      }
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        vec3 da=cameraPosition-eyeA,db=cameraPosition-eyeB;
        vec2 a=fillRange(depthA,da,ray,depthMix.x);
        vec2 b=fillRange(depthB,db,ray,depthMix.y);
        float t=smoothstep(0.,1.,uBlend);
        vec2 w=vec2(a.y*(1.-t),b.y*t);
        // Both photos must project onto the same estimated world point.
        // With no reliable depth, fall back continuously to distant scenery.
        float invRange=dot(w,vec2(1.))/max(dot(w,vec2(a.x,b.x)),.001);
        invRange*=smoothstep(0.,.45,w.x+w.y);
        vec3 ca=navCube(uNavA,uYawA,ray+da*invRange);
        vec3 cb=navCube(uNavB,uYawB,ray+db*invRange);
        gl_FragColor=vec4(mix(ca,cb,(w.y+.1*t)/(w.x+w.y+.1)),1.);
      }`
  }));
  background.frustumCulled=false;background.renderOrder=1000;scene.add(background);
  // Show an instruction photo at rest even when its scanner was beside the path.
  const holdUniforms={...bgUniforms,uPhoto:{value:null},uPhotoYaw:{value:0},uOpacity:{value:0}};
  const holdView=new THREE.Mesh(background.geometry,new THREE.ShaderMaterial({
    uniforms:holdUniforms,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:background.material.vertexShader,
    fragmentShader:`varying vec2 vScreen;uniform samplerCube uPhoto;uniform float uPhotoYaw,uOpacity;
      uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;${panoGLSL}
      void main(){
        vec3 ray=uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y;
        gl_FragColor=vec4(navCube(uPhoto,uPhotoYaw,ray),uOpacity);
      }`
  }));
  holdView.frustumCulled=false;holdView.renderOrder=1000;holdView.visible=false;scene.add(holdView);
  async function drawFace(ctx, blob, x, y, size){
    if(typeof createImageBitmap==='function'){
      try{
        const bitmap=await createImageBitmap(blob,{resizeWidth:size,resizeHeight:size});
        try{ctx.drawImage(bitmap,x,y,size,size);}finally{bitmap.close();}
        return;
      }catch{/* Some mobile decoders require the image element path. */}
    }
    const url=URL.createObjectURL(blob);
    try{
      const image=new Image();
      await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
      ctx.drawImage(image,x,y,size,size);
    }finally{URL.revokeObjectURL(url);}
  }
  const pendingFaces=new Map();
  async function warmPanorama(id,stats){
    if(panoramaBlobs.has(id))return panoramaBlobs.get(id);
    if(!pendingFaces.has(id)){
      pendingFaces.set(id,downloadFaces(id,stats).finally(()=>pendingFaces.delete(id)));
    }
    return pendingFaces.get(id);
  }
  async function downloadFaces(id,stats){
    const faces=await Promise.all(faceNames.map(async f=>{const r=await fetch(assetUrl('tiles/'+String(id).padStart(3,'0')+'/1/'+f+'0_0.webp'),{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('Panorama face unavailable');return r.blob();}));
    stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+faces.reduce((n,b)=>n+b.size,0);panoramaBlobs.set(id,faces);return faces;
  }
  async function panorama(id,stats,faceSize=512){const existing=panoramas.get(id);
    if(existing && existing.faceSize>=faceSize)return existing;
    if(existing){existing.atlas.dispose();panoramas.delete(id);}
    if(campus&&!preferPanoramaTiles&&!S[id]?.source){
      const response=await fetch(modelBase+'photos/'+id+'.jpg',{signal:AbortSignal.timeout(30000)});
      if(response.ok){
        const blob=await response.blob();
        const image=await createImageBitmap(blob,{resizeWidth:3*faceSize,resizeHeight:2*faceSize});

        stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+blob.size;
        const faces=makeFaces(faceSize);
        try{
          faces.forEach((face,i)=>face.getContext('2d').drawImage(image,
            i%3*faceSize,Math.floor(i/3)*faceSize,faceSize,faceSize,0,0,faceSize,faceSize));
        }finally{image.close();}
        return cachePanorama(id,faces,faceSize);
      }
    }
    const blobs=await warmPanorama(id,stats);
    const faces=makeFaces(faceSize);
    for(let i=0;i<6;i++)await drawFace(faces[i].getContext('2d'),blobs[i],0,0,faceSize);
    return cachePanorama(id,faces,faceSize);
  }
  function makeFaces(size){
    return faceNames.map(()=>{const face=document.createElement('canvas');face.width=face.height=size;return face;});
  }
  function cachePanorama(id,faces,faceSize){
    const [front,right,back,left,up,down]=faces;
    const atlas=new THREE.CubeTexture([right,left,up,down,front,back]);
    atlas.flipY=false;atlas.generateMipmaps=true;atlas.minFilter=THREE.LinearMipmapLinearFilter;
    atlas.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    atlas.needsUpdate=true;
    const result={atlas,faceSize,bytes:6*faceSize*faceSize*4*4/3};panoramas.set(id,result);
    if(loadScanDepth && !S[id]?.source)loadScanDepth(id,false).then(({d,W,H})=>{
      if(panoramas.get(id)!==result)return;
      const bytes=new Uint8Array(d.length*2);
      for(let i=0;i<d.length;i++){bytes[2*i]=d[i]&255;bytes[2*i+1]=d[i]>>>8;}
      const depth=new THREE.DataTexture(bytes,W,H,THREE.RGFormat,THREE.UnsignedByteType);
      depth.needsUpdate=true;result.depth=depth;result.depthReadyAt=performance.now();
      atlas.addEventListener('dispose',()=>depth.dispose());
    }).catch(()=>{});
    return result;
  }
  function applyPair(a,b,stats){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    stats.panoramaPairs=(stats.panoramaPairs||[]).concat([[a,b]]);
    const first=capturePose(S[a]),second=capturePose(S[b]);
    eyeA.set(first.x,first.y,first.z);eyeB.set(second.x,second.y,second.z);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;
    panoUniforms.uYawA.value=captureYaw(a);panoUniforms.uYawB.value=captureYaw(b);
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  let compiled=false;
  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;compiled=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  const gpu=tile=>tile.file?tile.lod*12+tile.indices*4:(tile.n??tile.batches[0].vertices)*12;
  async function loadGeometry(tile,stats,current){
    let geometry;
    if(tile.file){
      if(!tileWorker)throw Error('Campus geometry worker unavailable');
      const request=++sequence;
      const data=await new Promise((resolve,reject)=>{
        requests.set(request,{resolve,reject});
        tileWorker.postMessage({request,tile,url:packBase+tile.file});
      });
      if(!current())return;
      geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(data.positions),3));
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(data.indices),1));
    }else{
      const url=tile.supplemental?'/triple/travel/'+tile.id+'.bin.gz':campus?modelBase+tile.id+'.bin.gz':assetUrl('surface-v1/'+tile.batches[0].geometry);
      const response=await meshResponse(url);
      if(!response.ok)throw new Error('Campus tile unavailable');
      let buffer=await response.arrayBuffer();
      stats.downloadBytes=(stats.downloadBytes||0)+buffer.byteLength;
      const bytes=new Uint8Array(buffer);
      if(bytes[0]===31&&bytes[1]===139){
        buffer=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      if (!current()) return;
      const positions=new Float32Array(gpu(tile)/4);
      if(campus || tile.supplemental){
        if(buffer.byteLength!==tile.n*(tile.supplemental?6:9))throw new Error('Invalid campus tile '+tile.id);
        const packed=new Uint16Array(buffer,0,positions.length);
        for(let axis=0;axis<3;axis++){
          const scale=(tile.max[axis]-tile.min[axis])/65535;
          for(let i=axis;i<positions.length;i+=3){positions[i]=tile.min[axis]+scale*packed[i];if(i>axis&&(i-axis)%49152===0){await new Promise(resolve=>setTimeout(resolve,0));if(!current())return;}}
        }
      }else{
        const raw=new Float32Array(buffer);
        for(let i=0,j=0;i<positions.length;i+=3,j+=5){
          positions[i]=raw[j];positions[i+1]=raw[j+1];positions[i+2]=raw[j+2];
          if(i>0&&i%49152===0){await new Promise(resolve=>setTimeout(resolve,0));if(!current())return;}
        }
      }
      geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    }
    geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...tile.min),new THREE.Vector3(...tile.max));
    geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh=new THREE.Mesh(geometry,flightMaterial);
    mesh.userData.gpuBytes=gpu(tile);
    world.add(mesh);cache.set(tile.id,mesh);
  }
  let travelSections;
  async function supplementalSections(){
    if(!travelSections)travelSections=fetch('/triple/travel/manifest.json').then(async r=>{
      if(!r.ok)throw Error('Combined travel geometry unavailable');
      return (await r.json()).map(tile=>({...tile,supplemental:true}));
    }).catch(error=>{travelSections=null;throw error;});
    return travelSections;
  }
  async function prewarm(points,stats,onReady=()=>{},current=()=>true,radiusOverride=0){
    const extended=points.some(p=>p.id!=null && S[p.id]?.source);
    const geometryTiles=extended?await supplementalSections():sections;
    const routeSections=extended && points.some(p=>!S[p.id]?.source)?sections.concat(geometryTiles):geometryTiles;
    const ranks=new Map();let samples=0;
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[Math.min(i+1,points.length-1)];
      const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/3));
      // A tile outside the expanded segment bounds cannot reach any sample.
      const radius=radiusOverride || (mobile?18:30);
      const candidates=routeSections.filter(tile=>
        tile.max[0]>=Math.min(a.x,b.x)-radius && tile.min[0]<=Math.max(a.x,b.x)+radius &&
        tile.max[1]>=Math.min(a.y,b.y)-radius && tile.min[1]<=Math.max(a.y,b.y)+radius &&
        tile.max[2]>=Math.min(a.z,b.z)-radius && tile.min[2]<=Math.max(a.z,b.z)+radius);
      for(let j=0;j<=steps;j++){
        const u=j/steps,p={x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u};
        if(++samples%32===0)await new Promise(resolve=>setTimeout(resolve,0));
        for(const tile of candidates){
          const gap=distance(tile,p);
          if(gap<radius&&gap<(ranks.get(tile)??Infinity))ranks.set(tile,gap);
        }
      }
    }
    let bytes=0;
    const budget=campus ? Infinity : (mobile?48:120)*1024*1024;
    const queue=[...ranks.keys()].sort((a,b)=>ranks.get(a)-ranks.get(b)).filter(tile=>{
      if(bytes+gpu(tile)>budget)return false;
      bytes+=gpu(tile);return true;
    });
    if(!queue.length)throw new Error('No campus geometry along this leg');
    if (!current()) return;
    // Fetch the geometry around the departing camera first on mobile.
    if (mobile) queue.sort((a,b)=>distance(a,points[0])-distance(b,points[0]));
    const keep=new Set(queue.map(tile=>tile.id));
    // Retain recently used tiles when the existing budget permits it. A turn
    // should not dispose and redownload the corridor we just came through.
    let residentBytes=bytes;
    for(const [id,mesh] of cache)if(!keep.has(id))residentBytes+=mesh.userData.gpuBytes;
    for(const [id,mesh] of cache){
      mesh.visible=keep.has(id);
      if(!keep.has(id)&&residentBytes>Math.max(bytes,(mobile?48:120)*1024*1024)){
        residentBytes-=mesh.userData.gpuBytes;
        world.remove(mesh);mesh.geometry.dispose();cache.delete(id);
      }
    }
    for(const id of keep)if(cache.has(id)){const mesh=cache.get(id);cache.delete(id);cache.set(id,mesh);}
    let next=0;
    if (cache.has(queue[0].id)) onReady(true);
    async function worker(){
      while(current() && next<queue.length){
        const tile=queue[next++];
        if(!cache.has(tile.id)){
          try {
            await loadGeometry(tile,stats,current);
          } catch (error) {
            stats.failedTileCount=(stats.failedTileCount||0)+1;
            stats.tileError=String(error.message||error);
            continue;
          }
          if (!current()) return;
          if (tile===queue[0]) onReady(true);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
      }
    }
    const results=await Promise.allSettled(Array.from({length:Math.min(mobile?2:4,queue.length)},worker));
    const failure=results.find(result=>result.status==='rejected');if(failure)throw failure.reason;
    const loaded=queue.filter(tile=>cache.has(tile.id));
    if (!loaded.length) throw Error('No travel tiles loaded for this leg');
    stats.loadedTiles=loaded.map(tile=>tile.id);stats.cachedTiles=cache.size;stats.routeMeshReady=true;stats.peakGpuBytes=residentBytes;
    stats.geometrySource=queue[0].file?'campus-package':campus?'standalone-campus':'exported-campus';
  }
  let sizeDirty=true, lastWidth=0, lastHeight=0, lastFov=0;
  const observer=typeof ResizeObserver==='function' && new ResizeObserver(()=>{sizeDirty=true;});
  if(observer)observer.observe(host);
  window.addEventListener('pagehide',()=>observer && observer.disconnect(),{once:true});
  window.addEventListener('pageshow',()=>{sizeDirty=true;if(observer)observer.observe(host);});
  function resize(hfov){
    if(!sizeDirty && observer && hfov===lastFov)return;
    const width=host.clientWidth,height=host.clientHeight;
    sizeDirty=false;
    if(width!==lastWidth || height!==lastHeight){
      renderer.setSize(width,height,false);
      lastWidth=width;lastHeight=height;
    }else if(hfov===lastFov)return;
    lastFov=hfov;
    camera.aspect=width/Math.max(1,height);
    camera.fov=2*Math.atan(Math.tan(hfov*Math.PI/360)/camera.aspect)*180/Math.PI;
    camera.updateProjectionMatrix();
  }
  // Campus route Z tracks the walkable surface. Use the same eye height
  // for the translated camera and the photos projected onto that surface.
  const TRAVEL_EYE_OFFSET = 1.6;
  function capturePose(scan){
    const capture=capturePoses?.[scan.id];
    return {...scan,x:capture?.[0]??scan.x,y:capture?.[1]??scan.y,
      z:capture?.[2]??(S[scan.id]?.hasCapturePose?scan.z:(scan.z??scan.floor??0)+TRAVEL_EYE_OFFSET)};
  }
  const captureYaw=id=>capturePoses?.[id]?.[3]??((S[id].panoYaw||0)*Math.PI/180);
  // Shared across flights so a late prefetch cannot dispose a new flight's photo.
  let meshGeneration=0;
  let wantedPhotos=new Set();
  const pendingPhotos=new Map();
  function requestPhoto(id,stats){
    if(!S[id])throw new Error('Unavailable panorama '+id);
    if(panoramas.has(id))return Promise.resolve();
    if(!pendingPhotos.has(id)){
      const task=panorama(id,stats).then(photo=>{
        if(!wantedPhotos.has(id)){photo.atlas.dispose();panoramas.delete(id);panoramaBlobs.delete(id);}
        else renderer.initTexture(photo.atlas);
      }).finally(()=>pendingPhotos.delete(id));
      pendingPhotos.set(id,task);
    }
    return pendingPhotos.get(id);
  }
  function measureRoute(points,warm=false){
    // Begin downloading the first route photos during timing preparation.
    // No GPU allocation or camera changes until playback starts.
    for(const point of (warm?points.slice(0,2):[]))if(point.id!=null)void warmPanorama(point.id,{}).catch(()=>{});
    const plan=planMotion(points);
    return {metres:plan.metres,durationMs:plan.durationMs};
  }
  let startupWarm=null,downloadWorker=null;
  async function downloadCampus(){
    if(typeof Worker!=='function')return;
    const extra=await supplementalSections().catch(()=>[]);
    const urls=[...new Set(sections.concat(extra).map(tile=>tile.file?packBase+tile.file:
      tile.supplemental?'/triple/travel/'+tile.id+'.bin.gz':campus?modelBase+tile.id+'.bin.gz':assetUrl('surface-v1/'+tile.batches[0].geometry)))];
    downloadWorker=new Worker(new URL('./mesh-preload-worker.js',import.meta.url),{type:'module'});
    downloadWorker.onmessage=({data})=>{window.navmeMeshDownload=data;if(data.done){downloadWorker.terminate();downloadWorker=null;}};
    downloadWorker.onerror=()=>{downloadWorker?.terminate();downloadWorker=null;};
    downloadWorker.postMessage({urls:urls.map(url=>new URL(url,location.href).href)});
  }
  window.addEventListener('pagehide',()=>downloadWorker?.terminate(),{once:true});
  function warmStart(id){
    if(!startupWarm && S[id]){
      const stats={};
      startupWarm=prewarm([capturePose(S[id])],stats,undefined,()=>true,8)
        .then(()=>{window.navmeGeometryWarmup={ready:true,tiles:stats.cachedTiles};void downloadCampus().catch(()=>{});})
        .catch(error=>{window.navmeGeometryWarmup={ready:false,error:String(error.message||error)};});
    }
    return startupWarm;
  }
  async function flyRoute(ids,pose,T,stats,onStart){await startupWarm;if(lost)throw new Error('Surface renderer context lost');
    const centers=pose.cameraPath||ids.map(id=>capturePose(S[id]));
    const points=centers;
    const plan=planMotion(points),{legs,lengths}=plan;
    const total=plan.metres,duration=plan.durationMs;
    const playbackRate=pose.playbackRate||1;
    const visibleDuration=Math.max(650,duration,pose.glideMs||0);
    const motionRate=playbackRate*duration/visibleDuration;
    if(!legs.length)return ()=>{};
    // Never rescale individual legs: that changes acceleration from stop to stop.
    stats.onPathPauses=legs.length-1;
    let y=pose.yaw*Math.PI/180,p=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p)),target=new THREE.Vector3();
    let k=0; // Distance only advances within this flight.
    const at=d=>{while(k<points.length-2&&d>=lengths[k+1])k++;const u=Math.min(1,(d-lengths[k])/(lengths[k+1]-lengths[k]||1)),a=points[k],b=points[k+1];return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,metres:d,progress:total>0?d/total:1,segmentProgress:u,nextIndex:k+1,segment:k};};
    stats.eyeHeightOffset=S[ids[0]].hasCapturePose ? 0 : TRAVEL_EYE_OFFSET;stats.targetFlightMs=visibleDuration/playbackRate;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;
    const begin=performance.now();

    const startId=centers[0].id;
    const photos=centers.map((scan,i)=>({id:scan.id,d:lengths[i]})).filter(photo=>photo.id!=null);
    let activeFrom=startId,activeTo=startId,pairIndex=-1,projectorKey='';
    function advanceWindow(i){
      const windowIds=photos.slice(i,i+3).map(p=>p.id);
      if(windowIds.length<3 && pose.nextPhoto!=null && S[pose.nextPhoto])windowIds.push(S[pose.nextPhoto].id);
      wantedPhotos=new Set([activeFrom,activeTo,...windowIds]);
      for(const [id,p] of panoramas)if(!wantedPhotos.has(id)){
        p.atlas.dispose();panoramas.delete(id);panoramaBlobs.delete(id);
      }
      // Only the first photographed pair gates entry. Later segments can
      // always draw from the most recent loaded capture while assets arrive.
      for(const id of windowIds)requestPhoto(id,stats).catch(()=>{});
    }
    wantedPhotos=new Set(photos.slice(0,3).map(p=>p.id));
    const firstPair=Promise.all(photos.slice(0,2).map(p=>requestPhoto(p.id,stats)));
    advanceWindow(0);
    const generation=++meshGeneration;
    // Keep the departure panorama visible until the selected route geometry is ready.
    const geometryReady=prewarm(points,stats,undefined,()=>generation===meshGeneration)
      .then(()=>true,error=>{
        stats.rangeFallback=String(error.message||error);
        return false;
      });
    const [hasGeometry]=await Promise.all([geometryReady,firstPair]);
    world.visible=hasGeometry;
    stats.renderer=hasGeometry?'photographic-campus':'panorama-backdrop';
    holdView.visible=false;stats.instructionPhotos=[];
    stats.photoScans=photos.map(a=>a.id);
    stats.pathVertices=points.length;
    stats.peakTotalGpuBytes= (stats.peakGpuBytes||0)+[...panoramas.values()].reduce((sum,p)=>sum+p.bytes,0);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
    let blendStart=0, track;
    function cameraTrack(points, plan, start, next, locked, level, scheduledMs) {
  const {legs, lengths, durationMs} = plan;
  const delta = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  function bearing(a, b, fallback) {
    if (!b || locked) return fallback;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const flat = Math.hypot(dx, dy);
    if (flat < .12 || Math.abs(dz) > flat * 1.5) return fallback;
    // Small tripod height variations should not tilt the horizon at every scan.
    const slope = Math.sign(dz) * Math.max(0, Math.abs(dz) - .09) / flat;
    return {
      yaw: Math.atan2(-dy, dx),
      pitch: level ? 0 : Math.max(-.32, Math.min(.32, Math.atan(slope)))
    };
  }
  const headings = [];
  for (let i = 1; i < points.length; i++) {
    headings.push(bearing(points[i-1], points[i], headings.at(-1) || start));
  }
  const last = headings.at(-1);
  const onward = bearing(points.at(-1), next, last);
  // Finish facing the following scan before arrival. Its first frame inherits
  // this exact view, including when the path crosses the +/-180 degree seam.
  const end = {
    yaw: last.yaw + delta(onward.yaw - last.yaw),
    pitch: onward.pitch
  };
  // Translation sets the turn duration, so distant scans pan more slowly.
  // A small floor keeps very short hops readable without a fixed turn delay.
  const duration = Math.max(durationMs, scheduledMs || 0, locked ? 1 : 550);
  const turns = [];
  function add(a, b, begin, finish) {
    const yaw = delta(b.yaw - a.yaw), pitch = b.pitch - a.pitch;
    if (Math.abs(yaw) + Math.abs(pitch) > 1e-8)
      turns.push({yaw, pitch, begin, span: finish - begin});
  }
  // Each scan-to-scan leg turns for its entire movement and arrives
  // facing the next leg. Preserve the exact rendered departure orientation.
  let previousTime=0,previousHeading=start;
  let legIndex = 0;
  for (let i = 1; i < headings.length; i++) {
    const d = lengths[i];
    while (legIndex + 1 < legs.length && d > legs[legIndex].to) legIndex++;
    const leg = legs[legIndex], profile = leg.profile;
    const x = Math.max(0, d - leg.from);
    // Invert the same acceleration/cruise/deceleration curve as distanceAt.
    const ramp = n => profile.rampSeconds * Math.sqrt(Math.max(0, n) / (profile.rampDistance || 1));
    const t = x <= profile.rampDistance ? ramp(x)
      : profile.distance - x <= profile.rampDistance ? profile.durationMs / 1000 - ramp(profile.distance - x)
      : profile.rampSeconds + (x - profile.rampDistance) / profile.peakSpeed;
    const middle = (leg.start + 1000 * t + (d === leg.to ? leg.holdMs / 2 : 0)) * duration / durationMs;
    if(middle>previousTime){
      add(previousHeading,headings[i],previousTime,middle);
      previousTime=middle;previousHeading=headings[i];
    }
  }
  if(duration>previousTime)add(previousHeading,end,previousTime,duration);
  function sample(ms) {
    if (ms <= 0) return start;
    if (ms >= duration) return end;
    let {yaw, pitch} = start;
    for (const turn of turns) {
      const u = Math.max(0, Math.min(1, (ms - turn.begin) / turn.span));
      const weight = u*u*u * (10 + u * (6*u - 15));
      yaw += turn.yaw * weight;
      pitch += turn.pitch * weight;
    }
    return {yaw, pitch};
  }
  return {duration, sample, end};
}
    const draw=(point,reportPose=true,ms=0)=>{
      resize(pose.hfov);
      const cameraZ=point.z;
      camera.position.set(point.x,point.y,cameraZ);
      const nextIndex=point.nextIndex||1,next=points[nextIndex],previous=points[nextIndex-1];
      const {yaw,pitch}=track.sample(ms);
      direction.set(Math.cos(yaw)*Math.cos(pitch),-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch));
      flightPose.yaw=yaw*180/Math.PI;flightPose.pitch=pitch*180/Math.PI;
      camera.lookAt(target.copy(camera.position).add(direction));
      bgUniforms.uForward.value.copy(direction);bgUniforms.uRight.value.set(-Math.sin(yaw),-Math.cos(yaw),0);bgUniforms.uUp.value.crossVectors(bgUniforms.uRight.value,direction).normalize();
      bgUniforms.uTan.value.set(Math.tan(pose.hfov*Math.PI/360),Math.tan(pose.hfov*Math.PI/360)/camera.aspect);
      let index=Math.max(0,pairIndex);
      while(index<photos.length-2 && point.metres>=photos[index+1].d)index++;
      const span=photos[index+1].d-photos[index].d;
      const photoProgress=span>0?Math.min(1,(point.metres-photos[index].d)/span):1;
      if(index!==pairIndex){
        const from=photos[index].id,to=photos[index+1].id;
        activeFrom=panoramas.has(from)?from:activeTo;
        activeTo=panoramas.has(to)?to:activeFrom;
        if(index>0)advanceWindow(index);
        pairIndex=index;blendStart=0;
      }
      const destination=photos[index+1].id;
      if(activeTo!==destination && panoramas.has(destination)){
        activeTo=destination;
        blendStart=photoProgress;
      }
      const key=activeFrom+':'+activeTo;
      if(key!==projectorKey){applyPair(activeFrom,activeTo,stats);projectorKey=key;}
      // A depth download can finish mid-flight. Introduce it gradually
      // without holding the camera or restarting the photo transition.
      const pa=panoramas.get(activeFrom),pb=panoramas.get(activeTo),now=performance.now();
      depthA.value=pa?.depth||null;
      depthB.value=pb?.depth||null;
      depthMix.value.set(pa?.depth?(now-pa.depthReadyAt)/180:0,pb?.depth?(now-pb.depthReadyAt)/180:0);
      panoUniforms.uBlend.value=photoProgress===1?1:(photoProgress-blendStart)/(1-blendStart);
      renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(reportPose && onPose)onPose({...point,z:cameraZ},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(!compiled && renderer.compileAsync){await renderer.compileAsync(scene,camera);compiled=true;}
    stats.prepareMs=Math.round(performance.now()-begin);
    if(pose.turn)await pose.turn;
    // Match the panorama's rendered pose after its stationary turn. Even a
    // sub-degree difference looks like a kick when swapping full-screen views.
    const shown=pose.departureView?.();
    if(shown){
      y=shown.yaw*Math.PI/180;p=shown.pitch*Math.PI/180;
      pose.hfov=shown.hfov;flightPose.hfov=shown.hfov;
    }
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const nextScan=pose.nextPhoto!=null && S[pose.nextPhoto];
    track=cameraTrack(points,plan,{yaw:y,pitch:p},nextScan?capturePose(nextScan):null,
      pose.lockHeading,pose.levelLift,pose.glideMs);
    stats.headingMode='cinematic';
    stats.targetFlightMs=track.duration/playbackRate;
    draw(at(0),false);
    el.style.display='block';
    if(onStart)onStart({hfov:pose.hfov,
      yaw:track.end.yaw*180/Math.PI,pitch:track.end.pitch*180/Math.PI});
    try{await new Promise((resolve,reject)=>{const animationStart=performance.now();let frames=0,elapsed=0,lastFrame=null,legIndex=0;
      const tick=now=>{try{if(lost)throw new Error('Surface renderer context lost');// A decode or GPU stall must not consume unseen camera travel on mobile.
        // Begin at rest even if loading the next panorama delayed the first frame.
        if(lastFrame!==null)elapsed+=Math.min(50,Math.max(0,now-lastFrame))*motionRate;
        lastFrame=now;
        const t=Math.min(1,elapsed/duration);
        while(legIndex+1<legs.length && legs[legIndex+1].start<=elapsed)legIndex++;
        const leg=legs[legIndex];
        const point=at(leg.from+distanceAt(leg.profile,elapsed-leg.start));

        const held=elapsed-leg.start-leg.moveMs;
        if(leg.holdMs>0 && held>=0 && leg.photoId!=null && !panoramas.has(leg.photoId)){
          // Stop the playback clock until this actual scan's photo is ready.
          elapsed=leg.start+leg.moveMs;
          wantedPhotos.add(leg.photoId);
          requestPhoto(leg.photoId,stats).then(()=>{
            lastFrame=null;
            requestAnimationFrame(tick);
          },reject);
          return;
        }
        holdView.visible=leg.holdMs>0 && held>=0 && leg.photoId!=null && panoramas.has(leg.photoId);
        if(holdView.visible){
          holdUniforms.uPhoto.value=panoramas.get(leg.photoId).atlas;
          holdUniforms.uPhotoYaw.value=captureYaw(leg.photoId);
          holdUniforms.uOpacity.value=Math.min(1,held/180,(leg.holdMs-held)/180);
          if(stats.instructionPhotos.at(-1)!==leg.photoId)stats.instructionPhotos.push(leg.photoId);
        }
        draw(point,true,t*track.duration);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(now-animationStart);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return ()=>{el.style.display='none';panoramaBlobs.clear();if(onPose)onPose(null);};
    }catch(error){el.style.display='none';if(onPose)onPose(null);throw error;}
  }
  return{flyRoute,capturePose,measureRoute,warmStart};
}
