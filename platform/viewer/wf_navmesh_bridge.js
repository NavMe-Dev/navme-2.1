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
  var ready = false;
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

  /** slug: building slug. opts.modelToLL(x, y) -> [lon, lat]. opts.floors as above. */
  WF.initNavmesh = async function (slug, opts) {
    opts = opts || {};
    ready = false;
    profile = opts.profile || 'default';
    cfg = { explicitElevatorsOnly: slug === 'uncc-main-campus', floors: opts.floors || [], modelToLL: opts.modelToLL,
            levelYs: opts.levelYs || [], sweeps: opts.sweeps || [] };
    await ensureRuntime();
    var r = await fetch((window.WF_CONFIG?.apiBase || "/api/v1/public/") + "dashboard/buildings/" + encodeURIComponent(slug) + "/navmesh-url?profile=" + encodeURIComponent(profile),
                        { headers: opts.headers || {} });
    if (!r.ok) throw new Error("no navmesh for " + slug + " (" + r.status + ")");
    var nm = await r.json();
    // Local mesh overrides belong to this viewer's asset directory. Absolute
    // storage URLs continue to refer to the project's uploaded mesh.
    var meshUrl = /^\/[^/]+\.navmesh(?:\?.*)?$/.test(nm.url)
      ? new URL(nm.url.slice(1), document.baseURI).href : nm.url;
    await window.WFNavmeshRoute.load(meshUrl, slug + ':' + profile + ':' + meshUrl);
    if (slug === 'uncc-main-campus') {
      window.WFNavmeshRoute.setElevatorsEnabled(profile === 'step_free');
    }
    elevatorLinks = slug === 'uncc-main-campus' && profile === 'step_free'
      ? window.WFNavmeshRoute.getElevatorLinks() : [];
    WF.routeScanCopies = nm.route_scan_copies || {};
    ready = true;
    return nm;
  };

  WF.navmeshReady = function (requested) { return ready && (!requested || requested === profile); };

  // Refresh authored camera stops without reimporting the mesh or changing the
  // active routing profile. Every preview/walkthrough reads the shared record.
  WF.refreshRouteScanCopies = async function (slug, requested) {
    const base = (window.WF_CONFIG?.apiBase || "/api/v1/public/").replace(/\/?$/, "/");
    const response = await fetch(base + "dashboard/buildings/" + encodeURIComponent(slug) +
      "/navmesh-url?profile=" + encodeURIComponent(requested), {cache:"no-store"});
    if (!response.ok) throw new Error("Saved scanpoints could not be refreshed");
    const data = await response.json();
    const copies = data.route_scan_copies || {};
    if (requested === profile) WF.routeScanCopies = copies;
    return copies;
  };

  // Compare alternatives in a disposable router so ETA requests never change
  // the active mesh used by navigation or a running preview.
  var estimateQueue = Promise.resolve();
  var estimateCache = new Map();
  WF.estimateProfile = function (slug, from, to, requested) {
    var key = JSON.stringify([slug,from,to,requested]);
    if(estimateCache.has(key))return estimateCache.get(key);
    var task = estimateQueue.then(async function () {
      await ensureRuntime();
      var router = window.WFNavmeshRoute.createRouter();
      try {
        var response = await fetch((window.WF_CONFIG?.apiBase || '/api/v1/public/') + 'dashboard/buildings/' + encodeURIComponent(slug) + '/navmesh-url?profile=' + requested);
        if(!response.ok)throw new Error('Route unavailable');
        var info=await response.json();
        var url=/^\/[^/]+\.navmesh(?:\?.*)?$/.test(info.url)?new URL(info.url.slice(1),document.baseURI).href:info.url;
        await router.load(url,key);
        if(slug==='uncc-main-campus')router.setElevatorsEnabled(requested==='step_free');
        var result=router.route(from,to);
        if(!result.ok || result.partial)return null;
        return {time_s:Math.round(result.length_m/1.35),total_m:result.length_m};
      } finally {router.dispose();}
    });
    estimateQueue=task.catch(function () {});
    estimateCache.set(key,task);
    if(estimateCache.size>8)estimateCache.delete(estimateCache.keys().next().value);
    task.catch(function () {estimateCache.delete(key);});
    return task;
  };

  /**
   * Route between two {x,y,z} Matterport-SDK points, purely on the navmesh.
   * Returns the viewer-shaped result plus `steps` (turn-by-turn) and the raw `path`.
   */
  WF.routeNavmesh = function (from, to) {
    if (!ready) return null;
    var r = window.WFNavmeshRoute.route(from, to);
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
