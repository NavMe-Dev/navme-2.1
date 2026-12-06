import * as THREE from './vendor/three.module.min.js';

// Reproject the route photos through a continuous volume fitted to each scan.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose}){
  const response=await fetch(assetUrl('surface-v1/manifest.json'));
  if(!response.ok)throw new Error('Textured surface manifest unavailable');
  const manifest=await response.json(),cache=new Map();
  const sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]})));
  const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.5));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene(), depthScene=new THREE.Scene();
  depthScene.background=new THREE.Color(0);
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uEyeA:{value:new THREE.Vector3()},uEyeB:{value:new THREE.Vector3()},uPosA:{value:new THREE.Vector3()},uNegA:{value:new THREE.Vector3()},
    uPosB:{value:new THREE.Vector3()},uNegB:{value:new THREE.Vector3()},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0}};
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB;
    uniform vec3 uEyeA,uEyeB;uniform float uYawA,uYawB,uBlend;
    vec3 navCube(sampler2D atlas,float yaw,vec3 d){
      float c=cos(yaw),s=sin(yaw);d=vec3(c*d.x-s*d.y,s*d.x+c*d.y,d.z);
      vec3 a=abs(d);float face,z;vec2 p;
      if(a.x>=a.y&&a.x>=a.z){if(d.x>0.){face=0.;z=d.x;p=vec2(-d.y,d.z);}else{face=2.;z=-d.x;p=vec2(d.y,d.z);}}
      else if(a.y>=a.z){if(d.y<0.){face=1.;z=-d.y;p=vec2(-d.x,d.z);}else{face=3.;z=d.y;p=vec2(d.x,d.z);}}
      else{if(d.z>0.){face=4.;z=d.z;p=vec2(-d.y,-d.x);}else{face=5.;z=-d.z;p=vec2(-d.y,d.x);}}
      p/=max(z,.00001);vec2 uv=clamp(vec2((p.x+1.)*.5,(1.-p.y)*.5),vec2(.0015),vec2(.9985));
      return texture2D(atlas,(vec2(mod(face,3.),floor(face/3.))+uv)/vec2(3.,2.)).rgb;
    }
  `;
  // Estimate a continuous projection volume at each capture. Small disconnected
  // triangles (especially tree leaves) must not pull individual pixels around.
  const probeSize=12,rangeTarget=new THREE.WebGLRenderTarget(6*probeSize,probeSize);
  rangeTarget.scissorTest=true;
  const probe=new THREE.PerspectiveCamera(45,1,.05,90);
  const axes=[[1,0,0],[0,1,0],[0,0,1],[-1,0,0],[0,-1,0],[0,0,-1]];
  const probePixels=new Uint8Array(6*probeSize*probeSize*4);
  const rangeMaterial=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    vertexShader:`varying vec3 vEye;
      void main(){
        vEye=(modelViewMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*vec4(vEye,1.);
      }`,
    fragmentShader:`varying vec3 vEye;
      void main(){gl_FragColor=vec4(1./max(-vEye.z,1.),1.,0.,1.);}`
  });
  const bgUniforms={...panoUniforms,
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;
      uniform vec3 uPosA,uNegA,uPosB,uNegB; ${panoGLSL}
      vec3 photoDirection(vec3 ray,vec3 offset,vec3 positive,vec3 negative){
        // Keep a single eye for the whole photograph. A direction-dependent
        // displacement bends a facade as it moves across the field of view.
        // The panorama may have been captured several metres beside the route.
        // Preserve longitudinal travel while limiting that lateral baseline.
        vec3 along=uForward*dot(offset,uForward);
        vec3 across=offset-along;
        offset=along+across*inversesqrt(1.+dot(across,across)/(2.5*2.5));
        vec3 extent=mix(negative,positive,step(vec3(0.),offset));
        vec3 travel=abs(offset)/extent;
        float fraction=max(travel.x,max(travel.y,travel.z));
        // Preserve the physical baseline until the eye approaches a probe
        // boundary. Ease toward that boundary without ever crossing it.
        float excess=max(0.,fraction-.65);
        float bounded=fraction-excess+excess/(1.+excess/.30);
        vec3 eye=offset*(fraction>0.?bounded/max(fraction,.000001):1.);

        // Round the junction between fitted planes and limit near-field
        // disparity where a panorama lacks imagery behind an object.
        vec3 planes=max(ray/(positive-eye),-ray/(negative+eye));
        vec3 squared=planes*planes;
        float inverseRange=sqrt(sqrt(dot(squared,squared)));
        vec3 shift=eye*inverseRange;
        float forward=dot(ray,eye)/max(.001,length(eye));
        float limit=mix(.42,2.2,smoothstep(-.15,.85,forward));
        return ray+shift*inversesqrt(1.+dot(shift,shift)/(limit*limit));
      }
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        vec3 a=photoDirection(ray,cameraPosition-uEyeA,uPosA,uNegA);
        vec3 b=photoDirection(ray,cameraPosition-uEyeB,uPosB,uNegB);
        float blend=smoothstep(.38,.62,uBlend);
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,a),navCube(uNavB,uYawB,b),blend),1.);
        #include <colorspace_fragment>
      }`
  }));
  background.frustumCulled=false;scene.add(background);
  function captureBounds(id){
    const photo=panoramas.get(id);
    if(photo.bounds&&!photo.estimatedBounds)return;
    photo.estimatedBounds=false;
    const scan=S[id],target=new THREE.Vector3();
    probe.position.set(scan.x,scan.y,panoEyeZ(scan));
    try{
      axes.forEach(([x,y,z],face)=>{
        probe.up.set(0,z?1:0,z?0:1);
        probe.lookAt(target.set(scan.x+x,scan.y+y,probe.position.z+z));
        rangeTarget.viewport.set(face*probeSize,0,probeSize,probeSize);
        rangeTarget.scissor.copy(rangeTarget.viewport);
        renderer.setRenderTarget(rangeTarget);
        renderer.render(depthScene,probe);
      });
      renderer.readRenderTargetPixels(rangeTarget,0,0,probeSize*6,probeSize,probePixels);
    }finally{renderer.setRenderTarget(null);}
    photo.bounds=axes.map((axis,face)=>{
      const ranges=[];
      for(let y=0;y<probeSize;y++)for(let x=0;x<probeSize;x++){
        const pixel=4*((y*6+face)*probeSize+x);
        ranges.push(probePixels[pixel]?255/probePixels[pixel]:80);
      }
      ranges.sort((a,b)=>a-b);
      const distance=ranges[Math.floor(ranges.length*.6)];
      // A missing floor sample still has a known human-scale capture height.
      return face===5?(distance<3.5?Math.max(.8,distance):1.6):Math.max(1.5,distance);
    });
  }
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
        #include <colorspace_fragment>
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
    const blobs=await warmPanorama(id,stats);
    const canvas=document.createElement('canvas');canvas.width=3*faceSize;canvas.height=2*faceSize;const ctx=canvas.getContext('2d');
    for(let i=0;i<6;i++){const bitmap=await createImageBitmap(blobs[i]);ctx.drawImage(bitmap,(i%3)*faceSize,Math.floor(i/3)*faceSize,faceSize,faceSize);bitmap.close();}
    const atlas=new THREE.CanvasTexture(canvas);atlas.flipY=false;atlas.colorSpace=THREE.SRGBColorSpace;atlas.generateMipmaps=false;atlas.minFilter=THREE.LinearFilter;
    const result={atlas,faceSize,bytes:canvas.width*canvas.height*4};panoramas.set(id,result);return result;
  }
  function applyPair(a,b,stats){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    stats.panoramaPairs=(stats.panoramaPairs||[]).concat([[a,b]]);
    panoUniforms.uPosA.value.fromArray(pa.bounds);panoUniforms.uNegA.value.fromArray(pa.bounds,3);
    panoUniforms.uPosB.value.fromArray(pb.bounds);panoUniforms.uNegB.value.fromArray(pb.bounds,3);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;
    panoUniforms.uEyeA.value.set(S[a].x,S[a].y,panoEyeZ(S[a]));panoUniforms.uEyeB.value.set(S[b].x,S[b].y,panoEyeZ(S[b]));
    panoUniforms.uYawA.value=(S[a].panoYaw||0)*Math.PI/180;panoUniforms.uYawB.value=(S[b].panoYaw||0)*Math.PI/180;
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  const gpu=tile=>tile.batches.reduce((bytes,batch)=>bytes+batch.vertices*3*Float32Array.BYTES_PER_ELEMENT,0);
  function select(p){return sections.filter(tile=>distance(tile,p)<(mobile?8:12));}
  function dispose(record){
    depthScene.remove(record.group);
    for(const mesh of record.group.children)mesh.geometry.dispose();
  }
  async function prewarm(points,stats){
    const candidates=new Map();
    for(let i=0;i<points.length;i++){const a=points[i],b=points[Math.min(i+1,points.length-1)],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/1));
      for(let j=0;j<=steps;j++){const u=j/steps;for(const tile of select({x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u}))candidates.set(tile.id,tile);}}
    const queue=[...candidates.values()];
    const budget=(mobile?48:160)*1024*1024;
    const routeGpuBytes=queue.reduce((n,t)=>n+gpu(t),0);
    if(routeGpuBytes>budget)throw new Error("Route mesh geometry exceeds this device's memory budget");
    if(!queue.length)throw new Error("No textured mesh coverage along this route");
    // Decode and upload in bounded batches, retaining every route section until arrival.
    const keep=new Set(candidates.keys());
    for(const [id,record] of cache)if(!keep.has(id)){dispose(record);cache.delete(id);}
    // Keep requests flowing as each section finishes, with bounded decode concurrency.
    let next=0;
    async function worker(){
      while(next<queue.length)await load(queue[next++],stats);
    }
    const workers=Array.from({length:Math.min(queue.length,mobile?4:6)},worker);
    const results=await Promise.allSettled(workers);
    const failure=results.find(result=>result.status==='rejected');
    if(failure)throw failure.reason;
    for(const record of cache.values())record.group.visible=true;
    stats.loadedTiles=[...cache.keys()];stats.routeMeshReady=true;
    stats.peakGpuBytes=[...cache.values()].reduce((n,r)=>n+r.gpuBytes,0);
  }

  async function load(tile,stats){if(cache.has(tile.id))return cache.get(tile.id);
    const record={group:new THREE.Group(),gpuBytes:gpu(tile)};record.group.visible=false;depthScene.add(record.group);
    try{for(let i=0;i<tile.batches.length;i+=3){await Promise.all(tile.batches.slice(i,i+3).map(async batch=>{
      const response=await fetch(assetUrl('surface-v1/'+batch.geometry),{signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw new Error('Surface geometry unavailable');
      const compressed=await response.blob();
      stats.downloadBytes=(stats.downloadBytes||0)+compressed.size;
      const stream=compressed.stream().pipeThrough(new DecompressionStream('gzip'));
      const vertices=new Float32Array(await new Response(stream).arrayBuffer());
      // Source batches contain XYZ and baked texture UV. Projection only needs XYZ.
      const positions=new Float32Array(batch.vertices*3);
      for(let src=0,dst=0;dst<positions.length;src+=5,dst+=3){
        positions[dst]=vertices[src];positions[dst+1]=vertices[src+1];positions[dst+2]=vertices[src+2];
      }
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
      record.group.add(new THREE.Mesh(geometry,rangeMaterial));
    }));}cache.set(tile.id,record);return record;}catch(error){dispose(record);throw error;}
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
  // Raise the moving camera by 50 cm. Projection must still originate at
  // the actual capture position, otherwise photographs slide against the mesh.
  const TRAVEL_EYE_OFFSET = 0.5;
  const panoEyeZ=s=>(Number.isFinite(s.z)?s.z:0);
  const eyeZ=s=>(Number.isFinite(s.z)?s.z:(Number.isFinite(s.floor)?s.floor:0))+TRAVEL_EYE_OFFSET;
  async function flyRoute(ids,pose,T,stats,onStart){if(lost)throw new Error('Surface renderer context lost');
    const centers=pose.cameraPath||ids.map(id=>S[id]);
    const points=centers.map(s=>({x:s.x,y:s.y,z:eyeZ(s)}));
    const lengths=[0];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];lengths.push(lengths.at(-1)+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));}
    const total=lengths.at(-1);
    // A bend without a safe capture is a camera stop on the same mesh.
    const stops=[0,...centers.flatMap((p,i)=>p.pause && i>0 && i<centers.length-1?[i]:[]),centers.length-1];
    const legs=[];
    let duration=0;
    for(let i=1;i<stops.length;i++){
      const from=lengths[stops[i-1]],to=lengths[stops[i]];
      const moveMs=Math.max(900,Math.min(8000,Math.round((to-from)*200)));
      const stop=centers[stops[i]],holdMs=i<stops.length-1?(stop.holdMs||300):0;
      const photoId=stop.photoId==null?null:Number(stop.photoId);
      legs.push({start:duration,moveMs,from,to,holdMs,photoId});
      duration+=moveMs+holdMs;
    }
    stats.onPathPauses=stops.length-2;
    const y=pose.yaw*Math.PI/180,p=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p)),target=new THREE.Vector3();
    const at=d=>{let k=0;while(k<points.length-2&&d>=lengths[k+1])k++;const u=Math.min(1,(d-lengths[k])/(lengths[k+1]-lengths[k]||1)),a=points[k],b=points[k+1];return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,progress:total>0?d/total:1,segmentProgress:u,nextIndex:k+1,segment:k};};
    stats.renderer='panorama-projected-surface';stats.eyeHeightOffset=TRAVEL_EYE_OFFSET;stats.targetFlightMs=duration;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;
    const begin=performance.now();panoramaBlobs.clear();

    // These are projectors only. Their positions never enter the camera path.
    const startId=ids[0],endId=ids.at(-1);
    const anchors=[{id:startId,d:0}];
    const keep=new Set([startId,endId]);
    const count=Math.min(mobile?8:12,Math.max(0,Math.ceil(total/4)-1));
    const spacing=total/(count+1);
    const candidates=new Map();
    for(const scan of S){
      if(!count)break;
      if(!scan||keep.has(scan.id))continue;
      for(let k=0;k<points.length-1;k++){
        const a=points[k],b=points[k+1],length=lengths[k+1]-lengths[k];
        if(length<.001)continue;
        const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
        const x=scan.x-a.x,y=scan.y-a.y,z=eyeZ(scan)-a.z;
        const u=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/(length*length)));
        const offPath=Math.hypot(x-u*dx,y-u*dy,2*(z-u*dz));
        if(Math.abs(z-u*dz)>1.25||offPath>4.5)continue;
        const d=lengths[k]+u*length,slot=Math.round(d/spacing);
        if(slot<1||slot>count)continue;
        const score=offPath+Math.abs(d-slot*spacing);
        if(!candidates.has(slot)||score<candidates.get(slot).score)candidates.set(slot,{id:scan.id,d,score});
      }
    }
    for(const anchor of [...candidates.values()].sort((a,b)=>a.d-b.d)){
      if(!keep.has(anchor.id)){anchors.push(anchor);keep.add(anchor.id);}
    }
    anchors.push({id:endId,d:total});
    const inspectionIds=[...new Set(legs.map(l=>l.photoId).filter(id=>id!=null && S[id]))];
    for(const id of inspectionIds)keep.add(id);
    for(const [id,p] of panoramas)if(!keep.has(id)){
      p.atlas.dispose();panoramas.delete(id);
    }
    async function preparePhotos(){
      await Promise.all([...new Set([startId,endId])].map(id=>panorama(id,stats)));
      for(const id of inspectionIds){
        if(id!==startId && id!==endId){
          try{await panorama(id,stats,mobile?256:384);}catch{/* Keep the on-route view if the photo is unavailable. */}
        }
      }
      const intermediate=anchors.slice(1,-1);
      for(let i=0;i<intermediate.length;i+=2){
        await Promise.all(intermediate.slice(i,i+2).map(async anchor=>{
          try{await panorama(anchor.id,stats,mobile?256:(intermediate.length<=5?512:384));}
          catch{anchor.missing=true;}
        }));
      }
    }
    // A partial mesh or a small GPU budget can still support a continuous dolly.
    const geometryReady=prewarm(points,stats).then(()=>true,error=>{
      stats.rangeFallback=String(error.message||error);
      return false;
    });
    const [hasGeometry]=await Promise.all([geometryReady,preparePhotos()]);
    const photos=anchors.filter(a=>!a.missing);
    holdView.visible=false;stats.instructionPhotos=[];
    let pairIndex=-1;
    stats.photoScans=photos.map(a=>a.id);
    stats.pathVertices=points.length;
    stats.peakTotalGpuBytes=(stats.peakGpuBytes||0)+[...panoramas.values()].reduce((sum,p)=>sum+p.bytes,0);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
    const draw=point=>{
      resize(pose.hfov);
      const ramp=Math.min(1,Math.max(0,Math.min(point.progress,1-point.progress)*total/.75));
      const lift=ramp*ramp*(3-2*ramp);
      const cameraZ=point.z-TRAVEL_EYE_OFFSET*(1-lift);
      camera.position.set(point.x,point.y,cameraZ);
      const nextIndex=point.nextIndex||1,next=points[nextIndex],previous=points[nextIndex-1];
      // A centered tangent starts a turn before the corner and finishes it
      // after the corner. Keep the camera itself on the walkable polyline.
      const d=point.progress*total;
      const window=Math.min(1.2,d,total-d);
      const ahead=at(d+window),behind=at(d-window);
      direction.set(ahead.x-behind.x,ahead.y-behind.y,ahead.z-behind.z);
      if(direction.lengthSq()<1e-8)direction.set(next.x-previous.x,next.y-previous.y,next.z-previous.z);
      if(direction.lengthSq()<1e-8)direction.set(Math.cos(y),-Math.sin(y),0);
      direction.normalize();
      const yaw=Math.atan2(-direction.y,direction.x),pitch=Math.atan2(direction.z,Math.hypot(direction.x,direction.y));
      flightPose.yaw=yaw*180/Math.PI;flightPose.pitch=pitch*180/Math.PI;
      camera.lookAt(target.copy(camera.position).add(direction));
      bgUniforms.uForward.value.copy(direction);bgUniforms.uRight.value.set(-Math.sin(yaw),-Math.cos(yaw),0);bgUniforms.uUp.value.crossVectors(bgUniforms.uRight.value,direction).normalize();
      bgUniforms.uTan.value.set(Math.tan(pose.hfov*Math.PI/360),Math.tan(pose.hfov*Math.PI/360)/camera.aspect);
      let index=Math.max(0,pairIndex);
      while(index<photos.length-2 && d>=photos[index+1].d)index++;
      if(index!==pairIndex){
        applyPair(photos[index].id,photos[index+1].id,stats);
        pairIndex=index;
      }
      panoUniforms.uBlend.value=(d-photos[index].d)/(photos[index+1].d-photos[index].d||1);
      renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(onPose)onPose({...point,z:cameraZ},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(renderer.compileAsync){await renderer.compileAsync(depthScene,camera);await renderer.compileAsync(scene,camera);}
    for(const p of panoramas.values()){renderer.initTexture(p.atlas);}
    for(const anchor of photos){
      const photo=panoramas.get(anchor.id);
      if(hasGeometry){captureBounds(anchor.id);}
      else if(!photo.bounds){photo.bounds=[30,30,60,30,30,1.6];photo.estimatedBounds=true;}
    }
    draw(at(0));
    stats.prepareMs=Math.round(performance.now()-begin);
    el.style.display='block';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(onStart)onStart();
    try{await new Promise((resolve,reject)=>{const started=performance.now();let frames=0;
      const tick=now=>{try{if(lost)throw new Error('Surface renderer context lost');const elapsed=now-started;
        const t=Math.min(1,elapsed/duration);
        const leg=legs.findLast(leg=>leg.start<=elapsed)||legs[0];
        const u=Math.min(1,Math.max(0,(elapsed-leg.start)/leg.moveMs));
        // Ease into a constant-speed dolly, then brake before the scan.
        const ramp=.2;
        const travel=u<ramp?u*u/(2*ramp):u>1-ramp?1-ramp-(1-u)*(1-u)/(2*ramp):u-ramp/2;
        const point=at(u===1?leg.to:leg.from+(leg.to-leg.from)*(travel/(1-ramp)));

        const held=elapsed-leg.start-leg.moveMs;
        holdView.visible=leg.holdMs>0 && held>=0 && leg.photoId!=null && panoramas.has(leg.photoId);
        if(holdView.visible){
          holdUniforms.uPhoto.value=panoramas.get(leg.photoId).atlas;
          holdUniforms.uPhotoYaw.value=(S[leg.photoId].panoYaw||0)*Math.PI/180;
          holdUniforms.uOpacity.value=Math.min(1,held/180,(leg.holdMs-held)/180);
          if(stats.instructionPhotos.at(-1)!==leg.photoId)stats.instructionPhotos.push(leg.photoId);
        }
        draw(point);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(elapsed);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return ()=>{el.style.display='none';panoramaBlobs.clear();if(onPose)onPose(null);};
    }catch(error){el.style.display='none';if(onPose)onPose(null);throw error;}
  }
  return{flyRoute};
}
