/* Boot loader: resolves venue -> building, loads config.json, prepares window.WF before app.js / ui.js run.
   URL params: ?venue=<slug>&b=<building-slug>  (+ the usual to/from/floor/style/mode/view/me deep-link params) */
(function () {
  const C = window.WF_CONFIG || {};
  // UNCC is published as a Matterport-first venue. Canonicalize even a bare
  // ?b=uncc-main-campus link before boot so every UI module sees mp=1.
  const initialUrl = new URL(location.href);
  if (initialUrl.searchParams.get("b") === "uncc-main-campus" && initialUrl.searchParams.get("mp") !== "1") {
    initialUrl.searchParams.set("mp", "1");
    history.replaceState(null, "", initialUrl.toString());
  }
  const q = window.WFQuery ? WFQuery() : new URLSearchParams(location.search);
  const J = (u) => fetch(u).then(r => { if (!r.ok) throw new Error(r.status + " " + u); return r.json(); });
  const join = (a, b) => a.replace(/\/?$/, "/") + b.replace(/^\//, "");
  // Fetch publication data while the rest of the page is still being parsed.
  // Only the branding/picker setup below needs the document to be complete.
  const domReady = document.readyState === "loading"
    ? new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }))
    : Promise.resolve();

  // Smart start-mode redirect: a building's NavMe Dashboard "Walkthrough Mode" setting
  // (walkthrough_first / ar_first / hybrid) decides whether landing on this viewer sends
  // the visitor straight into the AR app (project_url) or the wayfinding walkthrough
  // (walkthrough_url, e.g. this same viewer with &mp=1) — hybrid picks by device (iOS ->
  // AR, everything else -> walkthrough). Runs alongside the main boot sequence below,
  // never blocking it: most buildings have none of this configured, so this is a no-op
  // fire-and-forget check for them. Guarded on ?mp=1 already being present so the
  // walkthrough_url redirect target (which itself carries &mp=1) is never re-redirected
  // into a loop, and so a direct/explicit mp=1 link always wins over this check.
  (async function smartStartModeRedirect() {
    if (q.get("mp") === "1") return;
    const slug = q.get("b") || C.building;
    if (!slug) return;
    let info;
    try {
      const apiBase = (C.apiBase || "/api/v1/public/").replace(/\/?$/, "/");
      const r = await fetch(apiBase + "buildings/" + encodeURIComponent(slug) + "/ar-experience-ref");
      if (!r.ok) return;
      info = await r.json();
    } catch (_) { return; }
    const mode = info && info.walkthrough_mode;
    const arUrl = info && info.ar_url;
    const wtUrl = info && info.walkthrough_url;
    let target = null;
    if (mode === "ar_first") target = arUrl;
    else if (mode === "walkthrough_first") target = wtUrl;
    else if (mode === "hybrid") {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS 13+ desktop UA
      target = isIOS ? arUrl : wtUrl;
    }
    if (target) location.replace(target);
  })();

  async function readAlignment(){
    const source=window.WF_SUPABASE;
    if(source?.buildingSlug==='uncc-main-campus'){
      const query=new URLSearchParams({select:'metadata->esri_alignment',poi_type:'eq.'+source.navmeshProject,'metadata->esri_alignment':'not.is.null',limit:'1'});
      try{
        const res=await fetch(source.url+'/navme_media?'+query,{headers:{apikey:source.anonKey,Authorization:'Bearer '+source.anonKey},cache:'no-store'});
        if(res.ok)return (await res.json())[0]?.esri_alignment;
      }catch{}
    }
  }

  let resolveConfig, rejectConfig, resolveModel;
  const configReady = new Promise((resolve, reject) => { resolveConfig = resolve; rejectConfig = reject; });
  // A validated campus model can initialize while the directory is being
  // assembled. Keep the original readiness barrier for search and routing.
  const modelConfigReady = new Promise((resolve,reject)=>{
    resolveModel=resolve;
    configReady.then(resolve,reject);
  });
  modelConfigReady.catch(()=>{});
  configReady.catch(() => {}); // WF.ready remains the main boot error surface.
  window.WF = { ready: null, configReady, modelConfigReady, base: "", cfg: null, manifest: null, others: [] };
  window.WF.ready = (async () => {
    let base, manifest = null;
    const apiBase = C.apiBase && C.apiBase.replace(/\/?$/, "/");
    const sbUrl = "https://somapziltsuylyaudxex.supabase.co/rest/v1";
    const sbKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNvbWFwemlsdHN1eWx5YXVkeGV4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxODk1NzgsImV4cCI6MjExMTc2NTU3OH0.4Ewy_MQDJ5Ms0IyQQ68H5K9Ik4riazHq5e-XhOLT_rY";
    window.WF_SUPABASE = { url: sbUrl, anonKey: sbKey, navmeshProject: "Uncc_Navme", buildingSlug: "uncc-main-campus" };
    const hdrs = { apikey: sbKey, Authorization: "Bearer " + sbKey };
    function directory(slug) {
      const scopedBase = apiBase + "dashboard/buildings/" + encodeURIComponent(slug) + "/";
      return Promise.all([
        fetch(scopedBase + "navme-categories", { headers: hdrs }),
        fetch(scopedBase + "navme-pois", { headers: hdrs }),
        Promise.resolve({ ok: true, json: async () => [] }),
        fetch(scopedBase + "navme-facilities", { headers: hdrs }),
      ]);
    }
    // Public UNCC requests can share the manifest's network wait. Never
    // publish their results until the requested campus is in the manifest.
    const requested = q.get("b") || C.building;
    const venue = q.get("venue") || C.venue || "all";
    const publication = !C.dataBase && J(join(C.apiBase, `venues/${venue}/manifest.json`));
    const early = !C.dataBase && apiBase && requested === "uncc-main-campus" && q.get("mp") === "1"
      ? {
          configUrl:join(apiBase,"buildings/uncc-main-campus/data/config.json"),
          viewer:J(apiBase+"dashboard/buildings/"+requested+"/viewer-data"),
          directory:directory(requested),
          floors:J(apiBase+"buildings/"+requested+"/navme-floors").catch(()=>({floors:[]}))
        } : null;
    if(early){
      // Only reuse this speculative request if the manifest confirms its exact URL.
      early.config=J(early.configUrl).catch(()=>null);
      window.WF.campusAlignment=readAlignment();
    }
    early?.viewer.catch(()=>{});
    early?.directory.catch(()=>{});
    if (C.dataBase) {
      base = C.dataBase;
    } else {
      manifest = await publication;
      if (!manifest.buildings.length) throw new Error("No published buildings yet – publish one in the admin.");
      const slug = q.get("b") || C.building || manifest.buildings[0].slug;
      const b = manifest.buildings.find(x => x.slug === slug);
      // An explicit deep link must never open a different campus when its
      // publication is missing from this deployment's manifest.
      if (!b) throw new Error("Requested building is not published: " + slug);
      // The UNC visitor experience lists only its own campus. Keep the shared
      // publication unchanged on other venue URLs, including GCU's own page.
      if (b.slug === "uncc-main-campus") manifest = { ...manifest, buildings: [b] };
      base = join(C.apiBase, b.data);
      window.WF.building = b;
      window.WF.others = manifest.buildings.filter(x => x.slug !== b.slug).map(x => ({ ...x, dataUrl: join(C.apiBase, x.data) }));
    }
    const selectedSlug = (window.WF.building && window.WF.building.slug) || q.get("b") || C.building;
    const floorData = early?.floors || (selectedSlug && apiBase
      ? J(apiBase + "buildings/" + encodeURIComponent(selectedSlug) + "/navme-floors").catch(() => ({ floors: [] }))
      : Promise.resolve({ floors: [] }));
    if (selectedSlug && apiBase && q.get("mp") === "1") {
      window.WF.viewerData = early?.viewer || J(apiBase + "dashboard/buildings/" + encodeURIComponent(selectedSlug) + "/viewer-data");
      window.WF.viewerData.catch(() => {});
      // The endpoint enforces the current publication's access policy. Keep its
      // anonymous response for this first connection only; PIN requests stay fresh.
      if (window.WF.building && selectedSlug!=="uncc-main-campus") window.WF.matterportRequest = {
        slug: selectedSlug, apiBase,
        response: fetch(apiBase + "buildings/" + encodeURIComponent(selectedSlug) + "/matterport", { cache: "no-store" }).catch(() => null),
      };
    }
    if(selectedSlug==="uncc-main-campus")window.WF.campusAlignment??=readAlignment();
    const configUrl=join(base,"config.json");
    const cfg = (early?.configUrl===configUrl && await early.config) || await J(configUrl);
    if(early && selectedSlug==="uncc-main-campus"){
      Object.assign(window.WF,{base,cfg,manifest,D:f=>join(base,f)});
      resolveModel(cfg);
    }
    try {
      const [catsRes, poisRes, linksRes, facRes] = await (early?.directory || directory(selectedSlug || cfg.slug));
      if (catsRes.ok && poisRes.ok) {
        const cats = await catsRes.json();
        const pois = await poisRes.json();
        const links = linksRes.ok ? await linksRes.json() : [];
        const poiToCats = {};
        links.forEach(l => {
          if (!poiToCats[l.poi_id]) poiToCats[l.poi_id] = [];
          if (!poiToCats[l.poi_id].includes(l.category_id)) poiToCats[l.poi_id].push(l.category_id);
        });
        const catById = {};
        cats.forEach(c => { catById[c.id] = c.name; });
        const categoryIdsByName = new Map(cats.map(c => [String(c.name).trim().toLowerCase(), c.id]));
        const mappedCats = cats.map(c => ({ id: c.id, name: c.name, icon: c.icon_key || c.icon || "pin", icon_key: c.icon_key || c.icon || "pin", color: c.color || "#2563eb" }));
        const defaultFloorId = (cfg.floors && cfg.floors[0] && cfg.floors[0].id) || "";
        const venueSlug = (window.WF.building && window.WF.building.slug) || cfg.slug || q.get("b") || "uncc-main-campus";
        const mappedPois = pois.map(p => {
          const allCids = [...(poiToCats[p.id] || [])];
          if (p.category_id && !allCids.includes(p.category_id)) allCids.unshift(p.category_id);
          if (p.category_type && catById[p.category_type] && !allCids.includes(p.category_type)) allCids.push(p.category_type);
          const category = p.category || p.category_type;
          const projectedId = catById[category] ? category : categoryIdsByName.get(String(category || '').trim().toLowerCase());
          if (projectedId && !allCids.includes(projectedId)) allCids.push(projectedId);
          const cid = allCids[0] || "";
          const allCnames = allCids.map(id => catById[id]).filter(Boolean);
          const cname = allCnames[0] || category || "general";
          const px = Number(p.pos_x ?? p.x ?? 0), py = Number(p.pos_y ?? p.y ?? 0), pz = Number(p.pos_z ?? p.z ?? 0);
          const hasExp = !!(Number(p.expected_pos_x) || Number(p.expected_pos_y) || Number(p.expected_pos_z));
          const ex = hasExp ? Number(p.expected_pos_x) : px, ey = hasExp ? Number(p.expected_pos_y) : py, ez = hasExp ? Number(p.expected_pos_z) : pz;
          return {
            id: p.id, name: p.poi_name || p.name, venue: venueSlug,
            category: cname,
            cat: cname,
            category_name: cname,
            category_id: cid,
            categoryId: cid,
            category_ids: allCids,
            categories: [...allCids, ...allCnames],
            category_type: p.category_type || p.category || "",
            floor: p.floor_name || p.floor || "", floor_id: p.floor_id || defaultFloorId,
            x: px, y: -pz, z: py,
            sdk: { x: px, y: py, z: pz },
            expected_x: ex, expected_y: -ez, expected_z: ey,
            pos_x: px, pos_y: py, pos_z: pz,
            expected_pos_x: ex, expected_pos_y: ey, expected_pos_z: ez,
            description: p.description || "",
            camera_viewpoint: p.camera_viewpoint || null
          };
        });
        const facs = facRes.ok ? await facRes.json() : [];
        const mappedFacilities = facs.map(f => ({
          id: f.id, name: f.facility_name,
          facility_name: f.facility_name,
          facility_category: f.facility_category || "Amenities",
          facility_group: f.facility_group || f.facility_category || "Amenities",
          category: f.facility_category || "Amenities",
          group: f.facility_group || f.facility_category || "Amenities",
          floor: f.floor_name || "", floor_id: defaultFloorId, venue: venueSlug,
          x: f.pos_x ?? 0, y: -(f.pos_z ?? 0), z: f.pos_y ?? 0,
          sdk: { x: Number(f.pos_x ?? 0), y: Number(f.pos_y ?? 0), z: Number(f.pos_z ?? 0) },
          pos_x: f.pos_x ?? 0, pos_y: f.pos_y ?? 0, pos_z: f.pos_z ?? 0,
          expected_pos_x: (f.expected_pos_x || f.expected_pos_y || f.expected_pos_z) ? f.expected_pos_x : (f.pos_x ?? 0),
          expected_pos_y: (f.expected_pos_x || f.expected_pos_y || f.expected_pos_z) ? f.expected_pos_y : (f.pos_y ?? 0),
          expected_pos_z: (f.expected_pos_x || f.expected_pos_y || f.expected_pos_z) ? f.expected_pos_z : (f.pos_z ?? 0),
          icon: f.icon_key || "room_service",
          icon_key: f.icon_key || "info",
          is_facility: true,
        }));
        cfg.categories = mappedCats;
        cfg.pois = mappedPois;
        cfg.facilities = mappedFacilities;
        const toSdkViewerItem = (item) => Object.assign({}, item, {
          x: Number(item.pos_x ?? item.x ?? 0),
          y: Number(item.pos_y ?? item.y ?? 0),
          z: Number(item.pos_z ?? item.z ?? 0),
        });
        const vdPois = mappedPois.map(toSdkViewerItem);
        const vdFacilities = mappedFacilities.map(toSdkViewerItem);
        if (window.WF.viewerData) {
          window.WF.viewerData = window.WF.viewerData.then(vd => Object.assign({}, vd || {}, {
            categories: mappedCats,
            pois: vdPois,
            facilities: vdFacilities,
          }));
        }
      }
    } catch (_) {}
    Object.assign(window.WF, { base, cfg, manifest, D: (f) => join(base, f) });
    resolveConfig(cfg); // Model/access config is ready; optional floors must not delay the iframe.
    // Use the NavMe Dashboard's authored floors for the visible selector. Keep every
    // pipeline floor in cfg.floors because route graphs and generated assets use those
    // stable ids. Dashboard slice_y values share the model's vertical coordinate, so
    // each authored floor maps safely to the nearest pipeline elevation.
    const slug = (window.WF.building && window.WF.building.slug) || cfg.slug || q.get("b");
    cfg.display_floors = [];
    if (slug && C.apiBase && Array.isArray(cfg.floors)) {
      try {
        const data = selectedSlug ? await floorData : await J(apiBase + "buildings/" + encodeURIComponent(slug) + "/navme-floors");
        const used = new Set();
        for (const row of (data.floors || [])) {
          const y = Number(row.slice_y);
          if (!Number.isFinite(y)) continue;
          const match = cfg.floors
            .filter(f => !used.has(f.id))
            .reduce((best, f) => !best || Math.abs(Number(f.elevation) - y) < Math.abs(Number(best.elevation) - y) ? f : best, null);
          if (!match) continue;
          used.add(match.id);
          match.label = row.name || match.label;
          match.floor_names = row.floor_names || {};
          const short = Number(row.sort_order) === 0 ? "G" : String(Number(row.sort_order));
          cfg.display_floors.push({ ...match, short, dashboard_floor_id: row.id });
        }
      } catch (_) { /* Dashboard floors are optional; routing still boots normally. */ }
    }
    Object.assign(window.WF, { base, cfg, manifest, D: (f) => join(base, f) });
    await domReady;
    // Debug mode: ship verbose logs to admin Dashboard when enabled (live status + published hint)
    try {
      if (window.WFDebug) {
        const slug = (window.WF.building && window.WF.building.slug) || (cfg && cfg.slug) || (q.get("b") || null);
        WFDebug.init({
          building: slug,
          client: "platform-viewer",
          hint: !!(cfg && cfg.debug)
        });
      }
    } catch (e) { /* ignore */ }
    // branding / titles
    const br = Object.assign({}, (manifest && manifest.branding) || {}, cfg.branding || {});
    document.title = (br.title || cfg.name || "NavMe") + " · NavMe";
    if (br.primary_color) document.documentElement.style.setProperty("--blue", br.primary_color);
    const displayVenueName = value => String(value || "").replace(/^UNCC Main Campus$/i, "UNC Charlotte");
    document.querySelectorAll("[data-bname]").forEach(el => el.textContent = displayVenueName(cfg.name));
    document.querySelectorAll("[data-baddr]").forEach(el => el.textContent = cfg.address || "");
    // Every translation shipped with the public viewer is available at every venue.
    // Venue branding used to restrict this list, which could leave visitors with an
    // English-only picker even though all locale dictionaries were installed.
    const enabled = (window.WFi18n && Array.isArray(window.WFi18n.catalog))
      ? window.WFi18n.catalog.map(item => item.code)
      : ["en"];
    window.WF.branding = br;
    if (window.WFi18n) {
      window.WF.i18nReady = window.WFi18n.init({ enabled, base: new URL('locales/', document.baseURI).href }).then(() => {
        // The drawer's "Language" row itself (click -> language-picker sheet) is owned by
        // ui.js's bindDrawer()/showLanguageSheet(); this just shows/hides the row and keeps
        // its current-language sub-label in sync, since ui.js loads after this resolves.
        const btn = document.getElementById("langSwitcher");
        if (btn) {
          const refreshLabel = () => {
            const cur = window.WFi18n.enabledCatalog().find(c => c.code === window.WFi18n.getLocale());
            const lab = document.getElementById("langCurrentLabel");
            if (lab) lab.textContent = cur ? cur.native : "";
          };
          btn.hidden = false;
          refreshLabel();
          window.WFi18n.onChange(refreshLabel);
        }
        return window.WFi18n;
      }).catch(e => console.warn("i18n init failed", e));
    } else {
      window.WF.i18nReady = Promise.resolve(null);
    }
    // floor pickers (UI + dev panel) generated from config (top floor first in the vertical picker)
    const fl = (cfg.display_floors.length ? cfg.display_floors : cfg.floors).slice().sort((a, b) => a.ordinal - b.ordinal);
    const fp = document.getElementById("floorList");
    if (fp) {
      const allBtn = !cfg.display_floors.length && fl.length > 1
        ? `<button data-floor="all" role="radio" aria-label="All floors" title="All floors">All</button>`
        : "";
      fp.innerHTML = allBtn + fl.slice().reverse().map(f => `<button data-floor="${f.id}" role="radio" aria-label="${f.label}">${f.short}</button>`).join("");
    }
    const dfl = document.getElementById("devFloors");
    if (dfl) {
      const allDev = !cfg.display_floors.length && fl.length > 1 ? `<button class="floor" data-floor="all">All floors</button>` : "";
      dfl.innerHTML = allDev + fl.map(f => `<button class="floor" data-floor="${f.id}">${f.label}</button>`).join("");
    }
    return window.WF;
  })();
  window.WF.ready.catch(async e => {
    rejectConfig(e);
    await domReady;
    try { window.NavmeExperienceBoot?.finish(); } catch (_) {}
    console.error(e);
    if (window.WFStartup) { window.WFStartup.fail(); return; }
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font:16px Roboto,Arial;background:#fff;z-index:999;padding:24px;text-align:center";
    // The manifest can fail before i18n.init() loads a dictionary. In that case t()
    // returns the key itself; visitors still need a readable recovery message.
    const translated = (window.WFi18n && WFi18n.t) ? WFi18n.t("viewer.loadError") : null;
    const msg = translated && translated !== "viewer.loadError"
      ? translated : "We couldn't load the map right now. Please try again.";
    d.setAttribute("role", "alert");
    d.style.flexDirection = "column";
    const heading = document.createElement("h2"); heading.textContent = "Map unavailable";
    const description = document.createElement("p"); description.textContent = msg;
    const retry = document.createElement("button"); retry.textContent = "Try Again";
    retry.style.cssText = "font:inherit;min-height:44px;min-width:44px;padding:10px 20px;cursor:pointer";
    retry.onclick = () => location.reload();
    d.append(heading, description, retry); document.body.appendChild(d);
  });
})();
