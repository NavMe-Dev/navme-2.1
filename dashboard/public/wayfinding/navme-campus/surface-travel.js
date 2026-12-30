import {decodeFaces} from './media-decode.js?v=depthhq1';
import * as THREE from './vendor/three.module.min.js';
import {planMotion,distanceAt} from './travel-motion.js';

// Render the captured surfaces at their original world positions during travel.
export async function createSurfaceTravel({host,assetUrl,S,mobile,onPose,loadScanDepth,detailFaces,preferPanoramaTiles=false,alignedTiles=false}){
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
  let packBase='/campus-model/overview/';
  if(!campus){
    try{
      const detailBase='/campus-model/travel/';
      const [manifest,detail,poses]=await Promise.all([
        fetch(packBase+'manifest.json?v=capture-poses1').then(r=>r.json()),
        fetch(detailBase+'manifest.json?v=full2').then(r=>r.ok?r.json():null).catch(()=>null),
        fetch(detailBase+'poses.json?v=full1').then(r=>r.ok?r.json():null).catch(()=>null)
      ]);
      const first=S.find(scan=>scan && manifest.capturePoses?.[scan.id]);
      const reference=manifest.capturePoses?.[first?.id] || manifest.firstScan;
      if(first && Math.hypot(first.x-reference[0],first.y-reference[1])<.01){
        // Camera origins are distinct from the navigation ground surface.
        // The secondary maps already have their vertical registration applied.
        if(poses)registerProjectors(S,poses);
        const full=!!detail?.packages?.length && detail.firstScan?.every((v,i)=>v===manifest.firstScan[i]);
        if(full)packBase=detailBase;
        const tiles=(full?detail:manifest).packages.flatMap(pack=>{
          let offset=0;
          return pack.tiles.map(tile=>{
            const entry={...tile,file:pack.file,offset,detail:full};
            offset+=full?6*tile.lod+2*tile.indices:9*tile.lod+4*tile.indices;
            return entry;
          });
        });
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
  if(typeof Worker==='function')try{
    tileWorker=new Worker(new URL('./surface-worker.js?v=detail1',import.meta.url),{type:'module'});
    tileWorker.onmessage=({data})=>{
      const job=requests.get(data.request);
      if(!job)return;
      requests.delete(data.request);
      if(data.error)job.reject(Error(data.error));else job.resolve(data);
    };
    tileWorker.onerror=tileWorker.onmessageerror=()=>{
      if(!tileWorker)return;
      for(const job of requests.values())job.reject(Error('Campus geometry worker stopped'));
      requests.clear();
      tileWorker.terminate();tileWorker=null;
    };
  }catch{/* The portable decoder also runs without a worker. */}
  const renderer=new THREE.WebGLRenderer({antialias:!mobile,powerPreference:mobile?'low-power':'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile?1.35:2));
  const el=renderer.domElement;el.id='surface-travel';
  el.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;display:none;pointer-events:none';host.appendChild(el);
  const scene=new THREE.Scene(),world=new THREE.Group();
  scene.add(world);
  const camera=new THREE.PerspectiveCamera(60,1,.03,1500);camera.up.set(0,0,1);
  const panoramaBlobs=new Map(),panoramas=new Map(),faceNames=['f','r','b','l','u','d'];
  const panoUniforms={uNavA:{value:null},uNavB:{value:null},uYawA:{value:0},uYawB:{value:0},uBlend:{value:0},
    uShutter:{value:new THREE.Vector3()},uAlign:{value:false}};
  // Sample a continuous direction across face boundaries. WebGL cube order
  // is right, left, up, down, front, back with the image rows unflipped.
  const panoGLSL=`
    uniform samplerCube uNavA,uNavB;
    uniform float uYawA,uYawB,uBlend;
    uniform vec3 uShutter;
    // Only the offscreen frame stores distance. Direct draws must be opaque.
    float travelAlpha(float inverseDistance){
      return dot(uShutter,uShutter)>0.?min(1.,inverseDistance):1.;
    }
    vec3 navCube(samplerCube photo,float yaw,vec3 d){
      float c=cos(yaw),s=sin(yaw);
      return textureCube(photo,vec3(-s*d.x-c*d.y,d.z,c*d.x-s*d.y)).rgb;
    }
  `;
  const depthGLSL=`
    uniform sampler2D depthA,depthB;
    uniform samplerCube meshA,meshB;
    uniform vec2 useMesh;
    uniform vec2 depthMix,depthUnits;
    float scanRange(sampler2D depthMap,samplerCube meshMap,float generated,float unit,vec3 ray){
      if(unit<=0.)return generated>.5?dot(textureCube(meshMap,ray).rgb,vec3(255.,65280.,16711680.))*.001:0.;
      vec2 uv=vec2(fract(.5+atan(-ray.y,ray.x)/6.2831853),acos(clamp(ray.z,-1.,1.))/3.14159265);
      float measured=dot(texture2D(depthMap,uv).rg,vec2(255.,65280.))*unit;
      if(measured>0. || generated<.5)return measured;
      return dot(textureCube(meshMap,ray).rgb,vec3(255.,65280.,16711680.))*.001;
    }
  `;
  const eyeA=new THREE.Vector3(),eyeB=new THREE.Vector3();
  const depthA={value:null},depthB={value:null};
  const depthMix={value:new THREE.Vector2()},depthUnits={value:new THREE.Vector2()};
  const meshA={value:null},meshB={value:null},useMesh={value:new THREE.Vector2()};
  const tiltA={value:new THREE.Matrix3()},tiltB={value:new THREE.Matrix3()};
  const endpoints={value:new THREE.Vector2()};
  const projectorUniforms={...panoUniforms,depthA,depthB,depthMix,depthUnits,meshA,meshB,useMesh,tiltA,tiltB,endpoints,eyeA:{value:eyeA},eyeB:{value:eyeB}};
  const calibratedGLSL=`
    layout(location=1) out vec4 incoming;
    uniform bool uAlign;
    void writePair(vec3 a,vec3 b,float weight,float inverseDistance){
      incoming=vec4(b,weight);
      gl_FragColor=uAlign?vec4(a,min(1.,inverseDistance)):
        vec4(mix(a,b,weight),travelAlpha(inverseDistance));
    }
    uniform mat3 tiltA,tiltB;
    uniform vec2 endpoints;
    // Keep the projection fixed to the scan for the whole interior of the
    // route. Match the stationary panorama only at the two viewer handoffs.
    vec3 fromA(vec3 ray,float t){return mix(tiltA*ray,ray,endpoints.x*(1.-smoothstep(0.,.16,t)));}
    vec3 fromB(vec3 ray,float t){return mix(tiltB*ray,ray,endpoints.y*smoothstep(.84,1.,t));}
  `;
  const flightMaterial=new THREE.ShaderMaterial({
    uniforms:projectorUniforms,side:THREE.DoubleSide,
    vertexShader:`varying vec3 point;void main(){
      point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`${panoGLSL} ${calibratedGLSL} uniform vec3 eyeA,eyeB;varying vec3 point;

      ${depthGLSL}
      float confidence(sampler2D depthMap,samplerCube meshMap,float generated,float unit,vec3 delta,vec3 normal,float ready){
        float distanceToScan=max(length(delta),0.001);
        vec3 ray=delta/distanceToScan;
        float incidence=abs(dot(normal,ray));
        // Normal noise on a dense triangulation must not choose a different
        // photograph on either side of each triangle edge.
        float facing=mix(.65,1.,smoothstep(.015,.18,incidence));
        if(ready<=0.)return facing;
        float measured=scanRange(depthMap,meshMap,generated,unit,ray);
        if(measured<.01)return facing;
        // Compare perpendicular separation on sloped walls. One angular
        // sample of uncertainty is allowed, capped at 5 cm at onset.
        float footprint=distanceToScan*(unit<=0.?1./float(textureSize(meshMap,0).x):3.141593/float(textureSize(depthMap,0).x));
        float tolerance=clamp(.008+footprint,.015,.05);
        // A nearer measured surface occludes this point. A farther sample
        // can also mean the low-resolution depth map missed a thin edge.
        float error=(distanceToScan-measured)*max(.2,incidence);
        float visibility=1.-smoothstep(min(tolerance,.035),.05,error);
        float agreement=1.-smoothstep(min(tolerance,.035),.05,-error);
        float reliability=mix(.025,1.,visibility*mix(.7,1.,agreement));
        return facing*mix(1.,reliability,smoothstep(0.,1.,ready));
      }
      void main(){
        vec3 n=cross(dFdx(point),dFdy(point));
        vec3 normal=n/max(length(n),1.e-10);
        vec3 da=point-eyeA,db=point-eyeB;
        float a=confidence(depthA,meshA,useMesh.x,depthUnits.x,da,normal,depthMix.x);
        float b=confidence(depthB,meshB,useMesh.y,depthUnits.y,db,normal,depthMix.y);
        // Reliability selects the texture, never the wall's coverage.
        // Ease the handoff to shorten double edges while preserving both
        // exact capture views and the independently timed camera track.
        float t=smoothstep(0.,1.,uBlend);
        // Blend continuously; squaring visibility causes abrupt triangle
        // swaps where a thin foreground edge partially hides a wall.
        float weight=t*b/((1.-t)*a+t*b);
        float range=distance(cameraPosition,point);
        if(range<.25)discard;
        writePair(navCube(uNavA,uYawA,fromA(da,t)),navCube(uNavB,uYawB,fromB(db,t)),weight,1./range);
      }`
  });
  const bgUniforms={...projectorUniforms,
    uTravelFallback:{value:0},
    uRideFloors:{value:new THREE.Vector2(-1,-1)},uRideMetres:{value:new THREE.Vector2()},
    uForward:{value:new THREE.Vector3()},uRight:{value:new THREE.Vector3()},uUp:{value:new THREE.Vector3()},uTan:{value:new THREE.Vector2()}};
  const background=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    // Draw last at the far plane so only missing mesh pixels need repair.
    uniforms:bgUniforms,depthWrite:false,depthTest:true,
    vertexShader:'varying vec2 vScreen;void main(){vScreen=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader:`varying vec2 vScreen;uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;
      uniform vec2 uRideFloors,uRideMetres;
      uniform float uTravelFallback;
      ${panoGLSL}
      ${calibratedGLSL}
      ${depthGLSL}
      uniform vec3 eyeA,eyeB;
      // Door jambs measured in the three cabin photos at a 120-degree
      // horizontal FOV, facing the entrance at 25.76 degrees world yaw.
      const vec2 facing=vec2(.90064,-.43468);
      const vec2 rightward=vec2(-.43468,-.90064);
      void doorEdges(float floorIndex,out vec4 top,out vec4 bottom){
        if(floorIndex<.5){top=vec4(420,119,586,78);bottom=vec4(424,383,588,414);}
        else if(floorIndex<1.5){top=vec4(431,102,631,48);bottom=vec4(433,495,614,541);}
        else{top=vec4(416,122,586,84);bottom=vec4(418,391,580,423);}
      }
      vec3 landingRay(vec4 top,vec4 bottom,float u,float v){
        vec2 px=mix(mix(top.xy,top.zw,u),mix(bottom.xy,bottom.zw,u),v)-vec2(450,288);
        return vec3(facing+rightward*px.x/259.808,-px.y/259.808);
      }
      vec3 cabinColor(vec3 ray){
        float progress=smoothstep(0.,1.,uBlend);
        vec3 cabin=mix(navCube(uNavA,uYawA,tiltA*ray),navCube(uNavB,uYawB,tiltB*ray),progress);
        float forward=dot(ray.xy,facing);
        if(forward<=.01)return cabin;
        vec2 px=vec2(450,288)+259.808*vec2(dot(ray.xy,rightward),-ray.z)/forward;
        vec4 a,b,c,d;
        doorEdges(uRideFloors.x,a,b);doorEdges(uRideFloors.y,c,d);
        vec4 top=mix(a,c,progress),bottom=mix(b,d,progress);
        float u=(px.x-top.x)/(top.z-top.x),v=0.;
        for(int j=0;j<3;j++){
          float head=mix(top.y,top.w,u),foot=mix(bottom.y,bottom.w,u);
          v=(px.y-head)/(foot-head);
          vec4 sides=mix(top,bottom,v);
          u=(px.x-sides.x)/(sides.z-sides.x);
        }
        float edge=min(min(u,1.-u)*190.,min(v,1.-v)*390.);
        if(edge<0.)return cabin;
        float height=uRideMetres.x+(1.-v)*2.42;
        float startV=1.-height/2.42,endV=1.-(height-uRideMetres.y)/2.42;
        vec3 outside;
        if(startV>=0. && startV<=1.)outside=navCube(uNavA,uYawA,tiltA*landingRay(a,b,u,startV));
        else if(endV>=0. && endV<=1.)outside=navCube(uNavB,uYawB,tiltB*landingRay(c,d,u,endV));
        else {
          float seam=fract(height/.765);
          float steel=.36+.055*cos(u*6.28)+.028*sin(height*4.)-.12*(1.-smoothstep(0.,.022,seam));
          outside=vec3(.94,.98,1.)*steel;
        }
        return mix(cabin,outside,smoothstep(0.,1.5,edge));
      }
      // Only uncovered pixels reach this material. Bridge a missing depth
      // texel when the two sides agree, never by extending a single edge.
      float bracket(samplerCube meshMap,vec3 ray,vec3 stepRay){
        float left=dot(textureCube(meshMap,ray-stepRay).rgb,vec3(255.,65280.,16711680.));
        if(left<250.)return 0.;
        float right=dot(textureCube(meshMap,ray+stepRay).rgb,vec3(255.,65280.,16711680.));
        if(right<250. || abs(left-right)>50.)return 0.;
        return (left+right)*.0005;
      }
      float supportedRange(sampler2D depthMap,samplerCube meshMap,float generated,float unit,vec3 ray){
        float r=scanRange(depthMap,meshMap,generated,unit,ray);
        if(r>0. || generated<.5)return r;
        vec3 axis=abs(ray.z)<.9?vec3(0.,0.,1.):vec3(0.,1.,0.);
        vec3 stepRay=normalize(cross(ray,axis))*(2./float(textureSize(meshMap,0).x));
        r=bracket(meshMap,ray,stepRay);
        if(r>0.)return r;
        return bracket(meshMap,ray,cross(ray,stepRay));
      }
      // Estimate distance along the moving camera ray from a scan's radial
      // depth. Refine the intersection and reject silhouette jumps.
      vec2 fillRange(sampler2D mapDepth,samplerCube meshMap,float generated,float unit,vec3 offset,vec3 ray,float ready){
        if(ready<=0.)return vec2(0.);
        float r=supportedRange(mapDepth,meshMap,generated,unit,ray);
        float alongRay=dot(offset,ray);
        float lateral2=max(0.,dot(offset,offset)-alongRay*alongRay);
        float t=sqrt(max(0.,r*r-lateral2))-alongRay;
        if(r<=0. || t<.25)return vec2(0.);
        float residual=0.;
        for(int i=0;i<3;i++){
          vec3 v=offset+ray*t;
          float refined=supportedRange(mapDepth,meshMap,generated,unit,v/max(length(v),.001));
          if(refined*refined<=lateral2)return vec2(0.);
          float hit=sqrt(refined*refined-lateral2)-alongRay;
          if(hit<.25)return vec2(0.);
          residual=abs(hit-t);
          t=hit;
          if(residual<.005)break;
        }
        return vec2(t,(1.-smoothstep(.015,.05,residual))*smoothstep(0.,1.,ready));
      }
      void main(){
        vec3 ray=normalize(uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y);
        if(uRideFloors.x>=0.){
          gl_FragColor=vec4(cabinColor(ray),1.);
          return;
        }
        vec3 da=cameraPosition-eyeA,db=cameraPosition-eyeB;
        vec2 a=fillRange(depthA,meshA,useMesh.x,depthUnits.x,da,ray,depthMix.x);
        vec2 b=fillRange(depthB,meshB,useMesh.y,depthUnits.y,db,ray,depthMix.y);
        float t=smoothstep(0.,1.,uBlend);
        vec2 w=vec2(a.y*(1.-t),b.y*t);
        // If rays hit separate surfaces, averaging would invent a third
        // wall between them. Prefer the nearer supported surface.
        float split=smoothstep(.02,.05,abs(a.x-b.x));
        if(a.x<b.x)w.y*=1.-split*smoothstep(.0,.12,w.x);
        else w.x*=1.-split*smoothstep(.0,.12,w.y);
        // Both photos must project onto the same estimated world point.
        // A hole in foliage or a railing must not pin the photo to infinity.
        // Bound the fallback displacement for widely spaced captures.
        float invRange=dot(w,vec2(1.))/max(dot(w,vec2(a.x,b.x)),.001);
        float fallback=uTravelFallback/max(16.,4.*distance(eyeA,eyeB));
        invRange=mix(fallback,invRange,smoothstep(0.,.45,w.x+w.y));
        vec3 ca=navCube(uNavA,uYawA,fromA(ray+da*invRange,t));
        vec3 cb=navCube(uNavB,uYawB,fromB(ray+db*invRange,t));
        writePair(ca,cb,(w.y+.1*t)/(w.x+w.y+.1),invRange);
      }`
  }));
  background.frustumCulled=false;background.renderOrder=1000;scene.add(background);
  // Solve residual optical flow after depth projection. Both inputs already
  // share the moving camera, including its heading and cube-face calibration.
  const pairFrame=new THREE.WebGLMultipleRenderTargets(1,1,2);
  const flowFrame=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false});
  const smoothFrame=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false});
  const pairUniforms={uA:{value:pairFrame.texture[0]},uB:{value:pairFrame.texture[1]},uBlend:panoUniforms.uBlend};
  function screenPass(uniforms,fragmentShader){
    const pass=new THREE.Mesh(background.geometry,new THREE.ShaderMaterial({
      uniforms,depthTest:false,depthWrite:false,vertexShader:background.material.vertexShader,
      fragmentShader:`varying vec2 vScreen;
        uniform sampler2D uA,uB;
        uniform float uBlend;
        ${fragmentShader}`
    }));
    pass.frustumCulled=false;
    return pass;
  }
  const opticalFlow=screenPass(pairUniforms,`
    const vec3 luma=vec3(.299,.587,.114);
    vec2 samplePair(vec2 uv,vec2 shift,float t){
      return vec2(dot(texture2D(uA,uv-t*shift).rgb,luma),
                  dot(texture2D(uB,uv+(1.-t)*shift).rgb,luma));
    }
    // Regularized Lucas-Kanade over four adjacent cells of a 3x3 patch.
    // A flat patch gives zero displacement. A line constrains its normal.
    vec2 refine(vec2 uv,vec2 shift,vec2 stepUV,float t){
      vec2 samples[9];
      for(int y=0;y<3;y++)for(int x=0;x<3;x++)
        samples[y*3+x]=samplePair(uv+vec2(x-1,y-1)*stepUV,shift,t);
      mat2 tensor=mat2(.003);
      vec2 rhs=vec2(0.);
      for(int y=0;y<2;y++)for(int x=0;x<2;x++){
        int i=y*3+x;
        vec2 a=samples[i],b=samples[i+1],c=samples[i+3],d=samples[i+4];
        vec2 grad=vec2(dot(b+d-a-c,vec2(.25)),dot(c+d-a-b,vec2(.25)));
        float error=dot(a+b+c+d,vec2(.25,-.25));
        tensor+=outerProduct(grad,grad);
        rhs+=grad*error;
      }
      vec2 delta=inverse(tensor)*rhs;
      return shift+stepUV*delta/max(1.,length(delta));
    }
    void main(){
      vec2 uv=.5+.5*vScreen;
      float t=smoothstep(0.,1.,uBlend);
      vec2 pixel=1./vec2(textureSize(uA,0));
      vec2 shift=refine(uv,vec2(0.),pixel*6.,t);
      shift=refine(uv,shift,pixel*3.,t);
      // Only accept a warp when it improves agreement in the neighborhood.
      vec2 cost=vec2(0.);
      for(int i=0;i<5;i++){
        vec2 p=uv+pixel*vec2(i==1?2:i==2?-2:0,i==3?2:i==4?-2:0);
        vec2 initial=samplePair(p,vec2(0.),t),aligned=samplePair(p,shift,t);
        cost+=abs(vec2(initial.x-initial.y,aligned.x-aligned.y));
      }
      float confidence=smoothstep(0.,.18,cost.x-cost.y)*(1.-smoothstep(.35,.95,cost.y));
      // Store exact zero at byte 128 so rejected matches stay stationary.
      gl_FragColor=vec4((128.+confidence*shift/pixel*(127./9.))/255.,0.,1.);
    }`);
  // A single false match must not bend a straight rail. Average a 5x5
  // neighborhood using bilinear pairs, including rejected (zero) vectors.
  // Limit the offset so adjacent windows cannot fold the image over itself.
  const smoothFlow=screenPass({uA:{value:flowFrame.texture}},`
    void main(){
      vec2 uv=.5+.5*vScreen,cell=1./vec2(textureSize(uA,0));
      vec2 sum=vec2(0.);
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 offset=vec2(x,y);
        float weight=(x==0?1.:2.)*(y==0?1.:2.);
        vec2 v=texture2D(uA,uv+1.5*cell*offset).rg*255.-128.;
        sum+=weight*v/max(1.,length(v)/90.);
      }
      gl_FragColor=vec4((128.+sum/25.)/255.,0.,1.);
    }`);
  const alignPair=screenPass({...pairUniforms,uFlow:{value:smoothFrame.texture},uShutter:panoUniforms.uShutter},`
    uniform sampler2D uFlow;
    uniform vec3 uShutter;
    void main(){
      vec2 uv=.5+.5*vScreen;
      float t=smoothstep(0.,1.,uBlend);
      vec2 pixel=1./vec2(textureSize(uA,0));
      vec2 shift=(texture2D(uFlow,uv).rg*255.-128.)*(9./127.)*pixel;
      vec4 a=texture2D(uA,uv),b=texture2D(uB,uv);
      vec3 left=texture2D(uA,uv-t*shift).rgb;
      vec3 right=texture2D(uB,uv+(1.-t)*shift).rgb;
      // Keep the original occlusion weights and both exact endpoint views.
      float alpha=dot(uShutter,uShutter)>0.?a.a:1.;
      gl_FragColor=vec4(mix(left,right,b.a),alpha);
    }`);
  // Filter the assembled image so a streak can cross a mesh silhouette
  // into the panorama filling its gaps. No history buffer or previous frames.
  const travelFrame=new THREE.WebGLRenderTarget(1,1);
  const composite=new THREE.Mesh(background.geometry,new THREE.ShaderMaterial({
    uniforms:{...bgUniforms,uFrame:{value:travelFrame.texture}},
    depthTest:false,depthWrite:false,
    vertexShader:background.material.vertexShader,
    fragmentShader:`varying vec2 vScreen;
      uniform sampler2D uFrame;
      uniform vec3 uShutter,uForward,uRight,uUp;
      uniform vec2 uTan;
      void main(){
        vec2 uv=.5+.5*vScreen;
        vec4 center=texture2D(uFrame,uv);
        vec2 slope=vScreen*uTan;
        vec2 lateral=vec2(dot(uShutter,uRight),dot(uShutter,uUp));
        vec2 flow=.5*(slope*dot(uShutter,uForward)-lateral)/uTan;
        flow*=length(vec3(slope,1.));
        vec2 size=vec2(textureSize(uFrame,0));
        // Include nearby foreground motion on both sides of thin edges.
        vec2 probe=flow/max(1.,length(flow*size)/4.);
        float nearDepth=max(texture2D(uFrame,uv-probe).a,texture2D(uFrame,uv+probe).a);
        vec2 span=flow*max(center.a,.65*nearDepth);
        span/=max(1.,length(span*size)/${mobile?'9.':'18.'});
        const int radius=${mobile?3:6};
        vec3 color=center.rgb;
        float total=1.;
        for(int i=1;i<=radius;i++){
          float fraction=float(i)/float(radius);
          float weight=1.-.7*fraction;
          vec2 delta=span*fraction;
          color+=weight*(texture2D(uFrame,uv-delta).rgb+texture2D(uFrame,uv+delta).rgb);
          total+=2.*weight;
        }
        gl_FragColor=vec4(color/total,1.);
      }`
  }));
  composite.frustumCulled=false;
  function renderTravelFrame(){
    const shutter=panoUniforms.uShutter.value;
    const moving=!!(shutter.x || shutter.y || shutter.z);
    if(moving)travelFrame.setSize(el.width,el.height);
    try{
      if(panoUniforms.uAlign.value){
        pairFrame.setSize(el.width,el.height);
        const stride=mobile?6:4;
        flowFrame.setSize(Math.ceil(el.width/stride),Math.ceil(el.height/stride));
        smoothFrame.setSize(flowFrame.width,flowFrame.height);
        renderer.setRenderTarget(pairFrame);
        renderer.render(scene,camera);
        renderer.setRenderTarget(flowFrame);
        renderer.render(opticalFlow,camera);
        renderer.setRenderTarget(smoothFrame);
        renderer.render(smoothFlow,camera);
      }
      renderer.setRenderTarget(moving?travelFrame:null);
      renderer.render(panoUniforms.uAlign.value?alignPair:scene,camera);
    }finally{
      renderer.setRenderTarget(null);
    }
    if(moving)renderer.render(composite,camera);
  }
  // Show an instruction photo at rest even when its scanner was beside the path.
  const holdUniforms={...bgUniforms,uPhoto:{value:null},uPhotoYaw:{value:0},uOpacity:{value:0}};
  const holdView=new THREE.Mesh(background.geometry,new THREE.ShaderMaterial({
    uniforms:holdUniforms,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:background.material.vertexShader,
    fragmentShader:`varying vec2 vScreen;uniform samplerCube uPhoto;uniform float uPhotoYaw,uOpacity;uniform mat3 tiltA;
      uniform vec3 uForward,uRight,uUp;uniform vec2 uTan;${panoGLSL}
      void main(){
        vec3 ray=uForward+uRight*vScreen.x*uTan.x+uUp*vScreen.y*uTan.y;
        gl_FragColor=vec4(navCube(uPhoto,uPhotoYaw,tiltA*ray),uOpacity);
      }`
  }));
  holdView.frustumCulled=false;holdView.renderOrder=1000;holdView.visible=false;scene.add(holdView);
  // Build radial depth from the aligned route mesh before the dolly starts.
  // Pack millimetres into RGB. Black denotes no surface.
  const rangeMaterial=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    vertexShader:`varying vec3 relative;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        relative=p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`varying vec3 relative;
      void main(){
        float mm=floor(length(relative)*1000.+.5);
        gl_FragColor=vec4(mod(mm,256.),mod(floor(mm/256.),256.),floor(mm/65536.),255.)/255.;
      }`
  });
  function prepareRanges(photos,stats,incremental=false){
    if(!world.visible || lost)return;
    const previous=renderer.getRenderTarget();
    const oldMaterial=scene.overrideMaterial;
    const oldBackground=background.visible;
    const oldHold=holdView.visible;
    try{
      background.visible=holdView.visible=false;
      scene.overrideMaterial=rangeMaterial;
      for(const {id} of photos){
        const photo=panoramas.get(id);
        if(!photo || photo.completeDepth || photo.range || photo.rangeFailed)continue;
        if(!photo.probe){
          const target=new THREE.WebGLCubeRenderTarget(mobile?256:512,{
            minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,generateMipmaps:false
          });
          photo.atlas.addEventListener('dispose',()=>target.dispose());
          photo.probe=new THREE.CubeCamera(.08,80,target);
          photo.nextFace=0;
        }
        const probe=photo.probe,target=probe.renderTarget;
        try{
          const eye=capturePose(S[id]);
          probe.position.set(eye.x,eye.y,eye.z);
          if(incremental){
            // Spread lookahead over six frames. Never expose a partial cube.
            if(probe.coordinateSystem!==renderer.coordinateSystem){
              probe.coordinateSystem=renderer.coordinateSystem;
              probe.updateCoordinateSystem();
            }
            probe.updateMatrixWorld(true);
            renderer.setRenderTarget(target,photo.nextFace);
            renderer.render(scene,probe.children[photo.nextFace++]);
            if(photo.nextFace<6)return;
          }else probe.update(renderer,scene);
          photo.range=target;
          photo.rangeReadyAt=incremental?performance.now():-Infinity;
          stats.meshDepthScans=(stats.meshDepthScans||[]).concat(id);
          if(incremental)return;
        }catch(error){photo.rangeFailed=true;target.dispose();stats.meshDepthError=error.message;break;}
      }
    }finally{
      scene.overrideMaterial=oldMaterial;
      background.visible=oldBackground;
      holdView.visible=oldHold;
      renderer.setRenderTarget(previous);
    }
  }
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
    while(panoramaBlobs.size>(mobile?4:8))panoramaBlobs.delete(panoramaBlobs.keys().next().value);
    return faces;
  }
  async function panorama(id,stats,faceSize=512){const existing=panoramas.get(id);
    if(existing && existing.faceSize>=faceSize)return existing;
    const detail=detailFaces?.(id);
    if(detail && faceSize>512){
      try{
        const faces=await prepareFaces(detail,faceSize);
        existing?.atlas.dispose();
        return cachePanorama(id,faces,faceSize);
      }catch{
        if(existing)return existing;
        faceSize=512;
      }
    }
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
    return cachePanorama(id,await prepareFaces(blobs,faceSize),faceSize);
  }
  async function prepareFaces(blobs,size){
    const bitmaps=await decodeFaces(blobs,size);
    if(bitmaps)return bitmaps;
    const faces=makeFaces(size);
    for(let i=0;i<6;i++)await drawFace(faces[i].getContext('2d'),blobs[i],0,0,size);
    return faces;
  }
  function makeFaces(size){
    return faceNames.map(()=>{const face=document.createElement('canvas');face.width=face.height=size;return face;});
  }
  function cachePanorama(id,faces,faceSize){
    const [front,right,back,left,up,down]=faces;
    const atlas=new THREE.CubeTexture([right,left,up,down,front,back]);
    atlas.addEventListener('dispose',()=>{for(const face of faces)face.close?.();});
    atlas.flipY=false;atlas.generateMipmaps=true;atlas.minFilter=THREE.LinearMipmapLinearFilter;
    atlas.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    atlas.needsUpdate=true;
    const result={atlas,faceSize,bytes:6*faceSize*faceSize*4*4/3};panoramas.set(id,result);
    if(loadScanDepth && !S[id]?.source)loadScanDepth(id,true)
      .catch(()=>loadScanDepth(id,false)).then(({d,W,H,hasDepth,hasHoles,unit=.01})=>{
      // Some exported scans contain correctly sized all-zero placeholders.
      // They must not prevent the mesh probe from supplying real distances.
      if(panoramas.get(id)!==result || !(hasDepth??d.some(value=>value!==0)))return;
      result.completeDepth=!(hasHoles??d.includes(0));
      if(result.completeDepth && result.probe && !result.range){
        result.probe.renderTarget.dispose();
        result.probe=null;
      }
      const bytes=new Uint8Array(d.buffer,d.byteOffset,d.byteLength);
      const depth=new THREE.DataTexture(bytes,W,H,THREE.RGFormat,THREE.UnsignedByteType);
      depth.needsUpdate=true;result.depthUnit=unit;result.depth=depth;result.depthReadyAt=performance.now();
      atlas.addEventListener('dispose',()=>depth.dispose());
    }).catch(()=>{});
    return result;
  }
  function worldTilt(id){
    const {x,y,z,w}=S[id].captureRotation;
    const yaw=Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));
    const axis=new THREE.Vector3(0,0,1);
    const spin=angle=>new THREE.Quaternion().setFromAxisAngle(axis,angle);
    // Remove native model yaw, then express the residual pitch/roll in
    // the aligned campus frame. The camera itself stays on its old track.
    return spin(-captureYaw(id)-yaw).multiply(new THREE.Quaternion(x,y,z,w).normalize())
      .multiply(spin(captureYaw(id)));
  }
  function bindScan(id,photo){
    if(photo.projection)return photo.projection;
    const eye=capturePose(S[id]),yaw=captureYaw(id);
    const tilt=new THREE.Matrix3();
    if(S[id].captureRotation){
      tilt.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(worldTilt(id).invert()));
    }
    // Reuse this transform as the destination becomes the next departure.
    return photo.projection={eye,yaw,tilt,calibrated:!!S[id].captureRotation};
  }
  function applyPair(a,b,stats,firstScan,lastScan){const pa=panoramas.get(a),pb=panoramas.get(b);if(!pa||!pb)return false;
    const first=bindScan(a,pa),second=bindScan(b,pb);
    tiltA.value.copy(first.tilt);tiltB.value.copy(second.tilt);
    endpoints.value.set(firstScan?1:0,lastScan?1:0);
    if(first.calibrated && second.calibrated)stats.calibratedPairs=(stats.calibratedPairs||0)+1;
    (stats.panoramaPairs??=[]).push([a,b]);
    eyeA.copy(first.eye);eyeB.copy(second.eye);
    panoUniforms.uNavA.value=pa.atlas;panoUniforms.uNavB.value=pb.atlas;
    panoUniforms.uYawA.value=first.yaw;panoUniforms.uYawB.value=second.yaw;
    stats.peakPanoramaGpuBytes=Math.max(stats.peakPanoramaGpuBytes||0,pa.bytes+pb.bytes);return true;
  }
  let compiled=false;
  let lost=false;el.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;});
  el.addEventListener('webglcontextrestored',()=>{lost=false;compiled=false;});
  const distance=(t,p)=>Math.hypot(Math.max(t.min[0]-p.x,0,p.x-t.max[0]),Math.max(t.min[1]-p.y,0,p.y-t.max[1]),Math.max(t.min[2]-p.z,0,p.z-t.max[2]));
  const gpu=tile=>tile.file?tile.lod*12+tile.indices*(tile.detail?2:4):(tile.n??tile.batches[0].vertices)*12;
  async function decodeGeometry(tile){
    const url=tile.file?packBase+tile.file:tile.supplemental?'/triple/travel/'+tile.id+'.bin.gz':
      campus?modelBase+tile.id+'.bin.gz':assetUrl('surface-v1/'+tile.batches[0].geometry);
    const request=++sequence;
    const input={request,tile,url};
    let data;
    if(tileWorker){
      try{
        data=await new Promise((resolve,reject)=>{
          requests.set(request,{resolve,reject});
          try{tileWorker.postMessage(input);}catch(error){requests.delete(request);reject(error);}
        });
      }catch(error){if(tileWorker)throw error;}
    }
    if(!data){
      const {decodeTile}=await import('./surface-worker.js?v=detail1');
      data=await decodeTile(input);
    }
    return data;
  }
  const pendingGeometry=new Map();
  async function loadGeometry(tile,current){
    let pending=pendingGeometry.get(tile.id);
    if(!pending){
      pending=decodeGeometry(tile).finally(()=>pendingGeometry.delete(tile.id));
      pendingGeometry.set(tile.id,pending);
    }
    const data=await pending;
    if(!current() || cache.has(tile.id))return;
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(data.positions),3));
    if(data.indices){
      const Index=tile.detail?Uint16Array:Uint32Array;
      geometry.setIndex(new THREE.BufferAttribute(new Index(data.indices),1));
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
    // Group package reads after selection to avoid evicting and inflating
    // the same package repeatedly. Keep the closest tile first.
    const order=new Map();
    for(const tile of queue)if(!order.has(tile.file))order.set(tile.file,order.size);
    queue.sort((a,b)=>order.get(a.file)-order.get(b.file));
    const keep=new Set(queue.map(tile=>tile.id));
    // Retain recently used tiles when the existing budget permits it. A turn
    // should not dispose and redownload the corridor we just came through.
    let residentBytes=bytes;
    for(const [id,mesh] of cache)if(!keep.has(id))residentBytes+=mesh.userData.gpuBytes;
    for(const [id,mesh] of cache){
      // Keep drawing the outgoing corridor while the new window streams.
      if(!keep.has(id)&&residentBytes>Math.max(bytes,(mobile?48:120)*1024*1024)){
        residentBytes-=mesh.userData.gpuBytes;
        world.remove(mesh);mesh.geometry.dispose();cache.delete(id);
      }
    }
    for(const id of keep)if(cache.has(id)){const mesh=cache.get(id);cache.delete(id);cache.set(id,mesh);}
    let next=0,lastYield=performance.now();
    if (cache.has(queue[0].id)) onReady(true);
    async function worker(){
      while(current() && next<queue.length){
        const tile=queue[next++];
        if(!cache.has(tile.id)){
          try {
            await loadGeometry(tile,current);
          } catch (error) {
            stats.failedTileCount=(stats.failedTileCount||0)+1;
            stats.tileError=String(error.message||error);
            continue;
          }
          if (!current()) return;
          if (tile===queue[0]) onReady(true);
          // Detail packages contain many small cells. Yield by elapsed
          // time instead of paying a timer delay for each decoded cell.
          if(performance.now()-lastYield>=4){
            lastYield=performance.now();
            await new Promise(resolve=>setTimeout(resolve,0));
          }
        }
      }
    }
    const results=await Promise.allSettled(Array.from({length:Math.min(mobile?2:4,queue.length)},worker));
    const failure=results.find(result=>result.status==='rejected');if(failure)throw failure.reason;
    if(!current())return;
    const loaded=queue.filter(tile=>cache.has(tile.id));
    if (!loaded.length) throw Error('No travel tiles loaded for this leg');
    for(const [id,mesh] of cache)mesh.visible=keep.has(id);
    stats.loadedTiles=loaded.map(tile=>tile.id);stats.cachedTiles=cache.size;stats.routeMeshReady=true;stats.peakGpuBytes=residentBytes;
    stats.geometrySource=queue.some(tile=>tile.detail)?'matterpak-detail':queue[0].file?'campus-package':campus?'standalone-campus':'exported-campus';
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
  function liftCaptureIndex(id){
    const scan=S[id];
    if(scan?.source!=='uncc-lift-ramp')return -1;
    return [73,94,9].indexOf(scan.tile);
  }
  function registerProjectors(scans,poses){
    for(const scan of scans){
      const record=scan && poses[scan.matterport_id];
      if(!Array.isArray(record) || record.length!==6 || !record.every(Number.isFinite))continue;
      const [height,yaw,x,y,z,w]=record;
      if(!Number.isFinite(scan.panoYaw) || Math.abs(Math.sin((scan.panoYaw-yaw)*Math.PI/360))>.001 ||
          Math.abs(Math.hypot(x,y,z,w)-1)>.001)continue;
      scan.projectionZ=height;
      scan.captureRotation={x,y,z,w};
    }
  }
  function capturePose(scan){
    const capture=capturePoses?.[scan.id];
    return {...scan,x:capture?.[0]??scan.x,y:capture?.[1]??scan.y,
      z:S[scan.id]?.projectionZ??capture?.[2]??(S[scan.id]?.hasCapturePose?scan.z:(scan.z??scan.floor??0)+TRAVEL_EYE_OFFSET)};
  }
  // HD tile headings come from the same aligned scans as the stationary
  // viewer. The overview manifest's yaw belongs to the VR photo set.
  const captureYaw=id=>(alignedTiles?null:capturePoses?.[id]?.[3])??((S[id].panoYaw||0)*Math.PI/180);
  // Shared across flights so a late prefetch cannot dispose a new flight's photo.
  let meshGeneration=0;
  let wantedPhotos=new Set();
  const pendingPhotos=new Map();
  function requestPhoto(id,stats,upgrade=false){
    if(!S[id])throw new Error('Unavailable panorama '+id);
    // Two 1024px projectors use 64 MiB including mipmaps. Leave distant
    // lookahead scans at base resolution until the next stationary stop.
    const size=upgrade && detailFaces?.(id) ? 1024 : 512;
    if(panoramas.get(id)?.faceSize>=size)return Promise.resolve();
    if(!pendingPhotos.has(id)){
      const task=panorama(id,stats,size).then(photo=>{
        if(!wantedPhotos.has(id)){photo.atlas.dispose();panoramas.delete(id);}
        else {bindScan(id,photo);renderer.initTexture(photo.atlas);}
      }).finally(()=>pendingPhotos.delete(id));
      pendingPhotos.set(id,task);
    }
    return pendingPhotos.get(id);
  }
  function measureRoute(points,warm=false){
    // Begin downloading the first route photos during timing preparation.
    // No GPU allocation or camera changes until playback starts.
    for(const point of (warm?points.slice(0,2):[]))if(point.id!=null){
      void warmPanorama(point.id,{}).catch(()=>{});
      if(loadScanDepth && !S[point.id]?.source)void loadScanDepth(point.id,true).catch(()=>{});
    }
    const plan=planMotion(points);
    return {metres:plan.metres,durationMs:plan.durationMs};
  }
  let startupWarm=null,downloadWorker=null,routeGeometryStarted=false;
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
    if(!routeGeometryStarted && !startupWarm && S[id]){
      const stats={};
      startupWarm=prewarm([capturePose(S[id])],stats,undefined,()=>!routeGeometryStarted,8)
        .then(()=>{if(!routeGeometryStarted){window.navmeGeometryWarmup={ready:true,tiles:stats.cachedTiles};if(window.NAVME_TOUR_CONFIG?.preloadEntireCampus)void downloadCampus().catch(()=>{});}})
        .catch(error=>{window.navmeGeometryWarmup={ready:false,error:String(error.message||error)};});
    }
    return startupWarm;
  }
  async function flyRoute(ids,pose,T,stats,onStart){
    // A timed preview needs its own corridor, which may be far from the startup scan.
    if(!pose.flightId)await startupWarm;
    routeGeometryStarted=true;
    if(lost)throw new Error('Surface renderer context lost');
    const centers=pose.cameraPath||ids.map(id=>capturePose(S[id]));
    const points=centers;
    // Keep the mesh active across stops. A timed stop has no required
    // photoId, so a slow image cannot extend it or trigger a scene swap.
    const timedStops=pose.flightId && pose.scanHoldMs>0 && pose.scanTiming?.length===points.length-1;
    const plan=planMotion(timedStops?points.map(p=>({...p,pause:true,photoId:null})):points);
    const {legs,lengths}=plan;
    const cabin=pose.levelLift && pose.cabin && pose.cabin.board>=0 && pose.cabin.land<points.length &&
      pose.cabin.land>pose.cabin.board && (timedStops || points.length===2) ? pose.cabin : null;
    if(timedStops){
      plan.durationMs=0;
      legs.forEach((leg,i)=>{
        const budget=pose.scanTiming[i];
        leg.start=plan.durationMs;
        leg.holdMs=i===legs.length-1 || i+1===cabin?.board?0:Math.min(pose.scanHoldMs,budget/2);
        leg.moveMs=budget-leg.holdMs;
        plan.durationMs+=budget;
      });
    }
    // Shift vertical travel later by just the turn duration. The preceding
    // leg stays at its endpoint while the camera turns, with no idle hold.
    if(cabin){
      for(let i=cabin.board;i<legs.length;i++)legs[i].start+=cabin.turnMs;
      plan.durationMs+=cabin.turnMs;
    }
    const total=plan.metres,duration=plan.durationMs;
    const playbackRate=pose.playbackRate||1;
    const visibleDuration=Math.max(650,duration,pose.glideMs||0);
    const timeScale=duration/visibleDuration;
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
    const needsRange=({id})=>{
      const photo=panoramas.get(id);
      return photo && !photo.completeDepth && !photo.range && !photo.rangeFailed;
    };
    let rangeWindow=[],geometryPending=false,queuedAhead=null;
    // Stream overlapping stretches, keeping the current corridor visible
    // while the next one loads. Never await a new tile in the frame loop.
    const windowSize=pose.flightId?5:points.length;
    let geometryEnd=Math.min(windowSize,points.length);
    function advanceGeometry(i){
      if(geometryEnd===points.length || i+3<geometryEnd)return;
      geometryEnd=Math.min(points.length,i+windowSize);
      const generation=++meshGeneration;
      geometryPending=true;
      prewarm(points.slice(i,geometryEnd),stats,undefined,()=>generation===meshGeneration)
        .then(()=>{if(generation===meshGeneration)world.visible=true;})
        .catch(error=>{stats.tileError=String(error.message||error);})
        .finally(()=>{if(generation===meshGeneration)geometryPending=false;});
    }
    function advanceWindow(i){
      advanceGeometry(i);
      rangeWindow=photos.slice(i,i+3);
      queuedAhead=photos[i+3];
      const windowIds=photos.slice(i,i+3).map(p=>p.id);
      if(windowIds.length<3 && pose.nextPhoto!=null && S[pose.nextPhoto])windowIds.push(S[pose.nextPhoto].id);
      wantedPhotos=new Set([activeFrom,activeTo,...windowIds]);
      for(const [id,p] of panoramas)if(!wantedPhotos.has(id)){
        p.atlas.dispose();panoramas.delete(id);
      }
      // Only the first photographed pair gates entry. Later segments can
      // always draw from the most recent loaded capture while assets arrive.
      for(const id of windowIds){
        requestPhoto(id,stats).catch(()=>{});
        if(loadScanDepth && !S[id].source && !panoramas.has(id))loadScanDepth(id,true).catch(()=>{});
      }
    }
    wantedPhotos=new Set(photos.slice(0,3).map(p=>p.id));
    const firstPair=Promise.all(photos.slice(0,2).map(p=>requestPhoto(p.id,stats,true)))
      .then(()=>{stats.firstPanoramaPairMs=Math.round(performance.now()-begin);});
    advanceWindow(0);
    const generation=++meshGeneration;
    // Keep the departure panorama visible until the selected route geometry is ready.
    const geometryReady=prewarm(points.slice(0,geometryEnd),stats,undefined,()=>generation===meshGeneration)
      .then(()=>{stats.initialGeometryMs=Math.round(performance.now()-begin);return true;},error=>{
        stats.rangeFallback=String(error.message||error);
        return false;
      });
    const [hasGeometry]=await Promise.all([geometryReady,firstPair]);
    world.visible=hasGeometry;
    // Avoid submitting twelve full depth passes in a single frame on phones.
    const initialPhotos=photos.slice(0,2);
    if(mobile && hasGeometry){
      for(let face=0;face<12 && initialPhotos.some(needsRange);face++){
        if(pose.control?.cancel)return ()=>{};
        prepareRanges(initialPhotos,stats,true);
        if(initialPhotos.some(needsRange))await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      for(const {id} of initialPhotos){
        const photo=panoramas.get(id);
        if(photo?.range)photo.rangeReadyAt=-Infinity;
      }
    }else prepareRanges(initialPhotos,stats);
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
  if(cabin){
    const {board,land,door}=cabin;
    const entrance=S[door]?capturePose(S[door]):points[board-1];
    const entry=points[board],exit=points[land];
    const fallback={yaw:start.yaw+Math.PI,pitch:0};
    const facing=entrance?bearing(entry,entrance,fallback):bearing(exit,points[land+1]||next,fallback);
    // Keep the doorway centered despite offsets between floor captures.
    // Look through the threshold before turning toward the lobby.
    headings.fill(facing,board,land+2);
  }
  const last = headings.at(-1);
  const onward = cabin && cabin.land>=points.length-2 ? last : bearing(points.at(-1), next, last);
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
  if(cabin?.board===0){
    add(start,headings[0],0,cabin.turnMs);
    previousTime=cabin.turnMs;
    previousHeading=headings[0];
  }
  let legIndex = 0;
  for (let i = 1; i < headings.length; i++) {
    if(timedStops){
      // Finish the turn on arrival and hold the heading until departure.
      const leg=legs[i-1];
      if(i===cabin?.board){
        add(previousHeading,headings[i],legs[i].start-cabin.turnMs,legs[i].start);
      }else add(previousHeading,headings[i],leg.start,leg.start+leg.moveMs);
      previousTime=legs[i].start;
      previousHeading=headings[i];
      continue;
    }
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
      // The cabin travels with the passenger. Project both captures in the
      // same cabin frame rather than crossing stationary ceilings and slabs.
      // Navigation still receives the true interpolated world position.
      const cameraZ=point.z;
      const riding=cabin && point.segment>=cabin.board && point.segment<cabin.land;
      const renderZ=riding?points[point.segment].z:cameraZ;
      camera.position.set(point.x,point.y,renderZ);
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
      const key=index+':'+activeFrom+':'+activeTo;
      if(key!==projectorKey){applyPair(activeFrom,activeTo,stats,index===0,index===photos.length-2);projectorKey=key;}
      const originalAZ=eyeA.z,originalBZ=eyeB.z;
      const fromFloor=riding ? liftCaptureIndex(previous.id) : -1;
      const toFloor=riding ? liftCaptureIndex(next.id) : -1;
      const cabinView=fromFloor>=0 && toFloor>=0 && activeFrom===previous.id && activeTo===next.id;
      bgUniforms.uRideFloors.value.set(cabinView?fromFloor:-1,toFloor);
      if(cabinView)bgUniforms.uRideMetres.value.set(cameraZ-previous.z,next.z-previous.z);
      if(riding){
        eyeA.z=renderZ;
        eyeB.z=renderZ;
      }
      if(!geometryPending && rangeWindow.some(needsRange))prepareRanges(rangeWindow,stats,true);
      // Once the next pair is bound, stage compressed faces one scan beyond
      // it. Keep only three decoded projectors on the GPU.
      if(queuedAhead && (pose.flightId || (rangeWindow.every(p=>panoramas.has(p.id)) && !rangeWindow.some(needsRange)))){
        const id=queuedAhead.id;
        queuedAhead=null;
        if(!panoramas.has(id))warmPanorama(id,stats).catch(()=>{});
      }
      // A depth download can finish mid-flight. Introduce it gradually
      // without holding the camera or restarting the photo transition.
      const pa=panoramas.get(activeFrom),pb=panoramas.get(activeTo),now=performance.now();
      depthUnits.value.set(pa?.depthUnit||0,pb?.depthUnit||0);
      depthA.value=pa?.depth||null;
      depthB.value=pb?.depth||null;
      meshA.value=pa?.range?.texture||null;
      meshB.value=pb?.range?.texture||null;
      useMesh.value.set(meshA.value?1:0,meshB.value?1:0);
      depthMix.value.set(meshA.value?Math.min(1,(now-pa.rangeReadyAt)/120):pa?.depth?(now-pa.depthReadyAt)/180:0,
        meshB.value?Math.min(1,(now-pb.rangeReadyAt)/120):pb?.depth?(now-pb.depthReadyAt)/180:0);
      panoUniforms.uBlend.value=photoProgress===1?1:(photoProgress-blendStart)/(1-blendStart);
      panoUniforms.uAlign.value=!!timedStops && !riding && !holdView.visible && activeFrom!==activeTo &&
        panoUniforms.uBlend.value>0 && panoUniforms.uBlend.value<1;
      // At a capture center this projector is the exact camera image. Use
      // one cube lookup for the stationary turn instead of shading hidden walls.
      const direct=cabin && point.segment===cabin.board && point.segmentProgress===0 &&
        activeFrom===previous.id && !holdView.visible;
      if(direct){
        holdView.visible=true;
        holdUniforms.uPhoto.value=pa.atlas;
        holdUniforms.uPhotoYaw.value=captureYaw(activeFrom);
        holdUniforms.uOpacity.value=1;
      }
      // A fully opaque instruction photo covers every pixel. Keep updating
      // the camera and pose, but skip the obscured mesh and fill shaders.
      const photoOnly=holdView.visible && holdUniforms.uOpacity.value===1;
      const meshVisible=world.visible;
      if(cabinView)world.visible=false;
      if(photoOnly){world.visible=false;background.visible=false;}
      try{renderTravelFrame();}
      finally{
        if(cabinView)world.visible=meshVisible;
        if(riding){eyeA.z=originalAZ;eyeB.z=originalBZ;}
        if(direct)holdView.visible=false;
        if(photoOnly){world.visible=meshVisible;background.visible=true;}
      }
      if(stats.segmentHeadings.at(-1)?.vertex!==nextIndex)stats.segmentHeadings.push({vertex:nextIndex,yaw:flightPose.yaw,pitch:flightPose.pitch});
      if(reportPose && onPose)onPose({...point,z:cameraZ,scanId:previous.id},flightPose);
    };
    // Compile and upload every route geometry while the stationary panorama still covers us.
    if(!compiled && renderer.compileAsync){
      await Promise.all([scene,opticalFlow,smoothFlow,alignPair,composite].map(object=>renderer.compileAsync(object,camera)));
      compiled=true;
    }
    stats.prepareMs=Math.round(performance.now()-begin);
    if(pose.turn)await pose.turn;
    if(pose.control?.cancel)return ()=>{};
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
    const shutter=panoUniforms.uShutter.value;
    const blurEnabled=timedStops && pose.motionBlur!==false && window.NAVME_TOUR_CONFIG?.motionBlur!==false;
    bgUniforms.uTravelFallback.value=timedStops?1:0;
    const reducedMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    shutter.set(0,0,0);
    draw(at(0),false);
    el.style.display='block';
    // Loading the stationary scene changes the viewer's current scan.
    // Reserve that work for the approach and give nearer photos priority.
    let destinationStarted=false;
    function prepareArrival(){
      if(destinationStarted || !onStart)return;
      destinationStarted=true;
      onStart({hfov:pose.hfov,yaw:track.end.yaw*180/Math.PI,pitch:track.end.pitch*180/Math.PI});
    }
    if(!pose.flightId)prepareArrival();
    try{await new Promise((resolve,reject)=>{const animationStart=performance.now();let frames=0,elapsed=0,lastFrame=null,legIndex=0;
      const tick=now=>{try{if(lost)throw new Error('Surface renderer context lost');// A decode or GPU stall must not consume unseen camera travel on mobile.
        // Begin at rest even if loading the next panorama delayed the first frame.
        if(pose.control?.cancel){resolve();return;}
        if(pose.control?.paused){
          if(shutter.x || shutter.y || shutter.z){
            shutter.set(0,0,0);
            renderTravelFrame();
          }
          lastFrame=null;requestAnimationFrame(tick);return;
        }
        const frameInterval=lastFrame===null?0:now-lastFrame;
        if(lastFrame!==null){
          const frameMs=Math.max(0,now-lastFrame);
          stats.bufferingMs+=Math.max(0,frameMs-50);
          elapsed+=Math.min(50,frameMs)*(pose.control?.rate||playbackRate)*timeScale;
        }
        lastFrame=now;
        const t=Math.min(1,elapsed/duration);
        if(!destinationStarted && (1-t)*visibleDuration <= 1800*(pose.control?.rate||playbackRate))prepareArrival();
        while(legIndex+1<legs.length && legs[legIndex+1].start<=elapsed)legIndex++;
        const leg=legs[legIndex];
        const localMs=elapsed-leg.start;
        const motionMs=timedStops?localMs*leg.profile.durationMs/leg.moveMs:localMs;
        const point=at(localMs>=leg.moveMs?leg.to:leg.from+distanceAt(leg.profile,motionMs));

        const held=elapsed-leg.start-leg.moveMs;
        // Half of a 20 ms exposure, driven by actual camera travel. Never
        // integrate a jump across a pause, a stationary hold or a lift ride.
        const riding=cabin && point.segment>=cabin.board && point.segment<cabin.land;
        if(blurEnabled && !reducedMotion?.matches && !riding && held<0 && t<1 && frameInterval>0){
          const scale=10/frameInterval;
          const previous=camera.position;
          shutter.set((point.x-previous.x)*scale,(point.y-previous.y)*scale,(point.z-previous.z)*scale);
        }else shutter.set(0,0,0);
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
        flightPose.flightProgress=t;
        draw(point,true,t*track.duration);frames++;if(t<1)requestAnimationFrame(tick);else{stats.frames=frames;stats.flightMs=Math.round(now-animationStart);resolve();}
      }catch(error){reject(error);}};requestAnimationFrame(tick);});
      return ()=>{if(pose.flightId)meshGeneration++;el.style.display='none';if(onPose)onPose(null);};
    }catch(error){el.style.display='none';if(onPose)onPose(null);throw error;}
  }
  return{flyRoute,capturePose,measureRoute,warmStart};
}
