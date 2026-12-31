// Build once from the local point samples. These levels have no registered
// drawing. Their wall sections and estimated footprint stay separate from
// the university drawings used for U1 and U3.
import fs from 'node:fs';
import {resolve} from 'node:path';
import {bakeSamples} from './bake-floor-samples.mjs';
import {containsPoint} from '../public/wayfinding/navme-campus/stack-layout.js';

const publicRoot=new URL('../public/',import.meta.url);
const read=file=>JSON.parse(fs.readFileSync(new URL('wayfinding/navme-campus/interiors/'+file+'.json',publicRoot)));
const {UREC:building}=read('catalog'),sections=read('UREC');
const local=resolve(process.argv[2]||'campus.local','floors');
const levels=JSON.parse(fs.readFileSync(resolve(local,'index.json')));
for(const id of ['U2','U4','U5']){
  const source=levels.find(level=>level.id===id);
  const level=building.floors.find(level=>level.id===id);
  if(!source||level.dir||source.y!==level.elevation)throw Error('Check registration for '+id);
  const dir=new URL('campus-model/map-scans/'+id+'/',publicRoot);
  fs.mkdirSync(dir,{recursive:true});
  const raw=fs.readFileSync(resolve(local,id+'.raw'));
  if(raw.length!==15*source.count)throw Error('Incomplete samples '+id);
  const corners=building.rings.flat();
  const left=Math.floor(Math.min(...corners.map(p=>p[0])))-1;
  const top=Math.floor(Math.min(...corners.map(p=>p[1])))-1;
  const width=Math.ceil(Math.max(...corners.map(p=>p[0])))-left+1;
  const depth=Math.ceil(Math.max(...corners.map(p=>p[1])))-top+1;
  const frame={...building,center:[0,0]};
  const inside=(x,z)=>containsPoint(frame,{x,y:-z});
  const {photo,chunks,n}=await bakeSamples({id,raw,dir,width,depth,left,top,inside});
  if(!n)throw Error('Empty scan '+id);
  const sum=[0,0,0];
  let pixels=0;
  for(let i=0;i<photo.length;i+=4){
    if(photo[i+3]<240)continue;
    for(let k=0;k<3;k++)sum[k]+=photo[i+k];
    pixels++;
  }
  if(!pixels)throw Error('No floor pixels '+id);
  const floor='#'+sum.map(v=>Math.round(v/pixels).toString(16).padStart(2,'0')).join('');
  const estimate={id,finish:{floor,lower:'#546359',upper:'#b2acae'},walls:sections[id].walls,
    plates:building.rings.map(outline=>({outline}))};
  fs.writeFileSync(new URL('manifest.json',dir),JSON.stringify({chunks,count:n,spacing:.04,
    quantum:.004,width,depth,origin:[left,-.3,top],estimate}));
  console.log(id,n,'points',floor);
}
