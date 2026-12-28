import fs from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {output,sources} from './campus-paks.mjs';

const folder=output+'surface/';
const size=160;
const axes=[8192*1024,1024,1];
const hash=(x,y,z)=>Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
const keyOf=(x,y,z)=>((x+4096)*8192+y+4096)*1024+z+512;
const decode=key=>[Math.floor(key/axes[0])-4096,Math.floor(key/1024)%8192-4096,key%1024-512];

function fill(side){
  const source=JSON.parse(fs.readFileSync(folder+side+'.json'));
  const bytes=fs.readFileSync(output+side+'.cloud');
  const n=bytes.length/12;
  const table=new Uint32Array(2**Math.ceil(Math.log2(n*1.6)));
  const mask=table.length-1;
  const keys=new Float64Array(n);
  const occupied=new Uint8Array(n);
  for(let i=0;i<n;i++){
    keys[i]=bytes.readUIntLE(i*12,5);
    const [x,y,z]=decode(keys[i]);
    let slot=hash(x,y,z)&mask;
    while(table[slot])slot=(slot+1)&mask;
    table[slot]=i+1;
  }
  function lookup(x,y,z){
    let slot=hash(x,y,z)&mask;
    const key=keyOf(x,y,z);
    while(table[slot]){
      if(keys[table[slot]-1]===key)return table[slot]-1;
      slot=(slot+1)&mask;
    }
    return -1;
  }
  // Mark cells already covered by the OBJ, including triangle interiors.
  const tiles=new Map();
  const p=new Float64Array(9);
  for(const tile of source.tiles){
    tiles.set(tile.id,{tile,extra:[]});
    const data=gunzipSync(fs.readFileSync(folder+tile.id+'.gz'));
    for(let off=0;off<data.length;off+=42){
      for(let j=0;j<3;j++)for(let k=0;k<3;k++)
        p[3*j+k]=(data.readInt16LE(off+13*j+2*k)+tile.center[k])/size;
      let span=0;
      for(let k=0;k<3;k++)span=Math.max(span,Math.abs(p[k]-p[k+3]),Math.abs(p[k]-p[k+6]),Math.abs(p[k+3]-p[k+6]));
      const steps=Math.max(1,Math.ceil(span*1.4));
      for(let a=0;a<=steps;a++)for(let b=0;b<=steps-a;b++){
        const u=a/steps,v=b/steps,w=1-u-v;
        const i=lookup(Math.floor(u*p[0]+v*p[3]+w*p[6]),Math.floor(u*p[1]+v*p[4]+w*p[7]),Math.floor(u*p[2]+v*p[5]+w*p[8]));
        if(i>=0)occupied[i]=1;
      }
    }
  }
  console.log(source.name,'indexed coverage');
  const dense=i=>i>=0 && bytes[i*12+11]>=2;
  const delta=(i,j,axis)=>Math.abs(bytes[i*12+5+axis]-bytes[j*12+5+axis]);
  const find=(key)=>lookup(Math.floor(key/axes[0])-4096,Math.floor(key/1024)%8192-4096,key%1024-512);
  for(let i=0;i<n;i++){
    if(!dense(i))continue;
    const key=keys[i];
    // A patch needs four measured corners in one thin slab. Do not extrapolate
    // over an empty cell or bridge between floors or different depth planes.
    for(let normal=0;normal<3;normal++){
      const u=axes[(normal+1)%3],v=axes[(normal+2)%3];
      const b=find(key+u);
      if(!dense(b) || delta(i,b,normal)>35)continue;
      const c=find(key+v);
      if(!dense(c) || delta(i,c,normal)>35)continue;
      const d=find(key+u+v);
      if(!dense(d) || delta(d,b,normal)>35 || delta(d,c,normal)>35)continue;
      if(occupied[i]+occupied[b]+occupied[c]+occupied[d]>1)continue;
      const [x,y,z]=decode(key).map(a=>Math.floor(a*size/12000));
      const id=[side,x,y,z].join('_');
      if(!tiles.has(id)){
        const center=[x,y,z].map(t=>(t+.5)*12000);
        const tile={center,id,side,count:0,min:center.map(t=>t-6400),max:center.map(t=>t+6400)};
        tiles.set(id,{tile,extra:[]});
        source.tiles.push(tile);
      }
      tiles.get(id).extra.push(i,b,d,i,d,c);
    }
  }
  source.cloudFaces=0;
  for(const {tile,extra} of tiles.values()){
    if(!extra.length)continue;
    const count=extra.length/3;
    const data=Buffer.alloc(count*42);
    let pos=0;
    for(let j=0;j<extra.length;j++){
      const i=extra[j],cell=decode(keys[i]);
      for(let k=0;k<3;k++)pos=data.writeInt16LE(cell[k]*size+bytes[i*12+5+k]-tile.center[k],pos);
      for(let k=0;k<3;k++)data[pos++]=bytes[i*12+8+k];
      pos+=4;
      if(j%3===2){pos=data.writeUInt16LE(65535,pos);pos++;}
    }
    tile.fill=count;
    source.cloudFaces+=count;
    fs.writeFileSync(folder+tile.id+'.fill.gz',gzipSync(data,{level:2}));
  }
  console.log(source.name,source.cloudFaces,'additional triangles');
  fs.writeFileSync(folder+side+'.filled.json',JSON.stringify(source));
}
for(const [side] of sources.entries())fill(side);
