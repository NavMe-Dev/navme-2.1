import fs from 'node:fs';import {fileURLToPath} from 'node:url';import sharp from 'sharp';import {bakeSamples} from './bake-floor-samples.mjs';import {output} from './campus-paks.mjs';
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
 const samples=plan.lines.flatMap(([x,z,u,v])=>[align(x,z),align(u,v)]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const lower=[],upper=[];
 for(const p of samples){while(lower.length>1&&cross(lower.at(-2),lower.at(-1),p)<=0)lower.pop();lower.push(p);}
 for(const p of samples.slice().reverse()){while(upper.length>1&&cross(upper.at(-2),upper.at(-1),p)<=0)upper.pop();upper.push(p);}
 const hull=lower.slice(0,-1).concat(upper.slice(0,-1));
 const inside=(x,z)=>hull.every((a,i)=>cross(a,hull[(i+1)%hull.length],[x,z])>=-.3*Math.hypot(a[0]-hull[(i+1)%hull.length][0],a[1]-hull[(i+1)%hull.length][1]));
 const raw=fs.readFileSync(output+'floors/'+c.id+'.raw');
 const {photo,chunks,n}=await bakeSamples({id:c.id,raw,dir,width,depth,left,top,inside});
 const path=plan.lines.map(([x,z,u,v])=>{const p=align(x,z),q=align(u,v);return 'M'+p.join(' ')+'L'+q.join(' ')}).join('');
 await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="'+[left,top,width,depth].join(' ')+'"><path d="'+path+'" stroke="#b8c4ce" fill="none" stroke-width=".08"/></svg>')).webp({lossless:true}).toFile(fileURLToPath(new URL('plan.webp',dir)));
 const labels=plan.rooms.map(([number,x,z])=>{const [X,Z]=align(x,z);
   const name=c.id==='U1'&&number==='112'?'Swimming pool':'';
   return {x:X,z:Z,name,number,covered:photo[(Math.floor((Z-top)*ppm)*W+Math.floor((X-left)*ppm))*4+3]>0};
 });
 const xs=hull.map(p=>p[0]),zs=hull.map(p=>p[1]);
 const center=[(Math.min(...xs)+Math.max(...xs))/2,0,(Math.min(...zs)+Math.max(...zs))/2];
 const viewSize=[Math.max(...xs)-Math.min(...xs)+6,Math.max(...zs)-Math.min(...zs)+6];
 fs.writeFileSync(new URL('manifest.json',dir),JSON.stringify({chunks,labels,count:n,spacing:.04,quantum:.004,width,depth,origin:[left,-.3,top],center,viewSize,fitScore:c.score}));
 console.log(c.id,n,width,depth);
}
fs.writeFileSync(new URL('catalog.json',out),JSON.stringify(catalog,null,2));

