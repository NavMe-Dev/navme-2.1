// Stream the original registered XYZ/RGB data instead of sampling the mesh.
import {openPak,output,sources} from './campus-paks.mjs';
import fs from 'node:fs';
const file=output+'union-first.xyzbin';
const N=1<<24,keys=new Uint32Array(N),sums=new Uint16Array(N*7);
let used=0,total=0;
const mm=36;
function sample(x,z,h,r,g,b){
  const i=Math.floor(x/mm),j=Math.floor(z/mm),k=Math.floor(h/mm);
  const key=(i*4096+j)*128+k+1;
  let p=(Math.imul(i,73856093)^Math.imul(j,19349663)^Math.imul(k,83492791))&(N-1);
  while(keys[p]&&keys[p]!==key)p=(p+1)&(N-1);
  if(!keys[p]){keys[p]=key;if(++used>N*.84)throw Error('Voxel capacity');}
  p*=7;if(sums[p+6]>=255)return;
  sums[p]+=x-i*mm;sums[p+1]+=z-j*mm;sums[p+2]+=h-k*mm;
  sums[p+3]+=r;sums[p+4]+=g;sums[p+5]+=b;sums[p+6]++;
  total++;
}
for(const side of [2,0]){
  const {zip,cloud}=await openPak(sources[side]);
  const stream=await zip.openReadStreamPromise(cloud),m=sources[side].matrix;
  let partial=Buffer.alloc(0),bytes=0,progress=0;
  for await(const chunk of stream){
    bytes+=chunk.length;
    if(bytes-progress>1e9){progress=bytes;console.log(side,Math.floor(100*bytes/cloud.uncompressedSize)+'%',used);}
    const a=partial.length?Buffer.concat([partial,chunk]):chunk;
    const end=a.lastIndexOf(10);
    partial=a.subarray(end+1);
    let p=0;
    function number(){
      const negative=a[p]===45;if(negative)p++;
      let whole=0;
      while(a[p]>=48&&a[p]<=57)whole=whole*10+a[p++]-48;
      let frac=0,d=1;
      if(a[p]===46){
        p++;
        while(a[p]>=48&&a[p]<=57){frac=frac*10+a[p++]-48;d*=10;}
      }
      p++;
      const n=whole+frac/d;
      return negative?-n:n;
    }
    while(p<end){
      const finish=a.indexOf(10,p);
      const x=number();
      if(!side&&(x<128||x>245)){p=finish+1;continue;}
      const y=number();
      const X=Math.round((m[0]*x+m[1]*y+m[3]-128)*1000);
      const Z=Math.round((m[4]*x+m[5]*y+m[7]+26)*1000);
      if(X>=0&&X<117000&&Z>=0&&Z<92000){
        const H=Math.round((number()+m[11]+.22)*1000);
        if(H>=0&&H<2960&&p<finish)sample(X,Z,H,number(),number(),number());
      }
      p=finish+1;
    }
  }
  zip.close();
  const out=Buffer.allocUnsafe(used*10);
  let p=0;
  for(let i=0;i<N;i++)if(keys[i]){
    const key=keys[i]-1,off=i*7,n=sums[off+6];
    const pos=[key>>>19,(key>>>7)&4095,key&127];
    for(let k=0;k<3;k++)p=out.writeUInt16LE(Math.round((pos[k]*mm+sums[off+k]/n)/2),p);
    for(let k=3;k<6;k++)out[p++]=Math.round(sums[off+k]/n);
    out[p++]=n;
  }
  fs.writeFileSync(file,out);
  console.log('Finished',side,total,used);
}
