// Build editable architectural solids separately from the original study and scans.
import fs from 'node:fs';
import sharp from 'sharp';
import {fileURLToPath} from 'node:url';
import {BoxGeometry} from 'three';
import {writeGlb,assembleBuilding} from './architecture-glb.mjs';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const templates='campus.local/objects/',scan='public/campus-model/architecture-v2/',out='public/campus-model/architecture-objects/';
fs.mkdirSync(out,{recursive:true});
const catalog=JSON.parse(fs.readFileSync(scan+'catalog.json'));
const plans=JSON.parse(fs.readFileSync(templates+'catalog.json'));
const size=2048,full=3072,scale=16;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
const cell=(x,z)=>Math.round(x*8)*4096+Math.round(z*8);
const blank=()=>({p:[],n:[],c:[],i:[],uv:[],parts:[]});
function read(file){
  const buf=fs.readFileSync(file),len=buf.readUInt32LE(12);
  const doc=JSON.parse(buf.toString('utf8',20,20+len));
  const bytes=i=>{
    const v=doc.bufferViews[i],pos=len+28+v.byteOffset;
    return buf.subarray(pos,pos+v.byteLength);
  };
  function field(i){
    if(i===undefined)return [];
    const a=doc.accessors[i],b=bytes(a.bufferView);
    const type={5121:Uint8Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
    return new type(b.buffer,b.byteOffset,b.length/type.BYTES_PER_ELEMENT);
  }
  const groups=new Map();
  for(const m of doc.meshes){
    const p=m.primitives[0],a=p.attributes,col=field(a.COLOR_0),rgb=[];
    for(let k=0;k<col.length;k+=4)rgb.push(col[k],col[k+1],col[k+2]);
    groups.set(m.name,{p:field(a.POSITION),n:field(a.NORMAL),c:rgb,i:field(p.indices),uv:field(a.TEXCOORD_0),parts:m.extras?.parts});
  }
  return {groups,jpeg:bytes(doc.images[0].bufferView)};
}

// Recover the texels in floor space and a separate sparse vertical surface grid.
// Exclude elevated objects from the horizontal projection so furniture is never painted twice.
async function project(id){
  const {groups,jpeg}=read(scan+id+'.glb'),{p,n,i,uv}=groups.get('Photo surface');
  const {data,info}=await sharp(jpeg).raw().toBuffer({resolveWithObject:true});
  const walls=new Map(),pixels=Buffer.alloc(size*size*3),mask=Buffer.alloc(size*size);
  for(let j=0;j<i.length;j+=3){
    const a=i[j],b=i[j+1],c=i[j+2];
    const ny=(n[3*a+1]+n[3*b+1]+n[3*c+1])/3;
    const height=(p[3*a+1]+p[3*b+1]+p[3*c+1])/3;
    const floor=ny>.83&&height>=-.45&&height<.17;
    if(!floor&&(Math.abs(ny)>.33||height<.08))continue;
    const k=floor?scale:8;
    const axis=floor?0:Math.abs(n[3*a])>Math.abs(n[3*a+2])?2:0;
    const v=floor?2:1;
    const x=p[3*a+axis]*k,y=p[3*a+v]*k;
    const dx=p[3*b+axis]*k-x,dy=p[3*b+v]*k-y,sx=p[3*c+axis]*k-x,sy=p[3*c+v]*k-y;
    const det=dx*sy-dy*sx;
    if(Math.abs(det)<1e-6)continue;
    const l=Math.ceil(x+Math.min(0,dx,sx)),r=Math.floor(x+Math.max(0,dx,sx));
    const top=Math.ceil(y+Math.min(0,dy,sy)),bottom=Math.floor(y+Math.max(0,dy,sy));
    for(let yy=top;yy<=bottom;yy++)for(let xx=l;xx<=r;xx++){
      const u=((xx-x)*sy-(yy-y)*sx)/det,w=((yy-y)*dx-(xx-x)*dy)/det,t=1-u-w;
      if(Math.min(u,w,t)<-1e-5)continue;
      const tx=(uv[2*a]*t+uv[2*b]*u+uv[2*c]*w)*info.width|0;
      const ty=(uv[2*a+1]*t+uv[2*b+1]*u+uv[2*c+1]*w)*info.height|0;
      const src=3*(ty*info.width+tx);
      if(floor){
        if(xx< -1024||xx>=1024||yy< -1024||yy>=1024)continue;
        const dst=(yy+1024)*size+xx+1024;
        mask[dst]=255;
        for(let h=0;h<3;h++)pixels[dst*3+h]=data[src+h];
      }else{
        const other=2-axis;
        const q=p[3*a+other]*t+p[3*b+other]*u+p[3*c+other]*w;
        const key=axis===0?cell(xx/k,q):cell(q,xx/k);
        if(!walls.has(key))walls.set(key,new Int32Array(19).fill(-1));
        walls.get(key)[yy]=(data[src]<<16)|(data[src+1]<<8)|data[src+2];
      }
    }
  }
  return {pixels,mask,walls};
}

// Floors with no equivalent drawing use horizontal runs of measured support
// and upright runs where a wall was observed over multiple height samples.
function measuredBlocks({mask,walls}){
  const solid=blank(),floor=blank(),cube=new BoxGeometry();
  const verts=cube.attributes.position.array,normals=cube.attributes.normal.array;
  let id=0;
  function block(x,z,w,d,h,wall){
    const key=++id,off=solid.p.length/3;
    solid.parts.push(solid.i.length,key);
    for(let j=0;j<verts.length;j+=3){
      solid.p.push(x+verts[j]*w,h*(verts[j+1]+(wall?.5:-.5))-.012,z+verts[j+2]*d);
      solid.n.push(normals[j],normals[j+1],normals[j+2]);solid.c.push(...(wall?[178,162,133]:[17,27,38]));
    }
    for(const i of cube.index.array)solid.i.push(off+i);
    if(wall)return;
    floor.parts.push(floor.i.length,key);
    const start=floor.p.length/3;
    for(const [a,b] of [[-1,-1],[-1,1],[1,1],[1,-1]]){
      const X=x+a*w/2,Z=z+b*d/2;
      floor.p.push(X,0,Z);floor.n.push(0,1,0);floor.c.push(255,255,255);floor.uv.push(.5+X/128,.5+Z/128);
    }
    floor.i.push(start,start+1,start+2,start,start+2,start+3);
  }
  const cells=new Uint8Array(512*512);
  for(let z=0;z<512;z++)for(let x=0;x<512;x++){
    let support=0,vertical=0;
    for(let j=0;j<4;j++)for(let k=0;k<4;k++)support+=mask[(z*4+j)*size+x*4+k]>0;
    for(let a=0;a<2;a++)for(let b=0;b<2;b++){
      const col=walls.get(cell((x-256)*.25+a/8,(z-256)*.25+b/8));
      if(col&&col.filter(c=>c>=0).length>=9)vertical++;
    }
    if(support>=6)cells[z*512+x]|=1;
    if(vertical)cells[z*512+x]|=2;
  }
  for(const flag of [1,2])for(let z=0;z<512;z++)for(let x=0;x<512;x++){
    if(!(cells[z*512+x]&flag))continue;
    let w=1,d=1;
    while(x+w<512&&cells[z*512+x+w]&flag)w++;
    outer:while(z+d<512){
      for(let i=0;i<w;i++)if(!(cells[(z+d)*512+x+i]&flag))break outer;
      d++;
    }
    for(let j=0;j<d;j++)for(let i=0;i<w;i++)cells[(z+j)*512+x+i]&=~flag;
    if(flag===2&&w*d<2)continue;
    block((x-256+w/2)/4,(z-256+d/2)/4,w/4,d/4,flag===2?2.4:.25,flag===2);
  }
  return {groups:new Map([['Solid',solid],['Paving',floor]]),jpeg:null};
}
const sampleOffsets=[];
for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++)if(i*i+j*j<=16)sampleOffsets.push([i*4096+j,i*i+j*j]);
sampleOffsets.sort((a,b)=>a[1]-b[1]);
function wallPhotos(groups,walls,atlas){
  const b=groups.get('Solid'),panels=blank(),indices=[],parts=[];
  let left=0,top=size+4,row=0;
  const xyz=b.p;
  const part=(arr,i,key)=>{if(arr.at(-1)!==key)arr.push(i,key);};
  for(let k=0;k<b.parts.length;k+=2){
    const end=b.parts[k+2]??b.i.length,id=b.parts[k+1];
    for(let i=b.parts[k];i<end;){
      const q=b.i.slice(i,i+6),set=[...new Set(q)];
      const vertical=q.length===6&&set.length===4&&set.every(j=>Math.abs(b.n[j*3+1])<.05);
      if(!vertical){part(parts,indices.length,id);indices.push(b.i[i],b.i[i+1],b.i[i+2]);i+=3;continue;}
      i+=6;
      const a=set[0]*3,x=xyz[a],z=xyz[a+2],ys=set.map(j=>xyz[3*j+1]);
      const low=Math.min(...ys),high=Math.max(...ys);
      const far=set.reduce((p,j)=>Math.hypot(x-xyz[j*3],z-xyz[j*3+2])>Math.hypot(x-xyz[p*3],z-xyz[p*3+2])?j:p,set[0]);
      const dx=xyz[3*far]-x,dz=xyz[3*far+2]-z,len=Math.hypot(dx,dz);
      const w=Math.ceil(len*10),h=Math.ceil((high-low)*10);
      const keep=()=>{part(parts,indices.length,id);indices.push(...q);};
      if(len<.17||high-low<.68||low>1.35||high<.35){keep();continue;}
      if(left+w+6>size){top+=row;left=0;row=0;}
      if(top+h+6>full){keep();continue;}
      const cols=[];
      let matched=0;
      for(let s=0;s<=w;s++){
        const key=cell(x+dx*s/w,z+dz*s/w);
        let col;
        for(const [offset] of sampleOffsets){
          col=walls.get(key+offset);
          if(col)break;
        }
        cols.push(col);
        if(col)matched++;
      }
      if(matched<w*.2){keep();continue;}
      const base=[0,1,2].map(c=>Math.round(255*Math.pow(b.c[a+c]/255,.4545)));
      for(let v=-2;v<=h+2;v++)for(let u=-2;u<=w+2;u++){
        const col=cols[clamp(u,0,w)],y=clamp(Math.round((low+(high-low)*v/h)*8),1,16);
        const rgb=col?.[y]??-1;
        const dst=3*((top+2+v)*size+left+2+u);
        for(let c=0;c<3;c++)atlas[dst+c]=rgb<0?base[c]:Math.round(base[c]*.19+.81*((rgb>>(16-c*8))&255));
      }
      part(panels.parts,panels.i.length,id);
      const off=panels.p.length/3;
      for(const j of set){
        panels.p.push(...b.p.slice(3*j,3*j+3));panels.n.push(...b.n.slice(3*j,3*j+3));panels.c.push(255,255,255);
        const t=((xyz[3*j]-x)*dx+(xyz[3*j+2]-z)*dz)/(len*len);
        panels.uv.push((left+2.5+t*w)/size,(top+2.5+(xyz[3*j+1]-low)*h/(high-low))/full);
      }
      for(const j of q)panels.i.push(off+set.indexOf(j));
      left+=w+6;row=Math.max(row,h+6);
    }
  }
  b.i=indices;b.parts=parts;
  if(panels.i.length)groups.set('Panels',panels);
}

