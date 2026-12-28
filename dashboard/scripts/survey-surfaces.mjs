import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {output} from './campus-paks.mjs';
const cache=output+'surface/';

let sources;

// Axis-aligned crops and height peaks measured on the scans. They restrict
// what can appear, but generate no walls, room boundaries or floor area.
const sections=[
  ['Student-Union','Popp Martin Student Union',[-55,-42,52,39],'L1',[
    ['LL',-4.54,'Lower level'],['L1',.37,'First floor'],['M',3.60,'Mezzanine'],['L2',7.06,'Second floor'],['L3',12.55,'Third floor']]],
  ['UREC','University Recreation',[-197,14,-65,59],'U4',[
    ['U1',-14.81],['U2',-9.72],['U3',-4.68],['U4',.38],['U5',5.50]]],
  ['Mebane','Mebane Hall',[-61,83,-12,151],'E1',[
    ['E0',-7.08,'Lower level'],['E1',-1.81],['E2',2.86],['E3',7.12],['E4',11.42]]],
  ['CHHS','CHHS Center',[10,75,67,194],'H1',[
    ['H0',-6,'Lower level'],['H1',-1.82],['H2',2.96],['H3',7.18]]],
  ['Woodward','Woodward Hall',[-199,106,-91,202],'W1',[
    ['W0',-7.27,'Lower level'],['W1',-2.67],['W2',2.03],['W3',6.7]]],
  ['Friday','Friday Building',[309,219,364,285],'F1',[['F1',16.88,'Entrance area']]],
  ['Lynch','Lynch Hall',[-51,-236,49,-164],'N1',[['N1',-8.12,'Entrance area']]]
];

const vectors=[[1,0],[0,1],[Math.SQRT1_2,Math.SQRT1_2],[Math.SQRT1_2,-Math.SQRT1_2]];
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const empty=()=>({p:[],n:[],c:[],i:[],uv:[]});
const length=Math.hypot;
const faceNormal=(a,b,c)=>{
  const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,u=c.x-a.x,v=c.y-a.y,w=c.z-a.z;
  return [y*w-z*v,z*u-x*w,x*v-y*u];
};
function clip(poly,key,limit,sign){
  const kept=[];
  let p=poly.at(-1);
  for(const q of poly){
    const a=sign*(p[key]-limit),b=sign*(q[key]-limit);
    if((a>=0)!==(b>=0)){
      const t=a/(a-b);
      const at=k=>p[k]+(q[k]-p[k])*t;
      kept.push({x:at('x'),y:at('y'),z:at('z'),r:at('r'),g:at('g'),b:at('b'),u:at('u'),v:at('v')});
    }
    if(b>=0)kept.push(q);
    p=q;
  }
  return kept;
}
function collect(rect,floor,ceiling,center,lower,photos=false){
  sources??=JSON.parse(fs.readFileSync(cache+'manifest.json'));
  if(sources.length!==3)throw Error('Expected three registered MatterPaks');
  const [l,t,r,b]=rect;
  const vertices=[],index=new Map(),faces=[];
  const edges=new Map();
  const cut=[['x',l-center[0],1],['x',r-center[0],-1],['z',t-center[1],1],['z',b-center[1],-1],
    ['y',lower,1],['y',ceiling,-1]];
  function add(p){
    const key=[p.x,p.y,p.z].map(n=>Math.round(n*10000)).join(',');
    if(index.has(key))return index.get(key);
    const id=vertices.length;
    vertices.push({...p,id,normal:[0,0,0],wall:new Map(),floor:false});
    index.set(key,id);
    return id;
  }
  for(const source of sources)for(const tile of source.tiles){
    if(!tile.count||tile.min[0]>1000*(r+188)||tile.max[0]<1000*(l+188)||
      tile.min[1]>1000*(13-t)||tile.max[1]<1000*(13-b)||
      tile.min[2]>1000*(floor+ceiling)||tile.max[2]<1000*(floor+lower))continue;
    const bytes=gunzipSync(fs.readFileSync(cache+tile.id+'.gz'));
    if(bytes.length!==42*tile.count)throw Error('Incomplete tile '+tile.id);
    const [ox,oy,oz]=tile.center;
    function corner(j){
      return {x:(ox+bytes.readInt16LE(j))*.001-188-center[0],
        y:(oz+bytes.readInt16LE(j+4))*.001-floor,
        z:13-(oy+bytes.readInt16LE(j+2))*.001-center[1],
        r:bytes[j+6],g:bytes[j+7],b:bytes[j+8],u:bytes.readUInt16LE(j+9)/65535,v:1-bytes.readUInt16LE(j+11)/65535};
    }
    for(let i=0;i<bytes.length;i+=42){
      // The surface builder tags all post-capture repair faces with 65535.
      if(bytes.readUInt16LE(i+39)===65535)continue;
      let poly=[corner(i),corner(i+13),corner(i+26)];
      for(const [key,limit,sign] of cut){
        if(poly.some(p=>sign*(p[key]-limit)<0))poly=clip(poly,key,limit,sign);
        if(poly.length<3)break;
      }
      if(poly.length<3)continue;
      const ids=poly.map(add);
      for(let j=2;j<ids.length;j++){
        const tri=[ids[0],ids[j-1],ids[j]];
        if(new Set(tri).size!==3)continue;
        if(photos){
          tri.photo=source.side+'-'+bytes.readUInt16LE(i+39);
          const a=poly[0],b=poly[j-1],c=poly[j];
          tri.tex=[a.u,a.v,b.u,b.v,c.u,c.v];
        }
        faces.push(tri);
      }
    }
  }
  return {vertices,faces,edges};
}

