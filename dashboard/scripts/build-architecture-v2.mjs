// Build an independent, photo-baked cutaway. All measurements are in meters.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {MeshoptSimplifier} from 'meshoptimizer';
import {sections,empty,length,faceNormal,collect,fitPanels,components} from './survey-surfaces.mjs';
import {repairTravelMesh} from './repair-travel-mesh.mjs';
import {writeGlb} from './architecture-glb.mjs';
import {pack,bake} from './survey-atlas.mjs';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const out='public/campus-model/architecture-v2/';
fs.mkdirSync(out,{recursive:true});
await MeshoptSimplifier.ready;
const axes=[['y','z'],['z','x'],['x','y']];

// Denoise small surface ripples without moving sharp corners or free edges.
// Apply one shared displacement per welded point, even across photo seams.
function relax(v,faces){
  const edge=new Map(),touched=new Uint8Array(v.length);
  for(const tri of faces){
    const n=faceNormal(...tri.map(i=>v[i])),size=length(...n);
    if(size<1e-8)continue;
    for(let j=0;j<3;j++){
      const a=tri[j],b=tri[(j+1)%3],key=Math.min(a,b)*v.length+Math.max(a,b);
      const other=edge.get(key);
      if(!other){edge.set(key,n);continue;}
      edge.delete(key);
      if(n[0]*other[0]+n[1]*other[1]+n[2]*other[2]<.65*size*length(...other))touched[a]=touched[b]=1;
    }
  }
  for(const key of edge.keys())touched[Math.floor(key/v.length)]=touched[key%v.length]=1;
  edge.clear();
  const d=new Float32Array(4*v.length);
  for(const tri of faces)for(let j=0;j<3;j++){
    const i=tri[j],p=v[i],q=v[tri[(j+1)%3]];
    if(touched[i]||p.floor||p.panel)continue;
    const dx=q.x-p.x,dy=q.y-p.y,dz=q.z-p.z,w=1/Math.max(.025,length(dx,dy,dz));
    d[4*i]+=w*dx;d[4*i+1]+=w*dy;d[4*i+2]+=w*dz;d[4*i+3]+=w;
  }
  for(let i=0;i<v.length;i++){
    const w=d[4*i+3];if(!w)continue;
    const x=d[4*i],y=d[4*i+1],z=d[4*i+2];
    const t=Math.min(.45/w,.024/length(x,y,z));
    v[i].x+=t*x;v[i].y+=t*y;v[i].z+=t*z;
  }
}
function repair(v,faces){
  const xyz=new Int32Array(v.length*3),indices=new Uint32Array(faces.length*3);
  v.forEach(({x,y,z},i)=>xyz.set([Math.round(1000*x),Math.round(1000*y),Math.round(1000*z)],i*3));
  faces.forEach(([a,b,c],i)=>indices.set([3*a,3*b,3*c],3*i));
  return repairTravelMesh(xyz,[{indices}],(a,b,c)=>faces.push([a/3,b/3,c/3]));
}

