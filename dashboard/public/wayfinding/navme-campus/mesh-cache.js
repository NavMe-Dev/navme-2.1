// Geometry only: navigation edits and account data never enter this cache.
const pending=new Map();
export async function meshResponse(url){
  const key=new URL(url,import.meta.url).href;
  if(!pending.has(key))pending.set(key,(async()=>{
    let cache;
    try{cache=await caches.open('navme-geometry-v1');const hit=await cache.match(key);
      if(hit && Date.now()-Number(hit.headers.get('x-navme-cached-at'))<86400000)return hit;
    }catch{}
    const response=await fetch(key,{signal:AbortSignal.timeout(30000)});
    if(!response.ok || response.headers.get('content-type')?.includes('text/html'))throw Error('Geometry unavailable: '+key);
    if(cache){try{const headers=new Headers(response.headers);headers.set('x-navme-cached-at',String(Date.now()));
      // Stream the second branch into storage without delaying geometry decode.
      const stored=new Response(response.clone().body,{headers});
      cache.put(key,stored).catch(()=>{});
    }catch{/* Storage quota/private browsing must not block travel. */}}
    return response;
  })().finally(()=>pending.delete(key)));
  return (await pending.get(key)).clone();
}
