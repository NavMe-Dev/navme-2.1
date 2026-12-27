// node scripts/build-travel-mesh.mjs <extracted main campus MatterPak OBJ>
// Store geometry only. Each triangle belongs to one cell; shared vertices
// use a single world-space millimetre grid, including at package boundaries.
import {repairTravelMesh} from './repair-travel-mesh.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';

const root=fileURLToPath(new URL('../public/campus-model/',import.meta.url));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'overview','manifest.json')));
const overview=manifest.packages.flatMap(p=>p.tiles);
const obj=fs.readFileSync(process.argv[2]);
const xyz=new Int32Array(3*4_000_000);
const groups=new Map(),bounds=[Infinity,Infinity,Infinity],upper=bounds.map(v=>-v);
let vertices=0,faces=0;
function addTriangle(a,b,c){
  const x=Math.floor((xyz[a]+xyz[b]+xyz[c])/24000);
  const y=Math.floor((xyz[a+1]+xyz[b+1]+xyz[c+1])/24000);
  const z=Math.floor((xyz[a+2]+xyz[b+2]+xyz[c+2])/15000);
  const key=(x*1024+y)*256+z;
  let cell=groups.get(key);
  if(!cell){cell={x,y,z,indices:[]};groups.set(key,cell);}
  cell.indices.push(a,b,c);
}
function vertex(offset){
  let n=0;
  while(obj[offset]>=48 && obj[offset]<=57)n=n*10+obj[offset++]-48;
  if(!n || n>vertices)throw Error('Invalid OBJ index');
  return (n-1)*3;
}
for(let pos=0;pos<obj.length;){
  let end=obj.indexOf(10,pos);
  if(end<0)end=obj.length;
  if(obj[pos+1]===32 && obj[pos]===118){
    const point=obj.toString('ascii',pos+2,end).trim().split(/\s+/).map(Number);
    if((vertices+1)*3>xyz.length || point.length!==3 || !point.every(Number.isFinite))throw Error('Unexpected vertex');
    for(let axis=0;axis<3;axis++){
      const value=Math.round(point[axis]*1000);
      xyz[vertices*3+axis]=value;
      bounds[axis]=Math.min(bounds[axis],value);
      upper[axis]=Math.max(upper[axis],value);
    }
    vertices++;
  }else if(obj[pos+1]===32 && obj[pos]===102){
    const second=obj.indexOf(32,pos+2)+1,third=obj.indexOf(32,second)+1;
    const extra=obj.indexOf(32,third);
    if(!second || !third || third>=end || (extra>=0 && extra<end))throw Error('Expected triangular faces at '+pos);
    const a=vertex(pos+2),b=vertex(second),c=vertex(third);
    addTriangle(a,b,c);
    faces++;
  }
  pos=end+1;
}
for(let i=0;i<3;i++){
  if(Math.abs(bounds[i]/1000-Math.min(...overview.map(t=>t.min[i])))>.002 ||
     Math.abs(upper[i]/1000-Math.max(...overview.map(t=>t.max[i])))>.002)
    throw Error('The input OBJ does not match the main campus coordinate frame');
}
if(faces<overview.reduce((sum,t)=>sum+t.indices/3,0))throw Error('Incomplete surface');
const repairs=repairTravelMesh(xyz,groups.values(),addTriangle);
const packages=new Map();
for(const cell of groups.values()){
  const key=[Math.floor(cell.x/5),Math.floor(cell.y/5),Math.floor(cell.z/5)].join('_');
  if(!packages.has(key))packages.set(key,[]);
  packages.get(key).push(cell);
}
const out=process.argv[3] || path.join(root,'travel');
fs.mkdirSync(out,{recursive:true});
const result={firstScan:manifest.firstScan,faces,vertices,repairs,packages:[]};
let bytes=0;
for(const cells of packages.values()){
  const chunks=[],tiles=[];
  for(const {x,y,z,indices} of cells){
    // At most 60k vertices per draw, even for unusually dense cells.
    for(let start=0;start<indices.length;start+=60000){
      const map=new Map(),points=[],min=[Infinity,Infinity,Infinity],max=min.map(v=>-v);
      const local=new Uint16Array(Math.min(60000,indices.length-start));
      for(let i=0;i<local.length;i++){
        const index=indices[start+i];
        if(!map.has(index)){
          map.set(index,map.size);
          for(let j=0;j<3;j++){
            const value=xyz[index+j];
            min[j]=Math.min(min[j],value);
            max[j]=Math.max(max[j],value);
            points.push(value);
          }
        }
        local[i]=map.get(index);
      }
      const coords=new Uint16Array(points.length);
      for(let i=0;i<points.length;i++){
        const value=points[i]-min[i%3];
        if(value>65535)throw Error('Cell exceeds uint16 range');
        coords[i]=value;
      }
      chunks.push(Buffer.from(coords.buffer),Buffer.from(local.buffer));
      tiles.push({id:'detail-'+[x,y,z,start].join('_'),min:min.map(v=>v/1000),
        max:max.map(v=>v/1000),lod:map.size,indices:local.length});
    }
  }
  const data=gzipSync(Buffer.concat(chunks));
  const file=createHash('sha256').update(data).digest('hex').slice(0,16)+'.bin.gz';
  fs.writeFileSync(path.join(out,file),data);
  result.packages.push({file,tiles});
  bytes+=data.length;
}
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(result));
console.log({vertices,faces,repairs,bytes,packages:packages.size,cells:groups.size});
