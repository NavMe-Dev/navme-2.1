// Bake compact, colored cuts from the original photo GLBs. The map loads
// just one building. Detail layers keep the registered viewer's own origin.
import fs from 'node:fs';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const root='public/campus-model/', dest='public/wayfinding/navme-campus/floors/';
fs.mkdirSync(dest,{recursive:true});
const json=file=>JSON.parse(fs.readFileSync(file));
const scans=json(root+'architecture-v2/catalog.json');
const plans=json(root+'plan-floors/catalog.json');
const site=json('campus.local/measurements.json');
const ids={'Student-Union':4,UREC:1,Mebane:5,CHHS:8,Woodward:6,Friday:7,Lynch:0};
const catalog={};
function inside(x,z,ring){
  let inRing=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [a,b]=ring[i],[c,d]=ring[j];
    if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)inRing=!inRing;
  }
  return inRing;
}
async function bake(id,entry){
  const bytes=fs.readFileSync(root+'architecture-v2/'+id+'.glb');
  const length=bytes.readUInt32LE(12),doc=JSON.parse(bytes.toString('utf8',20,20+length));
  const data=index=>{
    const v=doc.bufferViews[index],start=28+length+v.byteOffset;
    return bytes.subarray(start,start+v.byteLength);
  };
  const attr=(key,type=Float32Array)=>{
    const b=data(doc.accessors[key].bufferView);
    return new type(b.buffer,b.byteOffset,b.length/type.BYTES_PER_ELEMENT);
  };
  const m=doc.meshes.find(m=>m.name==='Photo surface').primitives[0];
  const p=attr(m.attributes.POSITION),uv=attr(m.attributes.TEXCOORD_0),idx=attr(m.indices,Uint32Array);
  const {data:rgb,info}=await sharp(data(doc.images[0].bufferView)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const verts=[],tri=[],grid=new Map(),links=new Int32Array(p.length/3).fill(-1);
  for(let i=0;i<links.length;i++){
    const x=p[i*3],h=p[i*3+1],z=p[i*3+2];
    if(!entry.rings.some(r=>inside(x,z,r)))continue;
    const k=(Math.round(x*7)+1000)*1e6+(Math.round(z*7)+1000)*100+Math.round(h*7);
    const at=3*(Math.min(info.height-1,Math.floor(uv[2*i+1]*info.height))*info.width+Math.min(info.width-1,Math.floor(uv[i*2]*info.width)));
    if(!grid.has(k)){grid.set(k,verts.length);verts.push([0,0,0,0,0,0,0]);}
    const v=verts[links[i]=grid.get(k)];
    v[0]+=x;v[1]-=z;v[2]+=h;v[3]+=rgb[at];v[4]+=rgb[at+1];v[5]+=rgb[at+2];v[6]++;
  }
  for(let i=0;i<idx.length;i+=3){
    const a=links[idx[i]],b=links[idx[i+1]],c=links[idx[i+2]];
    if(a>=0&&b>=0&&c>=0&&a!==b&&b!==c&&c!==a)tri.push(a,b,c);
  }
  const xyz=new Int16Array(verts.length*3),colors=new Uint8Array(xyz.length);
  verts.forEach((v,i)=>{
    for(let j=0;j<3;j++){
      xyz[i*3+j]=Math.round(v[j]*100/v[6]);
      colors[i*3+j]=Math.round(v[3+j]/v[6]);
    }
  });
  const packed=gzipSync(Buffer.concat([Buffer.from(new Uint32Array([verts.length,tri.length,...tri]).buffer),Buffer.from(xyz.buffer),Buffer.from(colors)]));
  fs.writeFileSync(dest+id+'.bin',packed);
  console.log(id,verts.length,tri.length/3,packed.length);
}
for(const {pos:[x,z],target} of scans.site.markers){
  const {building,title}=scans[target],name=site.buildings[ids[building]].name;
  const rings=site.buildings.filter(b=>b.name===name).map(b=>b.outline.map(([u,v])=>[+(u-x).toFixed(2),+(v-z).toFixed(2)]));
  const entry=catalog[building]={name,title,center:[188+x,13-z],rings,floors:[]};
  for(const [id,f] of Object.entries(scans).filter(([,f])=>f.building===building)){
    const plan=plans.find(p=>p.id===id&&p.dir);
    const level={id,name:f.name,elevation:f.elevation,dir:plan?.dir};
    if(plan){
      const {width,depth,origin=[-60,-.59,-53]}=json(root+plan.dir+'manifest.json');
      level.sheet={width,depth,origin};
      await sharp(root+plan.dir+'plan.webp').resize(1024).webp({quality:87}).toFile(dest+id+'.webp');
    }
    entry.floors.push(level);
    await bake(id,entry);
  }
}
fs.writeFileSync(dest+'catalog.json',JSON.stringify(catalog));
