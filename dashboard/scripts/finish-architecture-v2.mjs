// Give each cut surface a solid section without roofing over missing rooms.
import {ShapeUtils,Vector2} from 'three';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {sections,empty,faceNormal,length} from './survey-surfaces.mjs';
import {writeGlb,assembleBuilding} from './architecture-glb.mjs';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const dir='public/campus-model/architecture-v2/';

function read(id){
  const data=fs.readFileSync(dir+id+'.glb'),size=data.readUInt32LE(12);
  const doc=JSON.parse(data.toString('utf8',20,20+size));
  if(doc.meshes.some(m=>m.name==='Section'))return;
  const bytes=i=>{
    const v=doc.bufferViews[i],start=28+size+v.byteOffset;
    return data.subarray(start,start+v.byteLength);
  };
  const field=(i,type=Float32Array)=>{
    const b=bytes(doc.accessors[i].bufferView);
    return new type(b.buffer,b.byteOffset,b.length/type.BYTES_PER_ELEMENT);
  };
  const q=doc.meshes[0].primitives[0],a=q.attributes;
  return {p:field(a.POSITION),n:field(a.NORMAL),uv:field(a.TEXCOORD_0),i:field(q.indices,Uint32Array),jpeg:bytes(doc.images[0].bufferView)};
}

function boundary(src){
  // Resolve the duplicated positions at chart seams for topology only.
  const unique=new Map(),points=[],ids=new Uint32Array(src.p.length/3);
  for(let k=0;k<ids.length;k++){
    const x=src.p[k*3],y=src.p[k*3+1],z=src.p[k*3+2],key=x+','+y+','+z;
    if(!unique.has(key)){
      unique.set(key,points.length);
      points.push({x,y,z});
    }
    ids[k]=unique.get(key);
  }
  unique.clear();
  const count=points.length,parents=Int32Array.from(points,(_,i)=>i);
  function root(i){
    while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i];}
    return i;
  }
  const index=src.i;
  for(let i=0;i<index.length;i+=3){
    const a=root(ids[index[i]]);
    parents[root(ids[index[i+1]])]=a;parents[root(ids[index[i+2]])]=a;
  }
  const area=new Float64Array(count),support=new Float64Array(count);
  for(let i=0;i<index.length;i+=3){
    const a=ids[index[i]],b=ids[index[i+1]],c=ids[index[i+2]],r=root(a);
    const n=faceNormal(points[a],points[b],points[c]),m=length(...n);
    area[r]+=m/2;
    if(n[1]>.92*m&&Math.abs(points[a].y)<.18)support[r]+=m/2;
  }
  const edges=new Map(),surface=empty(),assigned=new Int32Array(ids.length).fill(-1);
  let dropped=0;
  for(let i=0;i<index.length;i+=3){
    const r=root(ids[index[i]]);
    if(area[r]<2||(area[r]<9&&support[r]<.32)){dropped++;continue;}
    for(let j=0;j<3;j++){
      const k=index[i+j],a=ids[k],b=ids[index[i+(j+1)%3]];
      const key=Math.min(a,b)*count+Math.max(a,b);
      if(!edges.delete(key))edges.set(key,[a,b]);
      if(assigned[k]<0){
        assigned[k]=surface.p.length/3;
        for(let l=0;l<3;l++){
          surface.p.push(src.p[3*k+l]);surface.n.push(src.n[3*k+l]);surface.c.push(255);
        }
        surface.uv.push(src.uv[2*k],src.uv[2*k+1]);
      }
      surface.i.push(assigned[k]);
    }
  }
  return {points,edges,surface,dropped};
}

