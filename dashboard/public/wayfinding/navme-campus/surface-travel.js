import {meshResponse} from './mesh-cache.js';
import * as THREE from './vendor/three.module.min.js';
import {planMotion,distanceAt,motionProfile,panoramaGaze,walkingTrack} from './travel-motion.js?v=walk3';

// Render the captured surfaces at their original world positions during travel.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose,loadScanDepth,preferPanoramaTiles=false}){
  const modelBase='/campus-model/model.local/';
  const campus=await fetch(modelBase+'model.json',{signal:AbortSignal.timeout(3000)}).then(async response=>{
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
      const manifest=await fetch(packBase+'manifest.json?v=capture-poses1',{signal:AbortSignal.timeout(3000)}).then(r=>r.json());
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
    const response=await fetch(assetUrl('surface-v1/manifest.json'),{signal:AbortSignal.timeout(3000)});
    if(!response.ok)throw new Error('Campus geometry unavailable');
    const manifest=await response.json();
    sections=manifest.tiles.flatMap(tile=>tile.batches.map((batch,i)=>({
      id:tile.id+'-'+i,min:batch.min||tile.min,max:batch.max||tile.max,batches:[batch]
    })));
  }
  // The moving panorama fills a screen quad. MSAA only adds resolve work here.
  const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:mobile?'low-power':'high-performance'});
  const gl=renderer.getContext();
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  const software=info&&/swiftshader|llvmpipe|software rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.35:2));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene(),world=new THREE.Group();
  scene.add(world);
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const softeningAllowed=new URLSearchParams(location.search).get('travelBlur')!=='0';
  const movingSoftness=2.4;
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0},
    uSoftening:{value:0},uClearCenter:{value:new THREE.Vector2(.5,.5)},uViewport:{value:new THREE.Vector2(1,1)}};
  const cubeCoordinates=`
    vec2 cubeUV(float yaw,vec3 d,float inset){
      float c=cos(yaw),s=sin(yaw);d=vec3(c*d.x-s*d.y,s*d.x+c*d.y,d.z);
      vec3 a=abs(d);float face,z;vec2 p;
      if(a.x>=a.y&&a.x>=a.z){if(d.x>0.){face=0.;z=d.x;p=vec2(-d.y,d.z);}else{face=2.;z=-d.x;p=vec2(d.y,d.z);}}
      else if(a.y>=a.z){if(d.y<0.){face=1.;z=-d.y;p=vec2(-d.x,d.z);}else{face=3.;z=d.y;p=vec2(d.x,d.z);}}
      else{if(d.z>0.){face=4.;z=d.z;p=vec2(-d.y,-d.x);}else{face=5.;z=-d.z;p=vec2(-d.y,d.x);}}
      p/=max(z,.00001);vec2 uv=clamp(vec2((p.x+1.)*.5,(1.-p.y)*.5),vec2(inset),vec2(1.-inset));
      return (vec2(mod(face,3.),floor(face/3.))+uv)/vec2(3.,2.);
    }
  `;
  const panoGLSL=`
    uniform sampler2D uNavA,uNavB;uniform float uYawA,uYawB,uBlend,uSoftening;
    uniform vec2 uClearCenter,uViewport;
    ${cubeCoordinates}
    vec3 navCube(sampler2D atlas,float yaw,vec3 d){
      vec2 fromPath=(gl_FragCoord.xy/uViewport-uClearCenter)*vec2(1.,.58);
      float edge=smoothstep(.19,.42,length(fromPath));
      // Face switches make implicit UV derivatives span the entire atlas.
      // Clamp to the outer texel centres at both trilinear sample levels.
      #if __VERSION__ >= 300
        float lod=uSoftening*edge;
        float inset=.5*exp2(ceil(lod))*3./float(textureSize(atlas,0).x);
        return textureLod(atlas,cubeUV(yaw,d,inset),lod).rgb;
      #else
        return texture2D(atlas,cubeUV(yaw,d,.001)).rgb;
      #endif
    }
  `;
  const eyeA=new THREE.Vector3(),eyeB=new THREE.Vector3();
  const depthA={value:null},depthB={value:null};
  const uCoverageProbe={value:false};
  const uSourceDepth={value:null},uSourceMatrix={value:new THREE.Matrix4()};
  const uTargetDepth={value:null},uTargetMatrix={value:new THREE.Matrix4()};
  const projectorUniforms={...panoUniforms,depthA,depthB,eyeA:{value:eyeA},eyeB:{value:eyeB},
    uCoverageProbe,uSourceDepth,uSourceMatrix,uTargetDepth,uTargetMatrix,
    uUseSourceDepth:{value:false},uUseTargetDepth:{value:false}};
  const flightMaterial=new THREE.ShaderMaterial({
    uniforms:projectorUniforms,side:THREE.DoubleSide,
    vertexShader:`varying vec3 point;void main(){
      point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`${panoGLSL} uniform vec3 eyeA,eyeB;varying vec3 point;

      uniform sampler2D depthA,depthB,uSourceDepth,uTargetDepth;
      uniform bool uCoverageProbe,uUseSourceDepth,uUseTargetDepth;
      uniform mat4 uSourceMatrix,uTargetMatrix;
      float confidence(sampler2D depthMap, vec3 delta, vec3 normal){
        float distanceToScan=max(length(delta),0.001);
        vec3 ray=delta/distanceToScan;
        vec2 uv=vec2(fract(0.5+atan(-ray.y,ray.x)/6.2831853),acos(clamp(ray.z,-1.,1.))/3.14159265);
        vec2 packedDepth=texture2D(depthMap,uv).rg;
        float measured=dot(packedDepth,vec2(255.,65280.))*.01;
        float incidence=abs(dot(normal,ray));
        float facing=smoothstep(.015,.10,incidence);
        if(measured<.01)return 0.;
        float tolerance=.16+.035*distanceToScan;
        return facing*(1.-smoothstep(tolerance,2.*tolerance,abs(measured-distanceToScan)));
      }
      float visibleFrom(sampler2D map,mat4 projection){
        vec4 projected=projection*vec4(point,1.);
        if(projected.w<=0.)return 0.;
        vec3 uv=projected.xyz/projected.w*.5+.5;
        if(any(lessThan(uv,vec3(0.)))||any(greaterThan(uv,vec3(1.))))return 0.;
        float depth=texture2D(map,uv.xy).r;
        float metres=37.5/(150.-149.75*depth);
        return depth<1.&&projected.w<=metres+max(.12,metres*.025)?1.:0.;
      }
      void main(){
        if(uUseSourceDepth){
          float a=visibleFrom(uSourceDepth,uSourceMatrix)*(1.-uBlend);
          float b=uUseTargetDepth?visibleFrom(uTargetDepth,uTargetMatrix)*uBlend:0.;
          if(a+b<.09||distance(cameraPosition,point)<.25)discard;
          gl_FragColor=uCoverageProbe?vec4(1.):
            vec4((a*navCube(uNavA,uYawA,point-eyeA)+b*navCube(uNavB,uYawB,point-eyeB))/(a+b),1.);
          return;
        }
        vec3 normal=normalize(cross(dFdx(point),dFdy(point)));
        float a=confidence(depthA,point-eyeA,normal)*(1.-uBlend);
        float b=confidence(depthB,point-eyeB,normal)*uBlend;
        if(a+b<.09 || distance(cameraPosition,point)<.25)discard;
        if(uCoverageProbe){gl_FragColor=vec4(1.);return;}
        gl_FragColor=vec4((a*navCube(uNavA,uYawA,point-eyeA)+b*navCube(uNavB,uYawB,point-eyeB))/(a+b),1.);
      }`
  });
  const bgUniforms={...projectorUniforms,
    uTravel:{value:new THREE.Vector3()},uOffsetA:{value:new THREE.Vector3()},uOffsetB:{value:new THREE.Vector3()},uMoving:{value:false},
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:bgUniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp,uTravel,uOffsetA,uOffsetB;uniform vec2 uTan;
      uniform bool uMoving;
      ${panoGLSL}
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        if(uMoving){
          // Ground and peripheral objects pass faster than the horizon.
          float side=length(cross(ray,uTravel));
          float nearWeight=.12+.42*side+.36*max(0.,-ray.z);
          vec3 a=ray+uOffsetA*nearWeight;
          vec3 b=ray+uOffsetB*nearWeight;
          if(uBlend<=.23){gl_FragColor=vec4(navCube(uNavA,uYawA,a),1.);return;}
          if(uBlend>=.77){gl_FragColor=vec4(navCube(uNavB,uYawB,b),1.);return;}
          float edge=smoothstep(.18,.48,length(vScreen*vec2(.5,.29)));
          float reveal=smoothstep(.28,.72,uBlend+.10*(.5-edge));
          vec3 color=mix(navCube(uNavA,uYawA,a),navCube(uNavB,uYawB,b),reveal);
          gl_FragColor=vec4(color,1.);
          return;
        }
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
  // Validate projected coverage cheaply without relying on the panorama backdrop.
  const probeWidth=16,probeHeight=10;
  const coverageTarget=new THREE.WebGLRenderTarget(probeWidth,probeHeight);
  const coveragePixels=new Uint8Array(probeWidth*probeHeight*4);
  const lightCanvas=document.createElement('canvas');lightCanvas.width=12;lightCanvas.height=8;
  const lightContext=lightCanvas.getContext('2d',{willReadFrequently:true});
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
    stats.panoramaDownloadBytes=(stats.panoramaDownloadBytes||0)+faces.reduce((n,b)=>n+b.size,0);
    panoramaBlobs.set(id,faces);
    if(panoramaBlobs.size>(mobile?5:8))panoramaBlobs.delete(panoramaBlobs.keys().next().value);
    return faces;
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
        let photo;
        try{photo=cachePanorama(id,image,faceSize);}catch(error){image.close();throw error;}
        photo.atlas.addEventListener('dispose',()=>image.close());
        return photo;
      }
    }
    const blobs=await warmPanorama(id,stats);
    const canvas=document.createElement('canvas');canvas.width=3*faceSize;canvas.height=2*faceSize;const ctx=canvas.getContext('2d');
    for(let i=0;i<6;i++){await drawFace(ctx,blobs[i],(i%3)*faceSize,Math.floor(i/3)*faceSize,faceSize);}
    return cachePanorama(id,canvas,faceSize);
  }
  function cachePanorama(id,image,faceSize){
    lightContext.drawImage(image,0,0,12,8);
    const pixels=lightContext.getImageData(0,0,12,8).data;
    let light=0;
    for(let i=0;i<pixels.length;i+=4)light+=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
    const atlas=new THREE.Texture(image);atlas.needsUpdate=true;atlas.flipY=false;if(!renderer.capabilities.isWebGL2){atlas.generateMipmaps=false;atlas.minFilter=THREE.LinearFilter;}
    const result={atlas,faceSize,light:light/(pixels.length/4),bytes:Math.ceil(image.width*image.height*4*4/3)};panoramas.set(id,result);
    if(loadScanDepth && !S[id]?.source)result.depthReady=loadScanDepth(id,false).then(map=>{
      if(panoramas.get(id)!==result)return;
      const {d,W,H}=map;
      const bytes=new Uint8Array(d.length*2);
      for(let i=0;i<d.length;i++){bytes[2*i]=d[i]&255;bytes[2*i+1]=d[i]>>>8;}
      const depth=new THREE.DataTexture(bytes,W,H,THREE.RGFormat,THREE.UnsignedByteType);
      depth.needsUpdate=true;result.depth=depth;result.depthMap=map;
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
  let lost=false,contextGeneration=0;
  el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;contextGeneration++;el.style.display='none';});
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
    if(!travelSections)travelSections=fetch('/triple/travel/manifest.json',{signal:AbortSignal.timeout(3000)}).then(async r=>{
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
        if(++samples%32===0){
          await new Promise(resolve=>setTimeout(resolve,0));
          if(!current())return;
        }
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
            continue;
          }
          if (!current()) return;
          if (tile===queue[0]) onReady(true);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
      }
    }
    const results=await Promise.allSettled(Array.from({length:Math.min(mobile?2:4,queue.length)},worker));
    if(!current())return;
    const failure=results.find(result=>result.status==='rejected');if(failure)throw failure.reason;
    const loaded=queue.filter(tile=>cache.has(tile.id));
    if (!loaded.length) throw Error('No travel tiles loaded for this leg');
    stats.loadedTiles=loaded.map(tile=>tile.id);stats.cachedTiles=cache.size;stats.routeMeshReady=true;stats.peakGpuBytes=residentBytes;
    stats.geometrySource=queue[0].file?'campus-package':campus?'standalone-campus':'exported-campus';
    return {complete:loaded.length===queue.length};
  }
  let sizeDirty=true, lastWidth=0, lastHeight=0, lastFov=0;
  const nominalPixelRatio=renderer.getPixelRatio();
  let travelPixelRatio=nominalPixelRatio;
  function travelFrameTime(previous,now){
    if(previous===null||document.hidden)return 0;
    const elapsed=Math.max(0,now-previous);
    // Slow devices can fall behind on the two photographic projections.
    // Lower the moving layer's resolution while keeping the panorama sharp.
    if(elapsed>70&&travelPixelRatio>nominalPixelRatio*.5){
      travelPixelRatio=Math.max(nominalPixelRatio*.5,travelPixelRatio*.8);
      renderer.setPixelRatio(travelPixelRatio);
    }
    return elapsed;
  }
  function restoreTravelResolution(){
    if(travelPixelRatio===nominalPixelRatio)return;
    travelPixelRatio=nominalPixelRatio;
    renderer.setPixelRatio(travelPixelRatio);
  }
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
  function warmViews(ids){
    // One leg ahead only. A superseding move replaces wantedPhotos and
    // requestPhoto discards any late results outside the active working set.
    for(const id of (ids||[]).slice(0,mobile?2:3)){
      if(!S[id] || wantedPhotos.size>=8)continue;
      wantedPhotos.add(id);
      void requestPhoto(id,{}).catch(()=>{});
    }
  }
  function warmPhoto(id){
    if(!S[id])return;
    void warmPanorama(id,{}).catch(()=>{});
    if(loadScanDepth&&!S[id].source)void loadScanDepth(id,false).catch(()=>{});
  }
  function measureRoute(points,warm=false){
    // Begin downloading the first route photos during timing preparation.
    // No GPU allocation or camera changes until playback starts.
    for(const point of (warm?points.slice(0,2):[]))warmPhoto(point.id);
    const plan=planMotion(points);
    return {metres:plan.metres,durationMs:points.length===2?800:plan.durationMs};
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
      const generation=meshGeneration;
      startupWarm=prewarm([capturePose(S[id])],stats,undefined,()=>generation===meshGeneration,8)
        .then(warm=>{
          if(!warm||generation!==meshGeneration)return;
          window.navmeGeometryWarmup={ready:warm.complete,tiles:stats.cachedTiles};
          void downloadCampus().catch(()=>{});
        })
        .catch(error=>{window.navmeGeometryWarmup={ready:false,error:String(error.message||error)};});
    }
    return startupWarm;
  }
  function unavailable(reason){return Object.assign(new Error(reason),{code:'SURFACE_UNAVAILABLE'});}
  function waitFor(work,signal,ms){
    return new Promise((resolve,reject)=>{
      const aborted=()=>finish(reject,signal.reason);
      const timer=ms==null?null:setTimeout(()=>finish(reject,unavailable('Surface preparation timed out')),ms);
      function finish(callback,value){
        clearTimeout(timer);signal?.removeEventListener('abort',aborted);callback(value);
      }
      signal?.addEventListener('abort',aborted,{once:true});
      Promise.resolve(work).then(value=>finish(resolve,value),error=>finish(reject,error));
      if(signal?.aborted)aborted();
    });
  }
  function clearance(map,eye,point){
    const x=point.x-eye.x,y=point.y-eye.y,z=point.z-eye.z,distance=Math.hypot(x,y,z);
    if(distance<.01)return true;
    const lon=Math.atan2(-y,x),lat=Math.asin(z/distance);
    const u=Math.floor((lon+Math.PI)/(2*Math.PI)*map.W)%map.W;
    const v=Math.min(map.H-1,Math.floor((Math.PI/2-lat)/Math.PI*map.H));
    const depth=map.d[v*map.W+u]*map.unit;
    return depth>distance+.25;
  }
  async function flyRoute(ids,pose,T,stats,onStart){
    const signal=pose.signal,context=contextGeneration;
    const begin=performance.now();
    const deadline=Number.isFinite(pose.prepareDeadline)?pose.prepareDeadline:begin+2500;
    function assertBudget(){
      const now=performance.now();
      stats.prepareMs=Math.round(now-begin);
      if(now>=deadline)throw unavailable('Surface preparation timed out');
    }
    function prepare(work,ms=Infinity){
      return waitFor(work,signal,Math.max(0,Math.min(ms,deadline-performance.now())))
        .finally(()=>{stats.prepareMs=Math.round(performance.now()-begin);});
    }
    function assertReady(){
      signal?.throwIfAborted();
      if(lost||context!==contextGeneration||renderer.getContext?.().isContextLost())
        throw unavailable('Surface renderer context lost');
    }
    assertReady();
    assertBudget();
    const centers=pose.cameraPath||ids.map(id=>capturePose(S[id]));
    const points=centers;
    const plan=planMotion(points),{legs,lengths}=plan;
    const total=plan.metres,duration=plan.durationMs;
    const playbackRate=pose.playbackRate||1;
    const visibleDuration=Math.max(650,duration,pose.glideMs||0);
    if(!legs.length||!total)throw unavailable('Empty surface leg');
    // Invert the same acceleration curve for heading changes and coverage probes.
    function timeAtDistance(leg,distance){
      const {profile}=leg;
      const x=Math.max(0,distance-leg.from);
      const ramp=n=>profile.rampSeconds*Math.sqrt(Math.max(0,n)/(profile.rampDistance||1));
      const seconds=x<=profile.rampDistance?ramp(x)
        :profile.distance-x<=profile.rampDistance?profile.durationMs/1000-ramp(profile.distance-x)
        :profile.rampSeconds+(x-profile.rampDistance)/profile.peakSpeed;
      return leg.start+1000*seconds;
    }
    // Never rescale individual legs: that changes acceleration from stop to stop.
    stats.onPathPauses=legs.length-1;
    let y=pose.yaw*Math.PI/180,p=pose.pitch*Math.PI/180;
    const direction=new THREE.Vector3(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p)),target=new THREE.Vector3();
    let k=0; // Distance only advances within this flight.
    const at=d=>{while(k<points.length-2&&d>=lengths[k+1])k++;const u=Math.min(1,(d-lengths[k])/(lengths[k+1]-lengths[k]||1)),a=points[k],b=points[k+1];return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,metres:d,progress:total>0?d/total:1,segmentProgress:u,nextIndex:k+1,segment:k};};
    stats.eyeHeightOffset=S[ids[0]].hasCapturePose ? 0 : TRAVEL_EYE_OFFSET;stats.targetFlightMs=visibleDuration/playbackRate;stats.routeMetres=total;stats.path=ids.slice();stats.travelYaw=pose.yaw;stats.travelPitch=pose.pitch;stats.bufferingMs=0;

    const photos=centers.map((scan,i)=>({id:scan.id,d:lengths[i]})).filter(photo=>photo.id!=null);
    const photoIds=new Set(photos.map(p=>p.id));
    for(const leg of legs)if(leg.photoId!=null)photoIds.add(leg.photoId);
    if(photos.length<2||points.length>6||photoIds.size>6)throw unavailable('Surface leg exceeds verification budget');
    if(photos.some(({id})=>S[id]?.source))throw unavailable('Surface depth unavailable');
    for(let i=0;i<centers.length;i++){
      const point=centers[i];
      if(point.id==null)continue;
      const eye=capturePose(S[point.id]);
      if(Math.hypot(point.x-eye.x,point.y-eye.y,point.z-eye.z)>.25)
        throw unavailable('Photo capture does not align with the route');
    }
    wantedPhotos=photoIds;
    for(const [id,p] of panoramas)if(!photoIds.has(id)){
      p.atlas.dispose();panoramas.delete(id);panoramaBlobs.delete(id);
    }
    let pairIndex=-1,track;
    const generation=++meshGeneration;
    let prepared=false;
    try{
      const geometryReady=prewarm(points,stats,undefined,()=>generation===meshGeneration&&!signal?.aborted)
        .catch(()=>{throw unavailable('Surface geometry unavailable');})
        .then(geometry=>{
          if(!geometry?.complete)throw unavailable('Surface geometry is incomplete');
        });
      const photosReady=Promise.all([...photoIds].map(id=>requestPhoto(id,stats)))
        .catch(()=>{throw unavailable('Surface photos unavailable');})
        .then(async()=>{
          for(let i=0;i<photos.length-1;i++){
            const a=panoramas.get(photos[i].id),b=panoramas.get(photos[i+1].id);
            if(Math.abs(a.light-b.light)>46 && Math.max(a.light,b.light)>Math.min(a.light,b.light)*1.7)
              throw unavailable('Panorama lighting changed substantially');
          }
          await Promise.all(photos.map(({id})=>panoramas.get(id)?.depthReady));
          if(photos.some(({id})=>!panoramas.get(id)?.depth))throw unavailable('Surface depth unavailable');
        });
      await prepare(Promise.all([geometryReady,photosReady]));
      assertReady();
      prepared=true;
    }finally{
      if(!prepared&&generation===meshGeneration)meshGeneration++;
    }
    warmPhoto(pose.nextPhoto);
    stats.renderer='photographic-campus';
    holdView.visible=false;stats.instructionPhotos=[];
    stats.photoScans=photos.map(a=>a.id);
    stats.pathVertices=points.length;
    stats.peakTotalGpuBytes= (stats.peakGpuBytes||0)+[...panoramas.values()].reduce((sum,p)=>sum+p.bytes,0);
    resize(pose.hfov);
    const flightPose={...pose};stats.headingMode='next-scan';stats.segmentHeadings=[];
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
    if(headings.length===1 && !locked && pose.routeHeading){
      headings[0]={yaw:pose.routeHeading.yaw*Math.PI/180,pitch:pose.routeHeading.pitch*Math.PI/180};
    }
    const last = headings.at(-1);
  const onward = !locked&&pose.arrivalBearing
    ? {yaw:pose.arrivalBearing.yaw*Math.PI/180,pitch:pose.arrivalBearing.pitch*Math.PI/180}
    : bearing(points.at(-1), next, last);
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
    const leg = legs[legIndex];
    const middle = (timeAtDistance(leg,d) + (d === leg.to ? leg.holdMs / 2 : 0)) * duration / durationMs;
    if(middle>previousTime){
      add(previousHeading,headings[i],previousTime,middle);
      previousTime=middle;previousHeading=headings[i];
    }
  }
  if (headings.length===1&&!locked){
    // Hold the routed heading through the body of the movement.
    const direction= Math.abs(delta(headings[0].yaw-start.yaw))<12*Math.PI/180 ? start : headings[0];
    add(start,direction,0,duration*.28);
    add(direction,end,duration*.72,duration);
  }else if(duration>previousTime)add(previousHeading,end,previousTime,duration);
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
    const clearAim=new THREE.Vector3();
    const draw=(point,reportPose=true,ms=0,probe=false)=>{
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
      const from=photos[index].id,to=photos[index+1].id;
      if(index!==pairIndex){
        applyPair(from,to,probe?{}:stats);
        depthA.value=panoramas.get(from).depth;
        depthB.value=panoramas.get(to).depth;
        pairIndex=index;
      }
      panoUniforms.uBlend.value=photoProgress;
      panoUniforms.uSoftening.value=0;
      if(probe){
        const a=capturePose(S[from]),b=capturePose(S[to]);
        for(const [x,y] of [[0,0],[.22,0],[-.22,0],[0,.22],[0,-.22]]){
          const edge={x:point.x+x,y:point.y+y,z:cameraZ};
          if(!clearance(panoramas.get(from).depthMap,a,edge) &&
             !clearance(panoramas.get(to).depthMap,b,edge))throw unavailable('Surface path clearance is uncertain');
        }
        renderer.render(scene,camera);
        renderer.readRenderTargetPixels(coverageTarget,0,0,probeWidth,probeHeight,coveragePixels);
        let covered=0,central=0;
        for(let j=0;j<probeHeight;j++)for(let i=0;i<probeWidth;i++){
          if(!coveragePixels[(j*probeWidth+i)*4+3])continue;
          covered++;
          if(j>=3&&j<=6&&i>=6&&i<=9)central++;
        }
        // Sky can use the panorama backdrop. The way ahead must be real geometry.
        if(covered<probeWidth*probeHeight*.62||central<14)throw unavailable('Surface viewport coverage is incomplete');
        return;
      }
      if(softeningAllowed&&!reducedMotion.matches&&pose.peripheralSoftening!==false&&!holdView.visible){
        const blend=Math.min(1,point.segmentProgress*6,(1-point.segmentProgress)*6);
        panoUniforms.uSoftening.value=movingSoftness*blend*blend*(3-2*blend);
        panoUniforms.uClearCenter.value.set(.5,.5);
        clearAim.set(next.x-previous.x,next.y-previous.y,next.z-previous.z).normalize();
        if(clearAim.dot(direction)>.15){
          camera.updateMatrixWorld();
          clearAim.add(camera.position).project(camera);
          panoUniforms.uClearCenter.value.set(
            THREE.MathUtils.clamp(.5+clearAim.x*.5,.33,.67),
            THREE.MathUtils.clamp(.5+clearAim.y*.5,.33,.67));
        }
        renderer.getDrawingBufferSize(panoUniforms.uViewport.value);
      }
      renderer.render(scene,camera);
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(reportPose && onPose)onPose({...point,z:cameraZ},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(!compiled && renderer.compileAsync){await prepare(renderer.compileAsync(scene,camera));compiled=true;}
    // Match the panorama's rendered pose after its stationary turn. Even a
    // sub-degree difference looks like a kick when swapping full-screen views.
    const shown=pose.departureView?.();
    if(shown){
      y=shown.yaw*Math.PI/180;p=shown.pitch*Math.PI/180;
      pose.hfov=shown.hfov;flightPose.hfov=shown.hfov;
    }
    assertReady();
    const nextScan=pose.nextPhoto!=null && S[pose.nextPhoto];
    track=cameraTrack(points,plan,{yaw:y,pitch:p},nextScan?capturePose(nextScan):null,
      pose.lockHeading,pose.levelLift,visibleDuration);
    stats.headingMode='cinematic';
    stats.targetFlightMs=track.duration/playbackRate;
    const motionRate=duration/track.duration;
    background.visible=false;
    uCoverageProbe.value=true;
    const clearAlpha=renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(coverageTarget);
    try{
      let probeLeg=0;
      for(let i=1;i<lengths.length;i++){
        const span=lengths[i]-lengths[i-1];
        if(!span)continue;
        for(const fraction of [.15,.50,.85]){
          const distance=lengths[i-1]+fraction*span;
          while(probeLeg+1<legs.length && distance>legs[probeLeg].to)probeLeg++;
          const elapsed=timeAtDistance(legs[probeLeg],distance);
          coveragePixels.fill(0);
          draw(at(distance),false,elapsed*track.duration/duration,true);
          assertReady();
          assertBudget();
        }
      }
    }finally{
      renderer.setRenderTarget(null);
      renderer.setClearAlpha(clearAlpha);
      uCoverageProbe.value=false;
      background.visible=true;
      k=0;pairIndex=-1;
    }
    const release=()=>{
      el.style.display='none';el.style.opacity='';el.style.transition='';
      restoreTravelResolution();
      holdView.visible=false;panoUniforms.uSoftening.value=0;
      if(onPose)onPose(null);
    };
    release.assertReady=assertReady;release.canvas=el;
    try{
      draw(at(0),false);
      assertReady();
      assertBudget();
      if(onStart)await onStart({hfov:pose.hfov,
        yaw:track.end.yaw*180/Math.PI,pitch:track.end.pitch*180/Math.PI});
      assertReady();
      el.style.display='block';
      let lastFrame=null;
      const resetFrame=()=>{lastFrame=null;};
      document.addEventListener('visibilitychange',resetFrame);
      try{await waitFor(new Promise((resolve,reject)=>{const animationStart=performance.now();let frames=0,elapsed=0,legIndex=0;
      const tick=now=>{try{assertReady();
        elapsed+=travelFrameTime(lastFrame,now)*motionRate*(pose.currentRate?.()??playbackRate);
        lastFrame=now;
        const t=Math.min(1,elapsed/duration);
        while(legIndex+1<legs.length && legs[legIndex+1].start<=elapsed)legIndex++;
        const leg=legs[legIndex];
        const point=at(leg.from+distanceAt(leg.profile,elapsed-leg.start));

        const held=elapsed-leg.start-leg.moveMs;
        holdView.visible=leg.holdMs>0 && held>=0 && leg.photoId!=null && panoramas.has(leg.photoId);
        if(holdView.visible){
          holdUniforms.uPhoto.value=panoramas.get(leg.photoId).atlas;
          holdUniforms.uPhotoYaw.value=captureYaw(leg.photoId);
          holdUniforms.uOpacity.value=Math.min(1,held/180,(leg.holdMs-held)/180);
          if(stats.instructionPhotos.at(-1)!==leg.photoId)stats.instructionPhotos.push(leg.photoId);
        }
        draw(point,true,t*track.duration);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(now-animationStart);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);}),signal);}
      finally{document.removeEventListener('visibilitychange',resetFrame);}
      assertReady();
      return release;
    }catch(error){release();throw error;}
  }
  // Fit a small mesh to the departing photo's actual depth samples. This keeps
  // a bounded amount of real parallax available when a campus tile isn't ready.
  function depthPatch(map,eye){
    const step=mobile?6:4,cols=Math.ceil(map.W/step),rows=Math.ceil(map.H/step);
    const positions=new Float32Array(rows*(cols+1)*3),radii=new Float32Array(rows*(cols+1)),indices=[];
    for(let j=0;j<rows;j++){
      const v=Math.min(j*step, map.H-1),lat=Math.PI/2-(v+.5)*Math.PI/map.H;
      for(let i=0;i<=cols;i++){
        const u=i===cols?0:i*step,k=j*(cols+1)+i;
        const yaw=(u+.5)*2*Math.PI/map.W-Math.PI,r=map.d[v*map.W+u]*map.unit;
        if(!Number.isFinite(r)||r<.3||r>70)continue;
        const flat=r*Math.cos(lat);
        radii[k]=r;
        positions.set([eye.x+flat*Math.cos(yaw),eye.y-flat*Math.sin(yaw),eye.z+r*Math.sin(lat)],k*3);
      }
    }
    function triangle(a,b,c){
      const lo=Math.min(radii[a],radii[b],radii[c]),hi=Math.max(radii[a],radii[b],radii[c]);
      if(lo&&hi-lo<Math.max(.35,lo*.18))indices.push(a,b,c);
    }
    for(let j=0;j<rows-1;j++)for(let i=0;i<cols;i++){
      const a=j*(cols+1)+i,b=a+cols+1;
      triangle(a,a+1,b);triangle(a+1,b+1,b);
    }
    if(!indices.length)throw unavailable('No usable measured surfaces for a glide');
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geometry.setIndex(indices);
    return new THREE.Mesh(geometry,flightMaterial);
  }

  async function flyDepthHop(from,to,view,arrive,signal,stats,onReady,onReveal){
    if(!S[from]||S[from].source)throw unavailable('Surface depth unavailable');
    const eye=capturePose(S[from]),target=capturePose(S[to]);
    const delta=new THREE.Vector3(target.x-eye.x,target.y-eye.y,target.z-eye.z);
    const length=delta.length(),flat=Math.hypot(delta.x,delta.y);
    if(flat<.35||length>18||Math.abs(delta.z)>flat)throw unavailable('Depth glide needs a short clear approach');
    wantedPhotos=new Set([from,to]);
    await waitFor(Promise.all([requestPhoto(from,stats),requestPhoto(to,stats)]),signal,1200);
    const photo=panoramas.get(from),next=panoramas.get(to);
    if(!photo||!next)throw unavailable('Surface photos unavailable');
    if(Math.abs(photo.light-next.light)>46 && Math.max(photo.light,next.light)>Math.min(photo.light,next.light)*1.7)
      throw unavailable('Panorama lighting changed substantially');
    await waitFor(photo.depthReady,signal,550);
    let mesh;
    if(photo.depthMap&&photo.depth){
      try{mesh=depthPatch(photo.depthMap,eye);}
      catch(error){if(error.code!=='SURFACE_UNAVAILABLE')throw error;}
    }
    const campusMeshes=mesh?[]:world.children.filter(tile=>tile.visible);
    if(!mesh&&!campusMeshes.length)throw unavailable('No measured surfaces for a depth glide');
    const direction=delta.clone().normalize(),side=new THREE.Vector3(-delta.y,delta.x,0).normalize();
    const heading=arrive.yaw*Math.PI/180;
    const routeAligned=(Math.cos(heading)*delta.x-Math.sin(heading)*delta.y)/flat>.88;
    const tryThrough=campusMeshes.length>0&&routeAligned;
    const approach=Math.min(length,3.2);
    const ray=new THREE.Raycaster(undefined,direction,0,(tryThrough?length:approach)+.28);
    const position=new THREE.Vector3(eye.x,eye.y,eye.z);
    let clearDistance=tryThrough?length:approach;
    for(const height of [-.24,0,.24])for(const offset of [-.22,0,.22]){
      ray.ray.origin.copy(position).addScaledVector(side,offset);
      ray.ray.origin.z+=height;
      const hit=(mesh?ray.intersectObject(mesh,false):ray.intersectObjects(campusMeshes,false))[0];
      if(hit)clearDistance=Math.min(clearDistance,hit.distance-.28);
    }
    if(clearDistance<.35){
      mesh?.geometry.dispose();
      throw unavailable('Measured surfaces obstruct the depth glide');
    }
    let through=tryThrough&&clearDistance===length;
    stats.depthPathClearMetres=clearDistance;
    delta.copy(direction).multiplyScalar(through?length:Math.min(approach,clearDistance));
    const context=contextGeneration;
    const assertReady=()=>{
      signal.throwIfAborted();
      if(lost||context!==contextGeneration||renderer.getContext?.().isContextLost())
        throw unavailable('Surface renderer context lost');
    };
    const previousWorld=world.visible;
    if(mesh){world.visible=false;scene.add(mesh);}
    applyPair(from,through?to:from,stats);
    depthA.value=depthB.value=photo.depth;
    panoUniforms.uBlend.value=0;
    resize(view.hfov);
    const aim=new THREE.Vector3(),focus=new THREE.Vector3(),forward=bgUniforms.uForward.value;
    const travelDirection=delta.clone().normalize();
    const angle=(a,b)=>Math.atan2(Math.sin((a-b)*Math.PI/180),Math.cos((a-b)*Math.PI/180));
    const incoming=angle(arrive.yaw,view.yaw);
    const steady=Math.abs(incoming)<12*Math.PI/180?view.yaw:arrive.yaw;
    let landing;
    const ease=value=>{const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
    const setLanding=()=>{
      landing=arrive.onward||{yaw:steady,pitch:arrive.pitch};
    };
    setLanding();
    const aspect=Math.max(.1,camera.aspect),tan=Math.tan(view.hfov*Math.PI/360);
    bgUniforms.uTan.value.set(tan,tan/aspect);
    const draw=(fraction,probe=false)=>{
      const align=ease(fraction/.32),turn=ease((fraction-.72)/.28);
      const yaw=view.yaw*Math.PI/180+angle(steady,view.yaw)*align+angle(landing.yaw,steady)*turn;
      const pitch=(view.pitch+(arrive.pitch-view.pitch)*align+(landing.pitch-arrive.pitch)*turn)*Math.PI/180;
      panoUniforms.uBlend.value=through?ease((fraction-.16)/.68):0;
      forward.set(Math.cos(yaw)*Math.cos(pitch),-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch));
      bgUniforms.uRight.value.set(-Math.sin(yaw),-Math.cos(yaw),0);
      bgUniforms.uUp.value.crossVectors(bgUniforms.uRight.value,forward).normalize();
      camera.position.copy(position).addScaledVector(delta,fraction);
      camera.lookAt(aim.copy(camera.position).add(forward));
      if(!probe){
        panoUniforms.uSoftening.value=softeningAllowed&&!reducedMotion.matches&&arrive.softening!==false?movingSoftness*Math.sin(Math.PI*fraction)**2:0;
        panoUniforms.uClearCenter.value.set(.5,.5);
        if(panoUniforms.uSoftening.value>0&&forward.dot(travelDirection)>.15){
          camera.updateMatrixWorld();
          focus.copy(camera.position).add(travelDirection).project(camera);
          panoUniforms.uClearCenter.value.set(
            THREE.MathUtils.clamp(.5+focus.x*.5,.33,.67),
            THREE.MathUtils.clamp(.5+focus.y*.5,.33,.67));
          renderer.getDrawingBufferSize(panoUniforms.uViewport.value);
        }
      }
      renderer.render(scene,camera);
      if(!probe&&onPose)onPose({x:camera.position.x,y:camera.position.y,z:camera.position.z},{yaw:yaw*180/Math.PI,pitch:pitch*180/Math.PI,hfov:view.hfov});
    };
    let sourceTarget,targetTarget;
    const release=()=>{
      el.style.display='none';el.style.opacity='';el.style.transition='';
      restoreTravelResolution();
      panoUniforms.uSoftening.value=0;
      projectorUniforms.uUseSourceDepth.value=false;
      projectorUniforms.uUseTargetDepth.value=false;
      uSourceDepth.value=null;
      uTargetDepth.value=null;
      sourceTarget?.dispose();
      targetTarget?.dispose();
      world.visible=previousWorld;
      if(mesh){scene.remove(mesh);mesh.geometry.dispose();}
      if(onPose)onPose(null);
    };
    try{
      const clearAlpha=renderer.getClearAlpha();
      background.visible=false;
      uCoverageProbe.value=true;
      renderer.setClearAlpha(0);
      try{
        if(!mesh){
          // Back-project only tiles visible from the original photo. Surfaces
          // revealed by translation have no matching source pixels.
          const photoCamera=camera.clone();
          photoCamera.near=.25;photoCamera.far=150;
          photoCamera.fov=Math.min(145,photoCamera.fov*1.25);
          photoCamera.updateProjectionMatrix();
          const width=mobile?320:640,height=Math.max(1,Math.round(width/photoCamera.aspect));
          const makeTarget=()=>new THREE.WebGLRenderTarget(width,height,{depthTexture:new THREE.DepthTexture(width,height)});
          const renderDepth=(buffer,at,bearing,matrix)=>{
            photoCamera.position.set(at.x,at.y,at.z);
            const yaw=bearing.yaw*Math.PI/180,pitch=bearing.pitch*Math.PI/180;
            aim.set(Math.cos(yaw)*Math.cos(pitch),-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch));
            photoCamera.lookAt(aim.add(photoCamera.position));
            photoCamera.updateMatrixWorld();
            matrix.multiplyMatrices(photoCamera.projectionMatrix,photoCamera.matrixWorldInverse);
            renderer.setRenderTarget(buffer);
            renderer.render(scene,photoCamera);
          };
          const depthMaterial=new THREE.MeshDepthMaterial({side:THREE.DoubleSide});
          scene.overrideMaterial=depthMaterial;
          try{
            sourceTarget=makeTarget();
            renderDepth(sourceTarget,eye,view,uSourceMatrix.value);
            if(through){
              targetTarget=makeTarget();
              renderDepth(targetTarget,target,landing,uTargetMatrix.value);
              uTargetDepth.value=targetTarget.depthTexture;
              projectorUniforms.uUseTargetDepth.value=true;
            }
          }finally{
            scene.overrideMaterial=null;
            depthMaterial.dispose();
          }
          uSourceDepth.value=sourceTarget.depthTexture;
          projectorUniforms.uUseSourceDepth.value=true;
        }
        renderer.setRenderTarget(coverageTarget);
        const verifyPath=()=>{
          for(const portion of through?[.12,.32,.53,.76,.94]:[.25,.6,1]){
            assertReady();
            draw(portion,true);
            renderer.readRenderTargetPixels(coverageTarget,0,0,probeWidth,probeHeight,coveragePixels);
            let covered=0,central=0,routeGround=0;
            for(let j=0;j<probeHeight;j++)for(let i=0;i<probeWidth;i++){
              if(!coveragePixels[(j*probeWidth+i)*4+3])continue;
              covered++;
              if(j>=3&&j<=6&&i>=6&&i<=9)central++;
              if(j>=3&&j<=4&&i>=6&&i<=9)routeGround++;
            }
            const fraction=covered/(probeWidth*probeHeight);
            stats.depthCoverage={fraction,central,routeGround};
            // Outdoor tiles may omit the sky at the horizon. Require more
            // coverage overall and measured ground beneath the heading.
            const verified=mesh?fraction>=.62&&central>=14:through
              ?fraction>=.65&&central>=9&&routeGround>=5
              :fraction>=.70&&central>=10&&routeGround>=6;
            if(!verified)return false;
          }
          return true;
        };
        let verified=verifyPath();
        if(!verified && through){
          stats.throughCoverage=stats.depthCoverage;
          through=false;
          projectorUniforms.uUseTargetDepth.value=false;
          setLanding();
          delta.copy(direction).multiplyScalar(Math.min(approach,clearDistance));
          applyPair(from,from,stats);
          verified=verifyPath();
        }
        while(!verified&&delta.length()>=.7){
          delta.multiplyScalar(.5);
          verified=verifyPath();
        }
        if(!verified)throw unavailable('Surface viewport coverage is incomplete');
      }finally{
        renderer.setRenderTarget(null);renderer.setClearAlpha(clearAlpha);
        uCoverageProbe.value=false;background.visible=true;
      }
      await onReady({...landing,hfov:view.hfov});
      assertReady();
      draw(0);el.style.display='block';
      const profile=motionProfile(delta.length());
      const speed=arrive.rate || (()=>1);
      stats.targetFlightMs=profile.durationMs/speed();
      let revealed=false;
      let last=null;
      const resetFrame=()=>{last=null;};
      document.addEventListener('visibilitychange',resetFrame);
      try{await waitFor(new Promise((resolve,reject)=>{
        let start,elapsed=0,frames=0;
        const tick=now=>{
          try{
            assertReady();
            start??=now;
            elapsed+=travelFrameTime(last,now)*speed();
            last=now;
            const fraction=distanceAt(profile,elapsed)/profile.distance;
            draw(fraction);frames++;
            if(!through&&fraction>.48){
              // Blend before a short depth approach stops, so the handoff retains motion.
              if(!revealed){onReveal();revealed=true;}
              el.style.opacity=String(1-ease((fraction-.48)/.52));
            }
            if(elapsed<profile.durationMs)requestAnimationFrame(tick);else{
              stats.flightMs=Math.round(now-start);
              stats.frames=frames;
              resolve();
            }
          }catch(error){reject(error);}
        };
        requestAnimationFrame(tick);
      }),signal);}
      finally{document.removeEventListener('visibilitychange',resetFrame);}
      stats.depthTravelMetres=delta.length();
      stats.throughFlight=through;
      stats.depthGeometry=mesh?'capture-depth':'campus-tile';
      release.assertReady=assertReady;release.canvas=el;
      release.revealed=revealed;
      return release;
    }catch(error){release();throw error;}
  }
  let panoramaRatio=Math.min(1,nominalPixelRatio);
  // A single panorama pair can move without waiting for mesh or depth coverage.
  async function flyPanoramas(from,to,pose,duration,stats,onStart){
    const {signal,arrival,currentRate}=pose;
    const generation=contextGeneration;
    const assertReady=()=>{
      signal.throwIfAborted();
      if(lost||contextGeneration!==generation)throw unavailable('Surface renderer context lost');
    };
    assertReady();
    const via=[];
    for(const v of pose.via||[]){
      if(via.length===3)break;
      if(S[v.id] && Number.isFinite(v.at) && v.at>(via.at(-1)?.at||0) && v.at<1)via.push(v);
    }
    wantedPhotos=new Set([from,to,...via.map(v=>v.id)]);
    for(const [id,photo] of panoramas)if(!wantedPhotos.has(id)){
      photo.atlas.dispose();
      panoramas.delete(id);
    }
    const ready=onStart(arrival);
    if(software)throw unavailable('Software rendering');
    // Prioritise the required pair. Preload the next leg even if this
    // pair fails and the compositor has to finish the move.
    const photos=Promise.all([requestPhoto(from,stats),requestPhoto(to,stats),
      renderer.compileAsync?.(background,camera)]);
    const extra=Promise.allSettled(via.map(v=>requestPhoto(v.id,stats)));
    warmViews(pose.nextVia);
    photos.catch(()=>{}); // The destination renderer can finish after a failed download.
    await ready;
    await waitFor(photos,signal,350);
    assertReady();
    if(via.length)await waitFor(extra,signal,180).catch(()=>assertReady());
    const start=capturePose(S[from]),end=capturePose(S[to]);
    const views=[{...start,id:from,at:0}];
    for(const v of via)if(panoramas.has(v.id))views.push({...capturePose(S[v.id]),id:v.id,at:v.at});
    views.push({...end,id:to,at:1});
    const track=walkingTrack(pose.ground,views);
    if(!track)views.splice(1,views.length-2);
    let currentPair=-1;
    const offsetA=bgUniforms.uOffsetA.value,offsetB=bgUniforms.uOffsetB.value;
    function setPair(index){
      if(index===currentPair)return;
      const a=views[index],b=views[index+1];
      if(!applyPair(a.id,b.id,stats))throw unavailable('Panorama pair unavailable');
      travel.set(b.x-a.x,b.y-a.y,b.z-a.z).normalize();
      currentPair=index;
    }
    const {ms,sample}=panoramaGaze(pose,duration);
    const travel=bgUniforms.uTravel.value;
    setPair(0);
    const previousWorld=world.visible;
    const release=()=>{
      el.style.display='none';
      bgUniforms.uMoving.value=false;
      panoUniforms.uSoftening.value=0;
      world.visible=previousWorld;
      restoreTravelResolution();
      onPose?.(null);
    };
    release.canvas=el;
    release.assertReady=assertReady;
    world.visible=false;
    bgUniforms.uMoving.value=true;
    try{
      // Keep the buffer stable during a hop. Adapt the next one from actual frame times.
      const pixels=Math.max(1,host.clientWidth*host.clientHeight);
      travelPixelRatio=Math.min(panoramaRatio,Math.sqrt(1280*720/pixels));
      if(renderer.getPixelRatio()!==travelPixelRatio)renderer.setPixelRatio(travelPixelRatio);
      let elapsed=0,last=null;
      stats.frames=0;
      stats.targetFlightMs=ms/currentRate();
      const begin=performance.now();
      await waitFor(new Promise((resolve,reject)=>{
        function draw(now){
          try{
            assertReady();
            if(last!==null&&!document.hidden)elapsed+=Math.min(100,Math.max(0,now-last))*currentRate();
            last=document.hidden?null:now;
            const t=Math.min(1,elapsed/ms),u=t*t*(3-2*t);
            const point=track?.(u);
            const {yaw,pitch}=sample(t,point?.yaw,point?.metres);
            if(point){
              setPair(point.pair);
              const a=views[point.pair],b=views[point.pair+1];
              const span=Math.max(.5,Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));
              offsetA.set(point.x-a.x,point.y-a.y,point.z-a.z).divideScalar(span).clampLength(0,1);
              offsetB.set(point.x-b.x,point.y-b.y,point.z-b.z).divideScalar(span).clampLength(0,1);
            }else{
              offsetA.copy(travel).multiplyScalar(u);
              offsetB.copy(travel).multiplyScalar(u-1);
            }
            const hfov=pose.hfov+(arrival.hfov-pose.hfov)*u;
            const y=yaw*Math.PI/180,p=pitch*Math.PI/180;
            resize(hfov);
            const tan=Math.tan(hfov*Math.PI/360);
            bgUniforms.uTan.value.set(tan,tan/camera.aspect);
            const forward=bgUniforms.uForward.value.set(Math.cos(y)*Math.cos(p),-Math.sin(y)*Math.cos(p),Math.sin(p));
            const right=bgUniforms.uRight.value.set(-Math.sin(y),-Math.cos(y),0);
            const up=bgUniforms.uUp.value.crossVectors(right,forward);
            const depth=travel.dot(forward);
            const focus=panoUniforms.uClearCenter.value.set(.5,.5);
            // Guided gaze already tracks the next visible path. Projecting the
            // old translation vector here would blur the exit during a turn.
            if(!pose.routeHeading && depth>.15)focus.set(
              THREE.MathUtils.clamp(.5+.5*travel.dot(right)/(tan*depth),.28,.72),
              THREE.MathUtils.clamp(.5+.5*travel.dot(up)*camera.aspect/(tan*depth),.34,.66));
            renderer.getDrawingBufferSize(panoUniforms.uViewport.value);
            panoUniforms.uBlend.value=point?.blend??u;
            panoUniforms.uSoftening.value=softeningAllowed&&pose.peripheralSoftening!==false&&!reducedMotion.matches
              ?movingSoftness*4*u*(1-u):0;
            renderer.render(scene,camera);
            el.style.display='block';
            stats.frames++;
            onPose?.(point?{x:point.x,y:point.y,z:point.z}:{x:start.x+(end.x-start.x)*u,y:start.y+(end.y-start.y)*u,z:start.z+(end.z-start.z)*u},{yaw,pitch,hfov});
            if(t<1)requestAnimationFrame(draw);
            else resolve();
          }catch(error){reject(error);}
        }
        requestAnimationFrame(draw);
      }),signal);
      stats.flightMs=Math.round(performance.now()-begin);
      const frameMs=stats.flightMs/stats.frames;
      // A steady 30 Hz browser also delivers 33 ms frames at rest.
      if(frameMs>40)panoramaRatio=Math.max(.5,travelPixelRatio*.8);
      else if(frameMs<20)panoramaRatio=Math.min(1,panoramaRatio*1.1);
      return release;
    }catch(error){release();throw error;}
  }
  return{flyRoute,flyDepthHop,flyPanoramas,software,capturePose,measureRoute,warmStart,warmPhoto,warmViews};
}
