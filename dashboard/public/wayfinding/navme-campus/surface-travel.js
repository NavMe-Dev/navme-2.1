import * as THREE from './vendor/three.module.min.js';

// Render the captured surfaces at their original world positions during travel.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose}){
  const modelBase='/campus-model/model.local/';
  const campus=await fetch(modelBase+'model.json').then(async response=>{
    if(!response.ok||!response.headers.get('content-type')?.includes('json'))return null;
    return response.json();
  }).catch(()=>null);
  const cache=new Map();
  let sections=campus?.tiles;
  if(!sections){
    const response=await fetch(assetUrl('surface-v1/manifest.json'));
    if(!response.ok)throw new Error('Campus geometry unavailable');
    const manifest=await response.json();
    sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({
      id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]
    })));
  }
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.6));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene(),world=new THREE.Group();
  scene.add(world);
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0}};
  const cubeCoordinates=`
    vec2 cubeUV(float yaw,vec3 d){
      float c=cos(yaw),s=sin(yaw);d=vec3(c*d.x-s*d.y,s*d.x+c*d.y,d.z);
      vec3 a=abs(d);float face,z;vec2 p;
      if(a.x>=a.y&&a.x>=a.z){if(d.x>0.){face=0.;z=d.x;p=vec2(-d.y,d.z);}else{face=2.;z=-d.x;p=vec2(d.y,d.z);}}
      else if(a.y>=a.z){if(d.y<0.){face=1.;z=-d.y;p=vec2(-d.x,d.z);}else{face=3.;z=d.y;p=vec2(d.x,d.z);}}
      else{if(d.z>0.){face=4.;z=d.z;p=vec2(-d.y,-d.x);}else{face=5.;z=-d.z;p=vec2(-d.y,d.x);}}
      p/=max(z,.00001);vec2 uv=clamp(vec2((p.x+1.)*.5,(1.-p.y)*.5),vec2(.001),vec2(.999));
      return (vec2(mod(face,3.),floor(face/3.))+uv)/vec2(3.,2.);
    }
  `;
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB;uniform float uYawA,uYawB,uBlend;
    ${cubeCoordinates}
    vec3 navCube(sampler2D atlas,float yaw,vec3 d){return texture2D(atlas,cubeUV(yaw,d)).rgb;}
  `;
  const eyeA=new THREE.Vector3(),eyeB=new THREE.Vector3();
  const projectorUniforms={...panoUniforms,eyeA:{value:eyeA},eyeB:{value:eyeB}};
  const flightMaterial=new THREE.ShaderMaterial({
    uniforms:projectorUniforms,side:THREE.DoubleSide,
    vertexShader:`varying vec3 point;void main(){
      point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`${panoGLSL} uniform vec3 eyeA,eyeB;varying vec3 point;
      void main(){
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,point-eyeA),
          navCube(uNavB,uYawB,point-eyeB),uBlend),1.);
      }`
  });
  const bgUniforms={...projectorUniforms,
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;
      ${panoGLSL}
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,ray),navCube(uNavB,uYawB,ray),uBlend),1.);
      }`
  }));
  background.frustumCulled=false;background.renderOrder=-1000;scene.add(background);
  // Show an instruction photo at rest even when its scanner was beside the path.
  const holdUniforms={...bgUniforms,uPhoto:{value:null},uPhotoYaw:{value:0},uOpacity:{value:0}};
  const holdView=new THREE.Mesh(background.geometry,new THREE.ShaderMaterial({
    uniforms:holdUniforms,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:background.material.vertexShader,
    fragmentShader:`varying vec2 vScreen;uniform sampler2D uPhoto;uniform float uPhotoYaw,uOpacity;
      uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;${panoGLSL}
      void main(){
        vec3 ray=uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y;
        gl_FragColor=vec4(navCube(uPhoto,uPhotoYaw,ray),uOpacity);
      }`
  }));
  holdView.frustumCulled=false;holdView.renderOrder=1000;holdView.visible=false;scene.add(holdView);
  async function warmPanorama(id,stats){if(panoramaBlobs.has(id))return panoramaBlobs.get(id);
    const faces=await Promise.all(faceNames.map(async f=>{const r=await fetch(assetUrl('tiles/'+String(id).padStart(3,'0')+'/1/'+f+'0_0.webp'),{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('Panorama face unavailable');return r.blob();}));
    stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+faces.reduce((n,b)=>n+b.size,0);panoramaBlobs.set(id,faces);return faces;
  }
  async function panorama(id,stats,faceSize=512){const existing=panoramas.get(id);
    if(existing && existing.faceSize>=faceSize)return existing;
    if(existing){existing.atlas.dispose();panoramas.delete(id);}
    if(campus){
      const response=await fetch(modelBase+'photos/'+id+'.jpg',{signal:AbortSignal.timeout(30000)});
      if(response.ok){
        const blob=await response.blob();
        const image=await createImageBitmap(blob,{resizeWidth:3*faceSize,resizeHeight:2*faceSize});

        stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+blob.size;
        const photo=cachePanorama(id,image,faceSize);
        photo.atlas.addEventListener('dispose',()=>image.close());
        return photo;
      }
    }
    const blobs=await warmPanorama(id,stats);
    const canvas=document.createElement('canvas');canvas.width=3*faceSize;canvas.height=2*faceSize;const ctx=canvas.getContext('2d');
    for(let i=0;i<6;i++){const bitmap=await createImageBitmap(blobs[i]);ctx.drawImage(bitmap,(i%3)*faceSize,Math.floor(i/3)*faceSize,faceSize,faceSize);bitmap.close();}
    return cachePanorama(id,canvas,faceSize);
  }
  function cachePanorama(id,image,faceSize){
    const atlas=new THREE.Texture(image);atlas.needsUpdate=true;atlas.flipY=false;atlas.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const result={atlas,faceSize,bytes:Math.ceil(image.width*image.height*4*4/3)};panoramas.set(id,result);return result;
  }
  function applyPair(a,b,stats){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    stats.panoramaPairs=(stats.panoramaPairs||[]).concat([[a,b]]);
    const first=capturePose(S[a]),second=capturePose(S[b]);
    eyeA.set(first.x,first.y,first.z);eyeB.set(second.x,second.y,second.z);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;
    panoUniforms.uYawA.value=captureYaw(a);panoUniforms.uYawB.value=captureYaw(b);
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  const gpu=tile=>(tile.n??tile.batches[0].vertices)*12;
  async function loadGeometry(tile,stats){
    const url=campus?modelBase+tile.id+'.bin.gz':assetUrl('surface-v1/'+tile.batches[0].geometry);
    const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error('Campus tile unavailable');
    let buffer=await response.arrayBuffer();
    stats.downloadBytes=(stats.downloadBytes||0)+buffer.byteLength;
    const bytes=new Uint8Array(buffer);
    if(bytes[0]===31&&bytes[1]===139){
      buffer=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    const positions=new Float32Array(gpu(tile)/4);
    if(campus){
      if(buffer.byteLength!==tile.n*9)throw new Error('Invalid campus tile '+tile.id);
      const packed=new Uint16Array(buffer,0,positions.length);
      for(let axis=0;axis<3;axis++){
        const scale=(tile.max[axis]-tile.min[axis])/65535;
        for(let i=axis;i<positions.length;i+=3)positions[i]=tile.min[axis]+scale*packed[i];
      }
    }else{
      const raw=new Float32Array(buffer);
      for(let i=0,j=0;i<positions.length;i+=3,j+=5){
        positions[i]=raw[j];positions[i+1]=raw[j+1];positions[i+2]=raw[j+2];
      }
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...tile.min),new THREE.Vector3(...tile.max));
    geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh=new THREE.Mesh(geometry,flightMaterial);
    world.add(mesh);cache.set(tile.id,mesh);
  }
  async function prewarm(points,stats){
    const ranks=new Map();
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[Math.min(i+1,points.length-1)];
      const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/3));
      for(let j=0;j<=steps;j++){
        const u=j/steps,p={x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u};
        for(const tile of sections){
          const gap=distance(tile,p);
          if(gap<(mobile?18:30)&&gap<(ranks.get(tile)??Infinity))ranks.set(tile,gap);
        }
      }
    }
    let bytes=0;
    const budget=(mobile?48:120)*1024*1024;
    const queue=[...ranks.keys()].sort((a,b)=>ranks.get(a)-ranks.get(b)).filter(tile=>{
      if(bytes+gpu(tile)>budget)return false;
      bytes+=gpu(tile);return true;
    });
    if(!queue.length)throw new Error('No campus geometry along this leg');
    const keep=new Set(queue.map(tile=>tile.id));
    for(const [id,mesh] of cache)if(!keep.has(id)){
      world.remove(mesh);mesh.geometry.dispose();cache.delete(id);
    }
    let next=0;
    async function worker(){while(next<queue.length){const tile=queue[next++];if(!cache.has(tile.id))await loadGeometry(tile,stats);}}
    const results=await Promise.allSettled(Array.from({length:Math.min(4,queue.length)},worker));
    const failure=results.find(result=>result.status==='rejected');if(failure)throw failure.reason;
    stats.loadedTiles=[...cache.keys()];stats.routeMeshReady=true;stats.peakGpuBytes=bytes;
    stats.geometrySource=campus?'standalone-campus':'exported-campus';
  }
  let viewportKey="";
  function resize(hfov){
    const key=[host.clientWidth,host.clientHeight,hfov].join();
    if(key===viewportKey)return;
    viewportKey=key;
    renderer.setSize(host.clientWidth,host.clientHeight,false);
    camera.aspect=host.clientWidth/Math.max(1,host.clientHeight);
    camera.fov=2*Math.atan(Math.tan(hfov*Math.PI/360)/camera.aspect)*180/Math.PI;
    camera.updateProjectionMatrix();
  }
  // Campus route Z tracks the walkable surface. Use the same eye height
  // for the translated camera and the photos projected onto that surface.
  const TRAVEL_EYE_OFFSET = 1.6;
  function capturePose(scan){
    const capture=campus?.scans[scan.id];
    return {...scan,x:capture?.[0]??scan.x,y:capture?.[1]??scan.y,
      z:capture?.[2]??((scan.z??scan.floor??0)+TRAVEL_EYE_OFFSET)};
  }
  const captureYaw=id=>campus?.scans[id]?.[3]??((S[id].panoYaw||0)*Math.PI/180);
  // Shared across flights so a late prefetch cannot dispose a new flight's photo.
  let wantedPhotos=new Set();
  const pendingPhotos=new Map();
  function requestPhoto(id,stats){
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
  const TRAVEL_METRES_PER_SECOND=1.5;
  function measureRoute(points){
    let metres=0,holdMs=0;
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];metres+=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
      if(b.pause && i<points.length-1)holdMs+=b.holdMs||300;
    }
    return {metres,durationMs:Math.max(1,metres/TRAVEL_METRES_PER_SECOND*1000+holdMs)};
  }
  async function flyRoute(ids,pose,T,stats,onStart){if(lost)throw new Error('Surface renderer context lost');
    const centers=pose.cameraPath||ids.map(id=>capturePose(S[id]));
    const points=centers;
    const lengths=[0];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];lengths.push(lengths.at(-1)+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));}
    const total=lengths.at(-1);
    // Only photographed instruction stops can interrupt a leg.
    const stops=[0,...centers.flatMap((p,i)=>p.pause && i>0 && i<centers.length-1?[i]:[]),centers.length-1];
    const legs=[];
    let duration=0;
    for(let i=1;i<stops.length;i++){
      const from=lengths[stops[i-1]],to=lengths[stops[i]];
      const moveMs=Math.max(1,(to-from)/TRAVEL_METRES_PER_SECOND*1000);
      const stop=centers[stops[i]],holdMs=i<stops.length-1?(stop.holdMs||300):0;
      const photoId=stop.photoId==null?null:Number(stop.photoId);
      legs.push({start:duration,moveMs,from,to,holdMs,photoId});
      duration+=moveMs+holdMs;
    }
    // Honor the whole-preview budget, including any internal photo holds.
    if(Number.isFinite(pose.durationMs) && pose.durationMs>0 && duration>0){
      const scale=pose.durationMs/duration;
      for(const leg of legs){leg.start*=scale;leg.moveMs*=scale;leg.holdMs*=scale;}
      duration=pose.durationMs;
    }
    stats.onPathPauses=stops.length-2;
    const y=pose.yaw*Math.PI/180,p=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p)),target=new THREE.Vector3();
    const at=d=>{let k=0;while(k<points.length-2&&d>=lengths[k+1])k++;const u=Math.min(1,(d-lengths[k])/(lengths[k+1]-lengths[k]||1)),a=points[k],b=points[k+1];return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,progress:total>0?d/total:1,segmentProgress:u,nextIndex:k+1,segment:k};};
    stats.eyeHeightOffset=TRAVEL_EYE_OFFSET;stats.targetFlightMs=duration;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;
    const begin=performance.now();panoramaBlobs.clear();

    const startId=centers[0].id;
    const photos=centers.map((scan,i)=>({id:scan.id,d:lengths[i]}));
    let activeFrom=startId,activeTo=startId,pairIndex=-1,projectorKey='';
    function advanceWindow(i){
      wantedPhotos=new Set([activeFrom,activeTo,...photos.slice(i,i+3).map(p=>p.id)]);
      for(const [id,p] of panoramas)if(!wantedPhotos.has(id)){
        p.atlas.dispose();panoramas.delete(id);panoramaBlobs.delete(id);
      }
      // Only the first photographed pair gates entry. Later segments can
      // always draw from the most recent loaded capture while assets arrive.
      for(const photo of photos.slice(i,i+3))requestPhoto(photo.id,stats).catch(()=>{});
    }
    wantedPhotos=new Set(photos.slice(0,3).map(p=>p.id));
    const firstPair=Promise.all(photos.slice(0,2).map(p=>requestPhoto(p.id,stats)));
    advanceWindow(0);
    const geometryReady=prewarm(points,stats).then(()=>true,error=>{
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
    const draw=(point,reportPose=true)=>{
      resize(pose.hfov);
      const cameraZ=point.z;
      camera.position.set(point.x,point.y,cameraZ);
      const nextIndex=point.nextIndex||1,next=points[nextIndex],previous=points[nextIndex-1];
      direction.set(next.x-previous.x,next.y-previous.y,next.z-previous.z);
      if(pose.lockHeading)direction.set(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p));
      if(direction.lengthSq()<1e-8)direction.set(Math.cos(y),-Math.sin(y),0);
      direction.normalize();
      const yaw=Math.atan2(-direction.y,direction.x),pitch=Math.atan2(direction.z,Math.hypot(direction.x,direction.y));
      flightPose.yaw=yaw*180/Math.PI;flightPose.pitch=pitch*180/Math.PI;
      camera.lookAt(target.copy(camera.position).add(direction));
      bgUniforms.uForward.value.copy(direction);bgUniforms.uRight.value.set(-Math.sin(yaw),-Math.cos(yaw),0);bgUniforms.uUp.value.crossVectors(bgUniforms.uRight.value,direction).normalize();
      bgUniforms.uTan.value.set(Math.tan(pose.hfov*Math.PI/360),Math.tan(pose.hfov*Math.PI/360)/camera.aspect);
      const index=point.segment;
      if(index!==pairIndex){
        const from=photos[index].id,to=photos[index+1].id;
        activeFrom=panoramas.has(from)?from:activeTo;
        activeTo=panoramas.has(to)?to:activeFrom;
        if(index>0)advanceWindow(index);
        pairIndex=index;
      }
      if(point.segmentProgress<.025 && panoramas.has(photos[index+1].id))activeTo=photos[index+1].id;
      const key=activeFrom+':'+activeTo;
      if(key!==projectorKey){applyPair(activeFrom,activeTo,stats);projectorKey=key;}
      panoUniforms.uBlend.value=point.segmentProgress;
      renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(reportPose && onPose)onPose({...point,z:cameraZ},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(renderer.compileAsync)await renderer.compileAsync(scene,camera);
    draw(at(0),false);
    stats.prepareMs=Math.round(performance.now()-begin);
    if(pose.turn)await pose.turn;
    el.style.display='block';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(onStart)onStart();
    try{await new Promise((resolve,reject)=>{const started=performance.now();let frames=0;
      const tick=now=>{try{if(lost)throw new Error('Surface renderer context lost');const elapsed=now-started;
        const t=Math.min(1,elapsed/duration);
        const leg=legs.findLast(leg=>leg.start<=elapsed)||legs[0];
        const u=Math.min(1,Math.max(0,(elapsed-leg.start)/leg.moveMs));
        // Distance and photo blending advance at the shared route speed.
        const travel=u; // same metres/second throughout each leg, no repeated surge
        const point=at(leg.from+(leg.to-leg.from)*travel);

        const held=elapsed-leg.start-leg.moveMs;
        holdView.visible=leg.holdMs>0 && held>=0 && leg.photoId!=null && panoramas.has(leg.photoId);
        if(holdView.visible){
          holdUniforms.uPhoto.value=panoramas.get(leg.photoId).atlas;
          holdUniforms.uPhotoYaw.value=captureYaw(leg.photoId);
          holdUniforms.uOpacity.value=Math.min(1,held/180,(leg.holdMs-held)/180);
          if(stats.instructionPhotos.at(-1)!==leg.photoId)stats.instructionPhotos.push(leg.photoId);
        }
        draw(point);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(elapsed);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return ()=>{el.style.display='none';panoramaBlobs.clear();if(onPose)onPose(null);};
    }catch(error){el.style.display='none';if(onPose)onPose(null);throw error;}
  }
  return{flyRoute,capturePose,measureRoute};
}
