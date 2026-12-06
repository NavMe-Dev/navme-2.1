import * as THREE from './vendor/three.module.min.js';

// Use the scanned corridor as a projection surface for the two instruction panoramas.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose,loadDepth}){
  const response=await fetch(assetUrl('surface-v1/manifest.json'));
  if(!response.ok)throw new Error('Textured surface manifest unavailable');
  const manifest=await response.json(),cache=new Map();
  const sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]})));
  const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.5));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#15171b');
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uDepthA:{value:null},uDepthB:{value:null},uEyeA:{value:new THREE.Vector3()},uEyeB:{value:new THREE.Vector3()},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0},uPatchFlight:{value:0}};
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB,uDepthA,uDepthB;
    uniform vec3 uEyeA,uEyeB;uniform float uYawA,uYawB,uBlend,uPatchFlight;
    vec3 navCube(sampler2D atlas,float yaw,vec3 d){
      float c=cos(yaw),s=sin(yaw);d=vec3(c*d.x-s*d.y,s*d.x+c*d.y,d.z);
      vec3 a=abs(d);float face,z;vec2 p;
      if(a.x>=a.y&&a.x>=a.z){if(d.x>0.){face=0.;z=d.x;p=vec2(-d.y,d.z);}else{face=2.;z=-d.x;p=vec2(d.y,d.z);}}
      else if(a.y>=a.z){if(d.y<0.){face=1.;z=-d.y;p=vec2(-d.x,d.z);}else{face=3.;z=d.y;p=vec2(d.x,d.z);}}
      else{if(d.z>0.){face=4.;z=d.z;p=vec2(-d.y,-d.x);}else{face=5.;z=-d.z;p=vec2(-d.y,d.x);}}
      p/=max(z,.00001);vec2 uv=clamp(vec2((p.x+1.)*.5,(1.-p.y)*.5),vec2(.0015),vec2(.9985));
      return texture2D(atlas,(vec2(mod(face,3.),floor(face/3.))+uv)/vec2(3.,2.)).rgb;
    }
    // Each half-metre surface cell contains two triangles. Its world-space
    // coordinates keep the handoff attached to the wall as the camera turns.
    float patchBlend(vec3 world,vec3 normal,float progress){
      vec3 n=abs(normal);
      vec2 plane=n.z>=max(n.x,n.y)?world.xy:(n.x>=n.y?world.yz:world.xz);
      vec2 grid=plane*2.,cell=floor(grid),local=fract(grid);
      float triangle=step(1.,local.x+local.y);
      vec3 seed=fract(vec3(cell,triangle)*vec3(.1031,.1030,.0973));
      seed+=dot(seed,seed.yzx+33.33);
      float center=.22+.56*fract((seed.x+seed.y)*seed.z);
      return smoothstep(center-.16,center+.16,progress);
    }
    float navVisible(sampler2D depth,vec3 ray){
      float len=length(ray);vec2 uv=vec2((atan(-ray.y,ray.x)+3.14159265)/6.2831853,(1.5707963-asin(clamp(ray.z/max(len,.00001),-1.,1.)))/3.14159265);
      float distance=texture2D(depth,uv).r;
      return distance<=0.?1.:1.-smoothstep(.35+distance*.03,.8+distance*.08,abs(len-distance));
    }
  `;
  const photoMaterial=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    uniforms:panoUniforms,
    vertexShader:`
      varying vec3 vWorld;
      void main(){
        vWorld=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:`varying vec3 vWorld;
      ${panoGLSL}
      void main(){
        vec3 rayA=vWorld-uEyeA,rayB=vWorld-uEyeB;
        // Prefer a photo captured on the visible side of this wall. Where depth
        // is known, also reject pixels hidden behind a nearer captured surface.
        vec3 n=cross(dFdx(vWorld),dFdy(vWorld));
        n/=max(length(n),.000001);
        if(dot(n,cameraPosition-vWorld)<0.) n=-n;
        float va=mix(.8,1.,smoothstep(-.02,.15,dot(n,-normalize(rayA))))*navVisible(uDepthA,rayA);
        float vb=mix(.8,1.,smoothstep(-.02,.15,dot(n,-normalize(rayB))))*navVisible(uDepthB,rayB);
        float t=uPatchFlight>.5?patchBlend(vWorld,n,uBlend):smoothstep(.18,.82,uBlend);
        float wa=(1.-t)*va,wb=t*vb;
        float blend=(wb+.001*t)/(wa+wb+.001);
        // When crossing an open doorway the scan mesh can contain a thin face
        // almost touching the lens. Limit reprojection there to avoid stretched pixels.
        vec3 sight=vWorld-cameraPosition;
        float range=length(sight);
        sight/=max(range,.00001);
        vec3 offsetA=cameraPosition-uEyeA,offsetB=cameraPosition-uEyeB;
        // Bound angular displacement when a photo has no observation behind a
        // nearby object. Distant, well-covered surfaces keep their true parallax.
        float guard=uPatchFlight>.5?1.3:3.;
        vec3 dirA=sight*max(range,guard*length(offsetA))+offsetA;
        vec3 dirB=sight*max(range,guard*length(offsetB))+offsetB;
        // A shared surface point registers the two photographs as the camera
        // advances. Only clamp parallax for grazing or back-projected surfaces.
        float road=smoothstep(.65,.9,n.z)*step(vWorld.z,cameraPosition.z-.15);
        float frontA=smoothstep(.35,.8,dot(sight,normalize(rayA)));
        float frontB=smoothstep(.35,.8,dot(sight,normalize(rayB)));
        dirA=mix(dirA,rayA,max(road,frontA*va));
        dirB=mix(dirB,rayB,max(road,frontB*vb));
        blend=mix(blend,smoothstep(.2,.8,uBlend),road);
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,dirA),navCube(uNavB,uYawB,dirB),blend),1.);
        #include <colorspace_fragment>
      }`
  });
  const bgUniforms={...panoUniforms,uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()},uEyeHeight:{value:1.6}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;uniform float uEyeHeight;${panoGLSL}
      void main(){vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        // In gaps in the scanned road, intersect the view ray with a local
        // ground plane. Both panoramas then refer to the same piece of pavement.
        float groundRange=clamp(uEyeHeight/max(-ray.z,.001),.3,45.);
        float range=mix(45.,groundRange,smoothstep(.04,.2,-ray.z));
        vec3 world=cameraPosition+ray*range;
        vec3 dirA=world-uEyeA,dirB=world-uEyeB;
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,dirA),navCube(uNavB,uYawB,dirB),smoothstep(.05,.95,uBlend)),1.);
        #include <colorspace_fragment>
      }`}));background.frustumCulled=false;background.renderOrder=-1000;scene.add(background);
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
    if(existing){existing.atlas.dispose();existing.depth.dispose();panoramas.delete(id);}
    const [blobs,depth]=await Promise.all([warmPanorama(id,stats),loadDepth(id,false).catch(()=>null)]);
    const canvas=document.createElement('canvas');canvas.width=3*faceSize;canvas.height=2*faceSize;const ctx=canvas.getContext('2d');
    for(let i=0;i<6;i++){const bitmap=await createImageBitmap(blobs[i]);ctx.drawImage(bitmap,(i%3)*faceSize,Math.floor(i/3)*faceSize,faceSize,faceSize);bitmap.close();}
    const atlas=new THREE.CanvasTexture(canvas);atlas.flipY=false;atlas.colorSpace=THREE.SRGBColorSpace;atlas.generateMipmaps=false;atlas.minFilter=THREE.LinearFilter;
    const hasDepth=depth&&depth.d.some(value=>value!==0);
    const values=hasDepth?Float32Array.from(depth.d,value=>value*depth.unit):new Float32Array(1);
    if(!hasDepth)stats.missingDepthScans=(stats.missingDepthScans||[]).concat(id);
    const dt=new THREE.DataTexture(values,hasDepth?depth.W:1,hasDepth?depth.H:1,THREE.RedFormat,THREE.FloatType);dt.minFilter=dt.magFilter=THREE.NearestFilter;dt.needsUpdate=true;
    const result={atlas,depth:dt,faceSize,bytes:canvas.width*canvas.height*4+values.byteLength};panoramas.set(id,result);return result;
  }
  function applyPair(a,b,stats){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    stats.panoramaPairs=(stats.panoramaPairs||[]).concat([[a,b]]);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;panoUniforms.uDepthA.value=pa.depth;panoUniforms.uDepthB.value=pb.depth;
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
    scene.remove(record.group);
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
    const record={group:new THREE.Group(),gpuBytes:gpu(tile)};record.group.visible=false;scene.add(record.group);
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
      record.group.add(new THREE.Mesh(geometry,photoMaterial));
    }));}cache.set(tile.id,record);return record;}catch(error){dispose(record);throw error;}
  }
  let viewportKey="";
  function resize(hfov){const key=[host.clientWidth,host.clientHeight,hfov].join();if(key===viewportKey)return;viewportKey=key;renderer.setSize(host.clientWidth,host.clientHeight,false);camera.aspect=host.clientWidth/Math.max(1,host.clientHeight);camera.fov=2*Math.atan(Math.tan(hfov*Math.PI/360)/camera.aspect)*180/Math.PI;camera.updateProjectionMatrix();}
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
    const count=Math.min(mobile?8:12,Math.max(0,Math.ceil(total/8)-1));
    for(let i=1;i<=count;i++){
      const d=total*i/(count+1),p=at(d);
      let best=null,score=10;
      for(const scan of S){
        if(!scan||keep.has(scan.id))continue;
        const dz=eyeZ(scan)-p.z;
        if(Math.abs(dz)>1.4)continue;
        const gap=Math.hypot(scan.x-p.x,scan.y-p.y,2*dz);
        if(gap<score){best=scan;score=gap;}
      }
      if(best){anchors.push({id:best.id,d});keep.add(best.id);}
    }
    anchors.push({id:endId,d:total});
    const inspectionIds=[...new Set(legs.map(l=>l.photoId).filter(id=>id!=null && S[id]))];
    for(const id of inspectionIds)keep.add(id);
    for(const [id,p] of panoramas)if(!keep.has(id)){
      p.atlas.dispose();p.depth.dispose();panoramas.delete(id);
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
          try{await panorama(anchor.id,stats,mobile?192:256);}
          catch{anchor.missing=true;}
        }));
      }
    }
    await Promise.all([prewarm(points,stats),preparePhotos()]);
    const photos=anchors.filter(a=>!a.missing);
    holdView.visible=false;stats.instructionPhotos=[];
    let pairIndex=-1;
    panoUniforms.uPatchFlight.value=total>8?1:0;
    stats.photoScans=photos.map(a=>a.id);
    stats.pathVertices=points.length;
    stats.peakTotalGpuBytes=stats.peakGpuBytes+[...panoramas.values()].reduce((sum,p)=>sum+p.bytes,0);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
    let activeSegment=-1;
    const draw=point=>{
      if(point.segment!==activeSegment)activeSegment=point.segment;
      resize(pose.hfov);
      const ramp=Math.min(1,Math.max(0,Math.min(point.progress,1-point.progress)*total/.75));
      const lift=ramp*ramp*(3-2*ramp);
      const cameraZ=point.z-TRAVEL_EYE_OFFSET*(1-lift);
      camera.position.set(point.x,point.y,cameraZ);
      bgUniforms.uEyeHeight.value=1.6+TRAVEL_EYE_OFFSET*lift;
      const nextIndex=point.nextIndex||1,next=points[nextIndex],previous=points[nextIndex-1];
      const ahead=at(Math.min(total,total*point.progress+.8));
      direction.set(ahead.x-point.x,ahead.y-point.y,ahead.z-point.z);
      if(direction.lengthSq()<1e-8)direction.set(next.x-previous.x,next.y-previous.y,next.z-previous.z);
      if(direction.lengthSq()<1e-8)direction.set(Math.cos(y),-Math.sin(y),0);
      direction.normalize();
      const yaw=Math.atan2(-direction.y,direction.x),pitch=Math.atan2(direction.z,Math.hypot(direction.x,direction.y));
      flightPose.yaw=yaw*180/Math.PI;flightPose.pitch=pitch*180/Math.PI;
      camera.lookAt(target.copy(camera.position).add(direction));
      bgUniforms.uForward.value.copy(direction);bgUniforms.uRight.value.set(-Math.sin(yaw),-Math.cos(yaw),0);bgUniforms.uUp.value.crossVectors(bgUniforms.uRight.value,direction).normalize();
      bgUniforms.uTan.value.set(Math.tan(pose.hfov*Math.PI/360),Math.tan(pose.hfov*Math.PI/360)/camera.aspect);
      const d=point.progress*total;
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
    if(renderer.compileAsync)await renderer.compileAsync(scene,camera);
    for(const record of cache.values())for(const mesh of record.group.children)mesh.frustumCulled=false;
    for(const p of panoramas.values()){renderer.initTexture(p.atlas);renderer.initTexture(p.depth);}
    draw(at(0));
    for(const record of cache.values())for(const mesh of record.group.children)mesh.frustumCulled=true;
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