// Adjacent triangles with the same oriented projection share a photo chart.
// A fold or change of direction starts a separate chart.
function charts(v,faces){
  const parent=Int32Array.from(faces,(_,i)=>i),edge=new Map();
  function root(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(const [i,t] of faces.entries()){
    const n=faceNormal(...t.map(k=>v[k])),m=n.map(Math.abs);
    const a=m.indexOf(Math.max(...m));
    if(m[a]<1e-8)continue;
    t.dir=a*2+Number(n[a]<0);
    for(let j=0;j<3;j++){
      const x=t[j],y=t[(j+1)%3];
      const key=Math.min(x,y)*v.length+Math.max(x,y);
      const prev=edge.get(key);
      if(prev===undefined)edge.set(key,i);
      else{
        if(faces[prev].dir===t.dir)parent[root(i)]=root(prev);
        edge.delete(key);
      }
    }
  }
  const groups=new Map();
  for(const [i,t] of faces.entries()){
    if(t.dir===undefined)continue;
    const k=root(i);
    if(!groups.has(k)){
      const [u,w]=axes[t.dir>>1];
      groups.set(k,{u,w,lo:Infinity,top:Infinity,hi:-Infinity,bottom:-Infinity,faces:[]});
    }
    const g=groups.get(k);g.faces.push(t);
    for(const id of t){
      const p=v[id],x=p[g.u],y=p[g.w];
      g.lo=Math.min(g.lo,x);g.hi=Math.max(g.hi,x);
      g.top=Math.min(g.top,y);g.bottom=Math.max(g.bottom,y);
    }
  }
  return [...groups.values()];
}

// Re-triangulate each chart independently. Border locks keep common edges
// coincident. Reject a result if any triangle folds over in the new UV space.
function remesh(v,groups,atlas){
  const surface=empty();
  let rebuilt=0;
  for(const g of groups){
    const ids=new Map(),xyz=[],src=[];
    for(const f of g.faces)for(const i of f){
      if(!ids.has(i)){
        ids.set(i,ids.size);
        const p=v[i];xyz.push(p.x,p.y,p.z);
      }
      src.push(ids.get(i));
    }
    let indices=src;
    if(g.faces.length>=5){
      const [next]=MeshoptSimplifier.simplify(Uint32Array.from(src),Float32Array.from(xyz),3,
        Math.max(3,Math.floor(g.faces.length*.22)*3),.016,['LockBorder','ErrorAbsolute','Regularize']);
      const k=g.faces[0].dir>>1,u=(k+1)%3,w=(k+2)%3,sign=g.faces[0].dir%2?-1:1;
      let valid=next.length>0&&next.length<src.length;
      for(let j=0;valid&&j<next.length;j+=3){
        const a=next[j]*3,b=next[j+1]*3,c=next[j+2]*3;
        valid=sign*((xyz[b+u]-xyz[a+u])*(xyz[c+w]-xyz[a+w])-(xyz[c+u]-xyz[a+u])*(xyz[b+w]-xyz[a+w]))>1e-9;
      }
      if(valid){indices=next;rebuilt++;}
    }
    const points=[...ids.keys()],index=new Int32Array(ids.size).fill(-1);
    for(const i of indices){
      if(index[i]===-1){
        const p=v[points[i]];
        index[i]=surface.p.length/3;
        surface.p.push(p.x,p.y,p.z);surface.n.push(0,0,0);surface.c.push(255,255,255);
        surface.uv.push((g.x+(p[g.u]-g.lo)*atlas.scale)/atlas.width,(g.y+(p[g.w]-g.top)*atlas.scale)/atlas.height);
      }
      surface.i.push(index[i]);
    }
  }
  const {p,i,n}=surface;
  for(let j=0;j<i.length;j+=3){
    const a=3*i[j],b=3*i[j+1],c=3*i[j+2];
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],s=p[c]-p[a],t=p[c+1]-p[a+1],u=p[c+2]-p[a+2];
    for(const k of [a,b,c]){n[k]+=y*u-z*t;n[k+1]+=z*s-x*u;n[k+2]+=x*t-y*s;}
  }
  for(let j=0;j<n.length;j+=3){
    const size=length(n[j],n[j+1],n[j+2]);
    if(!size)throw Error('Invalid normal');
    n[j]/=size;n[j+1]/=size;n[j+2]/=size;
  }
  return {surface,rebuilt};
}

async function floor(id,rect,elevation,center){
  const top=id==='M'?2.05:2.15;
  const {vertices:v,faces}=collect(rect,elevation,top,center,id==='L1'?-.49:-.24,true);
  const retained=components(v,faces,.55);
  const stats=fitPanels(v,retained,id==='L1');
  relax(v,retained);
  const repairs=repair(v,retained);
  const groups=charts(v,retained);
  const atlas=pack(groups);
  console.log(id,groups.length,'patches',atlas.scale,'px/m');
  const {jpeg,photos}=await bake(v,groups,atlas);
  const {surface,rebuilt}=remesh(v,groups,atlas);
  const batches=new Map([['Photo surface',surface]]);
  writeGlb(out,batches,id,jpeg,false,true);
  return {...stats,photos,repairs,rebuilt,atlas,input:retained.length,triangles:surface.i.length/3};
}

const catalog={},markers=[];
const single=process.argv[2];
const cache='campus.local/v2-stats/';
fs.mkdirSync(cache,{recursive:true});
for(const [building,title,rect,primary,levels] of sections){
  const [l,t,r,b]=rect;
  const center=building==='Student-Union'?[0,0]:[(l+r)/2,(t+b)/2];
  for(const [id,y,label] of levels){
    if(single&&single!=='--resume'&&single!==id)continue;
    const name=label||'Floor '+id.slice(1);
    const file=cache+id+'.json';
    let stats;
    if(single==='--resume'&&fs.existsSync(file)&&fs.existsSync(out+id+'.glb'))stats=JSON.parse(fs.readFileSync(file));
    else{
      stats=await floor(id,rect,y,center);
      console.log(id,stats.photos,'images',stats.repairs.holes,'holes',stats.rebuilt,'remeshed patches');
      fs.writeFileSync(file,JSON.stringify(stats));
    }
    catalog[id]={building,title,name,elevation:y,markers:[],stats,evidence:'Photo mesh'};
    if(id===primary){
      markers.push({name:title,icon:building==='Student-Union'?'union':'building',pos:center,height:y+3,target:id});
    }
  }
}
if(!single||single==='--resume'){
  catalog.site={name:'Scanned areas',markers};
  fs.writeFileSync(out+'catalog.json',JSON.stringify(catalog,null,2));
}

