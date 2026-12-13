import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadEnv} from 'vite';
import {applyMeshDelta} from '../src/services/mesh-delta.mjs';

const limit=128*1024*1024;
const prefix='/storage/v1/object/public/project-media/';
export function localMeshSave(){
  return {name:'local-mesh-save',configureServer(server){
    const env=loadEnv(server.config.mode,server.config.root,'VITE_');
    const configured=env.VITE_STORAGE_SUPABASE_URL || env.VITE_SUPABASE_URL;
    if(!configured)return;
    const origin=new URL(configured).origin;
    server.middlewares.use('/__navme-mesh-save',async(req,res)=>{
      try{
        const client=new URL(req.headers.origin || 'about:blank');
        if(req.method!=='POST'||client.host!==req.headers.host||!['localhost','127.0.0.1','[::1]'].includes(client.hostname)){
          res.statusCode=403;res.end('Local editor required');return;
        }
        const target=req.headers['x-mesh-path'], digest=req.headers['x-mesh-digest'];
        if(!/^[\w.-]+\/navmesh(?:_stepfree)?\/[\w.-]+\.navmesh$/.test(target)||!/^\w{64}$/.test(digest)||target.split('/').some(p=>p==='.'||p==='..'))throw Error('Invalid mesh path');
        const chunks=[];let count=0;
        for await(const chunk of req){count+=chunk.length;if(count>limit)throw Error('Mesh exceeds local memory limit');chunks.push(chunk);}
        let edits=Buffer.concat(chunks);
        if(req.headers['x-mesh-encoding']==='gzip')edits=gunzipSync(edits,{maxOutputLength:limit});
        let base=Buffer.alloc(0);
        if(req.headers['x-mesh-base']){
          const url=new URL(req.headers['x-mesh-base']);
          if(url.origin!==origin||!url.pathname.startsWith(prefix)||url.username||url.password)throw Error('Invalid base mesh URL');
          const old=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(45000)});
          if(!old.ok)throw Error('Previous mesh download failed ('+old.status+')');
          base=Buffer.from(await old.arrayBuffer());
          if(base[0]===31&&base[1]===139)base=gunzipSync(base,{maxOutputLength:limit});
        }
        const bytes=applyMeshDelta(base,edits,limit);
        if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Mesh version changed. The stored mesh was left intact.');
        const body=gzipSync(bytes),url=origin+'/storage/v1/object/project-media/'+target;
        const key=req.headers.apikey;
        if(typeof key!=='string'||!key)throw Error('Missing storage credentials');
        let err;
        for(let attempt=0;attempt<3;attempt++){
          let response;
          try{response=await fetch(url,{method:'POST',redirect:'error',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/gzip','x-upsert':'true'},body,signal:AbortSignal.timeout(90000)});}
          catch(e){err=Error('Storage connection failed: '+(e.cause?.code||e.message));}
          if(response?.ok){res.end('Saved');return;}
          if(response){err=Error('Storage upload '+response.status+': '+(await response.text()).slice(0,360));if(response.status<500&&response.status!==429)break;}
          if(attempt<2)await new Promise(r=>setTimeout(r,400*(attempt+1)));
        }
        throw err;
      }catch(error){res.statusCode=502;res.end(error.message);}
    });
  }};
}
