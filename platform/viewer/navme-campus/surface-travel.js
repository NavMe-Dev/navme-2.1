import * as THREE from './vendor/three.module.min.js';

// Render the captured surfaces at their original world positions during travel.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose}){
  const response=await fetch(assetUrl('surface-v1/manifest.json'));
  if(!response.ok)throw new Error('Textured surface manifest unavailable');
  const manifest=await response.json(),cache=new Map();
  const sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]})));
  const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.5));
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
      p/=max(z,.00001);vec2 uv=clamp(vec2((p.x+1.)*.5,(1.-p.y)*.5),vec2(.0015),vec2(.9985));
      return (vec2(mod(face,3.),floor(face/3.))+uv)/vec2(3.,2.);
    }
  `;
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB;uniform float uYawA,uYawB,uBlend;
    ${cubeCoordinates}
    vec3 navCube(sampler2D atlas,float yaw,vec3 d){return texture2D(atlas,cubeUV(yaw,d)).rgb;}
  `;
  // A route atlas adds photograph detail to walkable surfaces. Its coordinates
  // depend only on the mesh position and fixed scan poses throughout a leg.
  const groundUniforms={
    routeAtlas:{value:null},routeEyes:{value:Array.from({length:14},()=>new THREE.Vector3())},
    routeYaw:{value:new Float32Array(14)},routeCount:{value:0},routeGrid:{value:new THREE.Vector2()}
  };
  function prepareGroundPhotos(photos){
    const columns=Math.ceil(Math.sqrt(photos.length)),rows=Math.ceil(photos.length/columns);
    const size=Math.min(mobile?192:384,Math.floor(renderer.capabilities.maxTextureSize/Math.max(3*columns,2*rows)));
    const canvas=document.createElement('canvas');
    canvas.width=3*columns*size;canvas.height=2*rows*size;
    const ctx=canvas.getContext('2d');
    photos.forEach(({id},i)=>{
      const scan=S[id];
      ctx.drawImage(panoramas.get(id).atlas.image,(i%columns)*3*size,Math.floor(i/columns)*2*size,3*size,2*size);
      groundUniforms.routeEyes.value[i].set(scan.x,scan.y,eyeZ(scan));
      groundUniforms.routeYaw.value[i]=(scan.panoYaw||0)*Math.PI/180;
    });
    groundUniforms.routeGrid.value.set(columns,rows);
    groundUniforms.routeCount.value=photos.length;
    const atlas=new THREE.CanvasTexture(canvas);
    atlas.flipY=false;atlas.colorSpace=THREE.SRGBColorSpace;
    atlas.generateMipmaps=false;atlas.minFilter=THREE.LinearFilter;
    groundUniforms.routeAtlas.value?.dispose();groundUniforms.routeAtlas.value=atlas;
    renderer.initTexture(atlas);
    return canvas.width*canvas.height*4;
  }
  function worldMaterial(texture){
    const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,groundUniforms);
      shader.vertexShader='varying vec3 routePosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nroutePosition=(modelMatrix*vec4(position,1.)).xyz;');
      shader.fragmentShader=`varying vec3 routePosition;
        uniform sampler2D routeAtlas;uniform vec3 routeEyes[14];uniform float routeYaw[14];
        uniform int routeCount;uniform vec2 routeGrid;
        ${cubeCoordinates}
        vec3 routePhoto(int i,vec3 dir){
          vec2 cell=vec2(mod(float(i),routeGrid.x),floor(float(i)/routeGrid.x));
          return texture2D(routeAtlas,(cell+cubeUV(routeYaw[i],dir))/routeGrid).rgb;
        }
      `+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        vec3 normalArea=cross(dFdx(routePosition),dFdy(routePosition));
        float flatness=abs(normalArea.z)/max(length(normalArea),1e-10);
        if(flatness>.85){
          float weight=0.;vec3 color=vec3(0.);
          for(int i=0;i<14;i++){
            if(i>=routeCount)break;
            vec3 dir=routePosition-routeEyes[i];
            float d2=dot(dir,dir);
            float coverage=smoothstep(.75,1.2,-dir.z)*(1.-smoothstep(2.4,3.3,-dir.z))*(1.-smoothstep(25.,64.,d2));
            if(coverage>0.){
              float w=coverage/max(.01,d2*d2*d2);
              color+=w*routePhoto(i,dir);weight+=w;
            }
          }
          float detail=smoothstep(.00001,.0001,weight)*smoothstep(.85,.96,flatness);
          diffuseColor.rgb=mix(diffuseColor.rgb,color/max(weight,1e-10),detail);
        }`);
    };
    return mat;
  }
  const bgUniforms={...panoUniforms,
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;
      ${panoGLSL}
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        // A distant backdrop covers missing scan surfaces. Its direction
        // follows camera rotation only, like a skybox.
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,ray),navCube(uNavB,uYawB,ray),
          smoothstep(.38,.62,uBlend)),1.);
        #include <colorspace_fragment>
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
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;
    panoUniforms.uYawA.value=(S[a].panoYaw||0)*Math.PI/180;panoUniforms.uYawB.value=(S[b].panoYaw||0)*Math.PI/180;
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  let textureSize=mobile?384:768;
  const gpu=t=>t.batches.reduce((n,b)=>n+(b.vertices*20)+textureSize*textureSize*4,0);
  function select(p){return sections.filter(t=>distance(t,p)<(mobile?8:12));}
  function dispose(record){world.remove(record.group);for(const mesh of record.group.children){mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();}}
  async function fetchBatch(batch,stats){
    const fetchFile=async name=>{const r=await fetch(assetUrl('surface-v1/'+name),{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('Surface download failed');return r;};
    const [geometry,texture]=await Promise.all([fetchFile(batch.geometry).then(r=>r.arrayBuffer()),fetchFile(batch.texture).then(r=>r.blob())]);
    stats.downloadBytes=(stats.downloadBytes||0)+batch.bytes;return{geometry,texture};
  }
  async function prewarm(points,stats){
    const candidates=new Map();
    for(let i=0;i<points.length;i++){const a=points[i],b=points[Math.min(i+1,points.length-1)],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/1));
      for(let j=0;j<=steps;j++){const u=j/steps;for(const tile of select({x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u}))candidates.set(tile.id,tile);}}
    const queue=[...candidates.values()];
    const budget=(mobile?48:160)*1024*1024,previousSize=textureSize;
    const sizes=mobile?[384,256,128]:[768,512,256,128];
    for(const size of sizes){textureSize=size;if(queue.reduce((n,t)=>n+gpu(t),0)<=budget)break;}
    if(textureSize!==previousSize){for(const record of cache.values())dispose(record);cache.clear();}
    stats.meshTextureSize=textureSize;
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
    for(const record of cache.values()){record.group.visible=true;for(const mesh of record.group.children)renderer.initTexture(mesh.material.map);}
    stats.loadedTiles=[...cache.keys()];stats.routeMeshReady=true;
    stats.peakGpuBytes=[...cache.values()].reduce((n,r)=>n+r.gpuBytes,0);
  }

  async function load(tile,stats){if(cache.has(tile.id))return cache.get(tile.id);
    const record={group:new THREE.Group(),gpuBytes:gpu(tile)};record.group.visible=false;world.add(record.group);
    try{for(let i=0;i<tile.batches.length;i+=3){await Promise.all(tile.batches.slice(i,i+3).map(async batch=>{
      const data=await fetchBatch(batch,stats);
      const url=URL.createObjectURL(data.texture);let buffer,texture;
      try{[buffer,texture]=await Promise.all([
        new Response(new Blob([data.geometry]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
        new THREE.TextureLoader().loadAsync(url)]);}finally{URL.revokeObjectURL(url);}
      // Downsample before the first GPU upload. Panorama endpoints stay unchanged.
      const image=texture.image,w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
      if(Math.max(w,h)>textureSize){const scale=textureSize/Math.max(w,h),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);texture.image=canvas;texture.needsUpdate=true;}
      texture.colorSpace=THREE.SRGBColorSpace;texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.anisotropy=1;
      const interleaved=new THREE.InterleavedBuffer(new Float32Array(buffer),5),g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.InterleavedBufferAttribute(interleaved,3,0));g.setAttribute('uv',new THREE.InterleavedBufferAttribute(interleaved,2,3));
      record.group.add(new THREE.Mesh(g,worldMaterial(texture)));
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
  // Campus route Z tracks the walkable surface. Use the same eye height
  // for the translated camera and the photos projected onto that surface.
  const TRAVEL_EYE_OFFSET = 1.6;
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
    stats.eyeHeightOffset=TRAVEL_EYE_OFFSET;stats.targetFlightMs=duration;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;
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
    // Panorama coverage remains available if a route mesh cannot be prepared.
    const geometryReady=prewarm(points,stats).then(()=>true,error=>{
      stats.rangeFallback=String(error.message||error);
      return false;
    });
    const [hasGeometry]=await Promise.all([geometryReady,preparePhotos()]);
    world.visible=hasGeometry;
    stats.renderer=hasGeometry?'fixed-textured-mesh':'panorama-backdrop';
    const photos=anchors.filter(a=>!a.missing);
    const detailBytes=hasGeometry?prepareGroundPhotos(photos):0;
    holdView.visible=false;stats.instructionPhotos=[];
    let pairIndex=-1;
    stats.photoScans=photos.map(a=>a.id);
    stats.pathVertices=points.length;
    stats.peakTotalGpuBytes=detailBytes+(stats.peakGpuBytes||0)+[...panoramas.values()].reduce((sum,p)=>sum+p.bytes,0);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
    const draw=point=>{
      resize(pose.hfov);
      const cameraZ=point.z;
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
      while(!hasGeometry && index<photos.length-2 && d>=photos[index+1].d)index++;
      if(index!==pairIndex){
        applyPair(photos[index].id,hasGeometry?startId:photos[index+1].id,stats);
        pairIndex=index;
      }
      panoUniforms.uBlend.value=hasGeometry?point.progress:(d-photos[index].d)/(photos[index+1].d-photos[index].d||1);
      // Hand off to the stationary viewer at the photographed pose. Only the
      // endpoint photo overlays the mesh, with its original angular mapping.
      const endpointDistance=Math.min(d,total-d);
      const fadeDistance=Math.min(.5,total*.12);
      if(fadeDistance>0 && endpointDistance<fadeDistance){
        const id=d<total*.5?startId:endId;
        holdView.visible=true;
        holdUniforms.uPhoto.value=panoramas.get(id).atlas;
        holdUniforms.uPhotoYaw.value=(S[id].panoYaw||0)*Math.PI/180;
        holdUniforms.uOpacity.value=1-endpointDistance/fadeDistance;
      }
      renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(onPose)onPose({...point,z:cameraZ},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(renderer.compileAsync)await renderer.compileAsync(scene,camera);
    for(const p of panoramas.values())renderer.initTexture(p.atlas);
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
