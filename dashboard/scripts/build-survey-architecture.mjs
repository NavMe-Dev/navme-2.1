// Build a measured cutaway. Only the original, registered MatterPak faces
// in the high detail tile cache are eligible. No diagrams or gap-fill surfaces.
import fs from 'node:fs';
import {sections,vectors,clamp,empty,length,faceNormal,collect,fitPanels,components} from './survey-surfaces.mjs';
import {fileURLToPath} from 'node:url';
import {writeGlb,assembleBuilding} from './architecture-glb.mjs';

process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const out='public/campus-model/survey/';
fs.mkdirSync(out,{recursive:true});
function rebuild(rect,elevation,height,center,rotunda){
  const {vertices,faces,edges}=collect(rect,elevation,height,center,rotunda?-.49:-.24);
  const retained=components(vertices,faces);
  const stats=fitPanels(vertices,retained,rotunda);
  const solid=empty(),cut=empty(),surfaceIds=new Map();
  // Keep independent vertices across creases. Sharing normals at a floor/wall
  // junction makes the vertical panels look like extensions of the slab.
  const corners=[];
  let area=0;
  const elevationMap=new Map();
  const cell=(x,z)=>Math.round(x*5)*10000+Math.round(z*5);
  for(const p of vertices){
    const key=cell(p.x,p.z);
    elevationMap.set(key,Math.max(elevationMap.get(key)||0,p.y));
  }
  function edge(a,b){
    const key=Math.min(a,b)*vertices.length+Math.max(a,b);
    if(edges.has(key))edges.delete(key);
    else edges.set(key,[a,b]);
  }
  for(const [a,b,c] of retained){
    const normal=faceNormal(vertices[a],vertices[b],vertices[c]);
    const size=length(...normal);
    if(size<1e-7)continue;
    edge(a,b);edge(b,c);edge(c,a);
    const slab=vertices[a].floor&&vertices[b].floor&&vertices[c].floor&&normal[1]>.99*size;
    if(slab)area+=normal[1]/2;
    const upright=Math.abs(normal[1])<.24*size;
    const axis=upright?vectors.findIndex(([u,v])=>Math.abs(normal[0]*u+normal[2]*v)>.977*size):-1;
    const direction=axis<0?0:Math.sign(normal[0]*vectors[axis][0]+normal[2]*vectors[axis][1]);
    const side=slab?1:axis<0?0:2+axis*2+(direction<0?1:0);
    for(const id of [a,b,c]){
      const key=id*10+side;
      if(!surfaceIds.has(key)){
        surfaceIds.set(key,corners.length);
        corners.push({id,slab,axis,direction,n:[0,0,0]});
      }
      const index=surfaceIds.get(key);
      solid.i.push(index);
      const {n}=corners[index];
      for(let k=0;k<3;k++)n[k]+=normal[k]/Math.sqrt(size);
    }
  }
  for(const {id,slab,n,axis,direction} of corners){
    const p=vertices[id];
    solid.p.push(p.x,p.y,p.z);
    const m=length(...n);
    if(slab)solid.n.push(0,1,0);
    else if(axis>=0&&p.panel)solid.n.push(vectors[axis][0]*direction,0,vectors[axis][1]*direction);
    else if(m>0)solid.n.push(...n.map(x=>x/m));
    else solid.n.push(0,1,0);
    let occ=0;
    for(const [u,v] of vectors)for(const sign of [-1,1]){
      for(const dist of [.2,.5,1]){
        const h=elevationMap.get(cell(p.x+u*dist*sign,p.z+v*dist*sign));
        if(h>p.y+.16){occ+=1/(1+dist);break;}
      }
    }
    const ao=clamp(1-occ*(slab?.045:.091),.52,1);
    // Matte finishes use sampled scan color, with neutral tints to distinguish planes.
    const tint=slab?[.38,.44,.46]:axis>=0?[.82,.80,.74]:[.36,.34,.31];
    const mix=slab?.94:axis>=0?(p.panel?.90:.62):.36;
    for(const [i,channel] of [p.r,p.g,p.b].entries()){
      const col=mix*tint[i]+(1-mix)*Math.pow(channel/255,2.2);
      solid.c.push(Math.round(255*clamp(col*ao,0,1)));
    }
  }
  // Return open slab edges down into the cut. Each face follows an existing
  // mesh boundary. There is deliberately no bottom cap across missing regions.
  function strip(a,b,c,d,rgb){
    const normal=faceNormal(a,b,c),m=length(...normal);
    if(m<1e-6)return;
    const i=cut.p.length/3;
    for(const p of [a,b,c,d]){
      cut.p.push(p.x,p.y,p.z);cut.n.push(...normal.map(x=>x/m));cut.c.push(...rgb);
    }
    cut.i.push(i,i+1,i+2,i,i+2,i+3);
  }
  for(const [i,j] of edges.values()){
    const a=vertices[i],b=vertices[j];
    if(a.floor&&b.floor){
      strip(a,b,{...b,y:b.y-.26},{...a,y:a.y-.26},[14,24,31]);
    }else if(a.y>height-.001&&b.y>height-.001){
      const dx=b.x-a.x,dz=b.z-a.z,run=length(dx,dz);
      if(run<1e-5)continue;
      const s=.07/run;
      const shift=p=>({x:p.x-dz*s,y:p.y,z:p.z+dx*s});
      strip(a,b,shift(b),shift(a),[215,191,143]);
    }
  }
  const groups=new Map([['Solid',solid]]);
  if(cut.i.length)groups.set('Section edges',cut);
  return {groups,stats:{...stats,area:Math.round(area),triangles:solid.i.length/3}};
}

const catalog={},markers=[],site=empty();
for(const [building,title,rect,primary,levels] of sections){
  const [l,t,r,b]=rect;
  const center=building==='Student-Union'?[0,0]:[(l+r)/2,(t+b)/2];
  const stack=[];
  for(const [id,y,label] of levels){
    const name=label||'Floor '+id.slice(1);
    const {groups,stats}=rebuild(rect,y,id==='M'?2.05:2.15,center,id==='L1');
    if(!stats.triangles||!stats.area)continue;
    writeGlb(out,groups,id,null,false,true);
    catalog[id]={building,title,name,elevation:y,markers:[],stats,evidence:'Scanned area'};
    stack.push({id,name,y});
    if(id===primary){
      const part=groups.get('Solid'),offset=site.p.length/3;
      for(let i=0;i<part.p.length;i+=3)site.p.push(part.p[i]+center[0],part.p[i+1]+y,part.p[i+2]+center[1]);
      for(const val of part.c)site.c.push(val);
      for(const val of part.n)site.n.push(val);
      for(const val of part.i)site.i.push(val+offset);
      markers.push({name:title,icon:building==='Student-Union'?'union':'building',pos:center,height:y+3,target:id});
    }
  }
  if(stack.length>1)assembleBuilding(out,building,stack);
}
writeGlb(out,new Map([['Solid',site]]),'site',null,false,true);
catalog.site={name:'Scanned areas',markers};
fs.writeFileSync(out+'catalog.json',JSON.stringify(catalog,null,2));

