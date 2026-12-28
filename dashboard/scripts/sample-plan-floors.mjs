import fs from 'node:fs';
import {openPak,sources,output} from './campus-paks.mjs';
import {sections} from './survey-surfaces.mjs';
fs.mkdirSync(output+'floors/',{recursive:true});
const levels=sections.slice(0,3).flatMap(([building,title,bounds,primary,levels])=>levels.filter(([id])=>!['L1','M','L3'].includes(id)).map(([id,y])=>{
 const [l,t,r,b]=bounds,center=building==='Student-Union'?[0,0]:[(l+r)/2,(t+b)/2];
 return {id,y,bounds,center,fd:fs.openSync(output+'floors/'+id+'.raw','w'),buffer:Buffer.alloc(1024*1024),length:0,count:0};
}));
function add(l,x,z,h,r,g,b){
 const X=Math.round((x-l.center[0])*1000),Z=Math.round((z-l.center[1])*1000),H=Math.round((h-l.y)*1000);
 if(l.length+15>l.buffer.length){fs.writeSync(l.fd,l.buffer,0,l.length);l.length=0;}
 let i=l.length;
 i=l.buffer.writeInt32LE(X,i);i=l.buffer.writeInt32LE(Z,i);i=l.buffer.writeInt32LE(H,i);
 l.buffer[i++]=r;l.buffer[i++]=g;l.buffer[i++]=b;l.length=i;l.count++;
}
for(const side of [2,0]){
 const {zip,cloud}=await openPak(sources[side]),m=sources[side].matrix;
 let partial=Buffer.alloc(0),bytes=0,progress=0;
 for await(const chunk of await zip.openReadStreamPromise(cloud)){
  bytes+=chunk.length;
  if(bytes-progress>2e9){progress=bytes;console.log(side,Math.round(bytes/cloud.uncompressedSize*100)+'%',levels.reduce((s,l)=>s+l.count,0));}
  const a=partial.length?Buffer.concat([partial,chunk]):chunk,end=a.lastIndexOf(10);
  partial=a.subarray(end+1);
  let p=0;
  function num(){
   const neg=a[p]===45;if(neg)p++;let n=0,d=1,f=0;
   while(a[p]>=48&&a[p]<=57)n=n*10+a[p++]-48;
   if(a[p]===46){p++;while(a[p]>=48&&a[p]<=57){f=f*10+a[p++]-48;d*=10;}}
   p++;return (neg?-1:1)*(n+f/d);
  }
  while(p<end){
   const finish=a.indexOf(10,p),x=num(),z=num(),h=num()+m[11];
   const X=m[0]*x+m[1]*z+m[3]-188,Z=13-(m[4]*x+m[5]*z+m[7]);
   const l=levels.find(l=>h>l.y-.25&&h<l.y+2.3&&X>l.bounds[0]&&X<l.bounds[2]&&Z>l.bounds[1]&&Z<l.bounds[3]);
   if(l)add(l,X,Z,h,num(),num(),num());
   // Retain alternate rows from the source. Each retained sample is original XYZ/RGB.
   const next=a.indexOf(10,finish+1);p=next<0?end:next+1;
  }
 }
 zip.close();
}
for(const l of levels){fs.writeSync(l.fd,l.buffer,0,l.length);fs.closeSync(l.fd);console.log(l.id,l.count);}
fs.writeFileSync(output+'floors/index.json',JSON.stringify(levels.map(({fd,buffer,length,...l})=>l)));

