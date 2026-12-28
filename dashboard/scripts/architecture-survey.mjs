// Measure surfaces from the original MatterPak faces in the registered tile cache.
// Neither reconstructed fill triangles nor scan triangles are exported to the architectural model.
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const load=file=>JSON.parse(fs.readFileSync(file));
const base='../platform/floorplans/student-union/';
const floors=load(base+'navigation-context.json').floors;
const folder='campus.local/surface/';
const sources=load(folder+'scene.json');
const osm=load('public/wayfinding/navme-campus/building-footprints.json');
const buildings=osm.buildings.map(({ring,name,osmId})=>{
  const outline=ring.slice(0,-1).map(([u,v])=>[+(64+(u+80.733)*90800).toFixed(2),+(68-(v-35.308)*111200).toFixed(2)]);
  const x=outline.map(p=>p[0]),z=outline.map(p=>p[1]);
  return {name,osmId,outline,bounds:[Math.min(...x),Math.min(...z),Math.max(...x),Math.max(...z)],hist:new Float64Array(280)};
});
const levels=[];
for(const [id,meta] of Object.entries(floors)){
  const label=load(base+'floors/'+id+'/label-plan.json');
  const svg=fs.readFileSync(base+'floors/'+id+'/label-plan.svg','utf8');
  // The mezzanine has disconnected shapes. Trace each closed subpath separately.
  const [hull,...annexes]=svg.match(/class="outline" d="(.*?)"/)[1].split('Z').filter(s=>s.trim()).map(path=>{
    const points=[];
    for(const [,cmd,args] of path.matchAll(/([MLQ])([^MLQ]+)/g)){
      const v=args.trim().split(/\s+/).map(Number);
      if(cmd==='Q'){
        const p=points.at(-1);
        for(let i=1;i<12;i++){
          const t=i/12;
          points.push(p.map((x,k)=>x*(1-t)**2+2*t*(1-t)*v[k]+t*t*v[k+2]));
        }
      }
      points.push(v.slice(-2));
    }
    return points;
  });
  const rooms=[...svg.matchAll(/polygon id="([^"]+)".*?points="([^"]+)"/g)].map(m=>({id:m[1].slice(id.length+1),poly:m[2].split(' ').map(s=>s.split(',').map(Number))}));
  const center={LL:[1100,800,.076],L1:[980,795,.076],M:[921,766,.038],L2:[905,810,.078],L3:[923,952,.056]}[id];
  levels.push({id,name:label.label,y:meta.suggested_elevation_m,center,hull,annexes,rooms,field:new Float32Array(720*720)});
}
const treeGrid=new Map();
let count=0;
for(const source of sources) for(const t of source.tiles){
  if(!t.count)continue;
  const buffer=gunzipSync(fs.readFileSync(folder+t.id+'.low.gz'));
  const [ox,oy,oz]=t.center;
  for(let i=0;i<buffer.length;i+=27){
    count++;
    const X=buffer.readInt16LE(i),Y=buffer.readInt16LE(i+2),Z=buffer.readInt16LE(i+4);
    const x=(ox+X)*.001-188,z=13-(oy+Y)*.001,h=(oz+Z)*.001;
    const a=buffer.readInt16LE(i+9)-X,b=buffer.readInt16LE(i+11)-Y,c=buffer.readInt16LE(i+13)-Z;
    const d=buffer.readInt16LE(i+18)-X,e=buffer.readInt16LE(i+20)-Y,f=buffer.readInt16LE(i+22)-Z;
    const u=b*f-c*e,v=c*d-a*f,w=a*e-b*d;
    if(w*w>9*(u*u+v*v)){
      for(const {bounds:[l,m,r,n],hist} of buildings)if(x>=l&&x<=r&&z>=m&&z<=n&&h>=-12&&h<44)
        hist[Math.round((h+12)*5)]+=Math.min(1,Math.abs(w)*.0000005);
    }else if((x*x+z*z<5500) && w*w<.08*(u*u+v*v)){
      for(const level of levels)if(h>level.y+.35&&h<level.y+2.8){
        const j=Math.round(x*5+360)+720*Math.round(z*5+360);
        level.field[j]+=Math.min(.32,Math.hypot(u,v)*.0000005);
      }
    }
    if(buffer[i+7]>buffer[i+6]*1.04&&buffer[i+7]>buffer[i+8]*1.25){
      const key=Math.round(x/6)+','+Math.round(z/6);
      treeGrid.set(key,(treeGrid.get(key)||0)+1);
    }
  }
}
for(const level of levels){
  const {id,center:[cx,cy,k],field}=level;
  const samples=[];
  for(const p of [level.hull,...level.rooms.map(r=>r.poly)])p.forEach(([x,y],i)=>{
    const [u,v]=p[(i+1)%p.length],n=Math.ceil(Math.hypot(u-x,v-y)/8);
    for(let j=0;j<n;j++)samples.push([x+(u-x)*j/n-cx,y+(v-y)*j/n-cy]);
  });
  // Fit the diagram to vertical surface area, regularized about the rotunda anchor.
  let best=-1;
  for(let s=-8;s<=8;s++)for(let dx=-8;dx<=8;dx++)for(let dz=-8;dz<=8;dz++){
    const scale=k*(1+s*.006);
    let score=0;
    for(const [x,y] of samples){
      const j=Math.round(x*scale*5+360)+dx+720*(Math.round(y*scale*5+360)+dz);
      score+=Math.min(1,field[j]*4+(field[j-1]+field[j+1]+field[j-720]+field[j+720])*1.6)||0;
    }
    score/=1+(dx*dx+dz*dz+s*s)*.001;
    if(score>best){best=score;level.fit=[dx/5,dz/5,scale];}
  }
  delete level.field;
  console.log(id,level.fit,Math.round(best/samples.length*100)+'% weighted edge support');
}
for(const b of buildings){
  const peaks=Array.from(b.hist,(area,i)=>[+((i-60)/5).toFixed(1),Math.round(area)]).filter(p=>p[1]>22).sort((a,b)=>b[1]-a[1]);
  b.planes=[];
  for(const [height] of peaks)if(!b.planes.some(p=>Math.abs(p-height)<2.8))b.planes.push(height);
  b.planes.sort((a,b)=>a-b);
  console.log(b.name,b.planes);
  delete b.hist;
}
const trees=[...treeGrid].filter(([_,n])=>n>75).map(([key])=>key.split(',').map(v=>v*6));
fs.writeFileSync('campus.local/measurements.json',JSON.stringify({count,levels,buildings,trees}));
