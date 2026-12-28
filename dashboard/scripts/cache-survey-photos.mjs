// Intermediate photo cache for local reconstruction, outside the web root.
import {openPak,sources,output} from './campus-paks.mjs';
import {buffer} from 'node:stream/consumers';
import sharp from 'sharp';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
sharp.cache(false);
sharp.concurrency(1);
const dir=output+'photo-cache/';
fs.mkdirSync(dir,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(output+'surface/manifest.json'));
for(const source of [manifest[2],manifest[0],manifest[1]]){
  const {zip,textures}=await openPak(sources[source.side]);
  const priority=new Set();
  for(const tile of source.tiles){
    if(!tile.count||tile.min[0]>240000||tile.max[0]<133000||tile.min[1]>55000||tile.max[1]<-26000||tile.min[2]>2520||tile.max[2]<-120)continue;
    const data=gunzipSync(fs.readFileSync(output+'surface/'+tile.id+'.gz'));
    for(let i=39;i<data.length;i+=42)priority.add(data.readUInt16LE(i));
  }
  const jobs=[...textures.entries()].sort(([a],[b])=>Number(priority.has(b))-Number(priority.has(a))).values();
  let done=0;
  async function work(){
    for(const [id,entry] of jobs){
      const file=dir+source.side+'-'+id+'.jpg';
      if(!fs.existsSync(file)){
        const bytes=await buffer(await zip.openReadStreamPromise(entry));
        await sharp(bytes).resize(768,768,{fit:'fill',kernel:'linear'}).jpeg({quality:92}).toFile(file+'.tmp');
        fs.renameSync(file+'.tmp',file);
      }
      if(++done%1000===0)console.log(source.name,done);
    }
  }
  try{await Promise.all([work(),work(),work()]);}finally{zip.close();}
  console.log(source.name,done,'cached');
}
