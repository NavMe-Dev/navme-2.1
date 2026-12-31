// Offline build. Clip registered architectural wall runs against the complete
// scan, including points not streamed to phones. Never synthesize scan colors.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import {clipWalls} from './clip-plan-walls.mjs';

const root=new URL('../public/campus-model/',import.meta.url);
const read=path=>JSON.parse(readFileSync(new URL(path,root),'utf8'));
const target=new URL('plan-walls/',root);
mkdirSync(target,{recursive:true});
// Sample measured surfaces offline so all devices use the same colors,
// even if a phone loads only a subset of the point chunks.
function samples(){
  const rgb=[[],[],[]];
  return {
    add(r,g,b){
      if(Math.max(r,g,b)<32||Math.min(r,g,b)>242)return;
      rgb[0].push(r);rgb[1].push(g);rgb[2].push(b);
    },
    color(percentile,scale=1){
      if(!rgb[0].length)throw Error('Missing surface color samples');
      return '#'+rgb.map(a=>{
        a.sort((x,y)=>x-y);
        return Math.round(a[Math.floor(a.length*percentile)]*scale).toString(16).padStart(2,'0');
      }).join('');
    }
  };
}
async function scanFinishes(dir,columns,id,width,left){
  const floor=samples(),lobby=samples(),lower=samples(),upper=samples();
  // The U3 court edge is 15 m east of the registered local origin.
  const boundary=id==='U3'?(15-left)/width:null;
  const {data:rgba,info}=await sharp(fileURLToPath(new URL(dir+'floor.webp',root))).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  for(let i=0;i<rgba.length;i+=44){
    const east=boundary!==null&&((i/4)%info.width)/info.width>=boundary;
    if(rgba[i+3]>205)(east?lobby:floor).add(rgba[i],rgba[i+1],rgba[i+2]);
  }
  for(const column of columns.values()){
    // Require points in six or more 25 cm height bands to favor vertical
    // partitions over furniture, people, and isolated points.
    if(column.filter(Boolean).length<6)continue;
    column.forEach((rgb,band)=>(band<4?lower:upper).add(...rgb));
  }
  // Match the viewer's 0xe4e4e4 tint on the floor photograph.
  const finish={floor:floor.color(.5,.89),lower:lower.color(.36),upper:upper.color(.65)};
  if(boundary!==null)finish.lobby={boundary,color:lobby.color(.5,.89)};
  return finish;
}
for(const {id,dir,building,model} of read('plan-floors/catalog.json')){
  if(model)continue;
  const source=read('../wayfinding/navme-campus/interiors/'+building+'.json')[id];
  if(source.source!=='plan')continue;
  const {width,depth,origin=[-60,-.59,-53],quantum=.002,chunks}=read(dir+'manifest.json');
  const rate=6,w=width*rate,h=depth*rate;
  const alpha=await sharp(fileURLToPath(new URL(dir+'floor.webp',root)))
    .extractChannel(3).resize(w,h,{fit:'fill',kernel:'linear'}).raw().toBuffer();
  const hits=new Uint8Array(w*h);
  const union=building==='Student-Union',columns=new Map();
  for(const {file,n} of chunks){
    const buf=gunzipSync(readFileSync(new URL(dir+file,root)));
    if(buf.length!==n*10)throw Error('Bad point chunk '+id);
    for(let i=0;i<buf.length;i+=10){
      const y=buf.readUInt16LE(i+2)*quantum+origin[1];
      if(y<.15||y>2.2)continue;
      const x=Math.floor(buf.readUInt16LE(i)*quantum*rate);
      const z=Math.floor(buf.readUInt16LE(i+4)*quantum*rate);
      if(x>=w||z>=h)continue;
      const j=z*w+x;
      if(hits[j]<255)hits[j]++;
      if(!union){
        if(!columns.has(j))columns.set(j,[]);
        columns.get(j)[Math.floor(y*4)]=[buf[i+6],buf[i+7],buf[i+8]];
      }
    }
  }
  // A local neighborhood protects measured walls and filled floors, while
  // rejecting isolated samples in otherwise empty rooms.
  const mask=new Uint8Array(w*h);
  for(let z=2;z<h-2;z++)for(let x=2;x<w-2;x++){
    let walls=0,floor=0;
    for(let v=-2;v<=2;v++)for(let u=-2;u<=2;u++){
      const at=(z+v)*w+x+u;
      if(hits[at]>=3)walls++;
      if(alpha[at]>70)floor++;
    }
    mask[z*w+x]=+(walls>=3||floor>=7);
  }
  const covered=(x,z)=>mask[Math.floor((z-origin[2])*rate)*w+Math.floor((x-origin[0])*rate)];
  const walls=clipWalls(source.walls,covered);
  if(!walls.length)throw Error('No projected walls for '+id);
  const finish=union
    ?{floor:'#525662',lower:'#202d49',upper:'#c79e68'}
    :await scanFinishes(dir,columns,id,width,origin[0]);
  writeFileSync(new URL(id+'.json',target),JSON.stringify({id,finish,walls})+'\n');
  console.log(id,walls.length/4,'segments from',source.walls.length/4);
}
