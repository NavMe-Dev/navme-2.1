/* Lightweight public runtime for ?mp=1.
 * Matterport owns all rendering, so this deliberately does not load ArcGIS.
 * It provides the small wf interface ui.js needs plus search/POIs/routing. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const J = u => fetch(u.startsWith('/api/v1/public/')
    ? (window.WF_CONFIG?.apiBase || '/api/v1/public/').replace(/\/?$/, '/') + u.slice('/api/v1/public/'.length) : u).then(r => { if (!r.ok) throw new Error("Data request failed (" + r.status + ")"); return r.json(); });
  const R = 6378137;
  let CFG, currentFloor, lastLoc = null, lastRoute = null;

  // ui.js needs only these three Turf operations in Matterport mode. Keeping the
  // tiny spherical formulas here avoids downloading/parsing the 536 KB Turf bundle.
  if (!window.turf) window.turf = {
    point: coordinates => ({ geometry: { coordinates } }),
    bearing(a, b) {
      const p=a.geometry.coordinates, q=b.geometry.coordinates, d2r=Math.PI/180;
      const p1=p[1]*d2r, p2=q[1]*d2r, dl=(q[0]-p[0])*d2r;
      return Math.atan2(Math.sin(dl)*Math.cos(p2),Math.cos(p1)*Math.sin(p2)-Math.sin(p1)*Math.cos(p2)*Math.cos(dl))*180/Math.PI;
    },
    destination(origin, distance, bearing, opts) {
      const p=origin.geometry.coordinates, radius=(opts&&opts.units)==="kilometers"?6371.0088:6371008.8;
      const angular=distance/radius, br=bearing*Math.PI/180, lat1=p[1]*Math.PI/180, lon1=p[0]*Math.PI/180;
      const lat2=Math.asin(Math.sin(lat1)*Math.cos(angular)+Math.cos(lat1)*Math.sin(angular)*Math.cos(br));
      const lon2=lon1+Math.atan2(Math.sin(br)*Math.sin(angular)*Math.cos(lat1),Math.cos(angular)-Math.sin(lat1)*Math.sin(lat2));
      return { geometry: { coordinates: [lon2*180/Math.PI,lat2*180/Math.PI] } };
    }
  };

  class Layer {
    constructor(opts) { Object.assign(this, opts || {}); this.items = []; }
    add(x) { this.items.push(x); return x; }
    addMany(xs) { this.items.push(...(xs || [])); }
    removeAll() { this.items.length = 0; }
  }
  class Value { constructor(opts) { Object.assign(this, opts || {}); } }
  const noopView = {
    ui: { components: [] }, zoom: 20, extent: null, container: null,
    goTo: () => Promise.resolve(), hitTest: () => Promise.resolve({ results: [] }),
    on: () => ({ remove() {} }), watch: () => ({ remove() {} }),
    toScreen: () => ({ x: innerWidth / 2, y: innerHeight / 2 })
  };
  const layers = [];
  const noopMap = {
    layers: { indexOf: x => layers.indexOf(x), get length() { return layers.length; }, on: () => ({ remove() {} }) },
    add(x) { layers.push(x); }, addMany(xs) { layers.push(...(xs || [])); }, reorder() {}
  };

  function slug() {
    return (WF.building && WF.building.slug) || (WF.cfg && WF.cfg.slug)
      || (window.WFQuery ? WFQuery() : new URLSearchParams(location.search)).get("b") || "";
  }
  function floorLabel(nav, id) {
    if (id === "all") return (window.WFi18n && WFi18n.t("viewer.allFloors")) || "All floors";
    const label = (nav.floors[id] || {}).label || id;
    const m = /^floor\s+(\d+)$/i.exec(label);
    return (m && window.WFi18n && WFi18n.t("viewer.floorN", { n: m[1] })) || label;
  }
  function mergeTranslations(optional, current, fallback) {
    const map = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;
    const fresh = map(current), older = map(optional);
    if (!fresh) return older;
    return { ...(older || {}), ...fresh, en: fresh.en || fallback };
  }

  (window.WF.configReady || window.WF.ready).then(async () => {
    CFG = WF.cfg;
    const metadata = Promise.all([
      J("/api/v1/public/buildings/" + encodeURIComponent(slug()) + "/shops").catch(() => []),
      J("/api/v1/public/buildings/" + encodeURIComponent(slug()) + "/ar-experience-ref").catch(() => ({})),
      J("/api/v1/public/buildings/" + encodeURIComponent(slug()) + "/translations").catch(() => ({ poi_names: {}, category_names: {} }))
    ]);
    const viewerData = await (WF.viewerData || J("/api/v1/public/dashboard/buildings/" + encodeURIComponent(slug()) + "/viewer-data"));
    if (viewerData.building_slug !== slug() || !Array.isArray(viewerData.pois)) throw new Error("Invalid viewer publication");
    const { pois: rawPois, facilities: navmeFacilities, categories, stair_chains: stairs, georef } = viewerData;
    const navmePois = [...(rawPois || []), ...(Array.isArray(navmeFacilities) ? navmeFacilities : [])];

    navmePois.push(...[{"id":"triple-8844-craver-rd-368","category":"triple-8844-craver-rd","category_id":"triple-8844-craver-rd","name":"Craver Rd Circular Plaza","description":"Open brick plaza with a light-colored circular paving pattern.","x":216.7325,"y":7.9932,"z":238.6475,"expected_pos_x":216.99563369343448,"expected_pos_z":236.66488539817254,"expected_pos_y":9.0932,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/8844-craver-rd/tiles/368/1/f0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"4036","camera_position":{"x":216.7325,"y":9.0932,"z":238.6475},"camera_rotation":{"pitch":0,"yaw":-7.560143780226355}}},{"id":"triple-8844-craver-rd-299","category":"triple-8844-craver-rd","category_id":"triple-8844-craver-rd","name":"Craver Rd Railed Walkway","description":"Outdoor pedestrian walkway with railings on both sides.","x":198.1785,"y":5.627599999999999,"z":242.5607,"expected_pos_x":198.42120586829566,"expected_pos_z":240.57548115526401,"expected_pos_y":6.7276,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/8844-craver-rd/tiles/299/1/f0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"3967","camera_position":{"x":198.1785,"y":6.7276,"z":242.5607},"camera_rotation":{"pitch":0,"yaw":-6.970190678588324}}},{"id":"triple-8844-craver-rd-23","category":"triple-8844-craver-rd","category_id":"triple-8844-craver-rd","name":"Craver Rd Outdoor Steps","description":"Outdoor steps between brick walls, with a handrail along the right side when facing uphill.","x":239.406,"y":-0.0797000000000001,"z":172.3749,"expected_pos_x":241.40071012071414,"expected_pos_z":172.52026689554592,"expected_pos_y":1.0203,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/8844-craver-rd/tiles/023/1/f0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"3691","camera_position":{"x":239.406,"y":1.0203,"z":172.3749},"camera_rotation":{"pitch":0,"yaw":-94.16813026389427}}},{"id":"triple-uncc-lift-ramp-50","category":"triple-uncc-lift-ramp","category_id":"triple-uncc-lift-ramp","name":"Student Union Lower Lift Lobby","description":"Lower lobby facing the elevator entrance.","x":177.4273,"y":0.3837999999999999,"z":-21.8224,"expected_pos_x":175.9609347435714,"expected_pos_z":-23.182463577462148,"expected_pos_y":1.4838,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/uncc-lift-ramp/tiles/050/1/f0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"4245","camera_position":{"x":177.4273,"y":1.4838,"z":-21.8224},"camera_rotation":{"pitch":0,"yaw":47.15387282293344}}},{"id":"triple-uncc-lift-ramp-0","category":"triple-uncc-lift-ramp","category_id":"triple-uncc-lift-ramp","name":"Student Union Middle Lift Lobby","description":"Middle landing facing the elevator doors beside the blue wall.","x":178.398,"y":7.088700000000001,"z":-21.0116,"expected_pos_x":177.73110357717215,"expected_pos_z":-22.897136836346466,"expected_pos_y":8.1887,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/uncc-lift-ramp/tiles/000/1/r0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"4195","camera_position":{"x":178.398,"y":8.1887,"z":-21.0116},"camera_rotation":{"pitch":0,"yaw":19.478202081085556}}},{"id":"triple-uncc-lift-ramp-43","category":"triple-uncc-lift-ramp","category_id":"triple-uncc-lift-ramp","name":"Student Union Upper Lift Lobby","description":"Upper landing beside the elevator doors and red wall panels.","x":178.3062,"y":12.5632,"z":-21.2725,"expected_pos_x":178.36839142260993,"expected_pos_z":-23.271532822880545,"expected_pos_y":13.6632,"photo_url":"https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/mapsets/uncc-kit/v1/uncc-lift-ramp/tiles/043/1/r0_0.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"4238","camera_position":{"x":178.3062,"y":13.6632,"z":-21.2725},"camera_rotation":{"pitch":0,"yaw":-1.7819402699695672}}},{"id":"triple-atkins-library-entrance","category":"department:j.-murrey-atkins-library","category_id":"department:j.-murrey-atkins-library","name":"J. Murrey Atkins Library","description":"Library entrance off the brick pedestrian walkway between Friday Building and Craver Road.","x":324.54446,"y":15.62,"z":249.20332,"expected_pos_x":324.54446,"expected_pos_y":15.71269,"expected_pos_z":249.20332,"photo_url":"/triple/atkins-library.webp","camera_viewpoint":{"model_id":"kQBN52JqFE9","sweep_id":"3410","camera_position":{"x":324.6445,"y":15.54582,"z":246.41119},"camera_rotation":{"pitch":3.4,"yaw":177.95}}}]);categories.push({id:"triple-8844-craver-rd",name:"8844 Craver Rd",icon_key:"building"},{id:"triple-uncc-lift-ramp",name:"Student Union Lift Landings",icon_key:"elevator"});const library=window.WF_DEPARTMENT_DIRECTORY?.categories.find(c=>c.key==='department:j.-murrey-atkins-library');if(library&&!library.poiIds.includes('triple-atkins-library-entrance'))library.poiIds.push('triple-atkins-library-entrance');const additions=window.WF_LOCAL_POI_ADDITIONS;
    if(additions?.building===slug()){
      const union=navmePois.find(p=>String(p.id)==='601bb684-cc2a-49a4-9663-b1ec3d4ba8e8');
      if(union){Object.assign(union,{name:'Parking Deck',names:null,category:'parking',category_name:'Parking'});}
      for(const poi of additions.pois)if(!navmePois.some(p=>String(p.id)===poi.id))navmePois.push({...poi});
    }

    // Retired Craver Road destinations must disappear from search and categories too.
    for (let i = navmePois.length - 1; i >= 0; i--) {
      if (['triple-8844-craver-rd-299','triple-8844-craver-rd-23'].includes(String(navmePois[i].id)) || /^Craver Rd (Railed Walkway|Outdoor Steps)$/i.test(navmePois[i].name || '')) navmePois.splice(i, 1);
    }
    for(const poi of navmePois){
      const category=categories.find(c=>String(c.id)===String(poi.category_id));
      if(category && !poi.category_name)poi.category_name=category.name;
    }
    const atm=navmePois.find(p=>String(p.id)==='025fdda7-0247-4923-a590-dc801d88cb7c');
    if(atm){
      Object.assign(atm,{category:'atm',category_name:'ATMs',category_id:'atm'});
      if(!categories.some(c=>c.id==='atm'))categories.push({id:'atm',name:'ATMs',icon_key:'bank'});
    }
    if(slug()==='uncc-main-campus')window.applyUnccPoiDirectory(navmePois,categories);
    const A = georef.model_to_epsg3857_affine;
    const det = A[0][0] * A[1][1] - A[0][1] * A[1][0];
    const modelToLL = (x, y) => {
      const X = A[0][0] * x + A[0][1] * y + A[0][2], Y = A[1][0] * x + A[1][1] * y + A[1][2];
      return [X / R * 180 / Math.PI, Math.atan(Math.sinh(Y / R)) * 180 / Math.PI];
    };
    const llToModel = (lon, lat) => {
      const X = lon * Math.PI / 180 * R, Y = R * Math.asinh(Math.tan(lat * Math.PI / 180));
      const dx = X - A[0][2], dy = Y - A[1][2];
      return [(A[1][1] * dx - A[0][1] * dy) / det, (-A[1][0] * dx + A[0][0] * dy) / det];
    };
    const ordered = (CFG.floors || []).slice().sort((a, b) => (a.ordinal || 0) - (b.ordinal || 0));
    const nav = { floors: {} };
    ordered.forEach(f => { nav.floors[f.id] = { label: f.label || f.id }; });
    const heights = (navmePois || []).map(p => p.y).filter(Number.isFinite);
    const bands = window.WFNavmeshRoute ? WFNavmeshRoute.deriveLevels(heights, ordered.length) : null;
    const floorFor = z => {
      if (bands && bands.length) {
        let best = 0, dist = Infinity;
        bands.forEach((b, i) => { const d = z < b.lo ? b.lo-z : z > b.hi ? z-b.hi : 0; if (d < dist) { dist=d; best=i; } });
        return (ordered[Math.min(best, ordered.length-1)] || {}).id || "F1";
      }
      return (ordered.reduce((a, f) => Math.abs((f.elevation || 0)-z) < Math.abs((a.elevation || 0)-z) ? f : a, ordered[0] || {id:"F1"})).id;
    };
    const pois = (navmePois || []).map(p => {
      const hasMarker = [p.x, p.y, p.z].every(Number.isFinite);
      const o = { id:String(p.id), name:p.name, base_name:p.name, names:p.names || null,
        base_description:p.description || "", category:p.category || "room",
        x:hasMarker?p.x:null, y:hasMarker?-p.z:null, z:hasMarker?p.y:null,
        floor:hasMarker?floorFor(p.y):(p.floor || (ordered[0] || {}).id || "F1"),
        sdk:hasMarker?{x:p.x,y:p.y,z:p.z}:null };
      ["code", "description", "descriptions", "amenities_desc", "highlight_desc", "technology_desc",
        "icon_url", "hours", "photo_url", "photo_urls", "category_id", "category_ids", "categories",
        "category_name", "is_facility", "facility_category", "facility_group", "icon_key",
        "floor_id", "camera_viewpoint"].forEach(key => {
        if (p[key] != null) o[key] = p[key];
      });
      if (hasMarker) o.lonlat = modelToLL(o.x, o.y);
      if ([p.expected_pos_x, p.expected_pos_y, p.expected_pos_z].every(v =>
        v != null && typeof v !== "boolean" && String(v).trim() !== "" && Number.isFinite(Number(v)))) {
        o.expected_x = +p.expected_pos_x;
        o.expected_y = -p.expected_pos_z;
        o.expected_z = +p.expected_pos_y;
        if (o.sdk) o.sdk.expected = {x:+p.expected_pos_x,y:+p.expected_pos_y,z:+p.expected_pos_z};
      }
      return o;
    });
    const byId = {}; pois.forEach(p => byId[p.id] = p);
    const derivedFloors = bands && bands.map((b,i) => ({id:(ordered[i]||{}).id || "F"+(i+1),label:(ordered[i]||{}).label || "Level "+(i+1),elevation:b.mid}));

    let navPromise = null, warmTimer = null, requestId = 0;
    let requestedProfile = null;
    function ensureNavmesh(profile = 'default') {
      if (!window.WFNav) return null;
      if (navPromise && requestedProfile === profile) return navPromise;
      // Resolve the active upload for each new route, reusing its binary if unchanged.
      if (warmTimer) { clearTimeout(warmTimer); warmTimer = null; }
      requestedProfile = profile;
      // Serialize imports: Recast owns one mesh, so overlapping loads must not
      // replace the mesh underneath the latest route calculation.
      const previous = navPromise || Promise.resolve();
      navPromise = previous.then(() => WFNav.initNavmesh(slug(), {
        profile,
        floors: derivedFloors || ordered.map(f => ({id:f.id,label:f.label||f.id,elevation:f.elevation})),
        levelYs: heights,
        // Matterport's live Sweep collection supplies navigation stops later; no
        // 4.7 MB NavMe graph is needed merely to open the Dollhouse.
        sweeps: [], modelToLL
      })).catch(e => console.warn("[navmesh] not available:", e.message || e));
      const pending = navPromise;
      pending.then(() => { if (navPromise === pending) navPromise = null; });
      return navPromise;
    }

    // Guidance points come from Recast's floor surface, not from a panorama's
    // camera. Keep their exact route association for image resolution without
    // changing the legacy instructions or treating a nearby sweep as evidence.
    function attachRouteImageContexts(r) {
      const path = Array.isArray(r.path) ? r.path : [];
      const same = (a, b) => a && b && ["x", "y", "z"].every(k =>
        Number.isFinite(a[k]) && Number.isFinite(b[k]) && Math.abs(a[k] - b[k]) <= 0.00001);
      const modelPoint = p => p && [p.x, p.y, p.z].every(Number.isFinite)
        ? { x:p.x, y:-p.z, z:p.y } : null;
      const modelId = String(CFG.matterport_model_id || CFG.model_id || "");
      const building = slug();
      let hash = 2166136261;
      const geometry = path.map(p => [p.x, p.y, p.z].join(",")).join(";");
      for (let i = 0; i < geometry.length; i++) hash = Math.imul(hash ^ geometry.charCodeAt(i), 16777619);
      const routeKey = (hash >>> 0).toString(16);
      function pathIndex(step) {
        if (!step || !step.point) return -1;
        if (Number.isInteger(step.i) && same(path[step.i], step.point)) return step.i;
        // guidance's walk i denotes the preceding segment; its point is the end.
        if (step.type === "walk" && Number.isInteger(step.i) && same(path[step.i + 1], step.point)) return step.i + 1;
        const matches = [];
        path.forEach((p, i) => { if (same(p, step.point)) matches.push(i); });
        return matches.length === 1 ? matches[0] : -1;
      }
      function routeFloorCandidate(i) {
        const p = path[i], node = (r.navPath || r.nodes || [])[i];
        if (!p || !node || !same(modelPoint(p), node)) return null;
        return ordered.some(f => f.id === node.floor) ? node.floor : null;
      }
      function segmentKind(i) {
        if (!path[i] || !path[i + 1]) return null;
        const a = path[i], b = path[i + 1], rise = b.y - a.y;
        const pitch = Math.atan2(Math.abs(rise), Math.hypot(b.x - a.x, b.z - a.z)) * 180 / Math.PI;
        return { type:pitch >= 75 ? "elevator" : pitch >= 35 ? "stairs" : "flat", up:rise > 0 };
      }
      r.image_context = { building_slug:building, model_id:modelId || null,
        route_key:routeKey, coordinate_space:"navme-z-up", path_coordinate_space:"matterport-y-up",
        geometry_source:r.source || null, path_vertex_count:path.length,
        floor_basis:"route-path-height-classification-unverified" };
      (r.instructions || []).forEach((instruction, index) => {
        const step = (r.steps || [])[index];
        const pi = step && step.type === instruction.type ? pathIndex(step) : -1;
        const point = pi >= 0 ? modelPoint(path[pi]) : null;
        let start = pi, end = pi >= 0 && pi + 1 < path.length ? pi + 1 : pi;
        if (instruction.type === "arrive" || instruction.type === "walk") start = pi > 0 ? pi - 1 : pi;
        if (instruction.type === "arrive" || instruction.type === "walk") end = pi;
        const transition = /^(stairs(?:_up|_down)?|elevator|level)$/.test(instruction.type);
        if (transition && pi >= 0) {
          const first = segmentKind(pi);
          if (first && first.type !== "flat") {
            while (end + 1 < path.length) {
              const next = segmentKind(end);
              if (!next || next.type !== first.type || next.up !== first.up) break;
              end++;
            }
          }
        }
        const travelFrom = instruction.type === "arrive" || instruction.type === "walk" ? start : pi;
        const travelTo = instruction.type === "arrive" || instruction.type === "walk" ? pi : Math.min(pi + 1, path.length - 1);
        const fromPoint = travelFrom >= 0 ? modelPoint(path[travelFrom]) : null;
        const toPoint = travelTo >= 0 ? modelPoint(path[travelTo]) : null;
        const hasHeading = fromPoint && toPoint && Math.hypot(toPoint.x - fromPoint.x, toPoint.y - fromPoint.y) > 0.00001;
        instruction.image_context = {
          ...r.image_context,
          step_id:[building, modelId, routeKey, index, instruction.type, pi].join(":"),
          instruction_index:index, type:instruction.type,
          path_index:pi >= 0 ? pi : null, segment_index:start >= 0 ? start : null,
          segment_start_index:start >= 0 ? start : null, segment_end_index:end >= 0 ? end : null,
          point, segment_start:start >= 0 ? modelPoint(path[start]) : null,
          segment_end:end >= 0 ? modelPoint(path[end]) : null,
          route_start:modelPoint(path[0]), route_end:modelPoint(path[path.length - 1]),
          travel_from:fromPoint, travel_to:toPoint, travel_direction_verified:!!hasHeading,
          floor_id:null, source_floor_id:null, destination_floor_id:null,
          route_floor_candidate:routeFloorCandidate(pi),
          route_source_floor_candidate:routeFloorCandidate(start),
          route_destination_floor_candidate:routeFloorCandidate(end),
          // Height-derived NavMe levels do not prove the physical panorama floor.
          // guidance.sweep is itself a nearest-sweep guess and is not authoritative.
          floor_verified:false, sweep_id:null, sweep_reference_verified:false,
          sweep_candidate:step && step.sweep || null,
          association:point ? "exact-path-vertex" : "unresolved",
          reason:!point ? "unresolved-path-vertex" : !modelId ? "missing-model-id"
            : !hasHeading ? "travel-direction-unverified" : "floor-unverified"
        };
      });
    }

    function route(fromKey, toKey, opts) {
      opts = opts || {};
      const ticket = opts._ticket || ++requestId;
      const profile = opts.stepFree ? 'step_free' : 'default';
      const to = byId[toKey];
      let from = byId[fromKey];
      if (fromKey === "__loc" && lastLoc) {
        const fm = ordered.find(f => f.id === lastLoc.floor) || ordered[0] || { elevation: 0 };
        from = { name: "My location", sdk: { x: lastLoc.x, y: fm.elevation || 0, z: -lastLoc.y } };
      }
      if (!from || !to) {
        window.wf.onRoute?.(null, "Choose a mapped starting point and destination.");
        return null;
      }
      if (!opts._waited) {
        const p = ensureNavmesh(profile);
        if (p) {
          const el=$("routeSummary"); if(el) el.textContent="Preparing the navigation route…";
          p.then(() => { if(ticket===requestId) route(fromKey,toKey,{...opts,_ticket:ticket,_waited:true}); })
            .catch(() => { if(ticket===requestId) window.wf.onRoute?.(null,"The navigation map could not load. Please retry.","mesh_unavailable"); });
          return null;
        }
      }
      if (!WFNav.navmeshReady(profile)) {
        lastRoute = null;
        window.wf.lastRoute = null;
        const message = "The navigation map could not load. Please check your connection and try Directions again.";
        if (window.wf.onRoute) window.wf.onRoute(null, message, "mesh_unavailable");
        return null;
      }
      let r = null;
      if (WFNav.navmeshReady(profile) && from.sdk && to.sdk) {
        const nr=WFNav.routeNavmesh(from.sdk,to.sdk,from.id,to.id); if(nr && !nr.error && !nr.partial) r=nr;
      }
      if (!r) {
        lastRoute = null;
        window.wf.lastRoute = null;
        const message = window.WFi18n
          ? WFi18n.t("viewer.noRoute")
          : "We couldn't find a route to your destination. Try choosing another starting point or destination.";
        if(window.wf.onRoute) window.wf.onRoute(null, message);
        return null;
      }
      r.fromName=from.name; r.toName=to.name; r.toPoi=to.id;
      r.routing_profile = profile;
      r._stepFree = !!opts.stepFree;
      r.mode = opts.stepFree ? 'stepfree' : 'walk';
      if (!r.instructions) r.instructions=(r.steps||[]).map(s=>({text:s.text,type:s.type,arrow:s.arrow,dir:s.dir,turn_deg:s.turn_deg,
        pt:s.point?{x:s.point.x,y:-s.point.z,z:s.point.y,floor:s.floor}:null,icon:s.arrow,dist:s.dist_m||0,sweep:s.sweep}));
      attachRouteImageContexts(r);
      lastRoute=r; window.wf.lastRoute=r; if(window.wf.onRoute) window.wf.onRoute(r); return r;
    }

    window.WF.shopsByPoiId={};
    window.WF.arExperienceRef=null;
    if(window.ThreeDNav&&ThreeDNav.setStairChainRows)ThreeDNav.setStairChainRows(stairs);
    currentFloor=CFG.default_floor || (ordered[0]&&ordered[0].id) || "F1";
    window.wf={ready:true,indoorReady:true,pois,categories:(categories||[]).map(c=>({...c,names:c.names || c.category_names || null})),nav,
      georef,modelToLL,llToModel,lastLoc:null,lastRoute:null,style:"satellite",showLabels:false,map2d:noopMap,map3d:noopMap,view2d:noopView,
      esri:{GraphicsLayer:Layer,Graphic:Value,Point:Value,Polyline:Value,Extent:Value},dotLayer:new Layer(),
      view:()=>noopView,is3D:()=>false,getView3d:()=>null,currentFloor:()=>currentFloor,
      floorLabel:id=>floorLabel(nav,id),setFloor:id=>{currentFloor=id;if(window.wf.onFloorUI)window.wf.onFloorUI(id);},
      setStyle:s=>{window.wf.style=s;return Promise.resolve();},route,
      clearRoute:()=>{requestId++;lastRoute=null;window.wf.lastRoute=null;},redrawPOIs:()=>{},showGraph:()=>{},
      setShowLabels:on=>{window.wf.showLabels=!!on;},startLocalize:()=>false,isLocalizing:()=>false,
      localizeAt:(lon,lat)=>{const xy=llToModel(lon,lat);lastLoc={lon,lat,x:xy[0],y:xy[1],floor:currentFloor};window.wf.lastLoc=lastLoc;if(window.wf.onLocalized)window.wf.onLocalized(lastLoc);},
      modelZtoAbs:z=>z,cam:()=>Promise.resolve(),fit3D:()=>Promise.resolve(),enterHeavyOverlay:()=>{},exitHeavyOverlay:()=>{},
      setRealMesh:()=>{},setMeshEdgeColor:()=>{},setMeshEdgeIntensity:()=>{},setHideShell:()=>{},setHideOsmBlocks:()=>{},setHideMesh:()=>{},setSolidBuildings:()=>{}
    };
    dispatchEvent(new Event("wf-pois-updated"));
    // Search/routing need the published floors, not the optional authored names.
    // Refresh those labels when the existing floor/DOM bootstrap finishes.
    window.WF.ready.then(() => {
      (CFG.floors || []).forEach(f => {
        if (nav.floors[f.id]) nav.floors[f.id].label = f.label || f.id;
        const derived = derivedFloors && derivedFloors.find(row => row.id === f.id);
        if (derived) derived.label = f.label || f.id;
      });
      dispatchEvent(new Event("wf-floors-updated"));
    }).catch(() => {}); // WF.ready owns reporting required bootstrap failures.
    // Optional retail/AR/translation metadata must never hold the POI interface
    // or Matterport startup behind an upstream request. Refresh open UI on arrival.
    window.WF.metadataReady = metadata.then(([shops, arRef, translations]) => {
      (shops||[]).forEach(s=>{if(s&&s.poi_id)WF.shopsByPoiId[String(s.poi_id)]=s;});
      WF.arExperienceRef=arRef.experience_ref||null;
      pois.forEach(p=>{p.names=mergeTranslations((translations.poi_names||{})[p.id],p.names,p.base_name);});
      window.wf.categories.forEach(c=>{c.names=mergeTranslations((translations.category_names||{})[String(c.id)],c.names,c.name);});
      dispatchEvent(new Event("wf-metadata-updated"));
    });
  }).catch(e => { console.error("[wf-mp] startup failed",e); if(window.WFStartup)WFStartup.fail(); });
})();