function section(points,edges,height){
  const cut=empty(),next=new Map(),top=[],offset=new Map();
  const cap=[203,185,148],lip=[87,78,61],base=[19,32,40];
  function face(a,b,c,color){
    const n=faceNormal(a,b,c),m=length(...n);
    if(m<1e-8)return;
    const k=cut.p.length/3;
    for(const p of [a,b,c]){
      cut.p.push(p.x,p.y,p.z);cut.n.push(n[0]/m,n[1]/m,n[2]/m);cut.c.push(...color);
    }
    if(n[1]<-.5*m){
      for(let i=k*3;i<k*3+9;i++)cut.n[i]*=-1;
      cut.i.push(k,k+2,k+1);
    }else cut.i.push(k,k+1,k+2);
  }
  function strip(a,b,c,d,color){
    face(a,b,c,color);face(a,c,d,color);
  }
  for(const [i,j] of edges.values()){
    const a=points[i],b=points[j];
    if(a.y>height-.0001&&b.y>height-.0001){
      const dx=b.x-a.x,dz=b.z-a.z,m=length(dx,dz);
      if(m<.0001)continue;
      top.push([i,j]);next.set(i,next.has(i)?-1:j);
      // The measured face is on the outside of a wall.
      for(const k of [i,j]){
        const o=offset.get(k)||{x:0,z:0};
        o.x-=dz/m;o.z+=dx/m;offset.set(k,o);
      }
    }else if(Math.abs(a.y)<.001&&Math.abs(b.y)<.001){
      strip(a,b,{...b,y:-.22},{...a,y:-.22},base);
    }
  }
  let caps=0;
  const sealed=new Set();
  // Only close small, complete section contours (such as rotunda columns).
  for(const i of next.keys()){
    if(sealed.has(i))continue;
    const path=[],seen=new Set();
    let v=i;
    while(v>=0&&next.has(v)&&!seen.has(v)&&path.length<320){
      seen.add(v);path.push(v);v=next.get(v);
    }
    if(v!==i||path.length<3)continue;
    const polygon=path.map(k=>new Vector2(points[k].x,points[k].z));
    const xs=polygon.map(p=>p.x),zs=polygon.map(p=>p.y);
    if(Math.max(...xs)-Math.min(...xs)>2.4||Math.max(...zs)-Math.min(...zs)>2.4)continue;
    const triangles=ShapeUtils.triangulateShape(polygon,[]);
    if(!triangles.length)continue;
    for(const [a,b,c] of triangles)face(points[path[a]],points[path[b]],points[path[c]],cap);
    caps++;
    for(const k of path)sealed.add(k);
  }
  function shift(i){
    const p=points[i],o=offset.get(i),s=.105/Math.max(.6,length(o.x,o.z));
    return {x:p.x+o.x*s,y:height,z:p.z+o.z*s};
  }
  for(const [i,j] of top){
    if(sealed.has(i))continue;
    const a=points[i],b=points[j],c=shift(j),d=shift(i);
    strip(a,b,c,d,cap);
    strip(c,d,{...d,y:height-.08},{...c,y:height-.08},lip);
  }
  return {cut,caps};
}

function finish(id){
  const src=read(id);
  if(!src)return;
  const {points,edges,surface,dropped}=boundary(src);
  const {cut,caps}=section(points,edges,id==='M'?2.05:2.15);
  const batches=new Map([['Photo surface',surface]]);
  if(cut.i.length)batches.set('Section',cut);
  if(!surface.i.length)throw Error('No photo surface '+id);
  const statsPath='campus.local/v2-stats/'+id+'.json';
  const stats=JSON.parse(fs.readFileSync(statsPath));
  Object.assign(stats,{dropped,caps,triangles:surface.i.length/3,sectionTriangles:cut.i.length/3});
  writeGlb(dir,batches,id,src.jpeg,false,true);
  fs.writeFileSync(statsPath,JSON.stringify(stats));
  console.log(id,dropped,'isolated triangles removed',caps,'closed sections');
}
const single=process.argv[2];
if(single)finish(single);
else{
  const catalog=JSON.parse(fs.readFileSync(dir+'catalog.json'));
  const site=[];
  for(const [building,title,rect,primary,levels] of sections){
    const stack=[];
    for(const [id,y] of levels){
      finish(id);
      const name=catalog[id].name;
      catalog[id].stats=JSON.parse(fs.readFileSync('campus.local/v2-stats/'+id+'.json'));
      stack.push({id,y,name});
      if(id===primary){
        const [x,z]=catalog.site.markers.find(m=>m.target===id).pos;
        site.push({id,name:title,y,x,z});
      }
    }
    if(stack.length>1)assembleBuilding(dir,building,stack);
  }
  assembleBuilding(dir,'site',site);
  fs.writeFileSync(dir+'catalog.json',JSON.stringify(catalog,null,2));
}

