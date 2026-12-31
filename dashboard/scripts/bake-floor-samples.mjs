import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';

// Shared 4 cm voxel sampler and 24 px/m floor photograph. Inputs are
// millimeter XYZ and RGB records exported by sample-plan-floors.mjs.
export async function bakeSamples({id,raw,dir,width,depth,left,top,inside}){
 if(width>163.84||depth>163.84||raw.length%15)throw Error('Invalid floor samples '+id);
 const ppm=24,W=width*ppm,H=depth*ppm;
 const photo=Buffer.alloc(W*H*4),counts=new Uint8Array(W*H);
 const capacity=1<<23,keys=new Uint32Array(capacity),vals=new Uint16Array(capacity*7);
 let filled=0;
 for(let i=0;i<raw.length;i+=15){
 const x=raw.readInt32LE(i)-left*1000,z=raw.readInt32LE(i+4)-top*1000,h=raw.readInt32LE(i+8)+300;
 if(x<0||z<0||x>=width*1000||z>=depth*1000||h<0||h>=2600)continue;
 const xi=Math.floor(x/40),zi=Math.floor(z/40),hi=Math.floor(h/40);
 const key=(xi*4096+zi)*128+hi+1;
 let slot=(Math.imul(xi,73856093)^Math.imul(zi,19349663)^Math.imul(hi,83492791))&(capacity-1);
 while(keys[slot]&&keys[slot]!==key)slot=(slot+1)&(capacity-1);
 if(!keys[slot]){keys[slot]=key;if(++filled>capacity*.8)throw Error('Too many voxels '+id);}
 const j=slot*7;if(vals[j+6]>=255)continue;
 vals[j]+=x-xi*40;vals[j+1]+=z-zi*40;vals[j+2]+=h-hi*40;
 for(let k=0;k<3;k++)vals[j+3+k]+=raw[i+12+k];vals[j+6]++;
 }
 const points=Buffer.allocUnsafe(filled*10);let n=0;
 for(let slot=0;slot<capacity;slot++)if(keys[slot]){
 const key=keys[slot]-1,j=slot*7,count=vals[j+6];
 const x=(key>>>19)*40+vals[j]/count,z=((key>>>7)&4095)*40+vals[j+1]/count,h=(key&127)*40+vals[j+2]/count;
 if(!inside(x/1000+left,z/1000+top))continue;
 if(h<390&&h>130){
 const at=Math.floor(z*ppm/1000)*W+Math.floor(x*ppm/1000);
 if(count>=counts[at]){counts[at]=count;for(let k=0;k<3;k++)photo[at*4+k]=Math.round(vals[j+3+k]/count);photo[at*4+3]=255;}
 if(h<350)continue;
 }
 if(count<2)continue;
 const p=n++*10;
 points.writeUInt16LE(Math.round(x/4),p);points.writeUInt16LE(Math.round(h/4),p+2);points.writeUInt16LE(Math.round(z/4),p+4);
 for(let k=0;k<3;k++)points[p+6+k]=Math.round(vals[j+3+k]/count);points[p+9]=235;
 }
 const blur=await sharp(photo,{raw:{width:W,height:H,channels:4}}).blur(1.25).raw().toBuffer();
 for(let j=0;j<counts.length;j++)if(!counts[j]&&blur[j*4+3]>18){for(let k=0;k<3;k++)photo[j*4+k]=blur[j*4+k];photo[j*4+3]=Math.min(255,blur[j*4+3]*5);}
 await sharp(photo,{raw:{width:W,height:H,channels:4}}).webp({quality:93}).toFile(fileURLToPath(new URL('floor.webp',dir)));
 let seed=73;
 for(let i=n-1;i>0;i--){
 seed=seed*16807%2147483647;const j=Math.floor(seed/2147483647*(i+1));
 for(let k=0;k<10;k++){const a=points[i*10+k];points[i*10+k]=points[j*10+k];points[j*10+k]=a;}
 }
 const chunks=[];
 for(let start=0;start<n;){
 const count=Math.min(n-start,start?500000:300000),file='points-'+chunks.length+'.bin';
 fs.writeFileSync(new URL(file,dir),gzipSync(points.subarray(start*10,(start+count)*10),{level:3}));
 chunks.push({file,n:count});start+=count;
 }
 return {photo,chunks,n};
}
