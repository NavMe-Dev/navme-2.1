import {openPromise} from 'yauzl';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const output = fileURLToPath(new URL('../campus.local/',import.meta.url));
// Z-up registration from the published UNCC kit/triple.json (row-major).
export const sources = [
  {id:'kQBN52JqFE9', name:'Main campus', matrix:[1,0,0,0, 0,1,0,0, 0,0,1,0]},
  {id:'kqzB666qJuL', name:'Craver Road', matrix:[
    .9999996381475322,.00085070841344343,0,177.2943984066232,
    -.00085070841344343,.9999996381475322,0,-170.6881113177205,0,0,1,2.0985973335083536]},
  {id:'aiYgdHWfRVo', name:'Lift and ramp', matrix:[
    .707757865737071,-.7064550965824411,0,177.30321535444602,
    .7064550965824411,.7077578657370711,0,19.628567710208465,0,0,1,.3944769974967257]}
];

export async function openPak(source) {
  const dir=process.env.MATTERPAK_DIR || 'D:/matterpak';
  const file=fs.readdirSync(dir).find(name=>name.endsWith(source.id+'.zip'));
  if (!file) throw Error('Missing MatterPak for '+source.name);
  const zip=await openPromise(path.join(dir,file),{autoClose:false});
  const textures=new Map();
  let obj,cloud;
  for await (const entry of zip.eachEntry()) {
    const match=/^[0-9a-f]{32}_(\d+)\.jpg$/i.exec(entry.fileName);
    if (match) textures.set(Number(match[1]),entry);
    if (entry.fileName.endsWith('.obj')) obj=entry;
    if (entry.fileName==='cloud.xyz') cloud=entry;
  }
  if (!obj || !textures.size) throw Error('Incomplete MatterPak for '+source.name);
  return {zip,textures,obj,cloud};
}

export function serveCampusTextures(server) {
  const archives=new Map();
  server.httpServer?.once('close',()=>{
    for(const pending of archives.values()) pending.then(pak=>pak.zip.close(),()=>{});
  });
  server.middlewares.use('/__campus-texture',async(req,res)=>{
    const match=/^\/([012])\/(\d+)\.jpg$/.exec(req.url);
    if (!match || req.method!=='GET' || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      res.writeHead(404).end();
      return;
    }
    const side=Number(match[1]);
    try {
      if(!archives.has(side))archives.set(side,openPak(sources[side]));
      const {zip,textures}=await archives.get(side);
      const entry=textures.get(Number(match[2]));
      if(!entry)return res.writeHead(404).end();
      const stream=await zip.openReadStreamPromise(entry);
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':entry.uncompressedSize,'Cache-Control':'private, max-age=3600'});
      stream.on('error',()=>res.destroy());
      res.on('close',()=>stream.destroy());
      stream.pipe(res);
    }catch(error){
      archives.delete(side);
      res.writeHead(503).end('MatterPak unavailable');
    }
  });
}
