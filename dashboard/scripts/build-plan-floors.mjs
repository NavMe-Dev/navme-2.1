import fs from 'node:fs';import {fileURLToPath} from 'node:url';import sharp from 'sharp';import {gzipSync} from 'node:zlib';import {output} from './campus-paks.mjs';
const out=new URL('../public/campus-model/plan-floors/',import.meta.url);
fs.mkdirSync(out,{recursive:true});
const configs=JSON.parse(fs.readFileSync(output+'plan-floor-fits.json'));
const drawings=JSON.parse(fs.readFileSync(output+'drawings.json'));
import {planFloorCatalog} from './plan-floor-catalog.mjs';
const scans=JSON.parse(fs.readFileSync(new URL('../architecture-v2/catalog.json',out)));
const catalog=planFloorCatalog(scans,configs);
const only=process.argv.find(arg=>arg.startsWith('--floor='))?.slice(8);
for(const c of catalog){
 if(!c.fit || process.argv.includes('--catalog-only') || (only && only!==c.id))continue;
 const dir=new URL(c.id+'/',out);fs.mkdirSync(dir,{recursive:true});
 const plan=drawings[c.plan],[tx,tz,s,a]=c.fit,ca=Math.cos(a),sa=Math.sin(a);
 const align=(x,z)=>[tx+s*(x*ca-z*sa),tz+s*(x*sa+z*ca)];
 // Center the sheet in its texture. The detached UREC wing would otherwise
 // push the east edge outside the 12-bit voxel index range.
 const ox=c.id==='U1'?Math.round(tx):0,oz=c.id==='U1'?Math.round(tz):0;
 const width=Math.ceil(Math.max(c.bounds[2]-c.bounds[0],plan.width*s+Math.abs(tx-ox)*2)+6);
 const depth=Math.ceil(Math.max(c.bounds[3]-c.bounds[1],plan.depth*s+Math.abs(tz-oz)*2)+6);
 const left=ox-width/2,top=oz-depth/2;
 if(width>163.84||depth>163.84)throw Error('Floor exceeds voxel bounds: '+c.id);
 const ppm=24,W=width*ppm,H=depth*ppm;
 const photo=Buffer.alloc(W*H*4),counts=new Uint8Array(W*H);
 const samples=plan.lines.flatMap(([x,z,u,v])=>[align(x,z),align(u,v)]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const lower=[],upper=[];
 for(const p of samples){while(lower.length>1&&cross(lower.at(-2),lower.at(-1),p)<=0)lower.pop();lower.push(p);}
 for(const p of samples.slice().reverse()){while(upper.length>1&&cross(upper.at(-2),upper.at(-1),p)<=0)upper.pop();upper.push(p);}
 const hull=lower.slice(0,-1).concat(upper.slice(0,-1));
 const inside=(x,z)=>hull.every((a,i)=>cross(a,hull[(i+1)%hull.length],[x,z])>=-.3*Math.hypot(a[0]-hull[(i+1)%hull.length][0],a[1]-hull[(i+1)%hull.length][1]));
 const raw=fs.readFileSync(output+'floors/'+c.id+'.raw');
 const capacity=1<<23,keys=new Uint32Array(capacity),vals=new Uint16Array(capacity*7);
 let filled=0;
 for(let i=0;i<raw.length;i+=15){
 const x=raw.readInt32LE(i)-left*1000,z=raw.readInt32LE(i+4)-top*1000,h=raw.readInt32LE(i+8)+300;
 if(x<0||z<0||x>=width*1000||z>=depth*1000||h<0||h>=2600)continue;
 const xi=Math.floor(x/40),zi=Math.floor(z/40),hi=Math.floor(h/40);
 const key=(xi*4096+zi)*128+hi+1;
 let slot=(Math.imul(xi,73856093)^Math.imul(zi,19349663)^Math.imul(hi,83492791))&(capacity-1);
 while(keys[slot]&&keys[slot]!==key)slot=(slot+1)&(capacity-1);
 if(!keys[slot]){keys[slot]=key;if(++filled>capacity*.8)throw Error('Too many voxels '+c.id);}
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
 const path=plan.lines.map(([x,z,u,v])=>{const p=align(x,z),q=align(u,v);return 'M'+p.join(' ')+'L'+q.join(' ')}).join('');
 await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="'+[left,top,width,depth].join(' ')+'"><path d="'+path+'" stroke="#b8c4ce" fill="none" stroke-width=".08"/></svg>')).webp({lossless:true}).toFile(fileURLToPath(new URL('plan.webp',dir)));
 const labels=plan.rooms.map(([number,x,z])=>{const [X,Z]=align(x,z);
   const name=c.id==='U1'&&number==='112'?'Swimming pool':'';
   return {x:X,z:Z,name,number,covered:photo[(Math.floor((Z-top)*ppm)*W+Math.floor((X-left)*ppm))*4+3]>0};
 });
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
 const xs=hull.map(p=>p[0]),zs=hull.map(p=>p[1]);
 const center=[(Math.min(...xs)+Math.max(...xs))/2,0,(Math.min(...zs)+Math.max(...zs))/2];
 const viewSize=[Math.max(...xs)-Math.min(...xs)+6,Math.max(...zs)-Math.min(...zs)+6];
 fs.writeFileSync(new URL('manifest.json',dir),JSON.stringify({chunks,labels,count:n,spacing:.04,quantum:.004,width,depth,origin:[left,-.3,top],center,viewSize,fitScore:c.score}));
 console.log(c.id,n,width,depth);
}
fs.writeFileSync(new URL('catalog.json',out),JSON.stringify(catalog,null,2));

