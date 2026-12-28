// A first-floor-only point cloud. Stored world axes are east, up, south in meters.
import fs from 'node:fs';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {output} from './campus-paks.mjs';
const dir=fileURLToPath(new URL('../public/campus-model/union-first/',import.meta.url));
fs.mkdirSync(dir,{recursive:true});
const plan=JSON.parse(fs.readFileSync(output+'drawings.json')).S01;
const [tx,tz,sx,sz,angle]=JSON.parse(fs.readFileSync(output+'union-first-fit.json'));
const ca=Math.cos(angle),sa=Math.sin(angle);
function align(x,z){return [tx+x*sx*ca-z*sz*sa,tz+x*sx*sa+z*sz*ca];}
// Trace only the outer crop on the registered drawing. The interior has no
// synthetic walls or floor coverage, including in unvisited rooms.
const hull=[[21,570],[170,418],[47,299],[108,236],[51,193],[136,109],[157,131],[184,104],[157,78],[193,42],[226,75],[204,97],[215,106],[287,55],[332,55],[332,25],[394,25],[394,12],[414,12],[414,25],[456,25],[456,9],[492,9],[492,24],[539,24],[539,10],[574,10],[574,25],[625,25],[625,10],[657,10],[657,25],[708,25],[708,10],[744,10],[744,25],[784,25],[784,12],[805,12],[805,25],[865,25],[865,57],[910,57],[910,258],[1007,355],[974,390],[1009,424],[972,464],[1007,501],[1034,478],[1126,591],[871,846],[752,726],[699,726],[699,749],[659,749],[659,728],[531,728],[531,747],[491,747],[491,727],[450,727],[328,846]];
// Use the main Union outline, excluding neighboring outdoor scans.
const poly=hull.map(([x,z])=>[x/10-60,z/10-53]);
const width=3840,height=3072,ppm=32;
const X=x=>Math.floor((x+60)*ppm),Z=z=>Math.floor((z+53)*ppm);
const crop=new Uint8Array(width*height);
for(let j=0;j<height;j++){
  const z=j/ppm-53,cross=[];
  for(let i=0;i<poly.length;i++){
    const [a,b]=poly[i],[c,d]=poly[(i+1)%poly.length];
    if((b>z)!==(d>z))cross.push(X(a+(c-a)*(z-b)/(d-b)));
  }
  cross.sort((a,b)=>a-b);
  for(let k=1;k<cross.length;k+=2)crop.fill(1,j*width+cross[k-1]-4,j*width+cross[k]+4);
}
const source=fs.readFileSync(output+'union-first.xyzbin');
const photo=Buffer.alloc(width*height*4),hits=new Uint8Array(width*height);
const cloud=Buffer.allocUnsafe(source.length);
let count=0;
for(let i=0;i<source.length;i+=10){
  const x=source.readUInt16LE(i)*.002-60,z=39-source.readUInt16LE(i+2)*.002,h=source.readUInt16LE(i+4)*.002-.59;
  const j=Z(z)*width+X(x);
  if(!crop[j]||h>2.26||h<-.43)continue;
  const radius=Math.hypot(x+.1,z+.12);
  const base=radius<8.1?-.29:0;
  if(h-base<.075&&h-base>-.155){
    if(hits[j]<source[i+9]){
      hits[j]=source[i+9];
      for(let k=0;k<3;k++)photo[4*j+k]=source[i+6+k];
      photo[4*j+3]=255;
    }
    if(h-base<.05)continue;
  }
  if(h<base-.12||source[i+9]<2)continue;
  const p=count++*10;
  cloud.writeUInt16LE(source.readUInt16LE(i),p);
  cloud.writeUInt16LE(source.readUInt16LE(i+4),p+2);
  cloud.writeUInt16LE(46000-source.readUInt16LE(i+2),p+4);
  cloud[p+6]=source[i+6];cloud[p+7]=source[i+7];cloud[p+8]=source[i+8];cloud[p+9]=source[i+9];
}
// Close only sub-pixel sampling gaps. Larger blank areas show plan linework.
const raw={width,height,channels:4};
const blur=await sharp(photo,{raw}).blur(1.35).raw().toBuffer();
for(let j=0;j<hits.length;j++){
  const p=j*4;
  if(!hits[j]&&blur[p+3]>15){
    for(let k=0;k<3;k++)photo[p+k]=blur[p+k];
    photo[p+3]=Math.min(255,blur[p+3]*5);
  }
}
await sharp(photo,{raw}).webp({quality:94,alphaQuality:96}).toFile(dir+'floor.webp');
const lines=plan.lines.map(([a,b,c,d])=>{
  const [x,z]=align(a,b),[u,v]=align(c,d);
  return 'M'+x.toFixed(3)+' '+z.toFixed(3)+'L'+u.toFixed(3)+' '+v.toFixed(3);
}).join('');
const outline=poly.map(p=>p.join(',')).join(' ');
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="-60 -53 120 96"><polygon points="'+outline+'" fill="#22272c"/><path d="'+lines+'" stroke="#bac6cd" fill="none" stroke-width=".072" stroke-linecap="round"/></svg>';
await sharp(Buffer.from(svg)).webp({lossless:true}).toFile(dir+'plan.webp');
const names={110:'Starbucks',112:'Barnes & Noble',140:'Union Square',143:'Wendy’s',150:'Norm’s'};
const labels=plan.rooms.map(([number,u,v])=>{
  const [x,z]=align(u,v);
  let total=0,filled=0;
  for(let a=-24;a<=24;a++)for(let b=-24;b<=24;b++){
    const j=(Z(z)+b)*width+X(x)+a;
    total++;if(photo[j*4+3]>120)filled++;
  }
  return {x,z,number,name:names[number]||'',covered:filled/total>.21};
});
labels.unshift({x:0,z:0,name:'Rotunda',number:'',covered:true});
// Neighborhood occupancy at 10 cm drives filtering and subtle directional shading.
const field=new Uint8Array(1200*960*31);
function key(i){
  return ((Math.floor(cloud.readUInt16LE(i+4)/50)*1200+Math.floor(cloud.readUInt16LE(i)/50))*31+Math.floor(cloud.readUInt16LE(i+2)/50));
}
for(let i=0;i<count*10;i+=10){
  const j=key(i);if(field[j]<255)field[j]++;
}
const selected=new Uint32Array(count);
let keep=0;
for(let i=0;i<count*10;i+=10){
  const k=key(i);
  const x=field[k+31]+field[k-31],z=field[k+37200]+field[k-37200],y=field[k+1]+field[k-1];
  if((x+y+z+field[k])<6)continue;
  const light=y<Math.min(x,z)?1:x<z?.83:.95;
  cloud[i+9]=Math.round(255*light);
  selected[keep++]=i;
}
// Deterministic interleaving gives each progressive pass coverage of the entire building.
let seed=739;
for(let i=keep-1;i>0;i--){
  seed=seed*16807%2147483647;
  const j=Math.floor(seed/2147483647*(i+1)),tmp=selected[i];
  selected[i]=selected[j];selected[j]=tmp;
}
const chunks=[];
for(let start=0;start<keep;){
  const n=Math.min(keep-start,start===0?300000:500000);
  const part=Buffer.allocUnsafe(n*10);
  for(let j=0;j<n;j++){
    const i=selected[start+j];
    for(let k=0;k<10;k++)part[j*10+k]=cloud[i+k];
  }
  const file='points-'+chunks.length+'.bin';
  fs.writeFileSync(dir+file,gzipSync(part,{level:3}));
  chunks.push({file,n});start+=n;
}
fs.writeFileSync(dir+'manifest.json',JSON.stringify({labels,chunks,count:keep,spacing:.036,width:120,depth:96,center:[0,0,-5]}));
console.log({raw:source.length/10,count,keep,files:chunks.length,covered:labels.filter(l=>l.covered).length});