async function style(id){
  const measured=await project(id),{pixels,mask,walls}=measured;
  const direct=!!plans[id];
  const {groups,jpeg}=direct?read(templates+id+'.glb'):measuredBlocks(measured);
  const atlas=Buffer.alloc(size*full*3,135);
  if(jpeg)(await sharp(jpeg).removeAlpha().raw().toBuffer()).copy(atlas);
  // Feather irregular scan boundaries into the design material. Small gaps
  // under furniture take the surrounding floor color instead of bright patches.
  const smooth=await sharp(pixels,{raw:{width:size,height:size,channels:3}}).blur(8).raw().toBuffer();
  const blend=await sharp(mask,{raw:{width:size,height:size,channels:1}}).blur(8).greyscale().raw().toBuffer();
  for(let j=0;j<mask.length;j++){
    if(!blend[j])continue;
    const w=jpeg?.86*Math.min(1,blend[j]/115):1;
    for(let c=0;c<3;c++){
      const k=3*j+c;
      const nearby=Math.min(255,smooth[k]*255/blend[j]);
      const color=mask[j]?pixels[k]*.89+nearby*.11:nearby;
      atlas[k]=Math.round((1-w)*atlas[k]+w*color);
    }
  }
  const floor=groups.get('Paving');
  for(let j=0;j<floor.uv.length;j+=2){
    floor.uv[j]=clamp(floor.uv[j],0,1);
    floor.uv[j+1]=clamp(floor.uv[j+1],0,1)*size/full;
  }
  wallPhotos(groups,walls,atlas);
  const map=await sharp(atlas,{raw:{width:size,height:full,channels:3}}).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer();
  writeGlb(out,groups,id,map);
  const entry=catalog[id];
  entry.markers=direct?plans[id].markers:[];
  entry.template=direct;
  entry.evidence=direct?'Illustrative model':'Measured surfaces';
}
const only=process.argv[2];
for(const id of Object.keys(catalog))if(id!=='site'&&(!only||id===only))await style(id);
if(!only){
  for(const key of new Set(Object.values(catalog).map(m=>m.building).filter(Boolean))){
    const floors=Object.entries(catalog).filter(([,m])=>m.building===key)
      .map(([id,m])=>({id,name:m.name,y:m.elevation}));
    if(floors.length>1)assembleBuilding(out,key,floors);
  }
  assembleBuilding(out,'site',catalog.site.markers.map(m=>({id:m.target,name:m.name,y:catalog[m.target].elevation,x:m.pos[0],z:m.pos[1]})));
  fs.writeFileSync(out+'catalog.json',JSON.stringify(catalog,null,2));
}
