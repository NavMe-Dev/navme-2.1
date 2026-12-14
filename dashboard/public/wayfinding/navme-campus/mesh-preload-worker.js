import {meshResponse} from './mesh-cache.js';
self.onmessage=async({data:{urls}})=>{
  let next=0,loaded=0,failed=0;
  await Promise.all(Array.from({length:2},async()=>{
    while(next<urls.length){const url=urls[next++];try{await meshResponse(url);loaded++;}catch{failed++;}
      self.postMessage({loaded,failed,total:urls.length});}
  }));
  self.postMessage({done:true,loaded,failed,total:urls.length});
};
