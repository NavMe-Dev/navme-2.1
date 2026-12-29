/* Bridges the pure-Recast navmesh router into the public viewer, as window.WFNav.
 *
 * WFRouting.route() is the old sweep-graph router (ngraph over doors/corridors/stairs).
 * WFNav.routeNavmesh() below computes the route ONLY on the building's Recast navmesh —
 * the same mesh and the same computePath the AR app uses — and then shapes the result
 * so the viewer's existing map-drawing code can consume it unchanged.
 *
 * The navmesh path is never modified to fit that shape: floors are assigned by reading
 * each point's height, and lon/lat is a straight projection of the point. Guidance is
 * derived afterwards and cannot feed back into the geometry.
 */
(function () {
  "use strict";
  // Own namespace: window.WF is the viewer's app object (created later by wf-boot.js),
  // so attaching here would be silently overwritten.
  var WF = window.WFNav = window.WFNav || {};
  var cfg = null;          // { floors:[{id,label,elevation}], modelToLL(x,y) }
  const entrances={"23527c94-d87d-44a6-a87f-a79bb5314261":{"x":177.5,"y":0.4,"z":-6.6},"triple-uncc-lift-ramp-50":{"x":178.2,"y":0.4,"z":-21.4}};
  var ready = false;
  let activeMeshKey;
  function meshKey(slug,profile,url,info){
    return JSON.stringify([slug,profile,url,info.revision??null]);
  }
  function routeKey(key,from,to){
    return JSON.stringify([key,from.x,from.y,from.z,to.x,to.y,to.z]);
  }
  var profile = 'default';
  var elevatorLinks = [];
  var runtimePromise = null;

  function ensureRuntime() {
    if (window.NavMeshRT) return Promise.resolve();
    if (runtimePromise) return runtimePromise;
    runtimePromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "vendor/recast-navigation.js";
      script.async = true;
      script.onload = function () { window.NavMeshRT ? resolve() : reject(new Error("recast runtime unavailable")); };
      script.onerror = function () { reject(new Error("recast runtime download failed")); };
      document.head.appendChild(script);
    });
    return runtimePromise;
  }


  // Static GCU deployments use the same public metadata record as Studio.
  // Never substitute an old publication mesh when its active upload is missing.
  async function meshRecord(slug,requested,headers={}){
    const record=await campusRecord(slug,requested,headers);
    if(record.combinedPublished)return record;
    const profiles=await (await fetch('/triple/profiles.json',{cache:'no-store'})).json();
    const selected=profiles.find(row=>row.id===(requested==='step_free'?'step_free':'default'));
    if(!selected?.media_url)throw new Error('The combined '+requested+' mesh has not been published.');
    return {...record,url:selected.media_url,profile:selected.id,revision:selected.revision};
  }
  async function campusRecord(slug,requested,headers={}){
    const source=window.WF_SUPABASE;
    if(source?.navmeshProject && source.buildingSlug===slug){
      const query=new URLSearchParams({select:'media_url,label,metadata',poi_type:'eq.'+source.navmeshProject,is_active:'eq.true',media_type:'eq.'+(requested==='step_free'?'navmesh_stepfree':'navmesh'),order:'created_at.desc,id.desc',limit:'1'});
      const response=await fetch(source.url.replace(/\/$/,'')+'/navme_media?'+query,{cache:'no-store',headers:{apikey:source.anonKey,Authorization:'Bearer '+source.anonKey}});
      if(!response.ok)throw new Error('The saved '+requested+' mesh could not be checked ('+response.status+'). Retry when connected.');
      const rows=await response.json(),row=rows[0];
      if(!row?.media_url)throw new Error('No active '+requested+' mesh. Save or activate that mesh in Access.');
      return {url:row.media_url,label:row.label,profile:requested,poi_type:source.navmeshProject,combinedPublished:row.metadata?.mapset==='uncc-abc' && !!row.metadata?.editor_published,editorPublished:!!row.metadata?.editor_published,route_scan_copies:row.metadata?.route_scan_copies||{}};
    }
    const base=(window.WF_CONFIG?.apiBase||'/api/v1/public/').replace(/\/?$/,'/');
    const response=await fetch(base+'dashboard/buildings/'+encodeURIComponent(slug)+'/navmesh-url?profile='+encodeURIComponent(requested),{cache:'no-store',headers});
    if(!response.ok)throw new Error('No navmesh for '+slug+' ('+response.status+')');
    return response.json();
  }

  /** slug: building slug. opts.modelToLL(x, y) -> [lon, lat]. opts.floors as above. */
  WF.initNavmesh = async function (slug, opts) {
    opts = opts || {};
    ready = false;
    profile = opts.profile || 'default';
    cfg = { slug, explicitElevatorsOnly: true, floors: opts.floors || [], modelToLL: opts.modelToLL,
            levelYs: opts.levelYs || [], sweeps: opts.sweeps || [] };
    await ensureRuntime();
    var nm = await meshRecord(slug,profile,opts.headers||{});
    // Local mesh overrides belong to this viewer's asset directory. Absolute
    // storage URLs continue to refer to the project's uploaded mesh.
    var meshUrl = /^\/[^/]+\.navmesh(?:\?.*)?$/.test(nm.url)
      ? new URL(nm.url.slice(1), document.baseURI).href : nm.url;
    activeMeshKey=meshKey(slug,profile,meshUrl,nm);
    await window.WFNavmeshRoute.load(meshUrl,activeMeshKey);
    window.WFNavmeshRoute.setElevatorsEnabled(profile === 'step_free');
    // Normal routes may need an elevator if the saved stair surface is broken.
    // Keep those links available for lift instructions and the camera preview.
    elevatorLinks = window.WFNavmeshRoute.getElevatorLinks();
    WF.routeScanCopies = nm.route_scan_copies || {};
    ready = true;
    return nm;
  };

  WF.navmeshReady = function (requested) { return ready && (!requested || requested === profile); };

  // Refresh authored camera stops without reimporting the mesh or changing the
  // active routing profile. Every preview/walkthrough reads the shared record.
  WF.refreshRouteScanCopies = async function (slug, requested) {
    const data = await meshRecord(slug,requested);
    const copies = data.route_scan_copies || {};
    if (requested === profile) WF.routeScanCopies = copies;
    return copies;
  };

  let estimateWorker=null,workerFailed=false,workerId=0;
  const workerJobs=new Map();
  function stopWorker(error){
    estimateWorker?.terminate();estimateWorker=null;workerFailed=true;
    for(const job of workerJobs.values()){clearTimeout(job.timer);job.reject(error);}
    workerJobs.clear();
  }
  function workerEstimate(url,from,to,requested,corridor,meshKey){
    if(workerFailed || typeof Worker==='undefined')return null;
    try{
      if(!estimateWorker){
        estimateWorker=new Worker(new URL('wf_navmesh_estimate_worker.js?v=center1',document.baseURI));
        estimateWorker.onmessage=({data})=>{const job=workerJobs.get(data.id);if(!job)return;clearTimeout(job.timer);workerJobs.delete(data.id);data.error?job.reject(new Error(data.error)):job.resolve(data.result);};
        estimateWorker.onerror=()=>stopWorker(new Error('Route comparison worker unavailable'));
      }
      return new Promise((resolve,reject)=>{
        const id=++workerId,timer=setTimeout(()=>stopWorker(new Error('Route comparison timed out')),45000);
        workerJobs.set(id,{resolve,reject,timer});
        estimateWorker.postMessage({id,url,from,to,profile:requested,corridor,meshKey});
      });
    }catch(error){stopWorker(error);return null;}
  }

  // Compare alternatives in a disposable router so ETA requests never change
  // the active mesh used by navigation or a running preview.
  var estimateQueue = Promise.resolve();
  var estimateCache = new Map();
  // Retain the calculated path for upcoming journey legs. The active mesh
  // is still checked at handoff, and a miss falls back to the live router.
  function remember(key,estimate){
    if(!estimate)return null;
    estimateCache.set(key,estimate);
    if(estimateCache.size>24)estimateCache.delete(estimateCache.keys().next().value);
    return {total_m:estimate.total_m,time_s:estimate.time_s};
  }
  WF.estimateProfile = function (slug, from, to, requested, fromId, toId) {
    from=entrances[fromId]??from;to=entrances[toId]??to;
    const corridor=null;

    // Re-resolve the uploaded mesh on every comparison; uploads replace its URL.
    var task = estimateQueue.then(async function () {
      await ensureRuntime();
      var router = window.WFNavmeshRoute.createRouter();
      try {
        var info=await meshRecord(slug,requested);
        var url=/^\/[^/]+\.navmesh(?:\?.*)?$/.test(info.url)?new URL(info.url.slice(1),document.baseURI).href:info.url;
        const key=meshKey(slug,requested,url,info);
        const versionKey=routeKey(key,from,to);
        if(estimateCache.has(versionKey))return remember(versionKey,estimateCache.get(versionKey));
        const background=workerEstimate(url,from,to,requested,corridor,key);
        if(background)return remember(versionKey,await background);
        await new Promise(resolve=>setTimeout(resolve,0));
        await router.load(url,key);
        router.setElevatorsEnabled(requested==='step_free');
        var result=router.route(from,to,{corridor});
        if(!result.ok || result.partial)return null;
        return remember(versionKey,{time_s:Math.round(result.length_m/1.35),total_m:result.length_m,route:result});
      } finally {router.dispose();}
    });
    estimateQueue=task.catch(function () {});
    return task;
  };

  /**
   * Route between two {x,y,z} Matterport-SDK points, purely on the navmesh.
   * Returns the viewer-shaped result plus `steps` (turn-by-turn) and the raw `path`.
   */
  WF.routeNavmesh = function (from, to, fromId, toId) {
    from=entrances[fromId]??from;to=entrances[toId]??to;
    if (!ready) return null;
    const prepared=estimateCache.get(routeKey(activeMeshKey,from,to))?.route;
    // Guidance and image annotations can mutate their copy of the path.
    var r = prepared ? {...prepared,path:prepared.path.map(p=>({...p}))} : window.WFNavmeshRoute.route(from,to);
    if (!r.ok) return { error: r.error };

    var floors = (cfg && cfg.floors) || [];
    var toLL = cfg && cfg.modelToLL;
    // SDK is Y-up; model space is Z-up and the mapping for this building is
    // model = (x, -z, y). The y negation matters: without it the route lands south of
    // the building instead of inside it (verified against the POI footprint).
    var pts = r.path.map(function (p) {
      var f = window.WFNavmeshRoute.floorAt(p.y, floors);
      return { x: p.x, y: -p.z, z: p.y, floor: f ? f.id : null,
               lonlat: toLL ? toLL(p.x, -p.z) : null };
    });

    // ONE leg holding every point. Splitting per floor meant the map drew only the
    // leg for the active floor, which visually cut the route in half. The route is a
    // single continuous path on one navmesh and is always drawn whole; floor is left
    // null so no floor filter can drop it.
    var legs = [{ floor: null, outdoor: false, points: pts }];

    var steps = window.WFNavmeshRoute.guidance(r.path, {
      elevatorLinks: elevatorLinks,
      explicitElevatorsOnly: cfg.explicitElevatorsOnly,
      floors: floors, levelYs: (cfg && cfg.levelYs) || [],
      sweeps: (cfg && cfg.sweeps) || []     // nearest Matterport sweep per step
    });

    return {
      source: "navmesh",
      total_m: r.length_m,
      time_s: Math.round(r.length_m / 1.35),
      legs: legs,
      navPath: pts,
      smoothed: pts,
      nodes: pts,
      links: [],
      sweep_ids: [],            // not derivable from the mesh; tour nav falls back
      steps: steps,
      path: r.path,
      start_gap_m: r.start_gap_m, end_gap_m: r.end_gap_m, partial: r.partial
    };
  };
})();
