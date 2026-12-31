import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {floorFinish,wallFinish} from './plan-finishes.js?v=cutaway1';

// The wall color follows the direction of each partition in the floor's
// local coordinates. This works in both viewers without a shadow-map pass.
export function createPlanMaterials(){
  const wall=new T.MeshBasicMaterial({vertexColors:true});
  wall.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',`
      #include <color_vertex>
      vec3 side=normalize(mat3(instanceMatrix)*normal);
      float sun=dot(side,normalize(vec3(-.6,1.,-.8)));
      if(abs(side.y)<.5)vColor.rgb*=.59+.34*sun;
    `);
  };
  const floor=new T.MeshBasicMaterial(),edge=new T.MeshBasicMaterial();
  let theme;
  function setDark(dark){
    if(theme===dark)return false;
    theme=dark;
    floor.color.set(dark?0x646e76:0xaeb2b3);
    wall.color.set(dark?0xb5bfc5:0xf2f0ea);
    edge.color.set(dark?0x39444b:0x747d82);
    return true;
  }
  setDark(false);
  return {wall,slab:[floor,edge],setDark};
}

// Shared by the viewer's Textures mode and the Wayfinding cutaway.
export function texturedPlanMaterials({id,finish},extent,shading){
  return {wall:wallFinish(id,finish),slab:floorFinish(id,finish,extent,shading)};
}

// The pool is a hole in the deck. Place the modeled water slightly below
// the deck and underneath the measured floor photo and lane dividers.
export function buildPoolWater(pool,lanes=[]){
  const shape=new T.Shape(pool.map(([x,z])=>new T.Vector2(x,-z)));
  const geometry=new T.ShapeGeometry(shape).rotateX(-Math.PI/2);
  geometry.computeBoundingBox();
  const {min,max}=geometry.boundingBox;
  const spanX=max.x-min.x,spanZ=max.z-min.z;
  const {position,uv}=geometry.attributes;
  for(let i=0;i<position.count;i++){
    uv.setXY(i,(position.getX(i)-min.x)/spanX,(position.getZ(i)-min.z)/spanZ);
  }

  // Bake soft ripples once. The base is the median aqua sampled in the
  // U1 basin (#66a7a8), with cooler shadows and lighter reflections.
  const width=512,height=Math.round(width*spanZ/spanX);
  const pixels=new Uint8Array(width*height*4);
  for(let row=0;row<height;row++)for(let col=0;col<width;col++){
    const x=(col+.5)/width*spanX,z=(row+.5)/height*spanZ;
    const a=Math.sin(1.6*x+2.3*z)+Math.sin(.9*x-2.1*z);
    const b=Math.sin(6*x+11*z+2*a)+Math.sin(8*x-7*z+2*Math.cos(3*z));
    const glint=Math.max(0,1-3*Math.abs(b+Math.sin(11*x+a)));
    const tone=4*a+3*b+19*glint;
    const i=4*(row*width+col);
    pixels[i]=85+tone;pixels[i+1]=174+tone;pixels[i+2]=188+tone;pixels[i+3]=255;
  }
  // Draw the submerged T markings in the plan's registered coordinates.
  // The photographed dividers remain above these lines.
  for(const [[x,z],[endX,endZ]] of lanes){
    const dx=endX-x,dz=endZ-z,length=Math.hypot(dx,dz);
    const low=Math.max(0,Math.floor((Math.min(z,endZ)-min.z-.65)*height/spanZ));
    const high=Math.min(height,Math.ceil((Math.max(z,endZ)-min.z+.65)*height/spanZ));
    for(let row=low;row<high;row++)for(let col=0;col<width;col++){
      const u=min.x+(col+.5)/width*spanX-x,v=min.z+(row+.5)/height*spanZ-z;
      const along=(u*dx+v*dz)/length,across=Math.abs(u*dz-v*dx)/length;
      const halfWidth=Math.min(along,length-along)<.28 ? .55 : .15;
      if(along<0||along>length||across>halfWidth)continue;
      const i=4*(row*width+col);
      pixels[i]*=.48;pixels[i+1]*=.65;pixels[i+2]*=.78;
    }
  }
  const map=new T.DataTexture(pixels,width,height);
  map.colorSpace=T.SRGBColorSpace;map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  const water=new T.Mesh(geometry,new T.MeshBasicMaterial({map}));
  water.name='Pool water';water.position.y=-.12;
  return water;
}

function floorShading({walls:runs},extent,origin,compact,renderer){
  // Bake the contact shadows once in the same meter grid as the scan.
  const surface=document.createElement('canvas');
  const px=(compact?768:1536)/Math.max(...extent);
  surface.width=Math.ceil(extent[0]*px);surface.height=Math.ceil(extent[1]*px);
  const ctx=surface.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,surface.width,surface.height);
  ctx.scale(surface.width/extent[0],surface.height/extent[1]);
  ctx.translate(-origin[0],-origin[2]);
  // Project the wall silhouettes onto the slab. Fill the whole path once
  // so neighboring partitions don't create dark seams at their joints.
  ctx.beginPath();
  for(let i=0;i<runs.length;i+=4){
    const x=runs[i],z=runs[i+1],u=runs[i+2],v=runs[i+3];
    const reverse=(u-x)*.8<(v-z)*.6;
    const a=reverse?u:x,b=reverse?v:z,c=reverse?x:u,d=reverse?z:v;
    ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.lineTo(c+.6,d+.8);ctx.lineTo(a+.6,b+.8);ctx.closePath();
  }
  ctx.fillStyle='rgba(34,44,54,.24)';ctx.fill();
  ctx.beginPath();
  for(let i=0;i<runs.length;i+=4){
    ctx.moveTo(runs[i],runs[i+1]);ctx.lineTo(runs[i+2],runs[i+3]);
  }
  ctx.lineCap='round';
  for(const [width,alpha] of [[1.45,.09],[.78,.16],[.37,.25]]){
    ctx.strokeStyle='rgba(18,43,69,'+alpha+')';ctx.lineWidth=width;ctx.stroke();
  }
  const shading=new T.CanvasTexture(surface);
  shading.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  return shading;
}

export function addTexturedFloor(plates,data,group,extent,origin,compact,renderer){
  const shading=floorShading(data,extent,origin,compact,renderer);
  const materials=texturedPlanMaterials(data,extent,shading);
  group.add(buildPlanWalls(data,materials));
  buildSlabs(plates,group,extent,origin,materials);
}

export function addFloorSlabs(plates,data,reconstructed,extent,origin,compact,renderer,materials){
  materials.slab[0].aoMap=floorShading(data,extent,origin,compact,renderer);
  buildSlabs(plates,reconstructed,extent,origin,materials);
}

function buildSlabs(plates,reconstructed,extent,origin,materials){
  for(const {outline,opening,pool,poolLanes} of plates){
    const shape=new T.Shape(outline.map(([x,z])=>new T.Vector2(x,-z)));
    if(opening)shape.holes.push(new T.Path().absarc(opening[0],-opening[1],opening[2],0,Math.PI*2,true));
    if(pool){
      shape.holes.push(new T.Path(pool.map(([x,z])=>new T.Vector2(x,-z))));
      reconstructed.add(buildPoolWater(pool,poolLanes));
    }
    const slab=new T.ExtrudeGeometry(shape,{depth:.34,bevelEnabled:false,curveSegments:40}).rotateX(-Math.PI/2);
    const pos=slab.attributes.position,uv=slab.attributes.uv;
    for(let i=0;i<pos.count;i++)uv.setXY(i,(pos.getX(i)-origin[0])/extent[0],1-(pos.getZ(i)-origin[2])/extent[1]);
    // The measured floor photo is just above this solid slab.
    const mesh=new T.Mesh(slab,materials.slab);
    mesh.position.y=-.40;mesh.renderOrder=-1.5;
    reconstructed.add(mesh);
  }
  reconstructed.userData.slabs=true;
}

export function buildPlanWalls({walls:runs},materials){
  // A single instanced draw call with lighter caps and shaded side faces.
  const geometry=new T.BoxGeometry(),normal=geometry.attributes.normal;
  const colors=new T.BufferAttribute(new Float32Array(normal.count*3),3);
  for(let i=0;i<normal.count;i++){
    const face=normal.getY(i)>0?1:Math.abs(normal.getZ(i))>.5?.98:.7;
    const shade=geometry.attributes.position.getY(i)<0?face*.58:face;
    colors.setXYZ(i,shade,shade,shade);
  }
  geometry.setAttribute('color',colors);
  const mesh=new T.InstancedMesh(geometry,materials.wall,runs.length/4);
  const transform=new T.Object3D();
  for(let i=0;i<runs.length;i+=4){
    const x=runs[i],z=runs[i+1],dx=runs[i+2]-x,dz=runs[i+3]-z;
    transform.position.set(x+dx/2,1.05,z+dz/2);
    transform.rotation.y=-Math.atan2(dz,dx);
    transform.scale.set(Math.hypot(dx,dz)+.035,2.22,.18);
    transform.updateMatrix();mesh.setMatrixAt(i/4,transform.matrix);
  }
  return mesh;
}
