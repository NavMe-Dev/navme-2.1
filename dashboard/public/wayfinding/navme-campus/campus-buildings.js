import * as T from './vendor/three.module.min.js';

// Fit the V1 east/south axes to the map's existing geographic transform.
// The third coordinate of the local tour is height, whereas V1 uses Y up.
export function modelMatrix(anchors, project, ground) {
  const flat = anchors.flatMap(([x,z])=>[x,z,1]);
  const source = new T.Matrix3().set(...flat);
  if(Math.abs(source.determinant())<1)throw Error('Collinear campus anchors');
  const points = anchors.map(([, ,lon,lat])=>project(lon,lat));
  const inverse = source.invert();
  const axis = key=>new T.Vector3(...points.map(p=>p[key])).applyMatrix3(inverse);
  const x=axis('x'), y=axis('y');
  const height=Math.sqrt(Math.abs(x.x*y.y-x.y*y.x));
  if(!Number.isFinite(height)||height<.1||height>10)throw Error('Invalid campus map scale');
  return new T.Matrix4().set(
    x.x,0,x.y,x.z,
    y.x,0,y.y,y.z,
    0,height,0,ground,
    0,0,0,1
  );
}

export function buildingLayer({vertices,indices,anchors,parts},data,project,ground,footprints,sections={}) {
  if(data.byteLength!==4*indices+9*vertices)throw Error('Incomplete campus buildings');
  const matrix=modelMatrix(anchors,project,ground);
  const pos=new T.BufferAttribute(new Float32Array(new Int16Array(data,4*indices,3*vertices)),3);
  pos.applyMatrix4(matrix.multiply(new T.Matrix4().makeScale(.02,.02,.02)));
  const colors=new T.BufferAttribute(new Uint8Array(data,4*indices+6*vertices),3,true);
  const faces=new T.BufferAttribute(new Uint32Array(data,0,indices),1);
  const group=new T.Group(),layers=[];
  const cuts=new Map(),shells=[];
  for(const [index,{name,first,count}] of parts.entries()){
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',pos);
    geo.setAttribute('color',colors);
    geo.setIndex(faces);
    geo.setDrawRange(first,count);
    const box=new T.Box3(),p=new T.Vector3();
    for(let j=first;j<first+count;j++)box.expandByPoint(p.fromBufferAttribute(pos,faces.getX(j)));
    geo.boundingBox=box;geo.boundingSphere=box.getBoundingSphere(new T.Sphere());
    const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true}));
    // Mix in light after vertex coloring so even the dark brick walls brighten.
    mesh.userData.hoverTint={value:0};
    mesh.material.onBeforeCompile=shader=>{
      shader.uniforms.hoverTint=mesh.userData.hoverTint;
      shader.fragmentShader='uniform float hoverTint;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.56,.84,1.),hoverTint);');
    };
    mesh.name=name;group.add(mesh);layers.push(mesh);
    const footprint=footprints[index];
    if(footprint.name!==name)throw Error('Inconsistent campus footprint order');
    const ring=footprint.ring.slice(0,-1).map(ll=>{
      const {x,y}=project(...ll);
      return new T.Vector2(x,y);
    });
    const shell=new T.Group();
    shell.visible=false;
    group.add(shell);
    const shape=new T.Shape(ring);
    const shadow=new T.Mesh(new T.ShapeGeometry(shape),
      new T.MeshBasicMaterial({color:0x111724,transparent:true,opacity:.33,depthWrite:false}));
    shadow.position.set(4,-5,ground+.01);
    mesh.add(shadow);
    const plate=new T.Mesh(new T.ExtrudeGeometry(shape,{depth:.35,bevelEnabled:false}),
      [new T.MeshBasicMaterial({color:0xe5eff2}),new T.MeshBasicMaterial({color:0x698790})]);
    plate.position.z=ground+.05;
    shell.add(plate);
    const perimeter=[];
    ring.forEach((p,i)=>{
      const q=ring[(i+1)%ring.length];
      perimeter.push(p.x,p.y,q.x-p.x,q.y-p.y);
    });
    shell.add(walls(perimeter,1.65,.42,0x426371,0x94b1bb));
    shells.push({mesh,shell,ring});
  }
  function walls(runs,h,thickness,side,top){
    const geometry=new T.BoxGeometry(1,1,1);
    const rgb=new T.BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3);
    for(let i=0;i<rgb.count;i++){
      const color=new T.Color(geometry.attributes.normal.getZ(i)>0?top:side);
      rgb.setXYZ(i,color.r,color.g,color.b);
    }
    geometry.setAttribute('color',rgb);
    const mesh=new T.InstancedMesh(geometry,new T.MeshBasicMaterial({vertexColors:true}),runs.length/4);
    const transform=new T.Object3D();
    for(let i=0;i<runs.length;i+=4){
      const x=runs[i],y=runs[i+1],dx=runs[i+2],dy=runs[i+3];
      transform.position.set(x+dx/2,y+dy/2,ground+.4+h/2);
      transform.scale.set(Math.hypot(dx,dy)+thickness,thickness,h);
      transform.rotation.z=Math.atan2(dy,dx);
      transform.updateMatrix();mesh.setMatrixAt(i/4,transform.matrix);
    }
    return mesh;
  }
  function inside({x,y},ring){
    let hit=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i],b=ring[j];
      if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)hit=!hit;
    }
    return hit;
  }
  function focus(points,selected){
    const choices=[];
    for(const cut of cuts.values())cut.visible=false;
    const active=new Map();
    for(const {mesh,ring} of shells){
      const hits=points.filter(p=>inside(p,ring));
      if(hits.length)active.set(mesh.name,[...(active.get(mesh.name)||[]),...hits]);
    }
    for(const {mesh,shell} of shells){
      shell.visible=active.has(mesh.name);
      mesh.visible=!shell.visible;
    }
    for(const [name,hits] of active){
      const levels=sections[name];
      if(!levels?.length)continue;
      const floors=new Set();
      for(const p of hits){
        const level=levels.reduce((a,b)=>Math.abs(a.z-p.z)<Math.abs(b.z-p.z)?a:b);
        if(Math.abs(level.z-p.z)<1.85)floors.add(level);
      }
      if(!floors.size)continue;
      const options=[...floors];
      const floor=options.find(f=>f.id===selected)||options[0];
      if(options.length>1)choices.push({name,floor,options,hits});
      if(!cuts.has(floor.id)){
        const runs=[],parts=shells.filter(s=>s.mesh.name===name);
        for(let i=0;i<floor.runs.length;i+=4){
          const [x,y,dx,dy]=floor.runs.slice(i,i+4);
          if(parts.some(s=>inside({x:x+dx/2,y:y+dy/2},s.ring)))runs.push(x,y,dx,dy);
        }
        const cut=walls(runs,1.35,.24,0x6e8996,0xa4bac5);
        cuts.set(floor.id,cut);group.add(cut);
      }
      cuts.get(floor.id).visible=true;
    }
    return choices;
  }
  function highlight(name,light=true){
    for(const mesh of layers){
      mesh.userData.hoverTint.value=light && name===mesh.name ? .62 : 0;
      mesh.material.color.setHex(!light && name===mesh.name?0x075571:0xffffff);
    }
  }
  return {group,focus,highlight,layers};
}

export async function loadBuildings(project,ground,footprints){
  const [meta,res,sections]=await Promise.all([
    fetch(new URL('./campus-buildings.json',import.meta.url)),
    fetch(new URL('./campus-buildings.bin',import.meta.url)),
    fetch(new URL('./campus-sections.json',import.meta.url)).then(r=>r.json()).catch(()=>({}))
  ]);
  if(!meta.ok||!res.ok)throw Error('Campus buildings unavailable');
  const data=await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return buildingLayer(await meta.json(),data,project,ground,footprints,sections);
}