// Vote for local vertical planes. Require evidence at several elevations,
// including a continuous run along the wall. Never join two gaps in coverage.
function fitPanels(vertices,faces,rotunda){
  const planes=new Map();
  for(const face of faces){
    const points=face.map(i=>vertices[i]);
    const normal=faceNormal(...points);
    const size=length(...normal);
    if(size<1e-7)continue;
    if(normal[1]>.91*size && points.every(p=>Math.abs(p.y)<.125)){
      for(const p of points){p.floor=true;p.level=0;}
      continue;
    }
    // The sunken rotunda is a second measured height peak. Preserve the
    // steps and ramps between the two plates rather than leveling across them.
    if(rotunda&&normal[1]>.975*size&&points.every(p=>Math.abs(p.y+.29)<.065&&length(p.x+2,p.z)<11)){
      for(const p of points){p.floor=true;p.level=-.29;}
      continue;
    }
    if(Math.abs(normal[1])>.2*size)continue;
    const axis=vectors.findIndex(([u,v])=>Math.abs(normal[0]*u+normal[2]*v)>.984*size);
    if(axis<0)continue;
    const [u,v]=vectors[axis];
    const offset=points.reduce((n,p)=>n+u*p.x+v*p.z,0)/3;
    const key=axis+':'+Math.round(offset/.055);
    if(!planes.has(key))planes.set(key,{u,v,columns:new Map()});
    const plane=planes.get(key);
    for(const p of points){
      const cell=Math.floor((p.z*u-p.x*v)*2);
      if(!plane.columns.has(cell))plane.columns.set(cell,{area:0,sum:0,low:Infinity,high:-Infinity});
      const c=plane.columns.get(cell);
      c.area+=size/6;c.sum+=offset*size/6;
      c.low=Math.min(c.low,p.y);c.high=Math.max(c.high,p.y);
      p.wall.set(c,(p.wall.get(c)||0)+size);
    }
  }
  for(const plane of planes.values()){
    const {u,v,columns}=plane;
    for(const [i,c] of columns){
      const near=[columns.get(i-1),c,columns.get(i+1)].filter(Boolean);
      const support=near.reduce((n,p)=>n+p.area,0);
      if(support<.35 || Math.max(...near.map(p=>p.high))-Math.min(...near.map(p=>p.low))<.85)continue;
      c.normal=[u,v];c.depth=near.reduce((n,p)=>n+p.sum,0)/support;
    }
  }
  let flat=0,aligned=0;
  for(const p of vertices){
    if(p.floor){p.y=p.level;flat++;}
    let weight=0;
    for(const [c,score] of p.wall){
      if(!c.normal||score<=weight)continue;
      weight=score;p.panel=c;
    }
    if(p.panel){
      const [u,v]=p.panel.normal;
      const delta=clamp(p.panel.depth-u*p.x-v*p.z,-.025,.025);
      p.x+=delta*u;p.z+=delta*v;aligned++;
    }
    p.wall=null;
  }
  return {flat,aligned};
}

// Cull isolated scanner specks, retaining every supported component independently.
function components(vertices,faces,threshold=.09){
  const parent=Int32Array.from(vertices,p=>p.id);
  function root(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(const [a,b,c] of faces){
    const r=root(a);
    parent[root(b)]=r;parent[root(c)]=r;
  }
  const area=new Float64Array(parent.length);
  for(const [a,b,c] of faces)area[root(a)]+=length(...faceNormal(vertices[a],vertices[b],vertices[c]))*.5;
  return faces.filter(([a])=>area[root(a)]>threshold);
}

export {sections,vectors,clamp,empty,length,faceNormal,clip,collect,fitPanels,components};
