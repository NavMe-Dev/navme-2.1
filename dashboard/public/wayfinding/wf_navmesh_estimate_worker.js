// Isolate Recast imports and route comparisons from rendering and touch input.
self.window=self;
importScripts('vendor/recast-navigation.js','wf_navmesh_route.js?v=center1');
const router=self.WFNavmeshRoute;
let queue=Promise.resolve();
self.onmessage=({data})=>{
  queue=queue.catch(()=>{}).then(async()=>{
    try{
      await router.load(data.url,data.meshKey);
      router.setElevatorsEnabled(data.profile==='step_free');
      const result=router.route(data.from,data.to,{corridor:data.corridor});
      self.postMessage({id:data.id,result:result.ok&&!result.partial?{time_s:Math.round(result.length_m/1.35),total_m:result.length_m,route:result}:null});
    }catch(error){self.postMessage({id:data.id,error:String(error.message||error)});}
  });
};
