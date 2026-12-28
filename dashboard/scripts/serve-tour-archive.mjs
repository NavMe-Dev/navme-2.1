// Read only the tour entries in the supplied archive and serve on loopback.
import {openPromise} from 'yauzl';
import http from 'node:http';
const zip=await openPromise(process.argv[2],{autoClose:false});
const files=new Map();
for await(const e of zip.eachEntry())if(!e.fileName.endsWith('/'))files.set(e.fileName,e);
const entry=[...files.keys()].find(f=>/(^|\/)index\.html$/.test(f));
if(!entry)throw Error('Tour index missing');
const root=entry.slice(0,-10);
const mime={js:'text/javascript',css:'text/css',html:'text/html; charset=utf-8',json:'application/json',webp:'image/webp',jpg:'image/jpeg',png:'image/png',mp3:'audio/mpeg',svg:'image/svg+xml',m4a:'audio/mp4'};
http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    const path=decodeURIComponent(url.pathname.slice(1))||'index.html';
    const e=files.get(root+path);
    if(!e||!['GET','HEAD'].includes(req.method))return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':mime[path.split('.').at(-1)]||'application/octet-stream','Content-Length':e.uncompressedSize,'Cache-Control':'private,max-age=3600'});
    if(req.method==='HEAD')return res.end();
    const stream=await zip.openReadStreamPromise(e);
    stream.on('error',()=>res.destroy());
    res.on('close',()=>stream.destroy());
    stream.pipe(res);
  }catch{res.destroy();}
}).listen(3015,'127.0.0.1',()=>console.log('Tour ready at http://127.0.0.1:3015/?mode=dollhouse'));
