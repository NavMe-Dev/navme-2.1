import * as THREE from './vendor/three.module.min.js';

// Load the complete route corridor before flying. Panoramas appear only at endpoints.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose,loadDepth}){
  const response=await fetch(assetUrl('surface-v1/manifest.json'));
  if(!response.ok)throw new Error('Textured surface manifest unavailable');
  const manifest=await response.json(),cache=new Map();
  const sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]})));
  const warm=new Map();
  const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.25:1.5));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#15171b');
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uDepthA:{value:null},uDepthB:{value:null},uEyeA:{value:new THREE.Vector3()},uEyeB:{value:new THREE.Vector3()},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0}};
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB,uDepthA,uDepthB;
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
    float navVisible(sampler2D depth,vec3 ray){
      float len=length(ray);vec2 uv=vec2((atan(-ray.y,ray.x)+3.14159265)/6.2831853,(1.5707963-asin(clamp(ray.z/max(len,.00001),-1.,1.)))/3.14159265);
      float distance=texture2D(depth,uv).r;
      return distance<=0.?0.:1.-smoothstep(.35+distance*.03,.8+distance*.08,abs(len-distance));
    }
  `;
  function projectedMaterial(texture){const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
    mat.onBeforeCompile=shader=>{Object.assign(shader.uniforms,panoUniforms);
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vNavWorld;').replace('#include <begin_vertex>','#include <begin_vertex>\nvNavWorld=(modelMatrix*vec4(position,1.)).xyz;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vNavWorld;\n'+panoGLSL).replace('#include <map_fragment>',`#include <map_fragment>
        vec3 rayA=vNavWorld-uEyeA,rayB=vNavWorld-uEyeB;
        float va=navVisible(uDepthA,rayA),vb=navVisible(uDepthB,rayB);
        // Project both panoramas throughout the flight. Depth visibility prevents
        // painting through walls; uncovered areas retain their original mesh texture.
        float blend=smoothstep(.05,.95,uBlend);
        float departure=1.-smoothstep(0.,.12,uBlend);
        float arrival=smoothstep(.88,1.,uBlend);
        float wa=(1.-blend)*mix(va,1.,departure);
        float wb=blend*mix(vb,1.,arrival);
        float support=wa+wb;
        vec3 projected=(navCube(uNavA,uYawA,rayA)*wa+navCube(uNavB,uYawB,rayB)*wb)/max(support,.00001);
        diffuseColor.rgb=mix(diffuseColor.rgb,projected,clamp(support,0.,1.));
      `);};mat.customProgramCacheKey=()=> 'navme-pano-projection-v3';return mat;
  }
  const bgUniforms={...panoUniforms,uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;${panoGLSL}
      void main(){vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        gl_FragColor=vec4(mix(navCube(uNavA,uYawA,ray),navCube(uNavB,uYawB,ray),smoothstep(.05,.95,uBlend)),1.);
        #include <colorspace_fragment>
      }`}));background.frustumCulled=false;background.renderOrder=-1000;scene.add(background);
  async function warmPanorama(id,stats){if(panoramaBlobs.has(id))return panoramaBlobs.get(id);
    const faces=await Promise.all(faceNames.map(async f=>{const r=await fetch(assetUrl('tiles/'+String(id).padStart(3,'0')+'/1/'+f+'0_0.webp'),{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('Panorama face unavailable');return r.blob();}));
    stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+faces.reduce((n,b)=>n+b.size,0);panoramaBlobs.set(id,faces);return faces;
  }
  async function panorama(id,stats){if(panoramas.has(id))return panoramas.get(id);
    const [blobs,depth]=await Promise.all([warmPanorama(id,stats),loadDepth(id,false).catch(()=>null)]);
    const canvas=document.createElement('canvas');canvas.width=1536;canvas.height=1024;const ctx=canvas.getContext('2d');
    for(let i=0;i<6;i++){const bitmap=await createImageBitmap(blobs[i]);ctx.drawImage(bitmap,(i%3)*512,Math.floor(i/3)*512,512,512);bitmap.close();}
    const atlas=new THREE.CanvasTexture(canvas);atlas.flipY=false;atlas.colorSpace=THREE.SRGBColorSpace;atlas.generateMipmaps=false;atlas.minFilter=THREE.LinearFilter;
    const values=new Float32Array(depth?depth.W*depth.H:1);if(depth){for(let i=0;i<values.length;i++)values[i]=depth.d[i]*depth.unit;}else{stats.missingDepthScans=(stats.missingDepthScans||[]).concat(id);}
    const dt=new THREE.DataTexture(values,depth?depth.W:1,depth?depth.H:1,THREE.RedFormat,THREE.FloatType);dt.minFilter=dt.magFilter=THREE.NearestFilter;dt.needsUpdate=true;
    const result={atlas,depth:dt,bytes:canvas.width*canvas.height*4+values.byteLength};panoramas.set(id,result);return result;
  }
  function applyPair(a,b,stats){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    stats.panoramaPairs=(stats.panoramaPairs||[]).concat([[a,b]]);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;panoUniforms.uDepthA.value=pa.depth;panoUniforms.uDepthB.value=pb.depth;
    panoUniforms.uEyeA.value.set(S[a].x,S[a].y,panoEyeZ(S[a]));panoUniforms.uEyeB.value.set(S[b].x,S[b].y,panoEyeZ(S[b]));
    panoUniforms.uYawA.value=(S[a].panoYaw||0)*Math.PI/180;panoUniforms.uYawB.value=(S[b].panoYaw||0)*Math.PI/180;
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  async function pair(a,b,stats){for(const [id,p] of panoramas)if(id!==a&&id!==b){p.atlas.dispose();p.depth.dispose();panoramas.delete(id);}
    const [pa,pb]=await Promise.all([panorama(a,stats),panorama(b,stats)]);
    applyPair(a,b,stats);
    stats.peakTotalGpuBytes=Math.max(stats.peakTotalGpuBytes||0,pa.bytes+pb.bytes+[...cache.values()].reduce((n,r)=>n+r.gpuBytes,0));
  }

  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  let textureSize=mobile?384:768;
  const gpu=t=>t.batches.reduce((n,b)=>n+(b.vertices*20)+textureSize*textureSize*4,0);
  function select(p){return sections.filter(t=>distance(t,p)<12);}
  function dispose(record){scene.remove(record.group);for(const mesh of record.group.children){mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();}}
  async function fetchBatch(batch,stats){
    const fetchFile=async name=>{const r=await fetch(assetUrl('surface-v1/'+name),{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('Surface download failed');return r;};
    const [geometry,texture]=await Promise.all([fetchFile(batch.geometry).then(r=>r.arrayBuffer()),fetchFile(batch.texture).then(r=>r.blob())]);
    stats.downloadBytes=(stats.downloadBytes||0)+batch.bytes;return{geometry,texture};
  }
  async function prewarm(points,stats){
    warm.clear();const candidates=new Map();
    for(let i=0;i<points.length;i++){const a=points[i],b=points[Math.min(i+1,points.length-1)],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/1));
      for(let j=0;j<=steps;j++){const u=j/steps;for(const tile of select({x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u}))candidates.set(tile.id,tile);}}
    const queue=[...candidates.values()];
    const budget=(mobile?48:160)*1024*1024,previousSize=textureSize;
    const sizes=mobile?[384,256,128]:[768,512,256,128];
    for(const size of sizes){textureSize=size;if(queue.reduce((n,t)=>n+gpu(t),0)<=budget)break;}
    if(textureSize!==previousSize){for(const record of cache.values())dispose(record);cache.clear();}
    const routeGpuBytes=queue.reduce((n,t)=>n+gpu(t),0);
    stats.meshTextureSize=textureSize;
    if(routeGpuBytes>budget)throw new Error("Route mesh geometry exceeds this device's memory budget");
    if(!queue.length)throw new Error("No textured mesh coverage along this route");
    stats.prefetchBytes=queue.reduce((n,t)=>n+t.batches[0].bytes,0);
    // Decode and upload in bounded batches, retaining every route section until arrival.
    const keep=new Set(candidates.keys());
    for(const [id,record] of cache)if(!keep.has(id)){dispose(record);cache.delete(id);}
    for(let i=0;i<queue.length;i+=(mobile?2:6))await Promise.all(queue.slice(i,i+(mobile?2:6)).map(tile=>load(tile,stats)));
    for(const record of cache.values()){record.group.visible=true;for(const mesh of record.group.children)renderer.initTexture(mesh.material.map);}
    stats.loadedTiles=[...cache.keys()];stats.routeMeshReady=true;
    stats.peakGpuBytes=[...cache.values()].reduce((n,r)=>n+r.gpuBytes,0);
  }

  async function load(tile,stats){if(cache.has(tile.id))return cache.get(tile.id);
    const record={group:new THREE.Group(),gpuBytes:gpu(tile)};record.group.visible=false;scene.add(record.group);
    try{for(let i=0;i<tile.batches.length;i+=3){await Promise.all(tile.batches.slice(i,i+3).map(async batch=>{
      const data=warm.get(tile.id)||await fetchBatch(batch,stats);warm.delete(tile.id);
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
      record.group.add(new THREE.Mesh(g,projectedMaterial(texture)));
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
    const points=ids.map(id=>{const s=S[id];if(!s)throw new Error('Invalid surface route');return{x:s.x,y:s.y,z:eyeZ(s)};});
    const lengths=[0];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];lengths.push(lengths.at(-1)+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));}
    const total=lengths.at(-1),duration=total<=8?900:2000,y=pose.yaw*Math.PI/180,p=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p)),target=new THREE.Vector3();
    const at=d=>{let k=0;while(k<points.length-2&&d>=lengths[k+1])k++;const u=Math.min(1,(d-lengths[k])/(lengths[k+1]-lengths[k]||1)),a=points[k],b=points[k+1];return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,progress:total>0?d/total:1,segmentProgress:u,nextIndex:k+1,segment:k};};
    stats.renderer='panorama-projected-surface';stats.eyeHeightOffset=TRAVEL_EYE_OFFSET;stats.targetFlightMs=duration;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;
    const begin=performance.now();panoramaBlobs.clear();

    // The route's intermediate vertices guide geometry travel only. Imagery belongs to instruction endpoints.
    const endpoints=[ids[0],ids.at(-1)];
    const routePanos=[...new Set(endpoints)];
    await Promise.all([prewarm(points,stats),...routePanos.map(id=>panorama(id,stats))]);
    for(const [id,p] of panoramas)if(!routePanos.includes(id)){p.atlas.dispose();p.depth.dispose();panoramas.delete(id);}
    applyPair(ids[0],ids.at(-1),stats);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
    let activeSegment=-1;
    const draw=point=>{
      if(point.segment!==activeSegment)activeSegment=point.segment;
      resize(pose.hfov);camera.position.set(point.x,point.y,point.z);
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
      panoUniforms.uBlend.value=point.progress||0;renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.nextScan!==ids[nextIndex])stats.segmentHeadings.push({nextScan:ids[nextIndex],yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(onPose)onPose(point,flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(renderer.compileAsync)await renderer.compileAsync(scene,camera);
    for(const record of cache.values())for(const mesh of record.group.children)mesh.frustumCulled=false;
    draw(at(0));
    for(const record of cache.values())for(const mesh of record.group.children)mesh.frustumCulled=true;
    stats.prepareMs=Math.round(performance.now()-begin);
    el.style.display='block';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(onStart)onStart();
    try{await new Promise((resolve,reject)=>{const started=performance.now();let frames=0;
      const tick=now=>{try{if(lost)throw new Error('Surface renderer context lost');const elapsed=now-started;
        const t=Math.min(1,elapsed/duration),e=t*t*(3-2*t),point=at(total*e);

        draw(point);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(elapsed);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return ()=>{el.style.display='none';warm.clear();panoramaBlobs.clear();if(onPose)onPose(null);};
    }catch(error){el.style.display='none';if(onPose)onPose(null);throw error;}
  }
  return{flyRoute};
}
