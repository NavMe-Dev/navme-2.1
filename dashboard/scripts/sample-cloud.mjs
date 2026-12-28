import fs from 'node:fs';
import {openPak,output,sources} from './campus-paks.mjs';

// Stream the large XYZ exports. Aggregate samples in a sparse 16 cm grid.
// Hash slots store signed voxel keys plus local offsets and RGB sums.
const capacity=1<<24;
const size=160;
for (const [side,source] of sources.entries()){
  const file=output+side+'.cloud';
  if(fs.existsSync(file))continue;
  const {zip,cloud}=await openPak(source);
  const stream=await zip.openReadStreamPromise(cloud);
  const m=source.matrix;
  const keys=new Float64Array(capacity);
  const values=new Uint16Array(capacity*7);
  let filled=0,samples=0,total=0,report=0;
  function sample(x,y,z,r,g,b){
    const a=Math.floor(x/size),c=Math.floor(y/size),d=Math.floor(z/size);
    const key=((a+4096)*8192+c+4096)*1024+d+512;
    let slot=(Math.imul(a,73856093)^Math.imul(c,19349663)^Math.imul(d,83492791))&(capacity-1);
    while(keys[slot] && keys[slot]!==key)slot=(slot+1)&(capacity-1);
    if(!keys[slot]){
      keys[slot]=key;
      if(++filled>capacity*.85)throw Error('Cloud grid capacity exceeded');
    }
    const i=slot*7;
    if(values[i+6]>=255)return;
    values[i]+=x-a*size;
    values[i+1]+=y-c*size;
    values[i+2]+=z-d*size;
    values[i+3]+=r;
    values[i+4]+=g;
    values[i+5]+=b;
    values[i+6]++;
    samples++;
  }
  for await(const bytes of stream){
    total+=bytes.length;
    if(total>report+2e9){
      report=total;
      console.log(source.name,Math.round(total/cloud.uncompressedSize*100)+'%',filled);
    }
    // Use a byte stride to avoid locking to a repeating scanner row.
    for(let pos=0;pos<bytes.length;){
      const start=bytes.indexOf(10,pos)+1;
      if(!start)break;
      const end=bytes.indexOf(10,start);
      if(end<0)break;
      const parts=bytes.toString('ascii',start,end).split(' ');
      const x=+parts[0],y=+parts[1],z=+parts[2];
      if(parts.length>=6)sample(Math.round((m[0]*x+m[1]*y+m[3])*1000),
        Math.round((m[4]*x+m[5]*y+m[7])*1000),Math.round((z+m[11])*1000),+parts[3],+parts[4],+parts[5]);
      pos=end+171;
    }
  }
  zip.close();
  const out=Buffer.allocUnsafe(filled*12);
  let cursor=0;
  for(let slot=0;slot<capacity;slot++){
    if(!keys[slot])continue;
    const i=slot*7,count=values[i+6];
    cursor=out.writeUIntLE(keys[slot],cursor,5);
    for(let k=0;k<6;k++)out[cursor++]=Math.round(values[i+k]/count);
    out[cursor++]=count;
  }
  fs.writeFileSync(file,out);
  console.log(source.name,{filled,samples});
}
