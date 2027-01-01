/* Google-Maps-like UI shell on top of app.js (window.wf API). Plain script, no build.
   Fuse.js (Apache-2.0) fuzzy search · Material Symbols (Apache-2.0) icons. */
function wfDbg(level, source, message, meta) {
  try { if (window.WFDebug && WFDebug.isEnabled()) WFDebug.log(level, source, message, meta); } catch (_) {}
}

(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const uiText = value => window.WFi18n?.text ? WFi18n.text(value) : value;
  const plain = value => window.WFDisplayText ? WFDisplayText(value) : String(value ?? "");
  const t = (key, vars) => plain((window.WFi18n && WFi18n.t) ? WFi18n.t(key, vars) : key);
  function campusAddress(name, address) {
    const full = [name, address].filter(Boolean).join(', ');
    return /9201 University City Blvd/i.test(full) ? t('viewer.unccPostalAddress') : full;
  }
  // Resolves a navme_pois.poi_names / navme_categories.category_names jsonb blob (one key
  // per language, e.g. {en:"...", hi:"...", kn:"..."}) to the current UI language, falling
  // back to English, then to whatever plain-string name was passed in (the POI/category's
  // original un-translated name) if there's no data for this id at all.
  const localized = (names, fallback) => {
    if (!names) return fallback;
    const loc = (window.WFi18n && WFi18n.getLocale) ? WFi18n.getLocale() : "en";
    return names[loc] || names.en || fallback;
  };
  function localizePoiDetails(p) {
    if (p.base_name == null) p.base_name = p.name;
    if (p.base_description == null) p.base_description = p.description || "";
    if (p.names) p.name = localized(p.names, p.base_name);
    if (p.descriptions) p.description = localized(p.descriptions, p.base_description);
    p.name=plain(p.name);p.description=plain(p.description);
    if (isCampus() && (window.WFi18n?.getLocale?.() || 'en') === 'en') {
      p.name = directory.americanEnglish(p.name);
    }
  }
  const CAT_BASE = {
    room: { icon: "meeting_room", color: [26, 115, 232], labelKey: "viewer.catRoom" },
    hall: { icon: "groups", color: [161, 66, 244], labelKey: "viewer.catHall" },
    corridor: { icon: "signpost", color: [95, 99, 104], labelKey: "viewer.catCorridor" },
    entrance: { icon: "door_open", color: [24, 128, 56], labelKey: "viewer.catEntrance" },
    stairs: { icon: "stairs", color: [227, 116, 0], labelKey: "viewer.catStairs" },
    elevator: { icon: "elevator", color: [66, 133, 244], labelKey: "viewer.catElevator" },
    academic: { icon: "school", color: [103, 58, 183], labelKey: "Academic Department" },
    fitness: { icon: "fitness_center", color: [24, 128, 56], labelKey: "Gym" },
    swimming: { icon: "pool", color: [0, 137, 180], labelKey: "Swimming Pool" },
    dining: { icon: "restaurant", color: [227, 116, 0], labelKey: "Dining" },
    parking: { icon: "local_parking", color: [25, 103, 210], labelKey: "viewer.catParking" },
    outdoor: { icon: "park", color: [52, 168, 83], labelKey: "viewer.catOutdoor" },
    restroom: { icon: "wc", color: [0, 137, 123], labelKey: "viewer.catRestroom" }
  };
  const CAT = new Proxy(CAT_BASE, { get(tg, prop) {
    if (typeof prop !== "string") return undefined;
    const b = tg[prop];
    if (!b) {
      const fb = tg.room;
      return fb ? { icon: fb.icon, color: fb.color, label: fb.names ? localized(fb.names, t(fb.labelKey)) : t(fb.labelKey) } : undefined;
    }
    return { icon: b.icon, color: b.color, label: b.names ? localized(b.names, t(b.labelKey)) : t(b.labelKey) };
  }});
  const CHIP_KEYS = [["room", "viewer.rooms"], ["hall", "viewer.halls"], ["entrance", "viewer.entrances"], ["stairs", "viewer.stairs"], ["elevator", "viewer.elevators"], ["restroom", "viewer.restrooms"], ["parking", "viewer.parking"]];
  let catNamesByKey = {};
  function departmentCategories() {
    const data = window.WF_DEPARTMENT_DIRECTORY;
    const slug = window.WF?.building?.slug || window.WF?.cfg?.slug;
    return data?.building === slug ? data.categories : [];
  }
  const directory = window.CampusDirectory;
  const isCampus = () => meetingBuilding() === 'uncc-main-campus';
  function placeLabel(p) {
    const locale = window.WFi18n?.getLocale?.() || 'en';
    const translated = !/^en/i.test(locale) && p.names?.[locale];
    if (!isCampus()) return translated || p.display_name || p.name;
    if (translated) return directory.withoutRoomSuffix(translated);
    if (p._remote) return directory.americanEnglish(directory.withoutRoomSuffix(p.display_name || p.name));
    return directory.placeName(p);
  }
  const visitorFloor = p => isCampus() ? directory.placeFloor(p) : wf.floorLabel(p.floor);
  const campusLocation = (building, p) =>
    [campusLabel(building[0], building[1]), uiText(directory.locationDetail(p))].filter(Boolean).join(" \u00b7 ");
  const campusLabel = (key, fallback) => {
    const locale = window.WFi18n?.getLocale?.() || 'en';
    return locale === 'en' ? fallback : (catNamesByKey[key]?.[locale] || fallback);
  };
  const CHIPS = () => isCampus() ? directory.buildings.map(([key,label]) => [key,campusLabel(key,label)]) : CHIP_KEYS.map(([c, k]) => [c, catNamesByKey[c] ? localized(catNamesByKey[c], k) : t(k)]).filter(([key]) => key === ALL_CAT || POIS.some(p => matchesCategory(p,key)));
  // Category chips come from the NavMe Dashboard's own navme_categories (name + Lucide
  // icon_key) when the building has any, instead of the viewer's fixed built-in set —
  // see wf.categories (app.js) / navme-gmap/sync (admin.py). Applies in every mode, not
  // just ?mp=1 — a building's categories shouldn't change depending on the URL.
  // t(labelKey) already falls back to returning the key string unchanged when it's not a
  // real i18n key, so a plain category name works as a "labelKey" with zero other changes.
  const LUCIDE_TO_MS = {
    "map-pin": "place", "door-open": "door_open", users: "groups", "building2": "apartment",
    toilet: "wc", bath: "bathtub", "shower-head": "shower", "move-vertical": "elevator",
    "arrow-up-down": "elevator", footprints: "stairs", "circle-parking": "local_parking",
    "square-parking": "local_parking", car: "directions_car", utensils: "restaurant",
    "utensils-crossed": "restaurant", coffee: "local_cafe", sofa: "weekend", store: "storefront",
    info: "info", key: "key", "key-round": "key", search: "search", image: "image",
    video: "videocam", accessibility: "accessible", refrigerator: "kitchen", school2: "school",
    "graduation-cap": "school", landmark: "museum", sparkles: "auto_awesome",
    "book-open": "menu_book", computer: "computer", home: "home", warehouse: "warehouse", volleyball: "sports_volleyball"
  };
  const CHIP_PALETTE = [[26, 115, 232], [161, 66, 244], [24, 128, 56], [227, 116, 0], [66, 133, 244], [0, 137, 123], [25, 103, 210], [194, 24, 91]];
  function applyDynamicCategories() {
    let categories = wf.categories || [];
    // Older published buildings can have synced POIs but no saved category list.
    // Recover their actual categories instead of displaying unrelated defaults.
    if (!categories.length) {
      const defaults = new Set(CHIP_KEYS.map(([key]) => key));
      const names = [...new Set(POIS.map(p => String(p.category || "").trim().toLowerCase()).filter(Boolean))];
      if (!names.some(name => name !== "general" && !defaults.has(name))) return;
      categories = names.filter(name => name !== "general").map(name => ({
        name: name.replace(/\b\w/g, letter => letter.toUpperCase()).replace(/\b(Bhm|Pg|Ug)\b/g, word => word.toUpperCase()),
        icon_key: /block/.test(name) ? "building2" : /basketball/.test(name) ? "volleyball" : /library/.test(name) ? "book-open" : /cafeteria/.test(name) ? "coffee" : "map-pin"
      }));
    }
    const sorted = categories.slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)));
    Object.keys(CAT_BASE).forEach(k => delete CAT_BASE[k]);
    CHIP_KEYS.length = 0;
    catNamesByKey = {};
    sorted.forEach((c, i) => {
      const key = String(c.name || "").trim().replace(/\s+/g," ").toLowerCase();
      if (!key) return;
      CAT_BASE[key] = { icon: LUCIDE_TO_MS[c.icon_key] || "place", color: CHIP_PALETTE[i % CHIP_PALETTE.length], labelKey: c.name, names: c.names || null };
      catNamesByKey[key] = c.names || null;
      CHIP_KEYS.push([key, c.name]);
    });
    // CAT's Proxy fallback (unmatched POI category) always reads CAT_BASE.room — keep a
    // generic entry there so a POI whose category string doesn't match any dashboard
    // category name still renders instead of breaking on an undefined icon/color/label.
    if (!CAT_BASE.room) CAT_BASE.room = { icon: "place", color: [95, 99, 104], labelKey: "viewer.catRoom" };
    if (isCampus()) {
      directory.buildings.forEach(([key,label],i) => {
        CAT_BASE[key] = {icon:'apartment',color:CHIP_PALETTE[i],labelKey:label,names:catNamesByKey[key]};
      });
      return;
    }
    departmentCategories().forEach((c, i) => {
      CAT_BASE[c.key] = { icon: c.icon, color: CHIP_PALETTE[i % CHIP_PALETTE.length], labelKey: c.name };
      CHIP_KEYS.push([c.key, c.name]);
    });
  }
  const rgb = (c) => `rgb(${c.join(",")})`;
  const cat = (p) => CAT[p.category] || CAT.room;
  const isDesk = () => window.matchMedia("(min-width:768px)").matches;
  let wf, POIS = [], byId = {}, fuse, thumbs = new Set();
  function buildSearchIndex() {
    POIS.forEach(p => p.tagsText = [cat(p).label, visitorFloor(p), p.note || ""].join(" "));
    if (isCampus()) { fuse = directory.index(POIS); return; }
    fuse = new Fuse(POIS, { keys: [{ name: "name", weight: 0.6 }, { name: "code", weight: 0.2 }, { name: "category", weight: 0.1 }, { name: "tagsText", weight: 0.1 }], threshold: 0.4, ignoreLocation: true, includeMatches: false });
  }
  const S = { mode: "home",
    uxMode: "buildings", dirFocus: "to", place: null, from: null, to: null, stepFree: false, route: null, navSteps: [], navI: 0, filter: null, categoryPoiIds: null, previewing: false, locMeta: null };

  // Matterport public viewer (?mp=1, see mp_background.js): same search/directions/
  // turn-by-turn UI, but POI selection and turn-by-turn clicks drive the live
  // Matterport Showcase camera (MpPreview.focusAt) instead of only the ArcGIS one.
  const pageQuery = () => window.WFQuery ? WFQuery() : new URLSearchParams(location.search);
  function isMpMode() { return pageQuery().get("mp") === "1"; }
  function onCampusMap() {
    if(!isCampus())return false;
    try{return $("mpFrame")?.contentWindow?.navmeOverviewMode?.()===true;}
    catch{return false;}
  }
  let openingSelectionMap=null;
  function showCampusSelectionMap(){
    if(!isCampus() || !isMpMode() || openingSelectionMap || onCampusMap() ||
        document.body.matches(".nav,.preview-session-active,.route-guidance-active"))return;
    const player=$("mpFrame")?.contentWindow;
    if(!player?.navmeSwitchView)return;
    // A field click also fires focus and opens results. Request the map once
    // instead of toggling back to the panorama on the second event.
    openingSelectionMap=player.navmeSwitchView(true).then(active=>{
      if(active)window.dispatchEvent(new Event("navme-view-change"));
    }).catch(()=>toast(t("viewer.mpViewFailed"))).finally(()=>{openingSelectionMap=null;});
  }
  function mpFocusSelection(which) {
    if(isCampus())return showCampusSelectionMap();
    if (!isMpMode() || !window.MpPreview || onCampusMap()) return;
    const p = S[which];
    if (!p || p === "me") return;
    const face = p.rotation || (p.expected_x != null
      ? { x: p.expected_x, y: p.expected_y, z: p.expected_z }
      : { x: p.x, y: p.y, z: p.z });
    focusSelectedPlace(p, face, true);
  }

  // ---------------- boot ----------------
  const boot = setInterval(() => { if (window.wf && window.wf.ready && window.wf.pois && window.wf.setStyle && window.wf.indoorReady) { clearInterval(boot); try { init(); } catch (e) { if (window.WFStartup) window.WFStartup.fail(); else throw e; } } }, 100);

  function drawerTopLimit() {
    let top = 8;
    for (const id of ['top','weatherBadge']) {
      const el = $(id); if (!el || !el.getClientRects().length || getComputedStyle(el).visibility==='hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.height) top = Math.max(top, rect.bottom+8);
    }
    return top;
  }
  // One gesture moves one stop. Bound the drag itself, so release never
  // bounces back across a stop after a long swipe.
  const middleSheetFraction = .46;
  function keyboardLayout(viewport,layoutHeight) {
    const lostHeight=layoutHeight-viewport.height;
    return {
      // Browser toolbars and pinch zoom also change the visual viewport.
      open:lostHeight>90 && Math.abs(viewport.scale-1)<.05,
      bottom:Math.max(0,lostHeight-viewport.offsetTop)
    };
  }
  function sheetStep(levels, index, delta) {
    const next = Math.min(levels.length-1, Math.max(0, index+Math.sign(delta)));
    const distance = Math.abs(levels[next]-levels[index]);
    const threshold = Math.max(6, Math.min(32, distance*.35));
    return {
      height: levels[index]+Math.sign(delta)*Math.min(distance, Math.abs(delta)),
      index: Math.abs(delta)>=threshold ? next : index
    };
  }
  function drawerMaxHeight(element) {
    const bottom = parseFloat(getComputedStyle(element).bottom) || 0;
    return Math.max(32,innerHeight-drawerTopLimit()-bottom);
  }
  function campusBuildingRow(key, label, count) {
    const pattern = directory.buildings.find(building => building[0] === key)?.[2];
    const poi = POIS.find(place => pattern?.test((place.base_name || place.name || '').trim()));
    const photo = poi && window.MpPreview?.poiCameraImage?.(poi.id)?.url;
    return `<button type="button" class="campus-building-row" data-category="${esc(key)}" ${poi ? `data-preview-poi="${esc(poi.id)}"` : ''}>
      <span class="campus-building-icon"><span class="ms" aria-hidden="true">apartment</span>
        ${photo ? `<img src="${esc(photo)}" width="56" height="36" alt="" decoding="async">` : ""}
      </span>
      <span class="campus-building-name">${esc(label)}</span>
      <span class="campus-building-count">${count} ${count === 1 ? 'place' : 'places'}</span>
      <span class="ms campus-building-next" aria-hidden="true">chevron_right</span>
    </button>`;
  }

  const directoryKeys = {
    'student union':'Student-Union','university recreation center':'UREC',
    'mebane building':'Mebane','chhs center':'CHHS','woodward building':'Woodward'
  };
  function buildingSections(places, row, heading) {
    const groups = new Map();
    for (const p of places) {
      const key = visitorFloor(p) || directory.kind(p)[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const order = ['First floor','Mezzanine','Second floor','Third floor'];
    const rank = name => order.includes(name) ? order.indexOf(name) : name === 'Maintenance' ? 6 : 5;
    const priority = p => {
      const name = placeLabel(p);
      if (/entrance|lobby|atrium|information desk/i.test(name)) return 0;
      return /custodial|electrical|storage|mechanical/i.test(name) ? 2 : 1;
    };
    return [...groups].sort(([a],[b]) => rank(a)-rank(b) || a.localeCompare(b))
      .map(([name,items]) => {
        items.sort((a,b) => priority(a)-priority(b) || placeLabel(a).localeCompare(placeLabel(b),undefined,{numeric:true}));
        return heading(esc(uiText(name)),items.length) + items.map(row).join('');
      }).join('');
  }
  function buildingMarker(key, count) {
    const entry = directory.buildings.find(([id]) => id === key);
    if (!entry) return {};
    return {
      selectedBuilding: entry[1],
      buildingName: campusLabel(key,entry[1]),
      countLabel: t(count === 1 ? 'viewer.onePlace' : 'viewer.placesCount',{n:count})
    };
  }
  function directoryResult(p, distance, preview = true, number, grouped = false) {
    const [kind,icon] = isCampus() ? directory.kind(p) : [cat(p).label,cat(p).icon];
    const photo = poiGalleryUrls(p, WF.shopsByPoiId?.[p.id], 1, false)[0];
    const english = (window.WFi18n?.getLocale?.() || 'en') === 'en';
    const meta = grouped ? '' : distance != null ? t('viewer.metresFromBuilding', {
      n: english ? WFUnits.distanceValue(distance) : distance
    }) : visitorFloor(p);
    return `<button type="button" data-poi="${esc(p.id)}" ${preview && !photo && (!isCampus() || p.camera_viewpoint) ? `data-preview-poi="${esc(p.id)}"` : ""} class="directory-result" ${number ? `data-number="${number}"` : ""}>
      <span class="directory-copy"><span class="directory-result-name">${esc(placeLabel(p))}</span>
        <small>${esc(uiText(kind))}${meta ? " · "+esc(uiText(meta)) : ""}</small>
        ${p.hours ? `<small>${esc(p.hours)}</small>` : ''}
      </span>
      <span class="directory-photo"><span class="ms" aria-hidden="true">${icon}</span>
        ${photo ? `<img src="${esc(photo)}" loading="lazy" decoding="async" alt="">` : ''}</span>
    </button>`;
  }

  function initOverviewDirectory() {
    let panel, frameWindow, activeKey = "", lastItems = null;
    let buildingsOpen = false, initialDirectory = true;
    const inBuildingDirectory = () => isCampus() && frameWindow?.navmeOverviewMode?.() && directoryKeys[activeKey];
    function campusHome(){
      const shortcuts = [
        ['buildings','apartment',t('viewer.buildings')], ['dining','local_cafe',t('viewer.dining')],
        ['access','accessible',t('viewer.stepFreeShort')], ['all','grid_view',t('viewer.allPlacesShort')]
      ];
      return `<div class="start-actions">
        <div class="start-grid">${shortcuts.map(([id,icon,label]) =>
          `<button type="button" data-browse="${id}"><span class="ms" aria-hidden="true">${icon}</span>${esc(uiText(label))}</button>`).join('')}</div>
        <div class="start-pair"><button type="button" data-browse="directions"><span class="ms" aria-hidden="true">route</span>${esc(t('viewer.getDirections'))}</button>
          <button type="button" data-browse="saved"><span class="ms" aria-hidden="true">bookmark_border</span>${esc(t('common.saved'))}</button></div>
      </div>`;
    }
    function browse(action) {
      if(action==='access') S.stepFree=true;
      if(action==='access' || action==='directions') return $('btnDirQuick').click();
      if(action==='saved') return showSavedPlaces();
      collapsed=false;
      drawerFraction=middleSheetFraction;
      if(action==='buildings'){
        buildingsOpen=true;
        render();
      }else{
        // Apply the shortcut before the category event builds the list and map pins.
        toggleChip(ALL_CAT, null, action === 'dining' ? 'Food & drink' : '');
      }
      panel.querySelector('.overview-back')?.focus({preventScroll:true});
    }
    let collapsed = false;
    let previewObserver;
    // Keep the full search prompt for assistive technology. Beside two
    // filters, a small screen may only have room for the building name.
    const fieldMeasure=document.createElement("canvas").getContext("2d");
    const fieldObserver=new ResizeObserver(entries=>{
      for(const {target} of entries){
        const prompt=target.getAttribute('aria-label');
        fieldMeasure.font=getComputedStyle(target).font;
        target.placeholder=target.clientWidth >= fieldMeasure.measureText(prompt).width+10
          ? prompt : target.dataset.scope;
      }
    });
    let drawerFraction = .36;
    let query = "", floor = "", type = "", range = "";
    let clusterIds = null;
    const findPlace = pattern => POIS.find(p=>pattern?.test((p.base_name || p.name || "").trim()));
    const anchor = key => {
      const pattern = directory.buildings.find(b=>b[0] === key)?.[2];
      return findPlace(pattern);
    };
    let drawerDragging = false;
    function syncDrawerControls() {
      if (!panel || panel.hidden) return;
      document.body.classList.toggle('overview-raised',!isDesk() && !collapsed && (drawerDragging || panel.getBoundingClientRect().height>innerHeight*.42));
      document.documentElement.style.setProperty('--overview-controls-bottom',
        Math.max(8, innerHeight - panel.getBoundingClientRect().top + 8) + 'px');
    }
    function overviewMaxHeight(){
      const max=drawerMaxHeight(panel);
      if(isDesk()||!activeKey)return max;
      const top=Math.max(drawerTopLimit(),($("chipsWrap")?.getBoundingClientRect().bottom||0)+8);
      const bottom=parseFloat(getComputedStyle(panel).bottom)||0;
      return Math.min(max,Math.max(68,innerHeight-top-bottom-100));
    }
    function layoutDrawer() {
      if (!panel) return;
      if (isDesk()) {
        const search = $("top")?.getBoundingClientRect();
        const credit = document.querySelector('.viewer-credit')?.getBoundingClientRect();
        if (search) {
          panel.style.setProperty('--overview-desktop-left',search.left+'px');
          panel.style.setProperty('--overview-desktop-width',search.width+'px');
          panel.style.setProperty('--overview-desktop-top',(search.bottom+12)+'px');
        }
        panel.style.setProperty('--overview-desktop-bottom',Math.max(12,credit?.height ? innerHeight-credit.top+8 : 80)+'px');
      }
      panel.style.height = isDesk() || collapsed ? '' : Math.min(overviewMaxHeight(),Math.round(innerHeight * drawerFraction)) + 'px';
      syncDrawerControls();
    }
    function bindDrawerHandle() {
      const handle = panel.querySelector('.overview-handle');
      let drag = null, moved = false;
      // The shortcut tray fits its contents and has just two positions.
      const stops = panel.classList.contains("visitor-home") ? [0,.36] : [0,.32,middleSheetFraction,.62,.82];
      const current = () => collapsed ? 0 : Math.max(1,stops.indexOf(drawerFraction));
      const snap = fraction => {
        const wasCollapsed = collapsed;
        collapsed = fraction === 0;
        if (!collapsed) drawerFraction = fraction;
        // Preserve list scroll, focus and thumbnail observers when resizing.
        if (wasCollapsed === collapsed) {
          panel.classList.toggle('collapsed',collapsed);
          layoutDrawer();
        } else render();
      };
      handle.onclick = () => {
        if (document.body.classList.contains("typing-search")) {
          panel.querySelector('.directory-search input')?.blur();
          return;
        }
        if (!moved) snap(stops[current()+1] ?? stops[stops.length-2]);
        moved = false;
      };
      handle.onkeydown = event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const step = event.key === 'ArrowUp' ? 1 : -1;
        snap(stops[current()+step] ?? stops[current()]);
      };
      handle.onpointerdown = event => {
        if (isDesk() || event.button !== 0 || !event.isPrimary || document.body.classList.contains("typing-search")) return;
        const max = overviewMaxHeight();
        const levels = stops.map(f => f ? Math.min(max,Math.round(innerHeight*f)) : 68);
        levels[current()] = panel.getBoundingClientRect().height;
        drag = {id:event.pointerId,y:event.clientY,levels,index:current()}; moved = false; drawerDragging = true;
        handle.setPointerCapture(event.pointerId);
        document.body.classList.add('overview-dragging');
      };
      handle.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        const delta = drag.y-event.clientY;
        if (Math.abs(delta) > 5) moved = true;
        if (!moved) return;
        panel.classList.remove('collapsed');
        panel.style.height = sheetStep(drag.levels,drag.index,delta).height+'px';
        syncDrawerControls();
      };
      const finish = event => {
        if (drag?.id !== event.pointerId) return;
        const target = sheetStep(drag.levels,drag.index,drag.y-event.clientY).index;
        drag = null; drawerDragging = false; document.body.classList.remove('overview-dragging');
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
        if (moved) snap(stops[event.type==='pointerup' ? target : current()]);
        else layoutDrawer();
      };
      handle.onpointerup = finish;
      handle.onpointercancel = finish;
      handle.onlostpointercapture = finish;
    }
    window.addEventListener('resize', layoutDrawer);
    window.addEventListener('wf-drawer-limit', layoutDrawer);

    function categoryCard(key, label) {
      const members = POIS.filter(p => matchesCategory(p, key));
      if (isCampus()) return campusBuildingRow(key, label, members.length);
      const labelled = members.find(p => p.name?.toLowerCase() === label.toLowerCase());
      const poi = labelled || members.find(p => p.photo_url || p.photo_urls?.length || p.gallery_images?.length) || members[0];
      const urls = poi ? poiGalleryUrls(poi, (WF.shopsByPoiId || {})[poi.id], 1) : [];
      const fallback = poi?.photo_url || poi?.photo_urls?.[0] || poi?.gallery_images?.[0];
      const value = urls[0] || (typeof fallback === 'object' ? fallback?.url || fallback?.image_url : fallback);
      const image = typeof value === 'string' && /^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(value) ? value : '';
      return `<button type="button" class="overview-category-card" data-category="${esc(key)}" ${poi ? `data-preview-poi="${esc(poi.id)}"` : ''} aria-pressed="${key === activeKey}">
        <span class="overview-card-photo"><span class="ms" aria-hidden="true">${esc(CAT[key].icon || 'apartment')}</span>${image ? `<img src="${esc(image)}" alt="${esc(poi.name)}" loading="lazy" decoding="async">` : ''}</span>
        <span class="overview-card-copy"><i style="background:${rgb(CAT[key].color)}"></i><span>${esc(label)}</span><small>${members.length}</small></span>
      </button>`;
    }
    window.addEventListener('wf-poi-camera-image', event => {
      if (!panel || !event.detail?.id) return;
      const image = window.MpPreview?.poiCameraImage?.(event.detail.id)?.url;
      if (!image) return;
      panel.querySelectorAll('[data-preview-poi]').forEach(card => {
        if (card.dataset.previewPoi !== String(event.detail.id)) return;
        const host = card.querySelector('.overview-card-photo, .directory-photo, .campus-building-icon');
        if (!host) return;
        let img = host.querySelector('img');
        if (!img) { img = document.createElement('img'); img.alt = byId[event.detail.id]?.name || ''; img.decoding = 'async'; host.append(img); }
        img.hidden = false; img.src = image;
      });
    });
    window.addEventListener('mp-background-ready', () => {
      if (!panel || panel.hidden || !previewObserver) return;
      panel.querySelectorAll('[data-preview-poi]').forEach(card => {
        previewObserver.unobserve(card);
        previewObserver.observe(card);
      });
    });
    const isElevator = p => /\b(elevators?|lifts?)\b/i.test(p.base_name || p.name);
    const filterText = choice => choice === 'Elevators' ? t('viewer.elevators') :
      choice === 'within50' ? t('viewer.within50') : uiText(choice);
    const directoryFilters = (items) => ({
      floor: {label:t('viewer.allFloors'), icon:'layers', value:floor,
        choices:[...new Set(items.map(visitorFloor).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))},
      type: {label:t('viewer.placeType'), icon:'category', value:type,
        choices:[...new Set(items.map(p=>directory.kind(p)[0]).concat(items.some(isElevator)?['Elevators']:[]))].sort()},
      range: {label:t('viewer.allPlacesShort'), icon:'near_me', value:range,
        choices:['Inside only','Nearby only','within50']},
    });
    function directoryControls(items) {
      const title = CHIPS().find(([key])=>key===activeKey)?.[1] || t('viewer.allPlacesShort');
      const filters = directoryFilters(items);
      if (activeKey !== 'student union' || !filters.floor.choices.length) delete filters.floor;
      if (activeKey === ALL_CAT || inBuildingDirectory()) delete filters.range;
      return `<div class="directory-tools"><label class="directory-search"><span class="ms" aria-hidden="true">search</span>
          <span class="input-frame"><input type="search" maxlength="100" enterkeyhint="done" autocorrect="off" autocomplete="off" data-scope="${esc(title)}" aria-label="${esc(t('viewer.searchInside', {name:title}))}" placeholder="${esc(t('viewer.searchInside', {name:title}))}" value="${esc(query)}"></span></label>
        <div class="directory-filters" role="group" aria-label="Place filters">
          ${Object.entries(filters).map(([key,filter])=>`
            <button type="button" class="directory-filter-chip" data-filter="${key}" aria-controls="directoryFilterOptions" aria-expanded="false">
              <span class="ms" aria-hidden="true">${filter.icon}</span>
              <span class="directory-filter-value"></span>
              <span class="ms directory-filter-arrow" aria-hidden="true">expand_more</span>
            </button>`).join('')}
        </div>
        </div><div id="directoryFilterOptions" class="directory-filter-popover" popover="auto"></div>`;
    }
    function bindDirectoryFilters(items,input) {
      const popup = panel.querySelector('.directory-filter-popover');
      const triggers = [...panel.querySelectorAll('.directory-filter-chip')];
      let trigger;
      const sync = () => {
        const filters = directoryFilters(items);
        for (const button of triggers) {
          const {label,value} = filters[button.dataset.filter];
          button.querySelector('.directory-filter-value').textContent = value ? filterText(value) : label;
          button.setAttribute('aria-label',value ? label + ', ' + filterText(value) : label);
          button.classList.toggle('filtered',Boolean(value));
        }
      };
      const close = () => {
        popup.hidePopover();
        trigger?.focus({preventScroll:true});
      };
      popup.addEventListener('toggle', () => {
        triggers.forEach(button=>button.setAttribute('aria-expanded',String(button===trigger && popup.matches(':popover-open'))));
      });
      for (const button of triggers) button.onclick = () => {
        if (trigger === button && popup.matches(':popover-open')) { close(); return; }
        trigger = button;
        const {label,value,choices} = directoryFilters(items)[button.dataset.filter];
        popup.innerHTML = `<div class="directory-filter-heading">${esc(label)}</div>
          <div class="directory-filter-choices" role="group" aria-label="${esc(label)}">
          ${['', ...choices].map(choice=>`<button type="button" data-value="${esc(choice)}" aria-pressed="${choice===value}">
            <span>${esc(choice ? filterText(choice) : (button.dataset.filter === 'type' ? 'All types' : label))}</span>
            <span class="ms" aria-hidden="true">check</span>
          </button>`).join('')}</div>`;
        const rect = button.getBoundingClientRect();
        popup.style.maxWidth = Math.min(264, innerWidth-16)+'px';
        popup.style.left = Math.max(8, Math.min(rect.left, innerWidth-Math.min(264,innerWidth-16)-8))+'px';
        if(!popup.matches(':popover-open')) popup.showPopover();
        const above = rect.top-8, below = innerHeight-rect.bottom-8;
        const openUp = below < 196 && above > below;
        popup.style.maxHeight = Math.max(96,Math.min(320,openUp ? above : below))+'px';
        popup.style.top = (openUp ? Math.max(8,rect.top-popup.offsetHeight-6) : rect.bottom+6)+'px';
        popup.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      };
      popup.onclick = event => {
        const choice = event.target.closest('button[data-value]');
        if (!choice) return;
        clusterIds = null;
        const {value} = choice.dataset;
        switch(trigger.dataset.filter){
          case 'floor': floor = value; range = ''; break;
          case 'type': type = value; range = ''; break;
          case 'range':
            range = value;
            if (range !== 'Inside only') query = input.value = floor = type = '';
            break;
        }
        close();
        sync();
        updateResults(items);
      };
      popup.onkeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); close(); return; }
        const choices = [...popup.querySelectorAll('button[data-value]')];
        const current = choices.indexOf(document.activeElement);
        const offset = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
        if (!offset && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length-1 :
          (current+offset+choices.length)%choices.length;
        choices[next]?.focus();
      };
      input.onkeydown = event => {
        if(event.key==="Enter" && !event.isComposing)input.blur();
      };
      input.oninput = () => {
        clusterIds = null;
        query = input.value;
        if (query.trim()) range = '';
        sync();
        updateResults(items);
      };
      sync();
    }
    function updateResults(items, updateMarkers = true) {
      const inside = activeKey && isCampus();
      const numberedDirectory = inBuildingDirectory();
      const numbers = numberedDirectory ? directory.buildingNumbers(POIS,activeKey,placeLabel) : new Map();
      let matches = items, nearby = [];
      if (inside) {
        const origin = anchor(activeKey);
        const accepts = p => matchesCategory(p,activeKey) && (!floor || floor===visitorFloor(p)) &&
          (!type || (type==='Elevators' ? isElevator(p) : type===directory.kind(p)[0]));
        matches = range==='Nearby only' || range==='within50' ? [] :
          query.trim() ? fuse(query,accepts) : items.filter(accepts);
        if (numberedDirectory) matches = matches.filter(p=>numbers.has(p.id)).sort((a,b)=>numbers.get(a.id)-numbers.get(b.id));
        if (!numberedDirectory && activeKey!==ALL_CAT && !query.trim() && !floor && !type && range!=='Inside only') {
          nearby = POIS.map(p=>({p,d:directory.nearby(origin,p)}))
            .filter(({d})=>d!=null && (range!=='within50' || d<=50)).sort((a,b)=>a.d-b.d);
        }
      }
      const list = panel.querySelector('.overview-places');
      if (activeKey) {
        const shown = clusterIds ? matches.filter(p=>clusterIds.has(p.id)) : matches;
        const shownNearby = clusterIds ? nearby.filter(({p})=>clusterIds.has(p.id)) : nearby;
        const count = shown.length + shownNearby.length;
        const badge = panel.querySelector('.overview-count');
        badge.textContent = count;
        badge.setAttribute('aria-label',count+(count===1?' place':' places'));
        const radius = (window.WFi18n?.getLocale?.() || "en") === "en" ? WFUnits.distance(120) : "120 m";
        const grouped = numberedDirectory && !query.trim();
        const row = p => directoryResult(p,null,true,numbers.get(p.id),grouped);
        const results = grouped ? buildingSections(shown,row,
          (name,n) => floor || (type && !visitorFloor(shown[0])) ? '' :
            `<h3 class="place-group">${name}<span>${n}</span></h3>`) :
          shown.map(row).join('') +
          (shownNearby.length ? '<h3>Nearby</h3><small>Within '+radius+' of the building marker, in a straight line</small>'+shownNearby.map(({p,d})=>directoryResult(p,d)).join('') : '');
        panel.querySelector('.overview-back')?.setAttribute('aria-label',clusterIds ? 'Back to all results' : 'Back to campus');
        list.innerHTML = results || '<p>No places match these filters.</p><button type="button" class="directory-reset">Clear filters</button>';
        list.scrollTop = 0;
        previewObserver.disconnect();
        list.querySelectorAll('[data-preview-poi]').forEach(card => previewObserver.observe(card));
        list.querySelectorAll('img').forEach(img=>img.onerror=()=>img.hidden=true);
        const highlight = e => frameWindow?.navmeHighlightPin?.(e.target.closest('[data-number]')?.dataset.number);
        list.onpointerover = list.onfocusin = highlight;
        list.onpointerleave = list.onfocusout = () => frameWindow?.navmeHighlightPin?.();
        list.onclick = event => {
          const button = event.target.closest('button');
          if (button?.dataset.poi) {
            panel.querySelector('.directory-search input')?.blur();
            openPlace(button.dataset.poi);
          }
          else if (button?.classList.contains('directory-reset')) {
            clusterIds = null;
            query = floor = type = range = "";
            render();
            panel.querySelector('input')?.focus();
          }
        };
      }
      if (!updateMarkers) return;
      const markers = matches.concat(nearby.map(row=>row.p)).filter(p=>[p.x,p.y,p.z].every(Number.isFinite));
      const buildingInfo = numberedDirectory ? buildingMarker(activeKey,markers.length) : {};
      frameWindow?.navmeOverviewMarkers?.(markers.map(p=>{
        const building = !activeKey && directory.buildings.find(([key])=>anchor(key)===p);
        const landmark = !activeKey && directory.landmarks.find(([,pattern])=>findPlace(pattern)===p);
        return {id:'category:overviewpoi:'+p.id,label:building ? campusLabel(building[0],building[1]) : placeLabel(p),name:placeLabel(p),sourceLabel:building?.[1] || landmark?.[0] || p.base_name || p.name,
          ...buildingInfo,
          placeType:directory.kind(p)[0],detail: numberedDirectory ? visitorFloor(p) : '',
          number:numbers.get(p.id),buildingKey:directoryKeys[building?.[0]] && building[0],directoryPlace:!!activeKey, campusLandmark:!!(building || landmark),
          preferName:building?.[0] === 'lynch hall',
          icon:activeKey ? directory.kind(p)[2] : ({'student union':'landmark','university recreation center':'fitness'}[building?.[0]] || landmark?.[2] || 'building2'),
          color:rgb((activeKey ? CAT[activeKey] : cat(p)).color),anchorPosition:{x:p.x,y:p.y,z:p.z}};
      }).reverse());
    }
    function openPlace(id, walkthrough = false) {
      const poi = byId[id];
      if (!poi) return;
      selectPlace(poi, {fly:isCampus() || walkthrough, enterWalkthrough:walkthrough, sheet:"half"});
    }
    function render() {
      if (drawerDragging) { lastItems = null; return; }
      lastItems = fuse;
      const items = activeKey ? POIS.filter(p=>matchesCategory(p,activeKey)) :
        isCampus() ? Array.from(new Set([...directory.buildings.map(([key])=>anchor(key)),
          ...directory.landmarks.map(([,pattern])=>findPlace(pattern))].filter(Boolean))) : [];
      const campus = isCampus();
      const landing=campus && !activeKey && !buildingsOpen;
      const title=activeKey===ALL_CAT ? t('viewer.allPlacesShort') : activeKey ?
        CHIPS().find(([key])=>key===activeKey)?.[1] : buildingsOpen ? t('viewer.buildings') : t('viewer.exploreCampus');
      panel.classList.toggle("visitor-home",landing);
      panel.classList.toggle("search-directory",Boolean(campus && activeKey && !collapsed));
      panel.classList.toggle("campus-directory", campus);
      panel.classList.toggle("campus-directory-home", campus && !activeKey);
      panel.innerHTML = `
        <button type="button" class="overview-handle" aria-label="Resize Explore campus drawer" aria-expanded="${!collapsed}"><span></span></button>
        <header class="overview-header">
          ${activeKey || buildingsOpen ? '<button type="button" class="overview-back" aria-label="Back to campus"><span class="ms" aria-hidden="true">arrow_back</span></button>' : campus ? "" : '<span class="ms" aria-hidden="true">apartment</span>'}
          <h2 class="overview-title">${esc(title)}</h2>
          <button type="button" class="overview-collapse" aria-label="Toggle place list" aria-expanded="${!collapsed}"><span class="overview-count" ${campus && !activeKey ? "hidden" : ""} aria-label="${activeKey ? items.length + ' places' : CHIPS().length + (isCampus() ? ' buildings' : ' categories')}">${activeKey ? items.length : CHIPS().length}</span><span class="ms" aria-hidden="true">${collapsed ? "expand_less" : "expand_more"}</span></button>
        </header>
        <div class="overview-content">
          ${landing ? campusHome() : ""}
          ${activeKey && isCampus() ? directoryControls(items) : ""}
          <div class="overview-categories" ${activeKey || landing ? "hidden" : ""} aria-label="Explore campus">${activeKey || landing ? "" : CHIPS().map(([key,label]) => categoryCard(key,label)).join("")}</div>
          <div class="overview-places" ${!activeKey ? "hidden" : ""} aria-label="Mapped places"></div>
        </div>`;
      panel.classList.toggle("collapsed", collapsed);
      layoutDrawer();
      bindDrawerHandle();
      previewObserver?.disconnect();
      panel.querySelectorAll('.overview-card-photo img, .campus-building-icon img').forEach(img => { img.onerror = () => { img.hidden = true; }; });
      previewObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting || panel.hidden || collapsed) continue;
          const poi = byId[entry.target.dataset.previewPoi];
          if (poi) window.MpPreview?.preparePoiCameraImage?.(poi, {publishedOnly:isCampus() && !entry.target.classList.contains('campus-building-row'), isRelevant:() => {
            if (!entry.target.isConnected || panel.hidden || collapsed) return false;
            const a=entry.target.getBoundingClientRect(),b=panel.getBoundingClientRect();
            return a.bottom>b.top && a.top<b.bottom;
          }});
        }
      }, {root:panel.querySelector(activeKey ? '.overview-places' : '.overview-categories'), rootMargin:'40px'});
      panel.querySelectorAll('[data-preview-poi]').forEach(card => previewObserver.observe(card));
      const collapse=panel.querySelector(".overview-collapse");
      if(panel.classList.contains("search-directory")){
        collapse.querySelector(".ms").textContent="close";
        collapse.setAttribute("aria-label",t("common.close"));
      }
      collapse.onclick = () => {
        if(panel.classList.contains("search-directory")){
          window.dispatchEvent(new Event("wf-explore-campus"));
          return;
        }
        collapsed = !collapsed;
        render();
      };
      const choose = key => toggleChip(key || null);
      const back = panel.querySelector(".overview-back");
      if (back) back.onclick = () => {
        if (activeKey && clusterIds) {
          clusterIds = null;
          frameWindow?.navmeResetCluster?.();
          updateResults(items, false);
          return;
        }
        if (activeKey) choose("");
        else { buildingsOpen=false; drawerFraction=.36; render(); }
        panel.querySelector('[data-browse],.overview-back')?.focus({preventScroll:true});
      };
      panel.querySelectorAll('[data-browse]').forEach(b=>b.onclick=()=>browse(b.dataset.browse));
      panel.querySelectorAll("[data-category]").forEach(button => button.onclick = () => choose(button.dataset.category));
      const input = panel.querySelector('.directory-search input');
      fieldObserver.disconnect();
      if (input) {
        fieldObserver.observe(input);
        bindDirectoryFilters(items,input);
      }
      updateResults(items);
    }
    window.addEventListener("wf-explore-campus", () => {
      buildingsOpen=false;
      collapsed=false;
      drawerFraction=.36;
      lastItems=null;
      toggleChip(null);
      syncOverview();
      showCampusSelectionMap();
    });
    window.addEventListener("wf-category-style", event => {
      const key = (isCampus() && S.filter===ALL_CAT) || CHIPS().some(([key]) => key === S.filter) ? S.filter : "";
      if (activeKey !== key) {
        clusterIds = null;
        query = floor = type = range = "";
        drawerFraction = key || buildingsOpen ? middleSheetFraction : .36;
        collapsed = false;
        activeKey = key;
      }
      if (activeKey === ALL_CAT && event.detail?.placeType != null) type = event.detail.placeType;
      if (activeKey) {
        collapsed = false;
        if(event.detail)drawerFraction=middleSheetFraction;
      }
      if (frameWindow && !["place","dir","nav"].includes(S.mode)) render();
    });
    window.addEventListener('navme-building-category', ({detail:key}) => {
      if(choosingEndpoint())return browseDirectionBuilding(key);
      if (!isCampus() || !["home","list"].includes(S.mode)) return;
      if(!key || directoryKeys[key]) toggleChip(key || null);
    });
    window.addEventListener('navme-pin-highlight', ({detail}) => {
      const list=directionPicker ? $("acList") : panel;
      if(!list)return;
      list.querySelector('.pin-focus')?.classList.remove('pin-focus');
      if(Number.isInteger(detail)){
        const row=list.querySelector('[data-number="'+detail+'"]');
        row?.classList.add('pin-focus');
        row?.scrollIntoView({block:'nearest'});
      }
    });
    const canPickMapPlace = () => panel && (!panel.hidden ||
      (S.mode === "place" && overviewDetails && !$("sheet").hidden));
    window.addEventListener("navme-overview-cluster", event => {
      if(choosingEndpoint() && directionPicker && Array.isArray(event.detail)){
        return browseDirectionBuilding(directionPicker.key,new Set(event.detail.map(String)));
      }
      if (!activeKey || !canPickMapPlace() || !Array.isArray(event.detail)) return;
      if (S.mode === "place") {
        $("sheetClose").click();
        panel.hidden = false;
        document.body.classList.add("overview-directory-visible");
      }
      clusterIds = new Set(event.detail.filter(id=>byId[id]));
      if (!isDesk() && inBuildingDirectory()) {
        drawerFraction = middleSheetFraction;
        layoutDrawer();
      }
      if (collapsed) {
        collapsed = false;
        render();
      } else {
        updateResults(POIS.filter(p=>matchesCategory(p,activeKey)), false);
      }
      panel.querySelector('.overview-back')?.focus({preventScroll:true});
    });
    window.addEventListener("navme-overview-poi", event => {
      if(choosingEndpoint()){
        const p=byId[event.detail];
        if(!p)return;
        const building=directionBuilding(p);
        if(building && directionPicker?.key!==building[0])return browseDirectionBuilding(building[0]);
        const i=acItems.findIndex(item=>String(item.poi?.id)===String(p.id));
        if(directionPicker && i>=0)return pickAc(i);
        closeAc();applyPoiToDir(p);return;
      }
      if (canPickMapPlace() && S.mode !== "dir" && S.mode !== "nav") openPlace(event.detail);
    });
    window.addEventListener("navme-overview-walkthrough", event => {
      if (canPickMapPlace() && S.mode !== "dir" && S.mode !== "nav") openPlace(event.detail, true);
    });
    let lastRoute,lastRouteViewer,selectionKey,selectionViewer;
    function endpointMarker(place, role) {
      if (!place) return null;
      const point = place === "me" ? wf.lastLoc : place;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return {id:'category:endpoint:'+role, endpoint:role, directoryPlace:true,
        label:nameOf(place), anchorPosition:{x:point.x, y:point.y, z:point.z ?? 0}};
    }
    // The directions, panorama and playback controls can occupy different
    // corners on a tablet or a rotated phone. Fit the largest useful clear
    // area, measured in the same coordinates as the map frame.
    function liveMapViewport(bounds,panels) {
      const full={left:8,top:8,right:bounds.width-8,bottom:bounds.height-8};
      let areas=[full];
      for(const box of panels){
        const left=box.left-bounds.left-8,right=box.right-bounds.left+8;
        const top=box.top-bounds.top-8,bottom=box.bottom-bounds.top+8;
        areas=areas.flatMap(r=>{
          if(right<=r.left||bottom<=r.top||left>=r.right||top>=r.bottom)return [r];
          return [{...r,right:left},{...r,left:right},{...r,bottom:top},{...r,top:bottom}]
            .filter(a=>a.right-a.left>60&&a.bottom-a.top>60);
        });
      }
      const score=r=>{
        const w=r.right-r.left,h=r.bottom-r.top;
        return Math.min(w,h)*Math.sqrt(w*h);
      };
      const best=areas.sort((a,b)=>score(b)-score(a))[0]||full;
      return {left:best.left,top:best.top,width:best.right-best.left,height:best.bottom-best.top};
    }
    function fitOverview(frame, target, obstruction = panel) {
      // Keep the last map framing while the keyboard covers the map.
      if(document.body.classList.contains("typing-search"))return;
      const bounds=frame.getBoundingClientRect();
      if(document.body.classList.contains('campus-live-map')){
        const panels=[];
        for(const id of ['mpDock','navBar','mpRouteGuidance','navBanner','previewEditRoute','expandPreviewMap']){
          const el=$(id);
          if(!el||el.hidden)continue;
          const box=el.getBoundingClientRect();
          if(!box.height||!box.width)continue;
          panels.push(box);
          if(id==='mpDock'||id==='navBar'){
            document.body.style.setProperty('--live-map-bottom',Math.ceil(innerHeight-box.top)+'px');
          }
        }
        target.navmeOverviewViewport?.({...liveMapViewport(bounds,panels),mobile:!isDesk()});
        return;
      }
      const panelBounds=obstruction?.getBoundingClientRect() || {right:bounds.left, height:0};
      let left=8,top=8,right=bounds.width-8,bottom=bounds.height-8;
      for(const id of (isDesk()?["top","chipsWrap"]:["top","chipsWrap","weatherBadge","mpRouteGuidance","navBanner"])){
        const element=$(id);
        if(!element || !element.getClientRects().length)continue;
        const rect=element.getBoundingClientRect();
        if(rect.height && rect.bottom>bounds.top && rect.top<bounds.top+bounds.height/2)
          top=Math.max(top,rect.bottom-bounds.top+8);
      }
      if (!isDesk() && !matchMedia("(max-height:540px) and (orientation:landscape)").matches) {
        top=Math.max(top,8-bounds.top);
        if (panelBounds.height) bottom=Math.min(bottom,panelBounds.top-bounds.top-8,innerHeight-bounds.top-8);
      }else{
        left=Math.max(left,$("top").getBoundingClientRect().right-bounds.left+12);
        if (panelBounds.height && panelBounds.left > bounds.left + bounds.width / 2) {
          right=Math.min(right,panelBounds.left-bounds.left-12);
        } else if (panelBounds.height) {
          left=Math.max(left,panelBounds.right-bounds.left+12);
        }
        top=8;
      }
      const rect={left:Math.max(0,left),top:Math.max(0,top),
        width:Math.max(1,right-left),height:Math.max(1,bottom-top)};
      target.navmeOverviewViewport?.({...rect,mobile:!isDesk()});
    }
    let insetBox,previewRow;
    function syncPreviewInset(target,frame,overview){
      const walking=S.mode==="nav" && window.MpPreview?.mapVisitProgress?.()?.walkthrough;
      const active=!!(target?.navmePreviewInset&&isCampus()&&S.route&&
        document.body.matches('.nav:not(.route-arrived)') &&
        (walking || document.body.classList.contains('preview-session-active')));
      document.body.classList.toggle('preview-with-inset',active);
      document.body.classList.toggle('walk-with-inset',active && !!walking);
      if(!active){
        if(previewRow)previewRow.hidden=insetBox.hidden=true;
        target?.navmePreviewInset?.(null);
        return false;
      }
      if(!previewRow){
        previewRow=document.createElement('button');
        previewRow.id='previewEditRoute';
        previewRow.type='button';
        previewRow.innerHTML='<span class="ms">trip_origin</span><strong></strong><span class="ms">arrow_forward</span><span class="ms fill">location_on</span><strong></strong><span class="ms">edit</span>';
        previewRow.onclick=()=>{window.MpPreview.close();foldRoute(false)};
        insetBox=document.createElement('button');insetBox.type='button';
        insetBox.id='expandPreviewMap';
        insetBox.innerHTML='<span class="ms">open_in_full</span>';
        insetBox.onclick=()=>$('btnDollhouse').click();
        document.body.append(previewRow,insetBox);
      }
      previewRow.hidden=!!walking;
      insetBox.hidden=false;
      const action=overview?'Expand 360° preview':'Expand route map';
      if(insetBox.title!==action){
        insetBox.title=action;
        insetBox.setAttribute('aria-label',action);
        insetBox.classList.toggle('panorama',overview);
      }
      const names=[$('compactFrom').textContent||S.from?.name,$('compactTo').textContent||S.to?.name];
      previewRow.querySelectorAll('strong').forEach((el,i)=>{if(el.textContent!==names[i])el.textContent=names[i]});
      previewRow.setAttribute('aria-label','Edit route from '+names[0]+' to '+names[1]);
      const map=insetBox.getBoundingClientRect(),outer=frame.getBoundingClientRect();
      target.navmePreviewInset({left:Math.round(map.left-outer.left),top:Math.round(map.top-outer.top),
        width:Math.round(map.width),height:Math.round(map.height)},overview);
      return true;
    }
    function syncOverview(){
      const frame = $("mpFrame");
      let target, overview = false;
      try { target = frame?.contentWindow; overview = target?.navmeOverviewMode?.() === true; } catch {}
      if (!panel) {
        panel = document.createElement("aside");
        panel.id = "overviewDirectory";
        // Keep the tapped row under the finger until click. A blur on
        // mousedown would move the whole panel back below the keyboard.
        panel.onmousedown = event => {
          if (document.body.classList.contains("typing-search") && event.target.closest("button")) event.preventDefault();
        };
        panel.setAttribute("aria-label", "Dollhouse places");
        panel.hidden = true;
        document.body.append(panel);
        new ResizeObserver(() => {
          syncDrawerControls();
          if (!panel.hidden && onCampusMap()) fitOverview($("mpFrame"),$("mpFrame").contentWindow);
        }).observe(panel);
        const navBar=$("navBar");
        if(navBar)new ResizeObserver(()=>{
          const rect=navBar.getBoundingClientRect();
          if(rect.height)document.body.style.setProperty('--walk-controls-bottom',Math.ceil(innerHeight-rect.top+10)+'px');
        }).observe(navBar);
      }
      document.body.classList.toggle("route-map-open", overview);
      const inset=syncPreviewInset(target,frame,overview);
      const picking=overview && directionPicker && choosingEndpoint() && !$("acList").hidden;
      const mapRoute=(inset||overview) && !picking && (S.mode==="dir" || S.mode==="nav") ? S.route : null;
      if((overview||inset) && (mapRoute!==lastRoute || target!==lastRouteViewer)){
        target.navmeOverheadRoute?.(mapRoute,S.navSteps);
        lastRoute=mapRoute;lastRouteViewer=target;
        if(isCampus()&&overview&&mapRoute){
          const current=()=>mapRoute===lastRoute&&target===lastRouteViewer&&S.route===mapRoute&&
            !window.MpPreview?.mapVisitProgress?.()&&target.navmeOverviewMode?.();
          window.MpPreview?.mapScanRoute?.(mapRoute,S.navSteps,S.from,S.to,current).then(scanPath=>{
            if(current()&&scanPath?.length>1)target.navmeOverheadRoute?.({navPath:scanPath,scanPath},[]);
          }).catch(error=>console.warn('[Map scans]',error.message));
        }
      }
      if((overview||inset) && mapRoute){
        const progress=window.MpPreview?.mapVisitProgress?.();
        const matching=progress && String(progress.from)===String(S.from?.id) && String(progress.to)===String(S.to?.id);
        target.navmeOverheadProgress?.(matching?progress:null);
      }
      const selecting = overview && isCampus() && ["dir","place","nav"].includes(S.mode);
      if (selecting) {
        const endpoints = picking ? directionPicker.tags : S.mode !== "place"
          ? [endpointMarker(S.from,"from"), endpointMarker(S.to,"to")].filter(Boolean)
          : [endpointMarker(S.place,"to")].filter(Boolean);
        const key = picking ? directionPicker : JSON.stringify(endpoints);
        if (key !== selectionKey || target !== selectionViewer) {
          target.navmeOverviewMarkers(endpoints);
          selectionKey = key;
          selectionViewer = target;
        }
        fitOverview(frame,target, picking ? $("acSheet") :
          S.mode==="nav" || document.body.classList.contains("preview-session-active") ? null : $("sheet"));
      } else if (selectionViewer && (overview || !["dir","nav","place"].includes(S.mode))) {
        selectionViewer.navmeOverviewMarkers?.([]);
        selectionViewer = null;
        selectionKey = null;
        lastItems = null;
      }
      const scopedPlaces = isCampus() && (isMpMode() || activeKey || S.filter === ALL_CAT);
      if(overview && initialDirectory && isCampus()) {
        initialDirectory=false;
        const params=new URLSearchParams(location.search);
        const key=Object.keys(directoryKeys).find(k=>directoryKeys[k]===params.get('stack'));
        if(key && ["home","list"].includes(S.mode)){
          frameWindow=target;
          toggleChip(key);
        }
      }
      panel.hidden = !(overview || scopedPlaces) || document.body.classList.contains("scan-editor-open") ||
        !["home","list"].includes(S.mode) || S.uxMode==="buildings" || $("sheet").classList.contains("visitor-info");
      document.body.classList.toggle("overview-directory-visible", !panel.hidden);
      if (panel.hidden) {
        panel.querySelector('.directory-filter-popover:popover-open')?.hidePopover();
        document.body.classList.remove('overview-raised');
        return;
      }
      if (frameWindow !== target || fuse !== lastItems) {
        frameWindow = target;
        render();
      }
      syncDrawerControls();
      if (overview) fitOverview(frame,target,isCampus()&&!$("acList").hidden ? $("acSheet") : panel);
    }
    window.addEventListener('navme-view-change',syncOverview);
    setInterval(syncOverview,250);
  }

  function init() {
    wf = window.wf;
    $("visitorVenue").textContent = isCampus() ? "UNC Charlotte" : WF.cfg.name || "";
    document.body.classList.toggle("visitor-campus", isCampus());
    if (isCampus()) {
      const credit = document.querySelector(".viewer-credit");
      if (credit) $("drawer").append(credit);
    }
    POIS = wf.pois.slice(); POIS.forEach(p => { localizePoiDetails(p); byId[p.id] = p; });
    wf.onPoiPick = (poiId) => {
      const p = byId[poiId];
      if (!p) return;
      if (S.mode === "dir" || S.mode === "nav") {
        if (S.mode === "nav") return; // don't change route mid-nav
        applyPoiToDir(p);
      } else {
        selectPlace(p, { fly: true });
      }
    };
    wf.catColor = (c) => (CAT[c] || CAT.room).color;
    loadCampus();
    if (window.WFi18n) WFi18n.onChange(() => refreshI18nChrome());
    const languageSelect = $('appLanguage');
    if (languageSelect && window.WFi18n) {
      languageSelect.value = WFi18n.getLocale();
      languageSelect.onchange = async () => {
        languageSelect.disabled = true;
        try { await WFi18n.setLocale(languageSelect.value); }
        finally { languageSelect.value = WFi18n.getLocale(); languageSelect.disabled = false; }
      };
    }
    window.addEventListener("wf-metadata-updated", () => { applyDynamicCategories(); refreshI18nChrome(); });
    window.addEventListener("wf-floors-updated", refreshI18nChrome);
    fetch(WF.D(WF.cfg.files.thumbs)).then(r => r.json()).then(a => {
      thumbs = new Set(a);
      // Add associated scan images without resetting the selected tab or sheet height.
      if (S.mode === "home" && $("venueTabPanel")) renderVenueTab();
      if (S.mode === "place" && S.place) selectPlace(S.place, { fly: false, sheet: $("sheet").dataset.state || "half" });
      if (S.route && (S.mode === "dir" || S.mode === "nav")) renderDirections(S.route);
      hydrateMatterportPoiPhotos();
    }).catch(() => { });
    // map chrome: hide ArcGIS default widgets except attribution
    wf.view2d.ui.components = ["attribution"];
    wf.on3DCreated = (v) => { v.ui.components = ["attribution"]; };
    // The initial 3D switch can finish before this UI binds. Synchronize both
    // existing and later views so the public mode label and map controls agree.
    const syncViewMode = () => {
      const on3d = wf.is3D();
      const view = wf.view();
      if (view && view.ui) view.ui.components = ["attribution"];
      if ($("btn3D")) {
        const targetKey = on3d ? "viewer.switch2d" : "viewer.switch3d";
        $("btn3D").textContent = on3d ? "2D" : "3D";
        $("btn3D").setAttribute("data-i18n-aria-label", targetKey);
        $("btn3D").setAttribute("aria-label", t(targetKey));
      }
    };
    window.addEventListener("wf-view-change", syncViewMode);
    syncViewMode();
    const uiLayer = new wf.esri.GraphicsLayer({ title: "UI markers" }); wf.map2d.add(uiLayer); S.uiLayer = uiLayer;
    applyDynamicCategories();
    buildSearchIndex();
    initOverviewDirectory();
    buildChips(); bindSearch(); bindDirections(); bindControls(); bindSheet(); bindDrawer(); bindNav();
    wf.onRoute = onRoute;
    wf.onLocalized = onLocalized;
    wf.onFloorUI = updateFloorPicker;
    wf.view2d.watch("zoom", updateFloorPicker);
    wf.view2d.watch("extent", placeMe);
    ["resize", "orientationchange"].forEach(e => window.addEventListener(e, () => { applyPadding(); placeMe(); }));
    window.addEventListener("wf-weather-updated", () => { applyPadding(); placeMe(); });
    window.addEventListener("wf-venue-info", () => {
      const info = window.WFVenueInfo && WFVenueInfo.get();
      if (info && info.building_slug && info.name) buildingVenueNames.set(info.building_slug, info.name);
      if (S.mode === "home" && $("venueTabPanel")) renderVenueTab();
    });
    window.addEventListener("wf-pois-updated", () => {
      POIS = wf.pois.slice(); byId = {}; POIS.forEach(p => { localizePoiDetails(p); byId[p.id] = p; }); buildSearchIndex();
      if (S.mode === "home" && $("venueTabPanel")) { ensureExplore(); renderVenueTab(); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); $("q").focus(); }
      if (e.key === "Escape") {
        if (!$("accountSheet").hidden) return closeAccountSheet();
        if (!$("savePlaceSheet").hidden) return closeSavePlace();
        closeAc(); closePop(); closeDrawer(); closeShareSheet();
      }
    });
    // prefs
    if (localStorage.getItem("wf_large") === "1") { $("togLarge").checked = true; document.body.classList.add("large"); }
    // Light/dark theme (decoupled from the 2D map's own style swatches): explicit user
    // choice always wins; absent one, light is the default everywhere (see
    // mp_background.js for the mp=1 default).
    const savedTheme = localStorage.getItem("wf_theme");
    if (savedTheme) {
      const light = savedTheme === "light";
      $("togHC").checked = light;
      document.body.classList.toggle("dark", !light);
    } else {
      $("togHC").checked = !document.body.classList.contains("dark");
    }
    if (savedTheme === "dark" && wf && wf.setStyle && !isMpMode()) void wf.setStyle("dark").catch(() => {});
    syncSidebarPreferences();
    if (window.WFVenueInfo) window.WFVenueInfo.render();
    window.dispatchEvent(new Event("wf-category-style"));
    const ready = (window.WF && WF.i18nReady) ? WF.i18nReady : Promise.resolve();
    const clearBoot = () => {
      document.body.classList.remove("booting");
      try { window.NavmeExperienceBoot?.finish(); } catch (_) {}
      try { updateFloorPicker(); } catch (_) {}
    };
    // Keep the ordinary map's existing failsafe. MP startup has a failure
    // deadline owned by its loader, rather than a timer that reveals blank UI.
    if (!isMpMode()) setTimeout(clearBoot, 8000);
    let startupGeneration = window.WFStartup && window.WFStartup.generation;
    Promise.resolve(ready).then(async () => {
      if (isMpMode()) {
        let attempt, ok;
        do {
          attempt = window.__mpBackgroundPromise;
          ok = await attempt;
        } while (attempt !== window.__mpBackgroundPromise);
        startupGeneration = window.WFStartup && window.WFStartup.generation;
        if (!ok) throw new Error("Background not ready");
      }
      try { if (window.WFi18n) WFi18n.applyDom(); } catch (_) {}
      // Translation reapplies the static aria label. Restore the active view's
      // target mode even when the initial 3D switch finished before UI startup.
      syncViewMode();
      // Apply links after the SDK is available, preserving destination/floor context.
      try { await applyDeepLink(); }
      catch (e) { console.warn("applyDeepLink", e); showHome(); }
      if (window.WFStartup) window.WFStartup.uiReady(startupGeneration);
      else clearBoot();
      try { updateFloorPicker(); } catch (_) {}
    }).catch(() => {
      // Never leave the branded boot screen covering a usable viewer when an
      // optional digital-twin/route startup fails (for example when the local
      // API is temporarily unavailable).  WFStartup owns the model loader,
      // while NavmeExperienceBoot is the page-level splash, so release both.
      try { window.NavmeExperienceBoot?.finish(); } catch (_) {}
      document.body.classList.remove("booting");
      if (window.WFStartup) window.WFStartup.fail(startupGeneration); else clearBoot();
    });
  }


  function refreshI18nChrome() {
    if (window.WFi18n) WFi18n.applyDom();
    if ($('appLanguage')) $('appLanguage').value = WFi18n.getLocale();
    // Keep the source text as fallback when a description or name lacks a translation.
    POIS.forEach(localizePoiDetails);
    buildSearchIndex();
    if (wf && wf.redrawPOIs) try { wf.redrawPOIs(); } catch (_) {}
    buildChips();
    window.dispatchEvent(new Event("wf-category-style"));
    // Floor picker: real-floor buttons show a language-agnostic digit (wf.floorLabel's
    // translation lives in each button's aria-label instead), only the "All" button's
    // visible text and every button's aria-label need updating here.
    const flList = $("floorList");
    if (flList) {
      flList.querySelectorAll("button[data-floor]").forEach(b => {
        const lab = wf.floorLabel(b.dataset.floor === "all" ? "all" : b.dataset.floor);
        if (b.dataset.floor === "all") b.textContent = t("viewer.floorAllShort");
        b.setAttribute("aria-label", lab);
      });
      updateFloorPicker();
    }
    const devFl = $("devFloors");
    if (devFl) devFl.querySelectorAll("button[data-floor]").forEach(b => {
      b.textContent = wf.floorLabel(b.dataset.floor);
    });
    const on3d = wf && wf.is3D && wf.is3D();
    if ($("btn3D")) { $("btn3D").textContent = on3d ? "2D" : "3D"; $("btn3D").setAttribute("aria-label", on3d ? t("viewer.switch2d") : t("viewer.switch3d")); }
    if (S.mode === "home") showHome();
    else if (S.mode === "place" && S.place) selectPlace(S.place, { fly: false, sheet: $("sheet").dataset.state });
    else if (S.mode === "dir" && S.route) renderDirections(S.route);
    else if (S.mode === "list" && S.filter && !isCampus()) {
      const title = S.filter === ALL_CAT ? (t("viewer.allCategories") || "All") : (CHIPS().find(x => x[0] === S.filter) || [, S.filter])[1];
      showCategoryList(categorySourceItems(), title, $("sheet").dataset.state || "half");
    } else if (S.mode === "about") about();
    else if (S.mode === "language") showLanguageSheet({ preservePosition: true });
    else if (S.mode === "recent") showRecentSearches();
    else if (S.mode === "help") showHelp();
    if (S.mode === "dir" || S.mode === "nav") syncDirFields();
  }


  // ---------------- deep links ----------------
  function slugifyPlaceName(name) {
    return String(name || "").trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  function publicPoiBaseSlug(place) {
    if (!place) return "";
    const english = {...place, name:place.base_name || place.names?.en || place.name};
    return slugifyPlaceName(isCampus() ? directory.placeName(english) : (english.display_name || english.name));
  }
  function publicPoiSlug(place) {
    const base = publicPoiBaseSlug(place);
    if (!base) return "";
    const matches = POIS.filter(candidate => publicPoiBaseSlug(candidate) === base);
    return matches.length > 1 ? `${base}--${encodeURIComponent(String(place.id))}` : base;
  }
  function poiFromPublicSlug(slug) {
    let wanted = String(slug || "").trim().toLowerCase();
    if (isCampus()) {
      if (wanted === "hostel-lynch-hall") wanted = "lynch-hall";
      if (wanted === "union-theatre") wanted = "union-theater";
    }
    if (!wanted) return null;
    // Match current readable links first, then preserve old raw-name links.
    return POIS.find(place => publicPoiSlug(place).toLowerCase() === wanted)
      || POIS.find(place => slugifyPlaceName(place.base_name || place.name) === slugifyPlaceName(wanted))
      || null;
  }
  async function applyDeepLink() {
    const q = pageQuery();
    const style = q.get("style") || (document.body.classList.contains("hc") ? "dark" : "map");
    await setStyle(style);
    if (q.get("floor") && !q.get("poiSlug")) wf.setFloor(q.get("floor"));
    if (q.get("me")) { const [lon, lat, F] = q.get("me").split(","); if (F) wf.setFloor(F); wf.localizeAt(+lon, +lat); onLocalized(wf.lastLoc, true); }
    if (q.get("mode") === "stepfree") S.stepFree = true;
    const meetingParams = new URLSearchParams(location.hash.slice(1));
    const shared = meetingParams.get('meeting'), compactMeeting = meetingParams.get('m');
    if (shared || compactMeeting) {
      try {
        if ((shared || compactMeeting).length > 3000) throw new Error('Invalid meeting point');
        const point = compactMeeting ? decodeMeetingPoint(compactMeeting) : JSON.parse(shared);
        if (point.building !== meetingBuilding()) throw new Error('This meeting point belongs to a different building');
        if (point.poiId) {
          if (!byId[point.poiId]) throw new Error('This meeting location is unavailable');
          selectPlace(byId[point.poiId], {fly:true});
        } else {
          if (![point.x,point.y,point.z].every(v=>typeof v==='number' && Number.isFinite(v) && Math.abs(v)<100000)) throw new Error('Invalid scan position');
          const rotation = point.rotation && [point.rotation.x,point.rotation.y].every(Number.isFinite) ? point.rotation : null;
          const place = savedScanPointPlace({...point,rotation,id:'meeting:shared',name:String(point.name||'Meeting point').slice(0,100),is_scan_point:true});
          byId[place.id]=place;
          selectPlace(place,{fly:true});
        }
        return;
      } catch(error) { toast(error.message || 'Invalid meeting link'); }
    }
    const to = byId[q.get("to")] || poiFromPublicSlug(q.get("poiSlug")), fromK = q.get("from");
    if (to && fromK) { S.to = to; S.from = fromK === "me" ? "me" : byId[fromK] || null; openDirections(); }
    else if (to) selectPlace(to, { fly: true });
    else {
      // A normal venue URL opens directly onto the current venue. The building
      // chooser remains available from the NavMe logo, but should not cover the
      // model automatically on every fresh visit.
      if (!q.get("floor")) wf.setFloor(WF.cfg.default_floor);
      S.mode = "home";
      setUxMode("places");
      closeSheet();
      if (!q.get("floor")) zoomBuilding(true);
    }
    if (q.get("view") === "3d") setTimeout(() => toggle3D(true), 300);
  }
  function resolveShareRef(v) {
    if (v == null || v === "") return null;
    if (v === "me") return "me";
    if (typeof v === "object") return v;
    return byId[v] || null;
  }
  function shareUrl(opts) {
    opts = opts || {};
    const kind = opts.kind || ((S.mode === "dir" || S.mode === "nav") && S.to && S.from ? "dir" : (S.place ? "place" : "view"));
    const from = opts.from !== undefined ? resolveShareRef(opts.from) : S.from;
    const to = opts.to !== undefined ? resolveShareRef(opts.to) : (S.to || S.place);
    const place = opts.place !== undefined ? resolveShareRef(opts.place) : S.place;
    const stepFree = opts.stepFree !== undefined ? !!opts.stepFree : !!S.stepFree;
    const u = new URL(location.href.split("?")[0]);
    const cur = pageQuery();
    if (cur.get("b") === "uncc-main-campus") u.pathname = "/unc-charlotte";
    const P = u.searchParams;
    if (cur.get("venue")) P.set("venue", cur.get("venue"));
    const cleanAlias = window.WF_ROUTE_ALIASES && window.WF_ROUTE_ALIASES[u.pathname.replace(/\/$/, "") || "/"];
    if (!cleanAlias && cur.get("b")) P.set("b", cur.get("b"));
    if (!cleanAlias && cur.get("mp")) P.set("mp", cur.get("mp"));
    if (kind === "dir") {
      if (to && to !== "me") P.set("to", to.id);
      if (from) P.set("from", from === "me" ? "me" : from.id);
      if (stepFree) P.set("mode", "stepfree");
    } else if (kind === "place" && place && place !== "me") {
      P.set("to", place.id);
    }
    // Use a readable public POI path for UNC Charlotte place links while
    // retaining the UUID internally for lookup and routing.
    const shortPlace = kind === "place" ? place : (kind === "dir" && !from ? to : null);
    if (shortPlace && venueSlug() === "uncc-main-campus") {
      const slug = publicPoiSlug(shortPlace);
      if (slug) {
        u.pathname = "/unc-charlotte/" + encodeURIComponent(slug);
        P.delete("to");
      }
    }
    if (wf.lastLoc && ((kind === "dir" && from === "me") || opts.includeMe)) {
      P.set("me", [wf.lastLoc.lon.toFixed(7), wf.lastLoc.lat.toFixed(7), wf.lastLoc.floor].join(","));
    }
    // Keep share links compact: map style and the default floor are implicit.
    // Only preserve non-default view state needed to reopen the same place.
    const floor = wf.currentFloor();
    const defaultFloor = wf.cfg?.default_floor || "";
    if (!shortPlace) {
      if (floor && floor !== defaultFloor) P.set("floor", floor);
      if (wf.style && wf.style !== "map") P.set("style", wf.style);
      if (wf.is3D()) P.set("view", "3d");
    }
    return u.toString();
  }
  function copyText(url) {
    const done = () => toast(t("viewer.linkCopied"));
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(done, () => fallbackCopy(url));
    else fallbackCopy(url);
    function fallbackCopy(txt) {
      const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { prompt("Copy this link", txt); }
      ta.remove();
    }
  }
  function shareOptsFromSheet() {
    const kindEl = document.querySelector('input[name="shareKind"]:checked');
    const kind = kindEl ? kindEl.value : "view";
    const fromV = ($("shFrom") && $("shFrom").value) || "";
    const toV = ($("shTo") && $("shTo").value) || "";
    return {
      kind,
      from: kind === "dir" ? (fromV || null) : undefined,
      to: kind === "dir" ? (toV || null) : undefined,
      place: kind === "place" ? (S.place || S.to) : undefined,
      stepFree: !!( $("shStepFree") && $("shStepFree").checked )
    };
  }
  function refreshSharePreview() {
    const opts = shareOptsFromSheet();
    const prev = $("shPreview");
    if (!prev) return;
    if (opts.kind === "dir" && (!opts.from || !opts.to)) {
      prev.textContent = t("viewer.shareNeedDir");
      return;
    }
    prev.textContent = shareUrl(opts);
  }
  function fillShareSelects() {
    const fromSel = $("shFrom"), toSel = $("shTo");
    if (!fromSel || !toSel) return;
    const pois = POIS.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const meLabel = t("viewer.yourLocation");
    const mkOpts = (includeMe, selected) => {
      let html = includeMe ? `<option value="me">${esc(meLabel)}</option>` : `<option value="">—</option>`;
      pois.forEach(p => {
        const sel = selected && selected !== "me" && selected.id === p.id ? " selected" : "";
        html += `<option value="${esc(p.id)}"${sel}>${esc(placeLabel(p))}</option>`;
      });
      return html;
    };
    let from0 = S.from;
    let to0 = S.to || S.place || null;
    if (!from0 && to0) from0 = wf.lastLoc ? "me" : defaultFrom(to0);
    if (!to0 && S.place) to0 = S.place;
    fromSel.innerHTML = mkOpts(true, from0);
    if (from0 === "me") fromSel.value = "me";
    else if (from0 && from0.id) fromSel.value = from0.id;
    toSel.innerHTML = mkOpts(false, to0);
    if (to0 && to0.id) toSel.value = to0.id;
    if ($("shStepFree")) $("shStepFree").checked = !!S.stepFree;
  }
  function setShareKind(kind) {
    const map = { view: "shKindView", place: "shKindPlace", dir: "shKindDir" };
    const el = $(map[kind] || "shKindView");
    if (el) el.checked = true;
    document.querySelectorAll(".share-kind").forEach(lab => {
      const inp = lab.querySelector('input[name="shareKind"]');
      lab.classList.toggle("on", !!(inp && inp.checked));
    });
    const dirFields = $("shareDirFields");
    if (dirFields) dirFields.hidden = kind !== "dir";
    refreshSharePreview();
  }
  function openShareSheet() {
    const m = $("shareSheet");
    if (!m) { // fallback if markup missing
      const url = shareUrl();
      copyText(url);
      if (navigator.share && !isDesk()) navigator.share({ title: document.title, url }).catch(() => { });
      return url;
    }
    bindShareSheet();
    const hasPlace = !!(S.place || (S.to && S.mode !== "dir" && S.mode !== "nav"));
    const placeLab = $("shKindPlaceLab");
    if (placeLab) {
      placeLab.hidden = !(S.place || S.to);
      const nm = $("shPlaceName");
      if (nm) nm.textContent = nameOf(S.place || S.to);
    }
    fillShareSelects();
    let kind = "view";
    if ((S.mode === "dir" || S.mode === "nav") && S.from && S.to) kind = "dir";
    else if (S.place || S.to) kind = "place";
    setShareKind(kind);
    const nat = $("shNative");
    if (nat) nat.hidden = !navigator.share;
    m.hidden = false;
    if (window.WFi18n && WFi18n.applyDom) WFi18n.applyDom(m);
    (nat && !nat.hidden ? nat : $("shCopy") || $("shClose")).focus();
    return shareUrl(shareOptsFromSheet());
  }
  function closeShareSheet() { const m = $("shareSheet"); if (m) m.hidden = true; }
  function bindShareSheet() {
    const m = $("shareSheet"); if (!m || m.dataset.bound) return;
    m.dataset.bound = "1";
    const close = () => closeShareSheet();
    if ($("shClose")) $("shClose").onclick = close;
    m.addEventListener("click", (ev) => { if (ev.target === m) close(); });
    ["shKindView", "shKindPlace", "shKindDir"].forEach(id => {
      const el = $(id); if (!el) return;
      el.onchange = () => setShareKind(el.value);
    });
    if ($("shFrom")) $("shFrom").onchange = refreshSharePreview;
    if ($("shTo")) $("shTo").onchange = refreshSharePreview;
    if ($("shStepFree")) $("shStepFree").onchange = refreshSharePreview;
    if ($("shCopy")) $("shCopy").onclick = () => {
      const opts = shareOptsFromSheet();
      if (opts.kind === "dir" && (!opts.from || !opts.to)) { toast(t("viewer.shareNeedDir")); return; }
      const url = shareUrl(opts);
      copyText(url);
      closeShareSheet();
    };
    if ($("shNative")) $("shNative").onclick = () => {
      const opts = shareOptsFromSheet();
      if (opts.kind === "dir" && (!opts.from || !opts.to)) { toast(t("viewer.shareNeedDir")); return; }
      const url = shareUrl(opts);
      if (navigator.share) navigator.share({ title: document.title, url }).then(() => closeShareSheet()).catch(() => { });
      else { copyText(url); closeShareSheet(); }
    };
  }
  function share() { return openShareSheet(); }
  wfShare = share;
  // ---------------- search + autocomplete ----------------
  let acTarget = null, acItems = [], acSel = -1;
  const directionCategories = { fromQ: "__all__", toQ: "__all__" };
  let directionPicker=null;
  const endpointField = input => input===$("fromQ") || input===$("toQ");
  const choosingEndpoint = () => S.mode==="dir" && isCampus() &&
    !document.body.matches(".nav,.preview-session-active,.route-guidance-active");
  function panoramaTarget(){
    if(S.mode==="place")return S.place;
    if(!choosingEndpoint())return null;
    // The empty field is focused automatically when only one endpoint exists.
    const preferred=S[S.dirFocus];
    if(preferred && preferred!=="me")return preferred;
    return [S.to,S.from].find(p=>p && p!=="me") || null;
  }
  function directionBuilding(p){
    return directory.buildings.find(([, ,pattern])=>pattern.test((p.base_name || p.name || "").trim()));
  }
  function browseDirectionBuilding(key,ids){
    if(!choosingEndpoint())return;
    const input=$(S.dirFocus==="from"?"fromQ":"toQ");
    directionCategories[input.id]=key;
    input.value=key===ALL_CAT && !ids && directionPicker?.role===S.dirFocus ? directionPicker.query : "";
    closeSheet();
    searchSnap=key===ALL_CAT && !ids ? 0 : isDesk() ? 2 : 1;
    renderAc(input,undefined,ids);
    // Dismiss the phone keyboard so the list and the map can be used together.
    if(!isDesk())input.blur();
  }
  function renderCampusEndpoints(input,ids){
    showCampusSelectionMap();
    const role=input===$("fromQ")?"from":"to";
    S.dirFocus=role;
    const opposite=S[role==="from"?"to":"from"];
    const key=directionCategories[input.id]||ALL_CAT;
    const all=key===ALL_CAT;
    const term=input.value===nameOf(S[role])?"":input.value.trim();
    const selected=directory.buildings.find(([k])=>k===key);
    const numbers=all ? null : directory.buildingNumbers(POIS,key,placeLabel,true);
    const eligible=p=>p.id!==opposite?.id && !p._remote && (all || numbers.has(p.id));
    const members=POIS.filter(eligible);
    const buildings=all && !ids ? directory.buildings.map(([k,name,pattern])=>{
      const anchor=POIS.find(p=>pattern.test((p.base_name||p.name||"").trim()));
      const label=campusLabel(k,name);
      const places=POIS.filter(p=>matchesCategory(p,k)&&p.id!==opposite?.id);
      return {k,name,label,anchor,places};
    }) : [];
    const needle=term.toLowerCase();
    const groups=buildings.filter(b=>b.places.length && (!needle ||
      [b.label,b.name,b.k,b.anchor?.name].some(n=>n?.toLowerCase().includes(needle))));
    const found=term?search(term,true,eligible):members;
    const places=found.filter(p=>{
      const entry=directionBuilding(p);
      return (!ids || ids.has(String(p.id))) && !(entry && groups.some(b=>b.k===entry[0]));
    });
    if(all&&!term)places.sort((a,b)=>placeLabel(a).localeCompare(placeLabel(b),"en",{numeric:true}));
    const list=$("acList"),tags=[];
    acItems=[];
    const title=selected ? campusLabel(key,selected[1]) : t("viewer.buildings");
    const query=all ? term : directionPicker?.role===role ? directionPicker.query : "";
    let html="";
    if(!all || ids){
      acItems.push({browse:ids?key:ALL_CAT});
      const back=ids ? title : query ? t("viewer.resultsFor",{query}) : t("viewer.allBuildings");
      html+='<li role="option" id="ac0" class="direction-back"><span class="ms" aria-hidden="true">arrow_back</span><b>'+esc(back)+'</b></li>';
    }
    if(groups.length)html+='<li class="hdr" role="presentation">'+esc(t("viewer.buildings"))+'</li>';
    const buildingInfo = selected ? buildingMarker(key,places.length) : {};
    function mark(p,b,number){
      if(!p || ![p.x,p.y,p.z].every(Number.isFinite))return;
      tags.push({id:"category:overviewpoi:"+p.id,label:b?.label||placeLabel(p),sourceLabel:b?.name||p.base_name||p.name,
        placeType:directory.kind(p)[0],detail: number ? visitorFloor(p) : '',
        ...buildingInfo,buildingKey:b?.k,campusLandmark:!!b,directoryPlace:!b,number,endpointChoice:true,icon:b?"building2":directory.kind(p)[2],
        anchorPosition:{x:p.x,y:p.y,z:p.z}});
    }
    for(const b of groups){
      const i=acItems.push({browse:b.k})-1;
      const count=t(b.places.length===1?"viewer.onePlace":"viewer.placesCount",{n:b.places.length});
      html+='<li role="option" id="ac'+i+'" data-building="'+esc(b.k)+'"><span class="ic"><span class="ms" aria-hidden="true">apartment</span></span><span class="t"><b>'+esc(b.label)+'</b><span class="s">'+esc(count)+'</span></span><span class="ms" aria-hidden="true">chevron_right</span></li>';
      mark(b.anchor,b);
    }
    const history=all && !term && !ids ? recent().map(id=>byId[id]).filter(p=>places.includes(p)) : [];
    if(history.length){
      html+='<li class="hdr" role="presentation">'+esc(t("viewer.recent"))+'</li>';
      for(const p of history)html+=itemHtml(p,true,acItems.push({poi:p})-1);
    }
    if(places.length>history.length){
      const prompt=role==="from" ? t("viewer.startPoint") : t("viewer.destination");
      const row = p => {
        const number=!all?numbers.get(p.id):undefined;
        const i=acItems.push({poi:p})-1;
        if(!groups.length)mark(p,null,number);
        return itemHtml(p,false,i,number);
      };
      if (selected && !term) {
        html += buildingSections(places,row,name => '<li class="hdr" role="presentation">'+name+'</li>');
      } else {
        html+='<li class="hdr" role="presentation">'+esc(prompt)+'</li>';
        html+=places.filter(p=>!history.includes(p)).map(row).join('');
      }
    }
    if(!places.length&&!groups.length)html+='<li class="hdr ac-message" role="presentation">'+esc(term?t('viewer.noMatches',{q:term}):"No places found.")+'</li>';
    list.onpointerover=e=>$("mpFrame")?.contentWindow?.navmeHighlightPin?.(e.target.closest('[data-number]')?.dataset.number);
    list.onpointerleave=()=>$("mpFrame")?.contentWindow?.navmeHighlightPin?.();
    directionPicker={role,key,tags,ids,query};
    list.innerHTML=html;
    list.classList.add("direction-results");
    $("acClose").hidden=false;
    list.hidden=false;
    document.body.classList.add("ac-open");
    input.setAttribute("aria-expanded","true");
    input.removeAttribute("aria-activedescendant");
    acSel=-1;list.scrollTop=0;
    list.querySelectorAll('li[role=option]').forEach(li=>{
      li.onmousedown=e=>e.preventDefault();
      li.onclick=()=>pickAc(Number(li.id.slice(2)));
    });
    syncCategoryButtons(key);
    positionSuggestions();
    window.dispatchEvent(new Event('navme-view-change'));
  }
  const recent = () => {
    try {
      const stored = JSON.parse(localStorage.getItem("wf_recent") || "[]");
      return (Array.isArray(stored) ? stored : []).filter(id => byId[id]).slice(0, 3);
    } catch (e) { return []; }
  };
  const pushRecent = (id) => { const r = [id].concat(recent().filter(x => x !== id)).slice(0, 3); localStorage.setItem("wf_recent", JSON.stringify(r)); };
  function removeRecent(id) {
    try {
      const stored = JSON.parse(localStorage.getItem("wf_recent") || "[]");
      const remaining = (Array.isArray(stored) ? stored : []).filter(value => String(value) !== String(id));
      localStorage.setItem("wf_recent", JSON.stringify(remaining));
      return true;
    } catch (_) {
      toast(t("viewer.removeRecentFailed"));
      return false;
    }
  }
  // ---- campus: other buildings of the venue (search across buildings, markers on the map) ----
  let REMOTE = [], rfuse = null;
  function loadCampus() {
    const others = WF.others || []; if (!others.length) return;
    const lyr = new wf.esri.GraphicsLayer({ title: "Other buildings" }); wf.map2d.add(lyr);
    wf._campusLayer = lyr;
    wf._campusBuildings = others.slice();
    function drawCampus() {
      lyr.removeAll();
      const showNames = !!wf.showLabels;
      (wf._campusBuildings || []).forEach(b => {
        if (!b.center) return;
        const pt = new wf.esri.Point({ longitude: b.center.lon, latitude: b.center.lat });
        lyr.add(new wf.esri.Graphic({ geometry: pt, attributes: { bslug: b.slug }, symbol: { type: "simple-marker", size: 16, color: [26, 115, 232], outline: { color: "white", width: 2 } } }));
        if (showNames) {
          lyr.add(new wf.esri.Graphic({ geometry: pt, attributes: { bslug: b.slug }, symbol: { type: "text", text: b.name, yoffset: 14, color: [32, 33, 36], haloColor: "white", haloSize: 1.5, font: { size: 11, weight: "bold" } } }));
        }
      });
    }
    wf.refreshCampusLabels = drawCampus;
    wf.onShowLabels = (on) => { drawCampus(); };
    others.forEach(b => {
      fetch(b.dataUrl + "pois.json").then(r => r.json()).then(d => {
        d.pois.forEach(p => { p._remote = { slug: b.slug, name: b.name }; p.tagsText = b.name; REMOTE.push(p); });
        rfuse = new Fuse(REMOTE, { keys: [{ name: "name", weight: 0.7 }, { name: "tagsText", weight: 0.3 }], threshold: 0.4, ignoreLocation: true });
      }).catch(() => { });
    });
    drawCampus();
    wf.view2d.on("click", (e) => wf.view2d.hitTest(e, { include: [lyr] }).then(h => { const g = h.results[0]; if (g && g.graphic.attributes) goBuilding(g.graphic.attributes.bslug); }));
  }
  function goBuilding(slug, poiId) {
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:"building-change"});
    const u = new URL("/", location.href);
    const q0 = typeof WFQuery === "function" ? WFQuery() : new URLSearchParams(location.search);
    if (q0.get("venue")) u.searchParams.set("venue", q0.get("venue"));
    u.searchParams.set("b", slug);
    // A building switch is still part of the same viewer session. Keep the live
    // Matterport background enabled instead of silently falling back to the 2D map.
    if (q0.get("mp") === "1" || slug === "uncc-main-campus") u.searchParams.set("mp", "1");
    if (poiId) u.searchParams.set("to", poiId);
    location.href = u.toString();
  }
  const normCat = v => String(v || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  function matchesCategory(p, catKey) {
    if (!p) return false;
    if (!catKey || catKey === ALL_CAT) return true;
    if (isCampus()) return directory.building(p) === catKey;
    const department = departmentCategories().find(c => c.key === catKey);
    if (department) return department.poiIds.includes(String(p.id));
    const k = normCat(catKey);
    return p.category === catKey || p.category_id === catKey || p.categoryId === catKey ||
      normCat(p.category) === k || normCat(p.category_name) === k ||
      (Array.isArray(p.category_ids) && p.category_ids.includes(catKey)) ||
      (Array.isArray(p.categories) && p.categories.some(x => x === catKey || normCat(x) === k));
  }
  function search(txt, local, scope) {
    txt = (txt || "").trim();
    if (!txt) return null;
    const run = q => {
      const r = isCampus() ? fuse(q, scope, 30) : fuse.search(q, { limit: 30 }).map(x => x.item);
      if (!local && rfuse) r.push(...rfuse.search(q, { limit: 10 }).map(x => x.item));
      return r;
    };
    let res = run(txt);
    if (!res.length && txt.includes(" · ")) {
      const stripped = txt.split(" · ")[0].trim();
      if (stripped) res = run(stripped);
    }
    return res;
  }
  let searchSnap=0, searchDrag=null;
  function searchHeights(){
    const height=window.visualViewport?.height||innerHeight;
    const sheet=$("acSheet");
    const bottom=innerHeight-parseFloat(getComputedStyle(sheet).bottom);
    const available=Math.max(90,bottom-$("top").getBoundingClientRect().bottom-8);
    const compact=Math.min(available,Math.max(132,Math.min(265,height*.32)));
    // In portrait the map and its panorama button share the space above
    // the results. In the side column the map remains visible to the right.
    const reserve=sheet.offsetWidth>=innerWidth-1 ? Math.min(130,height*.18) : 0;
    const full=Math.max(compact,Math.min(available-reserve,height*.82));
    // Keep a usable middle position when a software keyboard limits height.
    const margin=(full-compact)*.25;
    const middle=Math.max(compact+margin,Math.min(full-margin,height*middleSheetFraction));
    return [compact,middle,full].map(Math.round);
  }
  function bindSearchSheet(){
    const handle=$("acHandle"),sheet=$("acSheet");
    let moved=false;
    function snap(index){
      searchSnap=Math.max(0,Math.min(2,index));
      positionSuggestions();
    }
    handle.onmousedown=event=>event.preventDefault();
    handle.onpointerdown=event=>{
      if(event.button!==0||!event.isPrimary)return;
      moved=false;
      if(document.body.classList.contains("typing-search"))return;
      searchDrag={id:event.pointerId,y:event.clientY,levels:searchHeights()};
      sheet.setAttribute('data-dragging','');
      handle.setPointerCapture(event.pointerId);
    };
    handle.onpointermove=event=>{
      if(searchDrag?.id!==event.pointerId)return;
      const {y,levels}=searchDrag;
      const delta=y-event.clientY;
      if(!moved&&Math.abs(delta)<5)return;
      moved=true;
      const size=searchSnap===0 && delta<0 ? Math.max(60,levels[0]+delta)
        : sheetStep(levels,searchSnap,delta).height;
      sheet.style.setProperty('--ac-size',size+'px');
    };
    handle.onpointerup=event=>{
      if(searchDrag?.id!==event.pointerId)return;
      const {y,levels}=searchDrag;
      searchDrag=null;
      sheet.removeAttribute('data-dragging');
      if(!moved)return;
      const delta=y-event.clientY;
      if(delta < -55 && searchSnap===0)return cancelSearch(acTarget);
      snap(sheetStep(levels,searchSnap,delta).index);
    };
    handle.onlostpointercapture=()=>{
      if(searchDrag){searchDrag=null;sheet.removeAttribute('data-dragging');positionSuggestions();}
    };
    handle.onclick=event=>{
      if(document.body.classList.contains("typing-search")){
        handle.focus({preventScroll:true});
        return;
      }
      if(!moved||event.detail===0)snap(searchSnap===2 ? 1 : searchSnap+1);
    };
    handle.onkeydown=event=>{
      if(event.key==="Escape")return cancelSearch(acTarget);
      if(event.key!=="ArrowDown"&&event.key!=="ArrowUp")return;
      event.preventDefault();
      snap(searchSnap+(event.key==="ArrowUp"?1:-1));
    };
  }
  function positionSuggestions() {
    if ($("acList").hidden) return;
    const directions = $("acList").classList.contains("direction-results");
    const anchor = directions ? ($("chipsWrap").offsetHeight ? $("chipsWrap") : $("dirBox")) : $("searchBox");
    const top = $("top").getBoundingClientRect().top;
    $("top").style.setProperty("--acTop", Math.round(anchor.getBoundingClientRect().bottom - top + 6) + "px");
    if(isCampus()){
      const sheet=$("acSheet");
      if(!searchDrag){
        const levels=searchHeights();
        sheet.style.setProperty('--ac-size',levels[searchSnap]+'px');
        $("acHandle").setAttribute('aria-expanded',String(searchSnap>0));
      }
      const box=sheet.getBoundingClientRect();
      document.body.style.setProperty("--list-clearance",Math.ceil(innerHeight-box.top+8)+"px");
    }
  }
  function renderAc(input, extra, ids) {
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:input.value ? "search-input" : "search-open"});
    acTarget = input;
    if(endpointField(input)&&choosingEndpoint())return renderCampusEndpoints(input,ids);
    directionPicker=null;
    $("acClose").hidden = !isCampus();
    $("acList").classList.remove("direction-results");
    if (input === $("q") && S.uxMode === "buildings") {
      const txt = input.value; const list = $("acList"); acItems = [];
      let buildings = allBuildings();
      const qtxt = (txt || "").trim().toLowerCase();
      if (qtxt) buildings = buildings.filter(b => (buildingDisplayName(b) + " " + (b.address || "") + " " + (b.slug || "")).toLowerCase().includes(qtxt));
      let html = `<li class="hdr" role="presentation">${esc(t("viewer.chooseBuilding"))}</li>`;
      buildings.forEach(b => {
        acItems.push({ building: b });
        html += `<li role="option" id="ac${acItems.length - 1}"><span class="ic" style="background:rgba(26,115,232,.12)"><span class="ms fill" style="color:var(--blue)">apartment</span></span><span class="t"><b>${esc(buildingDisplayName(b))}</b><div class="s">${esc(b.address || "")}</div></span></li>`;
      });
      if (isCampus() && qtxt) {
        const places = search(txt, false) || [];
        if (places.length) html += '<li class="hdr" role="presentation">Places</li>';
        for (const poi of places) {
          acItems.push({poi});
          html += itemHtml(poi, false, acItems.length - 1);
        }
      }
      if (!acItems.length) html += `<li class="hdr ac-message" role="presentation">${esc(t("viewer.noMatches", { q: txt }))}</li>`;
      list.innerHTML = html; list.hidden = false; document.body.classList.add("ac-open"); acSel = -1; input.setAttribute("aria-expanded", "true");
      list.querySelectorAll("li[role=option]").forEach((li) => { li.onmousedown = (e) => { e.preventDefault(); pickAc(+li.id.slice(2)); }; });
      positionSuggestions();
      // keep sheet gallery in sync while typing
      if (S.mode === "home") showBuildingPicker(txt);
      return;
    }
    const txt = input.value;
    // After a building is selected (places mode), main search is this building only.
    const localOnly = input !== $("q") || S.uxMode === "places";
    const directionSearch = input === $("fromQ") || input === $("toQ") || !!input.onJourneyPick;
    const selectedCategory = directionSearch ? directionCategories[input.id] : ALL_CAT;
    let res = search(txt, localOnly, directionSearch ? p => matchesCategory(p, selectedCategory) : undefined);
    if (directionSearch) {
      res = (res || POIS.slice()).filter(p => matchesCategory(p, selectedCategory));
      const opposite = input === $("fromQ") ? S.to : S.from;
      if (opposite && opposite !== "me") res = res.filter(p => String(p.id) !== String(opposite.id));
      syncCategoryButtons(selectedCategory);
    }
    const list = $("acList"); let html = ""; acItems = [];
    if (extra) extra.forEach(x => { acItems.push(x); html += `<li role="option" id="ac${acItems.length - 1}"><span class="ic" style="background:${x.color}"><span class="ms fill">${x.icon}</span></span><span class="t"><b>${esc(x.label)}</b><div class="s">${esc(x.sub || "")}</div></span></li>`; });
    if (directionSearch && !txt.trim()) {
      const opposite = input === $("fromQ") ? S.to : S.from;
      const remembered = recent().filter(id => byId[id] && matchesCategory(byId[id], selectedCategory) &&
        (!opposite || opposite === "me" || String(id) !== String(opposite.id)));
      if (remembered.length) {
        html += `<li class="hdr" role="presentation">${esc(t("viewer.recent"))}</li>`;
        remembered.forEach(id => { acItems.push({ poi: byId[id] }); html += itemHtml(byId[id], true, acItems.length - 1); });
      }
      const label = selectedCategory === ALL_CAT ? (t("viewer.allCategories") || "All")
        : (CHIPS().find(([key]) => key === selectedCategory) || [, selectedCategory])[1];
      const remaining = res.filter(p => !remembered.includes(p.id));
      if (remaining.length) html += `<li class="hdr" role="presentation">${esc(label)}</li>`;
      remaining.forEach(p => { acItems.push({ poi: p }); html += itemHtml(p, false, acItems.length - 1); });
      if (!res.length) html += `<li class="hdr ac-message" role="presentation">${esc(t("viewer.noMappedYet", {title: label}))}</li>`;
    } else if (!res) {
      const rc = recent().filter(id => byId[id]);
      if (rc.length) { html += `<li class="hdr" role="presentation">${esc(t("viewer.recent"))}</li>`; rc.forEach(id => { acItems.push({ poi: byId[id] }); html += itemHtml(byId[id], true, acItems.length - 1); }); }
      const shown = new Set(rc);
      if (isCampus()) {
        const buildings = directory.buildings.map(([, , pattern]) =>
          POIS.find(p => pattern.test((p.base_name || p.name || "").trim()))).filter(p => p && !shown.has(p.id));
        if (buildings.length) html += `<li class="hdr" role="presentation">${esc(t('viewer.buildings'))}</li>`;
        buildings.forEach(p => {
          shown.add(p.id);
          acItems.push({ poi: p });
          html += itemHtml(p, false, acItems.length - 1);
        });
      }
      const allRemaining = POIS.filter(p => !shown.has(p.id)).sort((a, c) => String(a.name).localeCompare(String(c.name), undefined, { numeric: true }));
      if (allRemaining.length) {
        html += `<li class="hdr" role="presentation">${esc(t("viewer.allCategories") || "All")} (${allRemaining.length})</li>`;
        allRemaining.forEach(p => { acItems.push({ poi: p }); html += itemHtml(p, false, acItems.length - 1); });
      }
      // Cross-building places only on the building-picker screen; places mode stays in-building.
      if (input === $("q") && S.uxMode === "buildings") (WF.others || []).forEach(b => {
        const items = REMOTE.filter(p => p._remote.slug === b.slug).sort((a, c) => a.name.localeCompare(c.name, undefined, { numeric: true }));
        if (!items.length) return;
        html += `<li class="hdr" role="presentation">${esc(b.name)} (${items.length})</li>`;
        items.forEach(p => { acItems.push({ poi: p }); html += itemHtml(p, false, acItems.length - 1); });
      });
    } else if (!res.length) html += `<li class="hdr ac-message" role="presentation">${esc(t("viewer.noMatches", { q: txt }))}</li>`;
    else res.forEach(p => { acItems.push({ poi: p }); html += itemHtml(p, false, acItems.length - 1); });
    const savedMatches = !directionSearch ? savedSearchMatches(txt) : [];
    if (savedMatches.length) {
      html += `<li class="hdr" role="presentation">Saved places</li>`;
      savedMatches.forEach(item => { acItems.push({ saved: item }); html += `<li role="option" id="ac${acItems.length - 1}" aria-label="${esc(savedPlaceLabel(item))}"><span class="ic" style="background:rgba(26,115,232,.12)"><span class="ms fill">bookmark</span></span><span class="t"><b>${esc(savedPlaceLabel(item))}</b><div class="s">Saved place · ${esc(item.category || "Scan point")}</div></span></li>`; });
    }
    if (!html) {
      list.innerHTML = "";
      acSel = -1;
      closeAc();
      return;
    }
    list.classList.toggle("direction-results", directionSearch);
    $("acClose").hidden = !directionSearch && !isCampus();
    if(isCampus() && !directionSearch && html.startsWith('<li role="option"')){
      html='<li class="hdr" role="presentation">'+esc(t('viewer.suggestions'))+'</li>'+html;
    }
    list.innerHTML = html; list.scrollTop=0; list.hidden = false; document.body.classList.add("ac-open"); acSel = -1; input.setAttribute("aria-expanded", "true");
    list.querySelectorAll("li[role=option]").forEach((li, i) => { li.onmousedown = (e) => { e.preventDefault(); pickAc(+li.id.slice(2)); }; });
    positionSuggestions();
  }
  function itemHtml(p, hist, i, number) {
    const c = cat(p);
    const name = placeLabel(p);
    const local = isCampus() && !p._remote;
    const buildingKey = local && directory.building(p);
    const building = buildingKey && directory.buildings.find(([key]) => key === buildingKey);
    const isBuilding = building && building[2].test((p.base_name || p.name || '').trim());
    const detail = isBuilding && choosingEndpoint() ? "Route to this building" : isBuilding ? t('viewer.buildingOverview') : building ?
      campusLocation(building, p) :
      p.code && p.code !== p.name && p.code !== name ? p.code : '';
    const icon = hist ? 'history' : isBuilding ? 'apartment' : local ? directory.kind(p)[1] : c.icon;
    return `<li role="option" id="ac${i}"${number ? ` data-number="${number}" data-poi="${esc(String(p.id))}"` : ""}><span class="ic ${hist ? "hist" : ""}" aria-hidden="true"><span class="ms">${esc(icon)}</span></span>
      <span class="t"><b>${esc(name)}</b>${detail ? '<div class="s">'+esc(detail)+'</div>' : ""}</span></li>`;
  }
  function moveAc(d) {
    const lis = $("acList").querySelectorAll("li[role=option]"); if (!lis.length) return;
    acSel = (acSel + d + lis.length) % lis.length;
    lis.forEach((li, i) => li.setAttribute("aria-selected", i === acSel ? "true" : "false"));
    acTarget.setAttribute("aria-activedescendant", lis[acSel].id); lis[acSel].scrollIntoView({ block: "nearest" });
  }
  function pickAc(i) {
    const it = acItems[i]; if (!it) return;
    if(it.browse){browseDirectionBuilding(it.browse);return;}
    const target = acTarget; closeAc();
    if (target?.onJourneyPick) {
      const place=it.poi || (it.saved && (it.saved.is_scan_point?savedScanPointPlace(it.saved):byId[it.saved.id]));
      if(place && !place._remote)target.onJourneyPick(place);
      return;
    }
    if (it.building) { enterBuilding(it.building.slug); return; }
    if (it.saved) {
      it.poi = it.saved.is_scan_point ? savedScanPointPlace(it.saved) : byId[it.saved.id];
      if (!it.poi) return;
    }
    if (it.poi && it.poi._remote) { goBuilding(it.poi._remote.slug, it.poi.id); return; }
    if (target === $("q")) { if (it.poi) { pushRecent(it.poi.id); target.value = placeLabel(it.poi); target.blur(); setUxMode("places"); selectPlace(it.poi, { fly: true }); } }
    else {
      const activeJourney=isJourneyLeg();
      const which = target === $("fromQ") ? "from" : "to";
      if (it.me) { S[which] = "me"; if (which === "from" && !wf.lastLoc) startLocalize(true); }
      else if (it.poi) {
        S[which] = it.poi;
        const opposite = which === "from" ? "to" : "from";
        if (S[opposite] && S[opposite] !== "me" && String(S[opposite].id) === String(it.poi.id)) {
          S[opposite] = null;
          if (opposite === "from") S.locMeta = null;
        }
        pushRecent(it.poi.id);
        if (which === "from") S.locMeta = null;
      }
      if(activeJourney && S[which]!=="me")journey.stops[journey.index+(which==="from"?0:1)]=S[which];
      S.dirFocus=which;
      if(isCampus())directionCategories[target.id]=ALL_CAT;
      target.blur(); syncDirFields();
      if (!S.from || !S.to) openDirections(false, which === "to" && isCampus());
      else computeRoute();
      mpFocusSelection(which);
    }
  }
  function closeAc() {
    directionPicker=null;
    searchSnap=0;
    searchDrag=null;
    $("acSheet").removeAttribute('data-dragging');
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:"search-close"});
    $("acList").hidden = true; $("acClose").hidden = true;
    document.body.classList.remove("ac-open");
    [$("q"), $("fromQ"), $("toQ"), ...document.querySelectorAll("#dirExtraStops input")].forEach(i => i.setAttribute("aria-expanded", "false"));
  }
  function cancelSearch(input) {
    closeAc();
    input?.blur();
    if (S.mode !== "dir" || (input !== $("fromQ") && input !== $("toQ"))) return;
    if(isCampus())directionCategories[input.id]=ALL_CAT;
    syncDirFields();
    if (S.from && S.to && S.route && $("sheet").classList.contains("route-summary")) {
      $("sheet").hidden = false;
      setSheetState($("sheet").dataset.state || "peek");
    }
  }
  function acKeys(input, extraFn) {
    input.enterKeyHint="search";
    input.setAttribute("autocorrect","off");
    const prepareSearchSurface = () => {
      // The campus/Explore sheet and the autocomplete are alternative surfaces.
      // Keeping both open makes the search results overlap the campus cards on mobile.
      if (input === $("q") && !$("sheet").hidden && $("sheet").classList.contains("venue-info")) closeSheet();
      // The start/destination autocomplete likewise replaces the directions prompt
      // while the visitor is choosing a POI. computeRoute/openDirections restores the
      // appropriate next panel after a selection is made.
      if ((input === $("fromQ") || input === $("toQ") || input.onJourneyPick) && S.mode === "dir" && !$("sheet").hidden) closeSheet();
    };
    input.addEventListener("pointerdown", prepareSearchSurface);
    input.addEventListener("click", () => {
      prepareSearchSurface();
      if ($("acList").hidden) renderAc(input, extraFn && extraFn());
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if ($("acList").hidden) { prepareSearchSurface(); renderAc(input, extraFn && extraFn()); } moveAc(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveAc(-1); }
      else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (acSel < 0) acSel = acItems.findIndex(x => (x.browse && !directionPicker?.ids && x.browse!==ALL_CAT) || x.poi || x.me); pickAc(acSel); }
      else if (e.key === "Escape") cancelSearch(input);
    });
    input.addEventListener("input", () => { prepareSearchSurface(); renderAc(input, extraFn && extraFn()); });
    input.addEventListener("focus", () => {
      if (choosingEndpoint() && endpointField(input) && input!==acTarget) directionCategories[input.id]=ALL_CAT;
      input.select(); prepareSearchSurface(); renderAc(input, extraFn && extraFn()); closePop(); });
    input.addEventListener("blur", () => setTimeout(() => {
      const active = document.activeElement;
      // Moving between the main search and either directions field is one continuous
      // autocomplete flow. Do not let the previous input's delayed blur close the new
      // field's results.
      if(directionPicker && acTarget===input && (active===$("mpFrame") || !isDesk() || $("acList").contains(active)))return;
      const directionChip = S.mode === "dir" && active && active.closest("#chipsWrap");
      if (active !== $("q") && active !== $("fromQ") && active !== $("toQ") && !$("acSheet").contains(active) &&
          !active?.onJourneyPick && !directionChip && acTarget === input && !$("acList").hidden) {
        cancelSearch(input);
      }
    }, 150));
  }
  function bindSearch() {
    const q = $("q");
    if(isCampus())bindSearchSheet();
    $("btnClearQ").onmousedown = event => event.preventDefault();
    $("acClose").onmousedown = event => event.preventDefault();
    $("acClose").onclick = () => cancelSearch(acTarget);
    acKeys(q);
    q.addEventListener("input", () => { $("btnClearQ").hidden = !q.value; });
    $("btnClearQ").onclick = () => {
      q.value = ""; $("btnClearQ").hidden = true; clearSelection();
      if (S.filter) {
        S.filter = null; S.categoryPoiIds = null;
        document.querySelectorAll("#chips .chip[data-cat]").forEach(b => { b.classList.remove("on"); b.setAttribute("aria-pressed", "false"); });
        if (wf) { wf.poiFilter = null; wf.redrawPOIs(); }
        window.dispatchEvent(new Event("wf-category-style"));
      }
      if (S.uxMode === "places") { showBuildingHome(); }
      else showBuildingPicker();
      q.focus();
    };
    $("btnDirQuick").onclick = () => { setUxMode("places"); S.to = S.place || null; S.from = wf.lastLoc ? "me" : null; openDirections(); };
    if (isCampus()) {
      $("btnDollhouse").onclick=()=>$("btnMe").click();
      const pickLabel = document.querySelector("#lcPickMap [data-i18n]");
      if (pickLabel) {
        pickLabel.dataset.i18n = "viewer.viewIn3d";
        pickLabel.textContent = t("viewer.viewIn3d");
      }
    }
    else $("btnDollhouse").onclick = () => $("btnMe").click();
    if ($("bldgChip")) $("bldgChip").onclick = () => { showBuildingPicker(); try { $("q").focus(); } catch (e) {} };
    if ($("btnBrand")) $("btnBrand").onclick = () => { showBuildingPicker(); };
    // Start inside the current venue. The NavMe logo is the explicit entry point
    // for building information and the multi-building chooser.
    setUxMode("places");
  }

  // ---------------- chips ----------------
  // Horizontally scrolling category chips; All opens the category directory.
  const ALL_CAT = "__all__";
  const FAC_CAT = "__facilities__";
  function chipBtnHtml(c, l, icon, color) {
    return `<button class="chip" data-cat="${c}" aria-pressed="false"><span class="ms" style="color:${color}">${icon}</span>${l}</button>`;
  }
  function allChipHtml() {
    return chipBtnHtml(ALL_CAT, esc(t("viewer.allCategories") || "All"), "apps", "var(--txt2)");
  }
  let buildingVisibility;
  function buildChips() {
    const chips = CHIPS();
    const chipsHtml = chips.map(([c, l]) => chipBtnHtml(esc(c), esc(l), CAT[c].icon, rgb(CAT[c].color))).join("");
    $("chips").innerHTML = allChipHtml() + chipsHtml;
    if (isCampus()) {
      const strip = $("chips");
      // Keep swipe and keyboard navigation while showing only complete pills.
      buildingVisibility?.disconnect();
      buildingVisibility = new IntersectionObserver(entries => {
        for (const entry of entries) {
          entry.target.classList.toggle("clipped", entry.intersectionRatio < 0.99);
        }
      }, {root:strip, threshold:0.99});
      for (const button of strip.children) buildingVisibility.observe(button);
      $("moreBuildings").onclick = () => {
        const bounds = strip.getBoundingClientRect();
        const rtl = getComputedStyle(strip).direction === "rtl";
        const next = Array.from(strip.children).find(button => {
          const rect = button.getBoundingClientRect();
          return rtl ? rect.left < bounds.left - 1 : rect.right > bounds.right + 1;
        });
        (next || strip.firstElementChild)?.scrollIntoView({block:"nearest", inline:"start"});
      };
    }
    bindCategoryButtons($("chips"));
    syncCategoryButtons(S.mode === "dir" ? directionCategories[S.dirFocus === "from" ? "fromQ" : "toQ"] : S.filter);
  }
  function syncCategoryButtons(selected) {
    document.querySelectorAll("#chips .chip[data-cat]").forEach(button => {
      const on = button.dataset.cat === selected;
      if (on && !button.classList.contains("on") && choosingEndpoint()) {
        button.scrollIntoView({block:"nearest",inline:"nearest"});
      }
      button.classList.toggle("on", on); button.setAttribute("aria-pressed", String(on));
    });
    if (S.mode === "dir") document.body.style.setProperty("--dirSheetTop", Math.round($("chipsWrap").getBoundingClientRect().bottom + 8) + "px");
  }
  function bindCategoryButtons(root) {
    root.querySelectorAll(".chip[data-cat]").forEach(button => {
      let touchHandledAt = 0;
      const choose = event => {
        event.preventDefault();
        event.stopPropagation();
        if (S.mode === "dir") {
          const input = $(S.dirFocus === "to" ? "toQ" : "fromQ");
          const catKey = button.dataset.cat;
          if(choosingEndpoint()&&!acTarget?.onJourneyPick){browseDirectionBuilding(catKey);return;}
          if (input) directionCategories[input.id] = catKey;
          closeAc();
          syncCategoryButtons(catKey);
          if (catKey === ALL_CAT) {
            showCategoryDirectory("half");
          } else {
            const items = POIS.filter(p => matchesCategory(p, catKey));
            const title = (CHIPS().find(x => x[0] === catKey) || [, catKey])[1];
            showCategoryList(items, title, "half");
          }
          return;
        }
        toggleChip(button.dataset.cat);
      };
      button.addEventListener("mousedown", event => { if (S.mode === "dir") event.preventDefault(); });
      // Handle completed touch pointers over the Matterport canvas directly, while
      // retaining click for mouse, keyboard and older browsers.
      button.addEventListener("pointerup", event => {
        if (event.pointerType !== "touch") return;
        touchHandledAt = Date.now();
        choose(event);
      });
      button.onclick = event => {
        if (Date.now() - touchHandledAt < 700) { event.preventDefault(); event.stopPropagation(); return; }
        choose(event);
      };
    });
  }
  function selectCategoryMarker(id, poiIds, name) {
    if (!wf || S.mode === "dir" || S.mode === "nav") return;
    const category = (wf.categories || []).find(c => String(c.id) === String(id));
    const key = String((category && category.name) || name || "").trim().toLowerCase();
    if (!key) return;
    // A marker always opens the category list; it never toggles it off or picks a destination.
    S.filter = null;
    if (isCampus()) {
      const building = key.replace(/\s+/g, ' ');
      if (CHIPS().some(([id])=>id===building)) toggleChip(building);
      return;
    }
    toggleChip(key, new Set(poiIds.map(String)));
  }
  function categoryMarkerContext() {
    const current = window.wf;
    return { venue: (window.WF && WF.building && WF.building.slug) || (window.WF && WF.cfg && WF.cfg.slug),
      pois: current && current.pois, uiMode: S.mode, filter: S.filter, uiReady: !!wf };
  }
  function categoryMarkerStyle(category) {
    const key = String(category.name || "").trim().toLowerCase();
    const style = CAT_BASE[key] || CAT_BASE.room || {};
    return { label: localized(category.category_names || category.names, category.name),
      icon: LUCIDE_TO_MS[category.icon_key] || style.icon || "place", color: style.color };
  }
  function toggleChip(c, memberIds, placeType) {
    // Category choices are navigation, not on/off toggles: tapping the active category
    // must reliably reopen its POI list instead of unexpectedly returning home.
    if (isCampus()) {
      closeAc();
      // The lower field owns the building scope. Keep campus search global.
      $("q").value = "";
      $("btnClearQ").hidden = true;
    }
    S.filter = c;
    document.querySelectorAll("#chips .chip[data-cat]").forEach(b => { const on = b.dataset.cat === S.filter; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    window.dispatchEvent(new CustomEvent("wf-category-style", {detail:{placeType}}));
    const showingAll = S.filter === ALL_CAT;
    wf.poiFilter = (S.filter && !showingAll && !departmentCategories().some(c => c.key === S.filter)) ? new Set([S.filter]) : null; wf.redrawPOIs();
    if (!S.filter) { S.categoryPoiIds = null; showHome(); return; }
    if (isCampus() && (showingAll || CHIPS().some(([key])=>key===c))) {
      S.categoryPoiIds = null;
      S.mode = "list";
      closeSheet();
      return;
    }
    if (showingAll) {
      S.categoryPoiIds = null;
      S.mode = "list"; showCategoryDirectory("half");
      return;
    }
    if (S.filter === FAC_CAT) {
      S.categoryPoiIds = null;
      S.venueTab = "facilities";
      showBuildingHome();
      return;
    }
    const items = POIS.filter(p => memberIds ? memberIds.has(String(p.id)) : matchesCategory(p, S.filter));
    const title = (CHIPS().find(x => x[0] === c) || [, c])[1];
    S.categoryPoiIds = memberIds ? items.map(p => String(p.id)) : null;
    S.mode = "list"; showCategoryList(items, title, "peek");
    if (items.length) {
      const fl = items.map(p => p.floor); const F = fl.includes(wf.currentFloor()) ? wf.currentFloor() : fl[0]; wf.setFloor(F);
      fitLonLat(items.map(p => p.lonlat), 1.8);
    }
  }
  function categorySourceItems() {
    if (Array.isArray(S.categoryPoiIds)) {
      const ids = new Set(S.categoryPoiIds);
      return POIS.filter(p => ids.has(String(p.id)));
    }
    return S.filter === ALL_CAT ? POIS.slice() : POIS.filter(p => matchesCategory(p, S.filter));
  }
  function showCategoryList(items, title, state) {
    if (S.filter === ALL_CAT && S.mode !== "dir") { showCategoryDirectory(state); return; }
    if (S.mode === "dir" && isCampus()) {
      const rows = items.map(p => directoryResult(p, null, false)).join("");
      setSheet(`<header class="campus-picker-heading"><button type="button" id="campusPickerBack" aria-label="Back to Explore campus"><span class="ms" aria-hidden="true">arrow_back</span></button><h2>${esc(title)}</h2></header>
        <div class="campus-picker-results">${rows || '<p>No mapped places in this building.</p>'}</div>`, state || "half");
      const body = $("sheetBody");
      $("sheet").classList.add("category-list");
      $("campusPickerBack").onclick = () => {
        directionCategories[S.dirFocus === "to" ? "toQ" : "fromQ"] = ALL_CAT;
        syncCategoryButtons(ALL_CAT);
        showCategoryDirectory("half");
        body.querySelector(".campus-building-row")?.focus({preventScroll:true});
      };
      bindList();
      return;
    }
    const department = departmentCategories().find(c => c.key === S.filter || c.name === title);
    const note = department ? `<p class="muted department-note">${items.length ? "Related campus places · draft grouping, not department office locations." : "No confirmed location mapped yet. This department is listed in the campus vision."}</p>` : "";
    setSheet(note + listHtml(items, title), state || "half");
    $("sheet").classList.add("category-list");
    bindList();
  }
  function showCategoryDirectory(state) {
    const campusPicker = S.mode === "dir" && isCampus();
    const rows = CHIPS().map(([key, label]) => {
      const count = POIS.filter(p => matchesCategory(p, key)).length;
      if (campusPicker) return campusBuildingRow(key, label, count);
      const style = CAT[key];
      return `<li><button type="button" class="category-choice" data-category="${esc(key)}"><span class="ms" style="color:${rgb(style.color)}" aria-hidden="true">${esc(style.icon)}</span><span>${esc(label)}<small class="department-count">${count} places</small></span></button></li>`;
    }).join("");
    setSheet(campusPicker
      ? `<header class="campus-picker-heading"><h2>Explore campus</h2></header><div class="campus-picker-results">${rows}</div>`
      : `<h1 class="pname">${esc(t("viewer.allCategories") || "All")}</h1><ul class="category-directory">${rows}</ul>`, state || "half");
    $("sheet").classList.add("category-list");
    $("sheetBody").querySelectorAll(".campus-building-icon img").forEach(img => { img.onerror = () => { img.hidden = true; }; });
    if (campusPicker) {
      $("sheetBody").querySelectorAll('.campus-building-row[data-preview-poi]').forEach(row => {
        const poi = byId[row.dataset.previewPoi];
        if (poi) window.MpPreview?.preparePoiCameraImage?.(poi, {isRelevant:() => row.isConnected});
      });
    }
    $("sheetBody").querySelectorAll("[data-category]").forEach(button => {
      button.onclick = () => {
        const key = button.dataset.category;
        if (S.mode === "dir") {
          const input = $(S.dirFocus === "to" ? "toQ" : "fromQ");
          if (input) directionCategories[input.id] = key;
          syncCategoryButtons(key);
          const items = POIS.filter(p => matchesCategory(p, key));
          const title = (CHIPS().find(x => x[0] === key) || [, key])[1];
          showCategoryList(items, title, "half");
          if (campusPicker) $("campusPickerBack")?.focus({preventScroll:true});
          return;
        }
        toggleChip(key);
      };
    });
  }
  function listHtml(items, title) {
    if (!items.length) return `<h1 class="pname">${esc(title)}</h1><div class="warn"><span class="ms">info</span><div>${esc(t("viewer.noMappedYet", { title: title.toLowerCase() }))}</div></div>`;
    return `<h1 class="pname">${esc(title)} <span class="muted">(${items.length})</span></h1><ul class="list">` + items.map(p => { const c = cat(p);
      return `<li data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="${esc(placeLabel(p))}"><span class="ic" style="background:${rgb(c.color)}"><span class="ms fill">${c.icon}</span></span><div style="flex:1;min-width:0"><div>${esc(placeLabel(p))}</div></div>${sfBadge(p, true)}</li>`; }).join("") + "</ul>";
  }
  function bindList() {
    $("sheetBody").querySelectorAll(".list li, .campus-picker-results [data-poi]").forEach(li => {
      const go = () => {
        const p = byId[li.dataset.id ?? li.dataset.poi];
        if (!p) return;
        if (S.mode === "dir") {
          const which = S.dirFocus === "to" ? "to" : "from";
          S[which] = p;
          pushRecent(p.id);
          if (which === "from") S.locMeta = null;
          syncDirFields();
          mpFocusSelection(which);
          if (S.from && S.to) computeRoute();
          else {
            const other = $(which === "from" ? "toQ" : "fromQ");
            S.dirFocus = which === "from" ? "to" : "from";
            closeSheet();
            if (other) other.focus();
          }
          return;
        }
        selectPlace(p, { fly: true });
      };
      li.onclick = go;
      if (li.tagName === "LI") li.onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
  }

  // ---------------- place card ----------------
  function sfBadge(p, short) {
    return p.step_free_from_parking ? `<span class="badge sf" title="${esc(t("viewer.stepFreeTitle"))}"><span class="ms">accessible</span>${short ? t("viewer.stepFreeShort") : t("viewer.stepFreeAccess")}</span>`
      : `<span class="badge st" title="${esc(t("viewer.stepsTitle"))}"><span class="ms">stairs</span>${short ? t("viewer.stepsShort") : t("viewer.stepsOnRoute")}</span>`;
  }
  function thumbFor(nodeId) { return !window.UnccScanExclusions?.blocksRouteId(nodeId) && thumbs.has(nodeId) ? WF.D(`thumbs/${nodeId}.jpg`) : null; }
  let poiPhotoHydrateTimer = 0;
  let poiPhotoNodes = [];
  function hydrateMatterportPoiPhotos(attempt) {
    attempt = attempt || 0;
    if (!isMpMode() || !thumbs.size || !window.MpPreview || !MpPreview.thumbnailSweepNodes) return;
    MpPreview.thumbnailSweepNodes().then(nodes => {
      const photographed = (nodes || []).filter(n => n && n.id && thumbs.has(n.id) && Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z));
      if (!photographed.length) {
        if (attempt < 5) poiPhotoHydrateTimer = setTimeout(() => hydrateMatterportPoiPhotos(attempt + 1), 2000);
        return;
      }
      poiPhotoNodes = photographed;
      POIS.forEach(p => {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return;
        const sameFloor = photographed.filter(n => !p.floor || !n.floor || n.floor === p.floor);
        const candidates = sameFloor.length ? sameFloor : photographed;
        let best = null, bestD = Infinity;
        candidates.forEach(n => {
          const dx = n.x - p.x, dy = n.y - p.y, dz = n.z - p.z;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestD) { bestD = d; best = n; }
        });
        if (best) p.nearest_node = best.id;
      });
      if (S.mode === "home" && $("venueTabPanel")) renderVenueTab();
      if (S.mode === "place" && S.place) selectPlace(S.place, { fly: false, sheet: $("sheet").dataset.state || "half" });
    }).catch(() => {
      if (attempt < 5) poiPhotoHydrateTimer = setTimeout(() => hydrateMatterportPoiPhotos(attempt + 1), 2000);
    });
  }
  /** Scan photos near this POI. Matterport mode has no eager nav graph, so use
   *  its hydrated sweep positions to find additional same-floor views within 12 m. */
  function nearbyThumbs(p, limit) {
    limit = limit || 6;
    const out = [], seen = new Set();
    const tryAdd = (nodeId) => {
      if (!nodeId || seen.has(nodeId)) return;
      seen.add(nodeId);
      const url = thumbFor(nodeId);
      if (url) out.push(url);
    };
    tryAdd(p.nearest_node);
    if (isMpMode() && [p.x, p.y, p.z].every(Number.isFinite)) {
      poiPhotoNodes
        .filter(n => p.floor && n.floor === p.floor)
        .map(n => ({ node: n, distance: (n.x - p.x) ** 2 + (n.y - p.y) ** 2 + (n.z - p.z) ** 2 }))
        .filter(item => item.distance <= 12 ** 2)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, limit)
        .forEach(item => tryAdd(item.node.id));
    }
    if (wf.nav && Array.isArray(wf.nav.edges) && p.nearest_node) {
      const adj = {};
      wf.nav.edges.forEach(e => {
        if (!e) return;
        (adj[e.u] = adj[e.u] || []).push(e.v);
        (adj[e.v] = adj[e.v] || []).push(e.u);
      });
      let frontier = [p.nearest_node];
      const visited = new Set(frontier);
      let depth = 0;
      while (out.length < limit && frontier.length && depth < 5) {
        const next = [];
        frontier.forEach(id => (adj[id] || []).forEach(n => {
          if (visited.has(n)) return;
          visited.add(n); tryAdd(n); next.push(n);
        }));
        frontier = next; depth++;
      }
    }
    return out.slice(0, limit);
  }
  function poiGalleryUrls(p, shop, limit, includeNearby = true) {
    const cameraPhoto=window.MpPreview?.poiCameraImage?.(p?.id);


    const urls = [], seen = new Set();
    const add = value => {
      if (value && typeof value === "object") value = value.url || value.image_url || value.src;
      if (typeof value !== "string") return;
      value = value.trim();
      if (!/^(https?:\/\/|\/(?!\/)|\.\.?\/)/i.test(value) || seen.has(value)) return;
      seen.add(value); urls.push(value);
    };
    if (cameraPhoto?.url) { seen.add(cameraPhoto.url); urls.push(cameraPhoto.url); }
    add(p && p.photo_url);
    if (p && Array.isArray(p.photo_urls)) p.photo_urls.forEach(add);
    if (p && Array.isArray(p.gallery_images)) p.gallery_images.forEach(add);
    const exploreState = exploreController && exploreController.get();
    if (p && exploreState && exploreState.status === "ready" && exploreState.venue === venueSlug()) {
      const meta = (exploreState.data.pois || []).find(item => String(item.id) === String(p.id));
      add(meta && meta.image_url);
    }
    add(shop && shop.cover_image_url);
    if (shop && Array.isArray(shop.gallery_images)) shop.gallery_images.forEach(add);
    if (!urls.length && isCampus() && p?.id === "23527c94-d87d-44a6-a87f-a79bb5314261") {
      add("./img/student-union-starbucks.webp");
    }
    if (includeNearby) nearbyThumbs(p, limit || 8).forEach(add);
    return urls.slice(0, limit || 8);
  }
  /** 09:00 -> "9:00 AM". Falsy input (e.g. a closed day's null open/close) -> "". */
  function fmtHm(hm) {
    if (!hm) return "";
    const [h, m] = hm.split(":").map(Number);
    const ap = h >= 12 ? "PM" : "AM"; let hh = h % 12; if (hh === 0) hh = 12;
    return hh + (m ? ":" + String(m).padStart(2, "0") : "") + " " + ap;
  }
  const SHOP_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  /** Open/closed right now from a shop's weekly `hours` array, honoring a manual
   *  is_open_override if the admin set one. Null if there is no hours data at all. */
  function shopOpenStatus(shop) {
    if (!shop) return null;
    if (shop.is_open_override === true) return { open: true, label: t("viewer.openNow") || "Open" };
    if (shop.is_open_override === false) return { open: false, label: t("viewer.closedNow") || "Closed" };
    if (!Array.isArray(shop.hours) || !shop.hours.length) return null;
    const byDay = {}; shop.hours.forEach(h => { if (h && h.day) byDay[h.day] = h; });
    const toMin = (s) => { if (!s) return null; const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };
    const now = new Date(), todayIdx = now.getDay(), nowMin = now.getHours() * 60 + now.getMinutes();
    const today = byDay[SHOP_DOW[todayIdx]];
    if (today && !today.closed) {
      const o = toMin(today.open), c = toMin(today.close);
      if (o != null && c != null && nowMin >= o && nowMin < c) {
        return { open: true, label: (t("viewer.closesAt") || "Closes") + " " + fmtHm(today.close) };
      }
      if (o != null && nowMin < o) {
        return { open: false, label: (t("viewer.opensAt") || "Opens") + " " + fmtHm(today.open) };
      }
    }
    for (let i = 1; i <= 7; i++) {
      const d = byDay[SHOP_DOW[(todayIdx + i) % 7]];
      if (d && !d.closed && d.open) {
        const when = i === 1 ? (t("viewer.tomorrow") || "tomorrow") : SHOP_DOW[(todayIdx + i) % 7];
        return { open: false, label: (t("viewer.opens") || "Opens") + " " + when + " " + fmtHm(d.open) };
      }
    }
    return { open: false, label: t("viewer.closedNow") || "Closed" };
  }
  /** Menu items grouped into Google-Maps-style sections by their own `category`. */
  function shopMenuHtml(menu) {
    if (!Array.isArray(menu) || !menu.length) return `<p class="muted shop-empty">${esc(t("viewer.menuUnavailable") || "Menu not available yet.")}</p>`;
    const groups = [], byName = {};
    menu.forEach(m => {
      if (!m) return;
      const cat = m.category || (t("viewer.shopMenu") || "Menu");
      if (!byName[cat]) { byName[cat] = []; groups.push(cat); }
      byName[cat].push(m);
    });
    return groups.map(cat => `
      <div class="menu-group">
        <div class="menu-group-title">${esc(cat)}</div>
        ${byName[cat].map(m => `
          <div class="menu-item">
            ${m.image_url ? `<img class="menu-item-img" src="${esc(m.image_url)}" alt="${esc(m.name || "")}" loading="lazy">` : ""}
            <div class="menu-item-body">
              <div class="menu-item-name">${m.veg === true ? '<span class="veg-dot veg" title="Veg"></span>' : m.veg === false ? '<span class="veg-dot nonveg" title="Non-veg"></span>' : ""}${esc(m.name || "")}</div>
              ${m.description ? `<div class="menu-item-desc muted">${esc(plain(m.description))}</div>` : ""}
            </div>
            ${m.price != null ? `<div class="menu-item-price">₹${esc(String(m.price))}</div>` : ""}
          </div>`).join("")}
      </div>`).join("");
  }
  /** Weekly hours table for the Overview tab, today's row highlighted. */
  function shopHoursHtml(hours) {
    if (!Array.isArray(hours) || !hours.length) return "";
    const todayAbbr = SHOP_DOW[new Date().getDay()];
    return `<div class="shop-hours">${hours.map(h => `
      <div class="shop-hours-row${h.day === todayAbbr ? " today" : ""}">
        <span>${esc(h.day)}</span>
        <span>${h.closed ? esc(t("viewer.closed") || "Closed") : esc(fmtHm(h.open)) + " – " + esc(fmtHm(h.close))}</span>
      </div>`).join("")}</div>`;
  }
  /** Google-Maps-style shop block: rating/price/open-status row, tags, Overview/Menu
   *  tabs — rendered below the photo section for any POI the dashboard added to
   *  navme_shop (see app.js's window.WF.shopsByPoiId, populated from
   *  GET /api/v1/public/buildings/{slug}/shops). */
  function shopSectionHtml(shop) {
    const status = shopOpenStatus(shop);
    const tags = Array.isArray(shop.tags) ? shop.tags : [];
    return `
      <div class="shop">
        <div class="shop-meta">
          ${shop.rating != null ? `<span class="shop-rating">★ ${esc(String(shop.rating))}${shop.rating_count ? ` <span class="muted">(${esc(String(shop.rating_count))})</span>` : ""}</span>` : ""}
          ${shop.price_range ? `<span class="shop-dot">·</span><span>${esc(shop.price_range)}</span>` : ""}
          ${status ? `<span class="shop-dot">·</span><span class="shop-status ${status.open ? "open" : "closed"}">${status.open ? (t("viewer.openNow") || "Open") : (t("viewer.closedNow") || "Closed")} · ${esc(status.label)}</span>` : ""}
        </div>
        ${shop.tagline ? `<div class="shop-tagline">${esc(shop.tagline)}</div>` : ""}
        ${tags.length ? `<div class="shop-tags">${tags.map(tg => `<span class="chip-tag">${esc(tg)}</span>`).join("")}</div>` : ""}
        <div class="shop-tabs" role="tablist">
          <button type="button" class="shop-tab active" data-tab="overview" role="tab" aria-selected="true">${esc(t("viewer.overview") || "Overview")}</button>
          <button type="button" class="shop-tab" data-tab="menu" role="tab" aria-selected="false">${esc(t("viewer.shopMenu") || "Menu")}</button>
        </div>
        <div class="shop-tabpanel" data-panel="overview">
          ${shop.description ? `<p class="shop-desc">${esc(plain(shop.description))}</p>` : ""}
          ${shopHoursHtml(shop.hours)}
          ${shop.phone ? `<div class="shop-phone"><span class="ms">call</span>${esc(shop.phone)}</div>` : ""}
        </div>
        <div class="shop-tabpanel" data-panel="menu" hidden>${shopMenuHtml(shop.menu)}</div>
      </div>`;
  }
  function bindShopTabs(root) {
    const tabs = root.querySelectorAll(".shop-tab");
    tabs.forEach(btn => {
      btn.onclick = () => {
        tabs.forEach(b => { b.classList.toggle("active", b === btn); b.setAttribute("aria-selected", b === btn ? "true" : "false"); });
        root.querySelectorAll(".shop-tabpanel").forEach(p => { p.hidden = p.dataset.panel !== btn.dataset.tab; });
      };
    });
  }
  // AR share deep-links into the Mattercraft/Zappar AR experience (share.navme.space),
  // mirroring the AR project's own navmePois.ts slugifyPoiShareName/buildPoiShareUrl
  // exactly (slug?p=<poiId>&x=<experienceRef>) so a link generated here opens the same
  // POI there. The experience ref itself is fetched live from the NavMe Dashboard's
  // navme_project_features.experience_ref (see app.js's window.WF.arExperienceRef,
  // populated from GET /api/v1/public/buildings/{slug}/ar-experience-ref) — null for
  // buildings with no published AR experience yet.
  function slugifyPoiShareName(name) {
    return (String(name || "")
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      .slice(0, 64)) || "place";
  }
  function arShareUrlFor(poi) {
    if (!poi || poi.id == null) return null;
    const ref = window.WF && WF.arExperienceRef;
    if (!ref) return null;
    return `https://share.navme.space/${slugifyPoiShareName(poi.name)}?p=${encodeURIComponent(poi.id)}&x=${encodeURIComponent(ref)}`;
  }
  let cardPhotoObserver=null;
  window.addEventListener('wf-poi-camera-image',event=>{
    document.querySelectorAll('.campus-building-row[data-preview-poi]').forEach(row => {
      if (row.dataset.previewPoi !== String(event.detail?.id)) return;
      const url = window.MpPreview?.poiCameraImage?.(event.detail.id)?.url;
      const host = row.querySelector('.campus-building-icon');
      if (!url || !host) return;
      let img = host.querySelector('img');
      if (!img) { img = document.createElement('img'); img.alt = ''; img.decoding = 'async'; host.appendChild(img); }
      img.hidden = false;
      img.src = url;
    });
    document.querySelectorAll('[data-explore-poi]').forEach(card=>{
      if(card.dataset.explorePoi!==event.detail?.id)return;
      const photo=window.MpPreview?.poiCameraImage?.(event.detail.id),host=card.querySelector('.explore-photo');
      if(!photo?.url||!host)return;
      let img=host.querySelector('img');if(!img){img=document.createElement('img');img.alt=byId[event.detail.id]?.name||'';img.decoding='async';host.appendChild(img);}img.hidden=false;img.src=photo.url;
    });
    if(S.mode!=='place'||String(S.place?.id)!==event.detail?.id)return;
    const photo=window.MpPreview?.poiCameraImage?.(event.detail.id);
    const host=$('sheetBody')?.querySelector('[data-poi-camera-photo]');
    if(!photo?.url||!host||host.dataset.poiCameraPhoto!==event.detail.id)return;
    const scroll = host.querySelector('.poi-photo-cards')?.scrollLeft || 0;
    host.innerHTML = poiGalleryHtml(S.place, poiGalleryUrls(S.place, (WF.shopsByPoiId || {})[S.place.id], 8, !isCampus()));
    host.hidden = !host.firstElementChild;
    const strip = host.querySelector('.poi-photo-cards');
    if (strip) strip.scrollLeft = scroll;
  });
  function poiGalleryHtml(p, urls) {
    if (!urls.length) return '';
    return `<img class="photo poi-main-photo" src="${esc(urls[0])}" alt="${esc(placeLabel(p))}" decoding="async">
      ${urls.length > 1 ? `<div class="poi-photo-cards" role="region" tabindex="0" aria-label="More photos of ${esc(placeLabel(p))}">${urls.slice(1).map((url, i) => `<figure class="poi-photo-card"><img src="${esc(url)}" alt="${esc(placeLabel(p))} — nearby view ${i+1}" loading="lazy" decoding="async"></figure>`).join('')}</div>` : ''}`;
  }
  function poiDescription(p, shop) {
    const authored = [p?.description, p?.note, shop?.description].find(value => String(value || "").trim());
    const description = plain(authored || poiDescriptionDraft(p)?.description || "");
    return isCampus() && (window.WFi18n?.getLocale?.() || "en") === "en"
      ? directory.americanEnglish(description) : description;
  }
  function poiDescriptionDraft(p) {
    const data = window.WF_POI_DESCRIPTION_DRAFTS;
    const building = window.WF?.building?.slug || window.WF?.cfg?.slug;
    return data?.building === building ? data.pois?.[String(p?.id)] : null;
  }

  let poiLoadingRequest = 0;
  async function focusSelectedPlace(p, face, instant) {
    const request = ++poiLoadingRequest;
    const wrapper = $("mpFrame")?.parentElement;
    let overlay = $("poiLoading");
    if (!overlay && wrapper) {
      overlay = document.createElement("div");
      overlay.id = "poiLoading";
      overlay.className = "poi-loading";
      overlay.setAttribute("role", "status");
      overlay.setAttribute("aria-live", "polite");
      overlay.innerHTML = '<span class="poi-loading-spinner" aria-hidden="true"></span><span class="poi-loading-message"></span>';
      wrapper.appendChild(overlay);
    }
    if (overlay) {
      overlay.hidden = false;
      overlay.querySelector(".poi-loading-message").textContent = `Opening ${placeLabel(p)}…`;
    }
    const timeout = setTimeout(() => {
      if (request !== poiLoadingRequest || !overlay) return;
      overlay.querySelector(".poi-loading-message").textContent = "Still loading the location…";
    }, 8000);
    try {
      const success = await (p.is_scan_point && window.MpPreview.restoreScanPoint
      ? window.MpPreview.restoreScanPoint(p, p.rotation, {instant})
      : window.MpPreview.focusPoi
        ? window.MpPreview.focusPoi(p, {legacyFace:face, instant})
        : window.MpPreview.focusAt({x:p.x, y:p.y, z:p.z}, face, undefined, {instant}));
      if (success === false && request === poiLoadingRequest) toast("Could not open this location. Please try again.");
    } catch (error) {
      console.warn("[Wayfinding] Could not open location", error);
      if (request === poiLoadingRequest) toast("Could not open this location. Please try again.");
    } finally {
      clearTimeout(timeout);
      if (request === poiLoadingRequest && overlay) overlay.hidden = true;
    }
  }
  let overviewDetails=false;
  function selectPlace(p, o = {}) {
    if(isCampus() && onCampusMap() && !o.enterWalkthrough && ["home","list"].includes(S.mode)){
      const landmark=directory.buildings.find(([key,,pattern])=>directoryKeys[key] && pattern.test(p.base_name || p.name));
      if(landmark){toggleChip(landmark[0]);return;}
    }
    if (S.mode !== "place") overviewDetails = document.body.classList.contains("overview-directory-visible");
    if (isCampus() && isMpMode()) overviewDetails = true;
    if (overviewDetails) {
      if (!isCampus()) o = {...o,fly:o.enterWalkthrough === true};
      $("overviewDirectory").querySelector('.directory-filter-popover:popover-open')?.hidePopover();
      $("overviewDirectory").hidden = true;
      document.body.classList.remove("overview-directory-visible","overview-raised");
    }
    if (o.enterWalkthrough) overviewDetails = false;
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:o.fly === false ? "poi-details" : "poi-select"});
    if (typeof window !== "undefined" && window.WFPlanViewer) window.dispatchEvent(new CustomEvent("wf-place-selected", {detail: {id: String(p.id)}}));
    S.place = p; S.mode = "place"; document.body.classList.remove("dir");
    $("q").value = placeLabel(p); $("btnClearQ").hidden = false;
    if (p.floor !== wf.currentFloor()) wf.setFloor(p.floor);
    markPlace(p);
    const shop = (window.WF.shopsByPoiId || {})[String(p.id)] || null;
    const galleryUrls = poiGalleryUrls(p, shop, 8, !isCampus());
    const description = poiDescription(p, shop);
    const building = isCampus() && directory.buildings.find(([key])=>key===directory.building(p));
    setSheet(`
      <h1 class="pname">${esc(isCampus() || p.display_name ? placeLabel(p) : shop ? shop.name : p.name)}</h1>
      ${building ? `<div class="directory-location">${esc(campusLocation(building, p))}</div>` : ""}
      ${p.step_free_from_parking == null ? "" : sfBadge(p)}
      <div class="actions actions-row1">
        <button class="pill primary pill-sm" id="pDir"><span class="ms fill">directions</span>${esc(t("viewer.directions"))}</button>
        <button class="pill pill-sm" id="p3d"><span class="ms">view_in_ar</span>${esc(isMpMode() ? (t("viewer.viewInAr") || "View in AR") : t("viewer.viewIn3d"))}</button>
        <button class="pill pill-sm pill-icon" id="pSave" aria-label="Save place" title="Save place"><span class="ms">bookmark_border</span></button>
        <button class="pill pill-sm pill-icon" id="pShare" aria-label="${esc(t("viewer.share"))}" title="${esc(t("viewer.share"))}"><span class="ms">share</span></button>
      </div>

      <div data-poi-camera-photo="${esc(p.id)}" ${galleryUrls.length ? "" : "hidden"}>${poiGalleryHtml(p, galleryUrls)}</div>
      ${description ? `<details class="poi-description" open><summary>About this place</summary><p>${esc(description)}</p></details>` : ""}
      ${shop ? shopSectionHtml(shop) : ""}
      <ul class="facts">
        <li><span class="ms">location_on</span><div>${p.code && p.code !== p.name ? esc(p.code) : ""}<div class="muted">${esc(campusAddress(WF.cfg.name, WF.cfg.address))}</div></div></li>
        ${p.area_m2 ? `<li><span class="ms">square_foot</span><div>${isCampus() ? "" : Math.round(p.area_m2) + " m² · "}${Math.round(WFUnits.squareFeet(p.area_m2))} ft²</div></li>` : ""}
        ${!shop && p.hours ? `<li><span class="ms">schedule</span><div>${esc(p.hours)}</div></li>` : ""}
      </ul>`, o.sheet || (isMpMode() ? "placeMp" : "half"));
    $("pDir").onclick = () => { S.to = p; S.from = wf.lastLoc ? "me" : defaultFrom(p); openDirections(); };
    const saveButton = $("pSave");
    if (saveButton) { syncSavedButton(saveButton, p); saveButton.onclick = () => toggleSavedPlace(p); }
    $("pShare").onclick = share;
    if (shop) bindShopTabs($("sheetBody"));
    // ArcGIS's 3D fly-to needs the map view, which MP mode hides entirely (mp_background.js)
    // — the button used to silently no-op there. In MP mode, open the real Zappar/
    // Mattercraft AR experience for this POI instead (see arShareUrlFor) — falls back
    // to the old "locked" toast only for buildings with no published AR experience yet.
    $("p3d").onclick = isMpMode()
      ? () => {
          const url = arShareUrlFor(p);
          if (url) window.location.assign(url);
          else toast(t("viewer.arLocked") || "AR navigation can't be started right now. Please try again shortly or continue using the map.");
        }
      : async () => { await toggle3D(true); flyTo3D(p); };
    // mp mode hides the ArcGIS view entirely (see mp_background.js) and POIs here carry
    // flat x/y/z, not the .model the ArcGIS 3D fly needs — flyTo3D would throw and abort
    // the rest of this function (including the Matterport focus below) before it runs.
    if (o.fly !== false && !isMpMode()) flyTo(p);
    if (o.fly !== false && isCampus() && !o.enterWalkthrough) {
      showCampusSelectionMap();
    } else if (o.fly !== false && isMpMode() && window.MpPreview && p.id != null && (o.enterWalkthrough || !onCampusMap())) {
      // Fly the live, draggable Matterport background to this POI, facing its curated
      // "look here" direction — this IS the 360° view, no separate static photo needed.
      const face = (p.expected_x != null) ? { x: p.expected_x, y: p.expected_y, z: p.expected_z } : { x: p.x, y: p.y, z: p.z };
      focusSelectedPlace(p, face, document.body.classList.contains("overview-directory-visible"));
    }
  }
  function markPlace(p) {
    S.uiLayer.removeAll();
    if (!p || !Array.isArray(p.lonlat) || p.lonlat.length < 2 || !p.lonlat.slice(0, 2).every(Number.isFinite)) return;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="48" viewBox="0 0 36 48"><path d="M18 1C8.6 1 1 8.4 1 17.6 1 30 18 47 18 47s17-17 17-29.4C35 8.4 27.4 1 18 1z" fill="#ea4335" stroke="#b31412" stroke-width="1.5"/><circle cx="18" cy="17.5" r="6.5" fill="#b31412"/></svg>`;
    S.uiLayer.add(new wf.esri.Graphic({ geometry: new wf.esri.Point({ longitude: p.lonlat[0], latitude: p.lonlat[1] }),
      symbol: { type: "picture-marker", url: "data:image/svg+xml;base64," + btoa(svg), width: 27, height: 36, yoffset: 18 } }));
  }
  function clearSelection() { S.place = null; markPlace(null); }
  function flyTo(p) {
    if (!p || !Array.isArray(p.lonlat) || p.lonlat.length < 2 || !p.lonlat.slice(0, 2).every(Number.isFinite)) return;
    const v = wf.view();
    if (wf.is3D()) { flyTo3D(p); return; }
    v.goTo({ center: [p.lonlat[0], p.lonlat[1]], zoom: Math.max(v.zoom, 20.3) }, { duration: 900, easing: "ease-in-out" }).catch(() => { });
  }
  function flyTo3D(p) {
    if (!p || !Array.isArray(p.lonlat) || p.lonlat.length < 2 || !p.lonlat.slice(0, 2).every(Number.isFinite)) return;
    const v = wf.getView3d(); if (!v) return;
    const z = wf.modelZtoAbs((p.model && p.model.z != null) ? p.model.z : 0);
    v.goTo({ target: new wf.esri.Point({ longitude: p.lonlat[0], latitude: p.lonlat[1], z }), tilt: 60, zoom: 20.5 }, { duration: 1200 }).catch(() => { });
  }

  // ---------------- home / building card ----------------
  function arrivalPoi() { return byId[WF.cfg.arrival_poi] || POIS.find(p => p.category === "parking") || mainEntrance(); }
  function mainEntrance() { return byId.poi_main_entrance || POIS.find(p => p.category === "entrance"); }
  // Directions must not invent a starting location from the parking/arrival POIs.
  function defaultFrom() { return null; }
  function allBuildings() {
    if (WF.manifest && Array.isArray(WF.manifest.buildings) && WF.manifest.buildings.length)
      return WF.manifest.buildings;
    const cur = WF.building ? [WF.building] : [];
    return cur.concat(WF.others || []);
  }
  const buildingVenueNames = new Map();
  let buildingVenueNamesPromise = null;
  function buildingDisplayName(building) {
    return buildingVenueNames.get(building.slug) || building.name || building.slug;
  }
  function loadBuildingVenueNames() {
    if (buildingVenueNamesPromise) return buildingVenueNamesPromise;
    const base = ((window.WF_CONFIG && WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
    buildingVenueNamesPromise = Promise.all(allBuildings().map(async building => {
      try {
        const response = await fetch(base + "buildings/" + encodeURIComponent(building.slug) + "/venue-info");
        if (!response.ok) return;
        const info = await response.json();
        if (info && info.building_slug === building.slug && typeof info.name === "string" && info.name.trim()) {
          buildingVenueNames.set(building.slug, info.name.trim());
        }
      } catch (_) { /* The manifest name remains the safe fallback. */ }
    })).then(() => {
      if (S.mode === "home" && S.uxMode === "buildings" && !$("sheet").hidden) {
        showBuildingPicker($("q").value);
      }
    });
    return buildingVenueNamesPromise;
  }

  function isMobileUx() { return window.innerWidth < 700; }
  function currentBuildingMeta() {
    const slug = (WF.building && WF.building.slug) || pageQuery().get("b") || "";
    const b = allBuildings().find(x => x.slug === slug) || WF.building || { name: WF.cfg && WF.cfg.name, address: WF.cfg && WF.cfg.address, slug, floors: (WF.cfg && WF.cfg.floors) || [] };
    return b;
  }
  function setUxMode(mode, opts) {
    opts = opts || {};
    S.uxMode = mode === "places" ? "places" : "buildings";
    const box = $("searchBox"); if (box) box.dataset.ux = S.uxMode;
    const q = $("q");
    const chip = $("bldgChip");
    const dirBtn = $("btnDirQuick");
    const meta = currentBuildingMeta();
    if ($("bldgChipName")) $("bldgChipName").textContent = meta ? buildingDisplayName(meta) : "Building";
    if ($("bldgChipSub")) {
      $("bldgChipSub").textContent = "";
    }
    if (chip) {
      chip.hidden = S.uxMode !== "places";
      chip.setAttribute("aria-expanded", S.uxMode === "buildings" ? "true" : "false");
    }
    if (dirBtn) dirBtn.hidden = S.uxMode !== "places";
    if (q) {
      if (S.uxMode === "buildings") {
        q.placeholder = t("viewer.searchPlacesOrVenues") || "Search places or venues";
        q.setAttribute("aria-label", t("viewer.searchPlacesOrVenues") || "Search places or venues");
        if (!opts.keepQuery) q.value = "";
      } else {
        q.placeholder = t("viewer.searchPlaceholder");
        q.setAttribute("aria-label", t("viewer.searchAria") || "Search places in this building");
        // Clear only when leaving the building picker, so picking a place keeps its name in the bar.
        if (!opts.keepQuery && document.body.classList.contains("ux-buildings")) q.value = "";
      }
      $("btnClearQ").hidden = !q.value;
    }
    document.body.classList.toggle("ux-buildings", S.uxMode === "buildings");
    document.body.classList.toggle("ux-places", S.uxMode === "places");
  }
  function enterBuilding(slug) {
    const cur = (WF.building && WF.building.slug) || pageQuery().get("b");
    if (slug && slug !== cur) { goBuilding(slug); return; }
    setUxMode("places");
    if ($("q")) { $("q").value = ""; $("btnClearQ").hidden = true; }
    showBuildingHome();
    zoomBuilding();
    try { $("q").focus(); } catch (e) {}
  }
  function buildingCardsHtml(filterTxt) {
    const q = (filterTxt || "").trim().toLowerCase();
    let buildings = allBuildings();
    if (q) buildings = buildings.filter(b => (buildingDisplayName(b) + " " + (b.address || "") + " " + (b.slug || "")).toLowerCase().includes(q));
    const curSlug = (WF.building && WF.building.slug) || pageQuery().get("b") || "";
    if (!buildings.length) return `<div class="muted" style="padding:12px 4px">${esc(t("viewer.noMatches", { q: filterTxt || "" }))}</div>`;
    return `<div class="bgal">` + buildings.map(b => {
      const isCur = b.slug === curSlug;
      return `<article class="bcard${isCur ? " current" : ""}" data-bslug="${esc(b.slug)}" tabindex="0" role="button" aria-current="${isCur ? "page" : "false"}">
        <div class="thumb"><span class="ms fill">apartment</span></div>
        <div class="meta"><div class="name">${esc(buildingDisplayName(b))}</div>
          ${b.address ? `<div class="addr">${esc(b.address)}</div>` : ""}
          <div class="tags">${isCur ? `<span class="tag on">${esc(t("viewer.currentBuilding"))}</span>` : `<span class="tag">${esc(t("viewer.openBuilding") || "Open")}</span>`}</div></div>
        <span class="ms go">chevron_right</span></article>`;
    }).join("") + `</div>`;
  }
  function bindBuildingCards() {
    document.querySelectorAll(".bcard[data-bslug]").forEach(card => {
      const go = () => enterBuilding(card.getAttribute("data-bslug"));
      card.onclick = go;
      card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
    });
  }
  function showBuildingPicker(filterTxt) {
    S.mode = "home"; document.body.classList.remove("dir");
    setUxMode("buildings", { keepQuery: !!filterTxt });
    setSheet(`
      <div class="navme-hero"><img src="img/navme-logo.png" alt="NavMe" width="64" height="64">
        <div><div class="prod">NavMe</div><div class="tag">${esc(t("viewer.chooseBuildingHint") || "All buildings available in NavMe")}</div></div></div>
      <div class="pophead sm">${esc(t("viewer.chooseBuilding"))}</div>
      ${buildingCardsHtml(filterTxt)}`, isMobileUx() ? "half" : "half");
    bindBuildingCards();
    void loadBuildingVenueNames();
  }
  function currentVenueInfo() {
    const info = window.WFVenueInfo && window.WFVenueInfo.get();
    const slug = (WF.building && WF.building.slug) || WF.cfg.slug;
    return info && info.building_slug === slug ? info : { name: WF.cfg.name || (WF.building && WF.building.name) || "Venue information", address: WF.cfg.address || "", description: WF.cfg.description || "" };
  }
  let exploreController = null, exploreVenue = null;
  function venueSlug() { return (WF.building && WF.building.slug) || WF.cfg.slug; }
  function exploreText(key, fallback) { const value = t(key); return value && value !== key ? value : fallback; }
  function ensureExplore() {
    if (!exploreController && window.WFExplore) exploreController = WFExplore.create({
      fetchData: async slug => {
        const base = ((window.WF_CONFIG && WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
        const response = await fetch(base + "buildings/" + encodeURIComponent(slug) + "/explore", {cache: "no-cache"});
        if (!response.ok) return { building_slug: slug, pois: (WF.cfg && WF.cfg.pois) || [], categories: (WF.cfg && WF.cfg.categories) || [], facilities: (WF.cfg && WF.cfg.facilities) || [] };
        return response.json();
      },
      apply: () => {
        if (S.mode === "home" && $("venueTabPanel")) renderVenueTab();
        if (S.mode === "place" && S.place) selectPlace(S.place, { fly: false, sheet: $("sheet").dataset.state || "half" });
      }
    });
    if (exploreController) void exploreController.load(venueSlug());
  }
  function venueMessage(title, body, retry) {
    return `<div class="venue-message" role="status"><h2>${esc(title)}</h2><p class="muted">${esc(body)}</p>${retry ? `<button type="button" class="pill" id="exploreRetry">${esc(exploreText("common.tryAgain", "Try Again"))}</button>` : ""}</div>`;
  }
  function venueFacilities() {
    const state = exploreController && exploreController.get();
    if (!state || state.venue !== venueSlug() || state.status !== "ready" || !Array.isArray(state.data && state.data.facilities)) return [];
    return state.data.facilities.filter(facility => facility && typeof facility.facility_name === "string" && facility.facility_name.trim());
  }
  function renderVenueTab() {
    const panel = $("venueTabPanel"); if (!panel || S.mode !== "home") return;
    const facilities = venueFacilities(), facilitiesTab = $("venueTab-facilities");
    if (facilitiesTab) facilitiesTab.hidden = !facilities.length;
    if (S.venueTab === "facilities" && !facilities.length) {
      S.venueTab = "explore";
      if (document.activeElement === facilitiesTab && $("venueTab-explore")) $("venueTab-explore").focus();
    }
    const slug = venueSlug(), tab = S.venueTab || "explore", info = currentVenueInfo();
    $("sheetBody").querySelectorAll("[data-venue-tab]").forEach(button => {
      const active = button.dataset.venueTab === tab;
      button.setAttribute("aria-selected", String(active)); button.tabIndex = active ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", "venueTab-" + tab);
    const scroll = $("sheetBody").scrollTop;
    if (tab === "about") {
      panel.innerHTML = `<div class="venue-about"><p data-venue-description ${info.description ? "" : "hidden"}>${esc(plain(info.description))}</p>
        ${info.address ? `<div class="venue-fact"><span class="ms" aria-hidden="true">location_on</span><span data-venue-address>${esc(info.address)}</span></div>` : ""}
        <div class="actions">${mainEntrance() ? `<button class="pill primary" id="hEnt"><span class="ms fill">directions</span>${esc(t("viewer.goMainEntrance"))}</button>` : ""}
        <button type="button" class="pill" id="venueLicenses"><span class="ms" aria-hidden="true">info</span>${esc(t("viewer.aboutTitle"))}</button></div></div>`;
      if ($("hEnt")) $("hEnt").onclick = () => { S.to = mainEntrance(); S.from = wf.lastLoc ? "me" : arrivalPoi(); openDirections(); };
      $("venueLicenses").onclick = about;
    } else {
      const state = exploreController && exploreController.get();
      if (!state || state.venue !== slug || state.status === "loading") {
        panel.innerHTML = `<div class="venue-message" role="status">${esc(exploreText("viewer.loadingPlaces", "Loading places…"))}</div>`;
      } else if (state.status === "error") {
        panel.innerHTML = venueMessage(exploreText("viewer.exploreErrorTitle", "Couldn't load places"), exploreText("viewer.exploreErrorBody", "We're having trouble showing places right now. Please try again."), true);
      } else if (tab === "facilities") {
        const grouped = new Map();
        facilities.forEach(f => {
          const g = String(f.facility_category || "Amenities").trim() || "Amenities";
          if (!grouped.has(g)) grouped.set(g, []);
          grouped.get(g).push(f);
        });
        const refPos = (wf && wf.lastLoc) || { x: 0, y: 0, z: 0 };
        const distMeters = f => Math.round(Math.hypot((Number(f.pos_x) || 0) - (refPos.x || 0), (Number(f.pos_z) || 0) - (refPos.z || 0)));
        const fmtWalk = m => `${isCampus() ? WFUnits.distance(m) : m + " m"} · ${Math.max(1, Math.round(m / 75))} min`;
        const facById = new Map(facilities.map(f => [String(f.id), f]));
        const goFacility = f => {
          if (!f) return;
          const px = Number(f.pos_x ?? f.x ?? 0), py = Number(f.pos_y ?? f.y ?? 0), pz = Number(f.pos_z ?? f.z ?? 0);
          const hasExp = !!(Number(f.expected_pos_x) || Number(f.expected_pos_y) || Number(f.expected_pos_z));
          const ex = hasExp ? Number(f.expected_pos_x) : px, ey = hasExp ? Number(f.expected_pos_y) : py, ez = hasExp ? Number(f.expected_pos_z) : pz;
          const poiLike = {
            id: f.id, name: f.facility_name, category: f.facility_category || "Amenities",
            floor: f.floor || (wf && wf.currentFloor && wf.currentFloor()) || "",
            x: px, y: -pz, z: py,
            sdk: { x: px, y: py, z: pz },
            is_facility: true,
            expected_x: ex, expected_y: -ez, expected_z: ey,
            pos_x: px, pos_y: py, pos_z: pz,
            expected_pos_x: ex, expected_pos_y: ey, expected_pos_z: ez,
            lonlat: [px, -pz]
          };
          if (!byId[poiLike.id]) {
            byId[poiLike.id] = poiLike;
            if (!POIS.some(x => String(x.id) === String(poiLike.id))) POIS.push(poiLike);
            if (typeof buildSearchIndex === "function") buildSearchIndex();
          }
          selectPlace(poiLike, { fly: true });
        };

        const renderGrid = (filterTxt = "") => {
          const q = filterTxt.trim().toLowerCase();
          const entries = [...grouped.entries()].filter(([gName, items]) =>
            !q || gName.toLowerCase().includes(q) || items.some(f => f.facility_name.toLowerCase().includes(q))
          );
          const tiles = entries.map(([gName, items]) => {
            const iconName = esc(LUCIDE_TO_MS[items[0].icon_key] || "info");
            return `<button type="button" class="fac-tile" data-fac-cat="${esc(gName)}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:12px 6px;border:1px solid var(--line);border-radius:12px;background:var(--bg2);cursor:pointer;text-align:center">
              <span style="width:36px;height:36px;border-radius:10px;background:var(--wash);color:var(--blue);display:flex;align-items:center;justify-content:center"><span class="ms" style="font-size:20px">${iconName}</span></span>
              <span style="font-size:12px;font-weight:600;color:var(--txt);line-height:1.2">${esc(gName)}</span>
              <span class="muted" style="font-size:11px">${items.length}</span>
            </button>`;
          }).join("");
          panel.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px">
            <label class="input-frame facility-search"><input type="search" id="facSearchInput" value="${esc(filterTxt)}" placeholder="Search nearby facilities..." aria-label="Search nearby facilities"></label>
            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${tiles || `<div class="muted" style="grid-column:1/-1;padding:12px 0">No matching facilities</div>`}</div>
          </div>`;
          const inp = panel.querySelector("#facSearchInput");
          if (inp) {
            inp.oninput = () => renderGrid(inp.value);
          }
          panel.querySelectorAll(".fac-tile").forEach(btn => {
            btn.onclick = () => renderCategoryResults(btn.dataset.facCat);
          });
        };

        const renderCategoryResults = (gName) => {
          const items = (grouped.get(gName) || []).slice().sort((a, b) => distMeters(a) - distMeters(b));
          const listHtml = items.map(f => {
            const m = distMeters(f);
            const facilityFloor = isCampus() ? visitorFloor(byId[f.id] || f) : f.floor;
            const iconName = esc(LUCIDE_TO_MS[f.icon_key] || "info");
            return `<li><button type="button" class="fac-res-btn" data-fac-id="${esc(f.id)}" style="width:100%;display:flex;align-items:center;gap:10px;padding:10px 6px;border:0;border-bottom:1px solid var(--line);background:none;text-align:left;cursor:pointer">
              <span style="width:36px;height:36px;border-radius:10px;background:var(--wash);color:var(--blue);display:flex;align-items:center;justify-content:center;flex-shrink:0"><span class="ms" style="font-size:20px">${iconName}</span></span>
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:14px;color:var(--txt)">${esc(f.facility_name)}</div>
                <div class="muted" style="font-size:12px"><span class="ms" style="font-size:14px;vertical-align:middle">directions_walk</span> ${fmtWalk(m)}${facilityFloor ? ` · ${esc(facilityFloor)}` : ""}</div>
              </div>
              <span class="ms muted" style="font-size:18px">chevron_right</span>
            </button></li>`;
          }).join("");
          panel.innerHTML = `<div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
              <button type="button" id="facBackBtn" style="border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:4px 8px;cursor:pointer;display:flex;align-items:center"><span class="ms" style="font-size:18px">arrow_back</span></button>
              <strong style="font-size:15px">Nearby ${esc(gName)} (${items.length})</strong>
            </div>
            <ul style="list-style:none;margin:0;padding:0">${listHtml}</ul>
          </div>`;
          const back = panel.querySelector("#facBackBtn");
          if (back) back.onclick = () => renderGrid();
          panel.querySelectorAll(".fac-res-btn").forEach(btn => {
            btn.onclick = () => goFacility(facById.get(btn.dataset.facId));
          });
        };

        renderGrid();
      } else {
        const cards = WFExplore.cards(POIS, state.data, {venue: slug, venueName: info.name,
          thumbnail: thumbFor, cameraImage:id=>window.MpPreview?.poiCameraImage?.(id), shops: WF.shopsByPoiId || {}, localize: localized});
        const categoryOrder = (wf.categories || []).map(category => ({
          key: String(category.name || "").trim().toLowerCase(),
          label: localized(category.names, category.name)
        }));
        const featured = WFExplore.featured(cards, categoryOrder);
        panel.innerHTML = featured.length ? WFExplore.gridHtml(featured)
          : venueMessage(exploreText("viewer.noPlacesTitle", "No places available"), exploreText("viewer.noPlacesBody", "There are no places to explore here yet."));
        cardPhotoObserver?.disconnect();
        if(window.MpPreview?.poiCameraImage?.('')?.enabled && 'IntersectionObserver' in window){
          cardPhotoObserver=new IntersectionObserver(entries=>{for(const entry of entries){
            if(!entry.isIntersecting)continue;cardPhotoObserver.unobserve(entry.target);
            const poi=byId[entry.target.dataset.explorePoi];if(poi)window.MpPreview.preparePoiCameraImage(poi);
          }},{root:panel.closest('#sheetBody'),rootMargin:'80px'});
          panel.querySelectorAll('[data-explore-poi]').forEach(card=>cardPhotoObserver.observe(card));
        }
        panel.querySelectorAll("[data-explore-poi]").forEach(button => { button.onclick = () => {
          const poi = byId[button.dataset.explorePoi]; if (poi) selectPlace(poi, {fly: true});
        }; });
        panel.querySelectorAll(".explore-photo img").forEach(image => {
          image.addEventListener("error", () => { image.hidden = true; }, {once: true});
          if (image.complete && !image.naturalWidth) image.hidden = true;
        });
      }
      if ($("exploreRetry")) $("exploreRetry").onclick = () => { void exploreController.load(slug, true); };
    }
    $("sheetBody").scrollTop = scroll;
  }
  function showBuildingHome() {
    S.mode = "home"; document.body.classList.remove("dir");
    setUxMode("places");
    const slug = venueSlug(), info = currentVenueInfo();
    if (exploreVenue !== slug) { exploreVenue = slug; S.venueTab = "explore"; }
    setSheet(`<section class="venue-panel">
      <div class="venue-header"><span class="ms fill blue venue-icon" aria-hidden="true">${esc((WF.cfg.branding && WF.cfg.branding.icon) || "apartment")}</span>
        <div><h1 class="pname" data-venue-title>${esc(info.name)}</h1><div class="muted" data-venue-address ${info.address ? "" : "hidden"}>${esc(info.address)}</div></div></div>
      <div class="venue-tabs" role="tablist" aria-label="${esc(exploreText("viewer.venueInformation", "Venue information"))}">
        ${[["explore", t("viewer.explore")], ["about", exploreText("viewer.aboutTab", "About")], ["facilities", exploreText("viewer.facilitiesTab", "Facilities")]].map(([id, label]) => `<button type="button" id="venueTab-${id}" data-venue-tab="${id}" role="tab" aria-controls="venueTabPanel"${id === "facilities" ? " hidden" : ""}>${esc(label)}</button>`).join("")}
      </div><div id="venueTabPanel" class="venue-tabpanel" role="tabpanel"></div></section>`, "half");
    const tabs = [...$("sheetBody").querySelectorAll("[data-venue-tab]")];
    tabs.forEach(button => {
      button.onclick = () => { if (button.hidden) return; S.venueTab = button.dataset.venueTab; renderVenueTab(); $("sheetBody").scrollTop = 0; };
      button.onkeydown = event => {
        const visibleTabs = tabs.filter(tab => !tab.hidden), index = visibleTabs.indexOf(button);
        let next = null;
        if (event.key === "ArrowRight") next = (index + 1) % visibleTabs.length;
        if (event.key === "ArrowLeft") next = (index + visibleTabs.length - 1) % visibleTabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = visibleTabs.length - 1;
        if (next !== null && visibleTabs[next]) { event.preventDefault(); visibleTabs[next].click(); visibleTabs[next].focus(); }
      };
    });
    renderVenueTab(); ensureExplore();
  }
  function showHome() {
    showBuildingHome();
  }
  function buildingSwitcherHtml(opts) {
    opts = opts || {};
    return buildingCardsHtml();
  }
  function navmeHomeHeader() {
    return `<div class="navme-hero"><img src="img/navme-logo.png" alt="NavMe" width="64" height="64">
      <div><div class="prod">${esc(t("viewer.productName") || "NavMe")}</div>
      <div class="tag">${esc(t("viewer.chooseBuildingHint") || "")}</div></div></div>`;
  }
  function bindBuildingSwitcher() { bindBuildingCards(); }

  function zoomBuilding(instant) {
    const cs = POIS.filter(p => p.room_id).map(p => p.lonlat);
    fitLonLat(cs, isDesk() ? 1.35 : 1.0, instant);
  }
  function fitLonLat(pts, expand, instant) {
    // Matterport owns its camera; the lightweight MP adapter has no ArcGIS
    // Extent operations. Category/floor changes must not invoke those APIs.
    pts = pts.filter(p => Array.isArray(p) && p.length >= 2 && p.slice(0, 2).every(Number.isFinite));
    if (!pts.length || isMpMode()) return;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    let dx = Math.max(...xs) - Math.min(...xs), dy = Math.max(...ys) - Math.min(...ys); const pad = 0.00012;
    const ext = { xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } };
    const v = wf.view();
    const E = new wf.esri.Extent(ext).expand(expand || 1.3);
    if (wf.is3D()) v.goTo({ target: E, tilt: 50 }, { duration: instant ? 0 : 900 }).catch(() => { });
    else v.goTo(E, { animate: !instant, duration: 900 }).catch(() => { });
  }

  // ---------------- directions ----------------
  function foldRoute(folded) {
    $("dirBox").classList.toggle("folded", !!(folded && S.from && S.to));
  }
  function editEndpoint(which) {
    foldRoute(false);
    const input = $(which + "Q");
    input.focus({preventScroll:true});
    input.click();
  }
  function bindDirections() {
    $("editRoute").onclick = () => foldRoute(false);
    $("foldRoute").onclick = () => foldRoute(true);
    $("dirBox").querySelectorAll("[data-endpoint]").forEach(button => {
      button.onclick = () => editEndpoint(button.dataset.endpoint);
    });
    // Starting points are map-picked for now. Do not advertise GPS/photo location
    // in autocomplete while those acquisition methods are intentionally disabled.
    const noLocationOption = () => [];
    for(const input of [$("fromQ"),$("toQ")]){
      input.addEventListener("blur",()=>syncEndpointText(input));
    }
    acKeys($("fromQ"), noLocationOption); acKeys($("toQ"), noLocationOption);
    $("btnDirBack").onclick = closeDirections;
    $("btnAddDestination").onclick = addTopDestination;
    if ($("btnDirX")) $("btnDirX").onclick = closeDirections;
    $("btnSwap").onclick = () => { const tmp = S.from; S.from = S.to; S.to = tmp; if (S.from !== "me") S.locMeta = null; syncDirFields(); computeRoute(); };
    document.querySelectorAll(".mode").forEach(b => b.onclick = () => { S.stepFree = b.dataset.mode === "stepfree"; syncDirFields(); computeRoute(); });
    if ($("btnLocateMe")) $("btnLocateMe").onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      isMpMode() ? pickOnMapMp() : startLocalize(true);
    };
    if ($("fromNotRight")) $("fromNotRight").onclick = () => { S.locMeta = null; syncDirFields(); startLocalize(S.mode === "dir"); };
    bindLocateChooser();
    bindLocateModal();
  }
  function nameOf(x) {
    if (x === "me") return (S.locMeta && S.locMeta.label) || t("viewer.currentLocation");
    return x ? (isCampus() ? placeLabel(x) : x.name) : "";
  }
  function directionFieldLabel(x) {
    return nameOf(x);
  }
  function normalizeDirectionEndpoints() {
    if (S.from && S.to && S.from !== "me" && S.to !== "me" && String(S.from.id) === String(S.to.id)) {
      S.from = null;
      S.locMeta = null;
    }
  }
  function syncEndpointText(input) {
    input.parentElement.dataset.endpointText=input.value;
  }
  function syncDirFields() {
    normalizeDirectionEndpoints();
    for (const which of ["from", "to"]) {
      const label = directionFieldLabel(S[which]);
      $(which + "Q").value = label;
      syncEndpointText($(which + "Q"));
      const compact = $(which === "from" ? "compactFrom" : "compactTo");
      compact.textContent = compact.title = label;
    }
    $("dirBox").classList.toggle("has-endpoints", !!(S.from && S.to));
    if (!S.from || !S.to) foldRoute(false);
    document.querySelectorAll(".mode").forEach(b => { const on = (b.dataset.mode === "stepfree") === S.stepFree; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
    renderFromMeta();
    renderTopDestinations();
  }
  function renderFromMeta() {
    const meta = $("fromMeta"), chip = $("fromAcc");
    if (!meta || !chip) return;
    if (S.from !== "me" || !S.locMeta) { meta.hidden = true; return; }
    meta.hidden = false;
    const m = S.locMeta;
    chip.className = "acc-chip" + (m.source === "vps" ? " vps" : (m.accuracy != null && m.accuracy > 40 ? " poor" : ""));
    if (m.source === "vps") chip.textContent = m.confidence != null ? t("viewer.accVps", { conf: Math.round(m.confidence * 100) }) : t("viewer.accVpsSimple");
    else if (m.accuracy != null) chip.textContent = isCampus() ? "\u00b1" + WFUnits.distance(m.accuracy) : t("viewer.accGps", { m: Math.round(m.accuracy) });
    else chip.textContent = isCampus() ? "3D" : t("viewer.accMap");
  }
  function bindDirFieldFocus() {
    const mark = (which) => {
      S.dirFocus = which;
      const fw = document.getElementById("fromField") || $("fromQ") && $("fromQ").closest(".field");
      const tw = document.getElementById("toField") || $("toQ") && $("toQ").closest(".field");
      document.querySelectorAll(".dir-focus").forEach(el => el.classList.remove("dir-focus"));
      const el = which === "from" ? ($("fromQ") && $("fromQ").closest(".field,label,.row")) : ($("toQ") && $("toQ").closest(".field,label,.row"));
      if (el) el.classList.add("dir-focus");
      if ($("fromQ")) $("fromQ").classList.toggle("dir-focus-input", which === "from");
      if ($("toQ")) $("toQ").classList.toggle("dir-focus-input", which === "to");
    };
    if ($("fromQ")) {
      $("fromQ").addEventListener("focus", () => mark("from"));
      $("fromQ").addEventListener("click", () => { mark("from"); mpFocusSelection("from"); });
    }
    if ($("toQ")) {
      $("toQ").addEventListener("focus", () => mark("to"));
      $("toQ").addEventListener("click", () => { mark("to"); mpFocusSelection("to"); });
    }
  }
  bindDirFieldFocus();

  function applyPoiToDir(p) {
    if (!p) return;
    const which = S.dirFocus === "from" ? "from" : "to";
    if (which === "from") {
      S.from = p;
      if (S.to && S.to !== "me" && String(S.to.id) === String(p.id)) S.to = null;
      S.locMeta = null;
      syncDirFields();
      computeRoute();
      mpFocusSelection("from");
      toast("From · " + nameOf(p));
      if (!S.to) {
        S.dirFocus = "to";
        try { $("toQ").focus(); } catch (e) { }
      }
    } else {
      S.to = p;
      if (S.from && S.from !== "me" && String(S.from.id) === String(p.id)) {
        S.from = null;
        S.locMeta = null;
      }
      syncDirFields();
      computeRoute();
      mpFocusSelection("to");
      toast("To · " + nameOf(p));
    }
  }

  function openDirections(startNav, showDestination = false) {
    if(!startNav)showCampusSelectionMap();
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:"destination-select"});
    setUxMode("places");
    S.mode = "dir"; document.body.classList.add("dir");
    foldRoute(false);
    $("searchBox").hidden = true; $("dirBox").hidden = false; closeAc();
    syncDirFields(); applyPadding();
    // Let phone users choose a building before opening the software keyboard.
    const openPicker=input=>{
      if(isCampus()&&!isDesk()){
        if(input!==acTarget)directionCategories[input.id]=ALL_CAT;
        renderAc(input);
      }else{
        input.focus();
        if($("acList").hidden)input.click();
      }
    };
    if (!S.to) {
      S.dirFocus="to";
      $("toQ").classList.add("dir-focus-input");
      $("fromQ").classList.remove("dir-focus-input");
      closeSheet();
      openPicker($("toQ"));
      return;
    }
    if (!S.from) {
      // MP mode: no 2D map to tap, but "Pick on map" still exists there as a dollhouse
      // pick-and-walk (see pickOnMapMp()) — and GPS has real meaning (on-site visitor).
      setSheet(`<div class="muted" style="padding:8px 0">${esc(t(isCampus() ? "viewer.viewIn3d" : "viewer.pickOnMap"))}</div>
        <div class="actions">
          <button class="pill primary" id="dSetMe"><span class="ms">touch_app</span>${esc(t(isCampus() ? "viewer.viewIn3d" : "viewer.pickOnMap"))}</button>
        </div>`, "peek");
      if ($("dSetMe")) $("dSetMe").onclick = () => isMpMode() ? pickOnMapMp() : startLocalize(true);
      S.dirFocus = "from";
      try { $("fromQ").classList.add("dir-focus-input"); $("toQ").classList.remove("dir-focus-input"); } catch (e) {}
      closeSheet();
      if (!showDestination) {
        openPicker($("fromQ"));
      }
      return;
    }
    computeRoute(startNav);
  }
  function closeDirections() {
    if (typeof window !== "undefined" && window.WFPlanViewer) window.dispatchEvent(new CustomEvent("wf-route-changed", {detail: null}));
    S.route = null; wf.clearRoute(); document.body.classList.remove("dir");
    $("searchBox").hidden = false; $("dirBox").hidden = true; closeAc();
    if (S.place) selectPlace(S.place, { fly: false }); else showHome();
    syncCategoryButtons(S.filter);
    applyPadding();
  }
  let pendingNav = false;
  function computeRoute(startNav) {
    if (!S.from || !S.to) return;
    pendingNav = !!startNav;
    if (S.from === "me" && !wf.lastLoc) {
      setSheet(`<div class="warn"><span class="ms">my_location</span><div><strong>${esc(t("viewer.locNotSetTitle"))}</strong><br>${esc(t("viewer.locNotSet"))}</div></div>
        <div class="actions">
          <button class="pill primary" id="dSetMe"><span class="ms">touch_app</span>${esc(t(isCampus() ? "viewer.viewIn3d" : "viewer.pickOnMap"))}</button>
          ${isMpMode() ? "" : `<button class="pill" id="dUseEnt"><span class="ms">door_open</span>${esc(t("viewer.startAtEntrance"))}</button>`}
        </div>`, "peek");
      if ($("dSetMe")) $("dSetMe").onclick = () => isMpMode() ? pickOnMapMp() : startLocalize(true);
      if ($("dUseEnt")) $("dUseEnt").onclick = () => { S.from = mainEntrance() || byId.poi_main_entrance; S.locMeta = null; syncDirFields(); computeRoute(startNav); };
      return;
    }
    const fromKey = S.from === "me" ? "__loc" : S.from.id;
    const to = S.to === "me" ? null : S.to;
    if (!to) { toast(t("viewer.pickDestination")); return; }
    S.route = null;
    setSheet('<div class="route-wait" role="status">Preparing your route…</div>', 'peek');
    wf.route(fromKey, to.id, { stepFree: S.stepFree, noZoom: false,
      fromPlace: S.from === "me" ? null : S.from, toPlace: to });
  }
  function onRoute(r, msg, reason) {
    if (typeof window !== "undefined" && window.WFPlanViewer) window.dispatchEvent(new CustomEvent("wf-route-changed", {detail: r}));
    if (S.mode !== "dir" && S.mode !== "nav") return;   // routes triggered from the dev panel
    if (!r) {
      if(journeyPreviewPending){journeyPreviewPending=false;if(journey)journey.autoPreview=false;window.MpPreview?.close?.();}
      S.route = null;
      if (reason === "mesh_unavailable") {
        setSheet(`<div class="warn" role="alert"><span class="ms">cloud_off</span><div><strong>Navigation map unavailable</strong><br>${esc(msg)}</div></div><div class="actions"><button class="pill primary" id="retryRoute">Try again</button></div>`, "peek");
        $("retryRoute").onclick = () => computeRoute();
        return;
      }
      setSheet(`<div class="warn"><span class="ms">${S.stepFree ? "accessible" : "wrong_location"}</span><div><strong>${esc(t(S.stepFree ? "viewer.noRouteStepFreeTitle" : "viewer.noRouteTitle"))}</strong><br>${esc(S.stepFree ? t("viewer.noRouteStepFree") : (msg || t("viewer.noRoute")))}${S.stepFree ? "<br><br>Walking may include stairs." : ""}</div></div>
        ${S.stepFree ? `<div class="actions"><button class="pill primary" id="dWalk"><span class="ms">directions_walk</span>${esc(t("viewer.showWalking"))}</button></div>` : ""}`, "peek");
      if ($("dWalk")) $("dWalk").onclick = () => { S.stepFree = false; syncDirFields(); computeRoute(); };
      return;
    }
    S.route = r; S.navSteps = condense(r);
    markPlace(null);
    renderDirections(r);
    // mp=1 deliberately skips nav_graph.json at startup. Fetch only the compact
    // sweep coordinates already resident in Matterport, then repaint this same
    // route so nearest-sweep thumbnails appear without restoring the heavy graph.
    if (isMpMode() && window.MpPreview && MpPreview.thumbnailSweepNodes
        && (!wf.nav.nodes || !wf.nav.nodes.some(n => n.kind === "sweep"))) {
      const activeRoute = r;
      MpPreview.thumbnailSweepNodes().then(nodes => {
        if (!nodes || !nodes.length || S.route !== activeRoute || S.mode !== "dir" || !$("acList").hidden) return;
        wf.nav.nodes = nodes;
        renderDirections(activeRoute);
      }).catch(() => {});
    }
    if (journeyPreviewPending && isJourneyLeg()) {
      journeyPreviewPending=false;
      if(journey.autoPreview)$("dTourMp")?.click();
    }
    if (pendingNav) { pendingNav = false; startNav(); }
  }
  /** S.route plus the extra fields MpPreview's tour/walk engine wants: destination name,
   *  the turn-by-turn instruction list (for matching instruction text), and the curated
   *  "look here" destination anchor (expected_x/y/z, falling back to the POI's own xyz). */
  function mpRoutePayload() {
    window.MpPreview?.setRouteContext({
      startPoiId: S.from === 'me' ? null : S.from?.id,
      destinationPoiId: S.to?.id
    });
    return Object.assign({}, S.route, {
      _journey: isJourneyLeg() && journey.autoPreview ? {state: journey.preview, index: journey.index} : null,
      _fromPoi: S.from === 'me' ? null : S.from,
      _toPoi: S.to,
      _destName: nameOf(S.to) || null,
      _fromName: nameOf(S.from) || null,
      _navSteps: S.navSteps,
      _destXYZ: (S.to && S.to !== "me" && S.to.expected_x != null) ? { x: S.to.expected_x, y: S.to.expected_y, z: S.to.expected_z }
        : (S.to && S.to !== "me" && S.to.x != null) ? { x: S.to.x, y: S.to.y, z: S.to.z != null ? S.to.z : 0 } : null
    });
  }
  function condense(r) {
    // merge "Walk N m" into the following action -> [{type, text, icon, dist, pt, toFloor}]
    const out = []; let acc = 0;
    r.instructions.forEach(i => {
      if (i.type === "walk") { acc += i.dist || 0; return; }
      if (i.type === "start") { out.push({ ...i, icon: "trip_origin", dist: 0 }); return; }
      out.push({ ...i, icon: iconFor(i), dist: acc }); acc = 0;
    });
    return out;
  }
  function iconFor(i) {
    if (i.type === "turn") return { left: "turn_left", right: "turn_right", "slight-left": "turn_slight_left", "slight-right": "turn_slight_right", uturn: "u_turn_left" }[i.dir] || "straight";
    if (i.type === "stairs") return /\bup\b/.test(i.text) ? "stairs_2" : "stairs";
    if (i.type === "elevator") return "elevator";
    if (i.type === "level") return /\bup\b/.test(i.text) ? "trending_up" : "trending_down";
    if (i.type === "door") return /Enter|Exit/.test(i.text) ? "door_open" : "door_front";
    if (i.type === "arrive") return "location_on";
    return "straight";
  }
  const usesFeet = isCampus;
  const fmtDist = (m) => m < 1 ? "" : usesFeet() ? Math.round(m / 0.3048) + " ft" : m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m";
  const fmtMin = (s) => t('viewer.minutesShort', {n:s < 30 ? '<1' : Math.max(1, Math.round(s / 60))});
  function floorSegments(r) {
    const segs = [];
    r.legs.forEach(l => {
      let d = 0; for (let k = 1; k < l.points.length; k++) d += Math.hypot(l.points[k].x - l.points[k - 1].x, l.points[k].y - l.points[k - 1].y, l.points[k].z - l.points[k - 1].z);
      const key = l.transition ? "T" : (l.outdoor ? "OUT" : l.floor);
      const last = segs[segs.length - 1];
      if (last && last.key === key) last.d += d; else segs.push({ key, d, floor: l.floor, toFloor: l.toFloor });
    });
    return segs.filter(s => s.d > 0.5);
  }
  function nearestSweep(pt) {
    // The route result's own nodes are the routing graph's door/room waypoints — a path
    // rarely passes through a node literally tagged kind:"sweep". The real sweep positions
    // (990 of them here) live on the full nav graph, so search that instead.
    let best = null, bd = 1e9;
    ((wf.nav && wf.nav.nodes) || S.route.nodes || []).forEach(n => { if (n.kind !== "sweep" || window.UnccScanExclusions?.blocksRouteId(n.id)) return; const d = Math.hypot(n.x - pt.x, n.y - pt.y) + (n.floor === pt.floor ? 0 : 3); if (d < bd) { bd = d; best = n; } });
    return best;
  }

  /** Mobile / WebXR "Start AR" – opens /ar_webxr with building slug + destination. */
  function wireStartArButton(btn) {
    if (!btn) return;
    if (!window.WFAR) { btn.hidden = true; return; }
    WFAR.capability().then(cap => { btn.hidden = !WFAR.shouldShowButton(cap); }).catch(() => { btn.hidden = true; });
    btn.onclick = () => {
      if (!S.to) return;
      const slug = (window.WF && WF.building && WF.building.slug)
        || pageQuery().get("b") || "";
      const me = (wf && wf.lastLoc)
        ? [wf.lastLoc.lon, wf.lastLoc.lat, wf.lastLoc.floor]
        : undefined;
      WFAR.start({
        to: S.to.id,
        mode: S.stepFree ? "stepfree" : "walk",
        me,
        b: slug || undefined,
        returnUrl: location.href
      });
    };
  }


  function accessFlags() {
    const cfg = (window.WF && WF.cfg) || {};
    if (window.WFAccess && WFAccess.viewerFlags) return WFAccess.viewerFlags(cfg);
    const a = cfg.access || {};
    const twin = a.twin || "public";
    const tourPublic = a.tour_public !== false;
    return {
      twin,
      twin_disabled: twin === "disabled",
      twin_pin_required: twin === "pin",
      tour_public: tourPublic,
      embed_tour_allowed: twin !== "disabled" && (twin === "pin" || tourPublic)
    };
  }

  function tourModeFlags() {
    const cfg = (window.WF && WF.cfg) || {};
    let flags;
    if (window.WFTourModes && WFTourModes.viewerFlags) flags = WFTourModes.viewerFlags(cfg);
    else {
      const tm = cfg.tour_modes || {};
      const hasGlb = cfg.has_glb === true || !!(cfg.files && (cfg.files.model_glb || cfg.files.glb));
      flags = {
        embed_showcase: tm.embed_showcase !== false,
        mesh_tour: !!tm.mesh_tour && hasGlb,
        mesh_tour_enabled: !!tm.mesh_tour,
        has_glb: hasGlb,
        bundle_scene: !!tm.bundle_scene,
        bundle_available: !!tm.bundle_scene && !!(tm.bundle_url || tm.bundle_configured),
        bundle_configured: !!(tm.bundle_url || tm.bundle_configured)
      };
    }
    const acc = accessFlags();
    // Access twin gate: hide Embed Tour when disabled or tour_public=false (pin still shows button → prompt)
    if (!acc.embed_tour_allowed && !acc.twin_pin_required) {
      flags = Object.assign({}, flags, { embed_showcase: false });
    }
    if (acc.twin_disabled) {
      flags = Object.assign({}, flags, { embed_showcase: false });
    }
    flags.access = acc;
    return flags;
  }

  function openMeshTourFromDirections() {
    if (!S.route || !S.to) return;
    if (!window.WFAR) {
      toast(t("viewer.meshTourUnavailable"));
      return;
    }
    const slug = (window.WF && WF.building && WF.building.slug)
      || (window.WF && WF.cfg && WF.cfg.slug)
      || pageQuery().get("b") || "";
    const fromId = (S.from && S.from !== "me" && S.from.id) ? S.from.id : "";
    let fromModel;
    const start = (S.route.smoothed && S.route.smoothed[0])
      || (S.route.nodes && S.route.nodes[0])
      || null;
    if (start && (start.x != null)) {
      fromModel = [start.x, start.y, start.z != null ? start.z : 0, start.floor || ""];
    }
    WFAR.start({
      meshTour: true,
      to: S.to.id,
      from: fromId || undefined,
      fromModel: fromId ? undefined : fromModel,
      mode: S.stepFree ? "stepfree" : "walk",
      b: slug || undefined,
      returnUrl: location.href
    });
  }

  function renderDirections(r) {
    const showTravel=isMpMode() && r.source==='navmesh';
    const steps = S.navSteps.map((s, i) => {
      let extra = "";
      if (s.type === "stairs" || s.type === "level" || s.type === "elevator") {
        const sw = s.pt ? nearestSweep(s.pt) : null, th = sw && thumbFor(sw.id);
        const ic = s.type === "elevator" ? "elevator" : "stairs";
        const alt = s.type === "elevator" ? t("viewer.viewAtElevator") : t("viewer.viewAtStairs");
        const title = s.type === "elevator" ? t("viewer.catElevator") : (/\bup\b/.test(s.text) ? t("viewer.up") : t("viewer.down"));
        extra = `<div class="fcard">${th ? `<img src="${th}" alt="${esc(alt)}" loading="lazy" decoding="async">` : `<span class="ms">${ic}</span>`}<div><b>${esc(title)}</b><div class="muted">${esc(s.text.replace(/^Take (the )?/, ""))}</div></div></div>`;
      } else {
        // Plain turn/straight/arrive steps: same nearestSweep + thumbFor lookup as
        // above, just without the stairs/elevator title card — a photo only when one
        // actually exists for that scan point (most mid-corridor turns won't have one;
        // thumbnails are only generated at POI and stair sweeps, see steps/thumbs.py).
        // Routing/navigation logic is untouched — this only adds a display, same as
        // the stairs/elevator case already did.
        const sw = s.pt ? nearestSweep(s.pt) : null, th = sw && thumbFor(sw.id);
        if (th) {
          extra = `<div class="fcard plain"><img src="${th}" alt="${esc(t("viewer.viewAtTurn") || "View at this turn")}" loading="lazy" decoding="async"></div>`;
        }
      }
      const travel=showTravel && s.dist>=1
        ? `<li class="walk"><span class="si"><span class="ms">straight</span></span><div class="step-body"><div class="st1">${esc(t('viewer.goStraightDistance', {distance:fmtDist(s.dist)}))}</div></div></li>` : '';
      return travel+`<li class="${s.type}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(t("viewer.stepN", { n: i + 1, text: s.text }))}${s.dist > 0.5 ? esc(t(usesFeet() ? "viewer.afterFeet" : "viewer.afterMetres", { m: Math.round(usesFeet() ? s.dist / 0.3048 : s.dist) })) : ""}"><span class="si"><span class="ms ${s.type === "arrive" ? "fill" : ""}">${s.icon}</span></span>
        <div class="step-body"><div class="step-copy"><div class="st1">${esc(s.text)}</div>${!showTravel && s.dist > 0.5 ? `<div class="st2">${fmtDist(s.dist)}</div>` : ""}</div>${extra}</div></li>`;
    }).join("");
    const tm = tourModeFlags();
    const bundleBtn = tm.bundle_scene
      ? (tm.bundle_available
        ? `<button class="pill" id="dBundle"><span class="ms">apartment</span>${esc(t("viewer.bundleScene") || "Bundle scene")}</button>`
        : `<button class="pill" id="dBundle" disabled title="${esc(t("viewer.bundleUnavailable") || "Bundle not configured")}"><span class="ms">apartment</span>${esc(t("viewer.bundleScene") || "Bundle scene")}</button>`)
      : "";
    setSheet(`
      <div class="route-summary-overview">
        <header class="route-summary-heading">
          <div class="route-endpoints">
            <p><button type="button" data-endpoint="from">${isJourneyLeg() ? `Leg ${journey.index+1} of ${journey.stops.length-1} · ` : ""}${esc(t('viewer.fromPlace', {name:nameOf(S.from)}))}</button></p>
            <h2><button type="button" data-endpoint="to">${esc(nameOf(S.to))}</button></h2>
          </div>
          <div class="route-distance"><span>${esc(t('viewer.routeDistance'))}</span><strong>${esc(fmtDist(r.total_m) || (usesFeet() ? "0 ft" : "0 m"))}</strong></div>
          <button type="button" class="route-summary-close" id="routeSummaryClose" aria-label="${esc(t("common.close"))}"><span class="ms" aria-hidden="true">close</span></button>
        </header>
        <div class="route-mode-tabs" role="group" aria-label="${esc(t('viewer.compareRoutes'))}">
          <button type="button" class="route-profile" data-step-free="false" aria-pressed="${!S.stepFree}"><span class="ms" aria-hidden="true">directions_walk</span><span class="route-profile-copy"><span>${esc(t('viewer.stairsAllowed'))}</span><strong data-profile-time="default">${S.stepFree?t('viewer.estimating'):esc(t('viewer.approxTime', {time:fmtMin(r.time_s)}))}</strong></span></button>
          <button type="button" class="route-profile" data-step-free="true" aria-pressed="${S.stepFree}"><span class="ms" aria-hidden="true">accessible</span><span class="route-profile-copy"><span>${esc(t("viewer.stepFreeBadge"))}</span><strong data-profile-time="step_free">${S.stepFree?esc(t('viewer.approxTime', {time:fmtMin(r.time_s)})):t('viewer.estimating')}</strong></span></button>
        </div>
        ${r.warn ? `<p class="route-summary-warning" role="status">${esc(r.warn)}</p>` : ""}
        <div class="actions-row1 route-actions-primary">
          ${tm.embed_showcase ? `<button type="button" class="route-action route-action-primary" id="dTourMp"><span class="ms" aria-hidden="true">play_circle</span>${esc(t("viewer.preview"))}</button>` : ""}
          <button type="button" class="route-action${tm.embed_showcase ? "" : " route-action-primary"}" id="dStart"><span class="ms" aria-hidden="true">${isMpMode() ? "directions_walk" : "navigation"}</span>${esc(isMpMode() ? t("viewer.actionWalkthrough") : t("viewer.start"))}</button>
          ${isMpMode() ? `<button type="button" class="route-action" id="dViewAr" title="${esc(t('viewer.viewInAr'))}"><span class="ms" aria-hidden="true">view_in_ar</span>${esc(t("viewer.actionAr"))}</button>` : ""}
          ${isMpMode() ? "" : `<button type="button" class="route-action" id="dPrev3d"><span class="ms" aria-hidden="true">3d_rotation</span>${esc(t("viewer.preview3d"))}</button>`}
          <button type="button" class="route-action route-action-share" id="dShare" aria-label="${esc(t("viewer.share"))}" title="${esc(t("viewer.share"))}"><span class="ms" aria-hidden="true">share</span><span class="route-share-label">${esc(t("viewer.share"))}</span></button>
        </div>
      </div>
      <div class="actions route-actions-secondary">
        ${tm.mesh_tour ? `<button class="pill" id="dMeshTour"><span class="ms">3d_rotation</span>${esc(t("viewer.meshTour") || "Mesh tour")}</button>` : ""}
        ${bundleBtn}
        <button class="pill" id="dStartAr" hidden><span class="ms">view_in_ar</span>${esc(t("viewer.startAr"))}</button>
        ${isMpMode() ? "" : `<button class="pill" id="dJson" title="Ordered Matterport sweep ids + XYZ"><span class="ms">data_object</span>${esc(t("viewer.export"))}</button>`}
      </div>
      <section class="route-summary-details" aria-labelledby="routeStepsHeading">
        <h3 id="routeStepsHeading">${esc(t("viewer.steps"))}</h3>
        <p class="route-speed-note">${esc(t('viewer.walkingEstimate'))}${r.stairs_rise_m > 0 ? " " + esc(t(usesFeet() ? "viewer.stairsRiseFeet" : "viewer.stairsRise", { m: (usesFeet() ? r.stairs_rise_m / 0.3048 : r.stairs_rise_m).toFixed(1) })) : ""}</p>
        <ol class="steps">${steps}</ol>
      </section>`, !isDesk() && !document.body.classList.contains("large") ? "peek" : "half");
    $("sheetBody").querySelectorAll("[data-endpoint]").forEach(button => {
      button.onclick = () => editEndpoint(button.dataset.endpoint);
    });
    $("routeSummaryClose").onclick = () => $("sheetClose").click();
    $("dStart").onclick = () => startNav();
    const alternative = S.stepFree ? 'default' : 'step_free';
    const timeLabel = $('sheetBody').querySelector(`[data-profile-time="${alternative}"]`);
    const alternativeButton = timeLabel?.closest('button');
    // An unverified alternative is not selectable. Only a successful estimate
    // enables it; stale estimates must not unlock a different route's controls.
    if (alternativeButton) alternativeButton.disabled = true;
    const sdkPoint = p => p && p !== 'me' ? (p.sdk || {x:p.x,y:p.z,z:-p.y}) : null;
    const fromPoint = S.from === 'me' && wf.lastLoc ? {x:wf.lastLoc.x,y:wf.lastLoc.z??0,z:-wf.lastLoc.y} : sdkPoint(S.from);
    const toPoint = sdkPoint(S.to);
    if (fromPoint && toPoint && window.WFNav?.estimateProfile) {
      WFNav.estimateProfile(meetingBuilding(), fromPoint, toPoint, alternative, S.from?.id,S.to?.id).then(result=>{
        if(S.route!==r || !timeLabel?.isConnected)return;
        timeLabel.textContent=result?t('viewer.approxTime', {time:fmtMin(result.time_s)}):t('viewer.noRouteShort');
        if (alternativeButton) alternativeButton.disabled = !result;
      }).catch(()=>{if(S.route===r && timeLabel?.isConnected)timeLabel.textContent=t('viewer.unavailableShort');});
    } else if(timeLabel)timeLabel.textContent='—';
    $("sheetBody").querySelectorAll('.route-profile').forEach(button => {
      button.onclick = () => {
        if (button.disabled) return;
        const selected = button.dataset.stepFree === 'true';
        if (selected === S.stepFree) return;
        S.stepFree = selected;
        if (journey) journey.stepFree = selected;
        S.route = null;
        syncDirFields();
        setSheet(`<div role="status">${esc(t('viewer.preparingRoute'))}</div>`, 'half');
        computeRoute();
      };
    });
    if ($("dPrev3d")) $("dPrev3d").onclick = () => preview3D();
    // Directions' "View in AR" shares the DESTINATION only (not the route/start point) —
    // the AR experience opens straight at where you're headed, same as tapping a POI
    // directly and hitting View in AR.
    if ($("dViewAr")) $("dViewAr").onclick = () => {
      const url = (S.to && S.to !== "me") ? arShareUrlFor(S.to) : null;
      if (url) window.location.assign(url);
      else toast(t("viewer.arLocked") || "AR navigation can't be started right now. Please try again shortly or continue using the map.");
    };
    if ($("dTourMp")) $("dTourMp").onclick = () => {
      if (!S.route) return;
      const acc = accessFlags();
      if (acc.twin_disabled) {
        toast(t("viewer.tourDisabled") || "The 3D tour isn't available for this building. You can still explore using the regular map.");
        return;
      }
      if (!acc.embed_tour_allowed && !acc.twin_pin_required) {
        toast(t("viewer.tourUnavailable") || "The indoor tour isn't available right now. Please try again later.");
        return;
      }
      setRouteBackground(true);
      if (journey) {
        journey.autoPreview=isJourneyLeg();
        if(journey.autoPreview && journey.stops.length>2) prepareJourneyPreview();
      }
      if (window.MpPreview) window.MpPreview.open(mpRoutePayload());
      else toast(t("viewer.tourUnavailable"));
    };
    if ($("dMeshTour")) $("dMeshTour").onclick = () => openMeshTourFromDirections();
    if ($("dBundle")) $("dBundle").onclick = () => {
      if (!S.route) return;
      if (window.BundlePreview) BundlePreview.open(S.route);
      else toast(t("viewer.bundleUnavailable") || "We couldn't open the 3D view right now. You can continue using the regular map.");
    };
    wireStartArButton($("dStartAr"));
    $("dShare").onclick = share;
    if ($("dJson")) $("dJson").onclick = () => $("btnExport").click();
    $("sheetBody").querySelectorAll(".steps li[data-i]").forEach(li => { const go = () => focusStep(+li.dataset.i); li.onclick = go; li.onkeydown = (e) => { if (e.key === "Enter") go(); }; });
  }
  function focusStep(i) {
    const s = S.navSteps[i]; if (!s || !s.pt) return;
    $("sheetBody").querySelectorAll(".steps li").forEach(li => li.classList.toggle("cur", +li.dataset.i === i));
    const F = (s.type === "stairs" || s.type === "elevator") && s.toFloor ? s.pt.floor : s.pt.floor;
    if (F && F !== wf.currentFloor()) wf.setFloor(F);
    const ll = wf.modelToLL(s.pt.x, s.pt.y);
    // Same chase-cam as the turn-by-turn nav banner and the full route preview —
    // tapping a step in the list should land on exactly the view those give you.
    const nxt = S.navSteps[i + 1];
    if (isMpMode() && window.MpPreview) {
      window.MpPreview.focusAt(s.pt, nxt && nxt.pt ? nxt.pt : null);
      return ll;
    }
    const hd = nxt && nxt.pt ? turf.bearing(turf.point(ll), turf.point(wf.modelToLL(nxt.pt.x, nxt.pt.y))) : undefined;
    if (wf.is3D()) wf.getView3d().goTo(tourCameraFor(ll, wf.modelZtoAbs(s.pt.z), hd), { duration: 700 }).catch(() => { });
    else wf.view2d.goTo({ center: ll, zoom: Math.max(wf.view2d.zoom, TOUR_ZOOM) }, { duration: 700 }).catch(() => { });
    return ll;
  }

  // ---------------- navigation mode (simulated) ----------------
  // Shared 3D "tour" camera framing — every walkthrough camera (step-through in
  // navGo, continuous fly-through in preview3D) uses this same distance/tilt, so
  // the route reads the same way and sits at the same zoomed-in angle regardless
  // of which one is driving the view.
  const TOUR_ZOOM = 22.5;         // 2D fallback zoom (MapView has no 3D camera)
  // 0=straight down, 90=horizon. Pitching DOWN (lower number, toward 0) was the wrong
  // direction — that's more overhead/top-down, less of the vertical space in frame.
  // Pitched UP instead, close to horizon, so the ceiling/upper space is visible, not
  // just the floor ahead.
  const TOUR_TILT = 78;
  const TOUR_BACK_M = 12;         // camera sits this far BEHIND the route point...
  const TOUR_UP_M = TOUR_BACK_M * Math.tan((90 - TOUR_TILT) * Math.PI / 180); // ...and this far above it, so the point stays centred at TOUR_TILT
  /**
   * Explicit chase-cam Camera (position+heading+tilt) for a 3D tour step.
   *
   * `view.goTo({target, heading, tilt, zoom})` looks like the natural way to do this,
   * but Esri silently drops the `zoom` the moment `target` carries an explicit z (which
   * it must, here, to sit at the right floor rather than bare terrain) — the camera was
   * landing many times farther back than asked, which is why "zoom in more" never
   * actually zoomed in no matter how high the number went. Building the camera's eye
   * position ourselves — a fixed distance behind the point, opposite the direction of
   * travel, at a matching height for TOUR_TILT — sidesteps that entirely: the distance
   * is exactly what we set it to, every single time, and the route ahead points straight
   * up the screen because the camera is looking along the same heading it's travelling.
   */
  function tourCameraFor(lonlat, floorAbsZ, headingDeg) {
    const hd = ((headingDeg || 0) % 360 + 360) % 360;
    const eye = turf.destination(turf.point(lonlat), TOUR_BACK_M / 1000, (hd + 180) % 360, { units: "kilometers" }).geometry.coordinates;
    return { position: { longitude: eye[0], latitude: eye[1], z: floorAbsZ + TOUR_UP_M }, heading: hd, tilt: TOUR_TILT };
  }
  /** Nearest S.navSteps[] instruction (by its .pt) to a model Z-up point — lets mp mode's
   *  per-scan-point camera stepping still drive the right turn-by-turn text/icon/distance. */
  function nearestNavStepIndex(pt) {
    let best = 0, bd = Infinity;
    (S.navSteps || []).forEach((s, i) => {
      if (!s || !s.pt || s.pt.x == null) return;
      const d = Math.hypot(s.pt.x - pt.x, s.pt.y - pt.y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }
  /** mp mode's Next/Prev: step the camera exactly one real scan point at a time — the
   *  same sweep-by-sweep granularity and FLY/camera-angle Tour interior's play() loop
   *  uses — instead of jumping straight to whichever scan point sits nearest the next
   *  turn-by-turn instruction (that nearest-point search had no ordering guarantee,
   *  which is why Next sometimes flew backward, and had no adjacency guarantee, which
   *  is why a single click could skip over many real scan points at once). */
  async function mpNavStep(delta) {
    if (arrivedAnnounced || !window.MpPreview || !window.MpPreview.totalSweepStops) return;
    const total = window.MpPreview.totalSweepStops();
    if (!total) { navGo(S.navI + delta); return; }
    const cur = window.MpPreview.currentSweepIndex();
    const target = Math.max(0, Math.min(total - 1, cur + delta));
    if (target === cur) return;
    const pt = window.MpPreview.sweepPointAt ? window.MpPreview.sweepPointAt(target) : null;
    if (pt) updateNavBannerChrome(nearestNavStepIndex(pt));
    $("navPrev").disabled = $("navNext").disabled = true;
    const generation = walkLoadGeneration;
    try { await window.MpPreview.walkToIndex(target, updateMpRemaining); }
    finally {
      if (S.mode === "nav" && generation === walkLoadGeneration) {
        const landed = window.MpPreview.currentSweepIndex();
        $("navPrev").disabled = landed <= 0;
        $("navNext").disabled = landed >= total - 1;
      }
    }
  }
  function bindNav() {
    // mp mode: step the Matterport camera one real scan point per click (mpNavStep —
    // same engine Tour interior's play() uses). Non-mp (2D/3D map) mode: advance by
    // turn-by-turn instruction as before (navGo).
    $("navNext").onclick = () => { if (isMpMode()) mpNavStep(1); else navGo(S.navI + 1); };
    $("navPrev").onclick = () => { if (isMpMode()) mpNavStep(-1); else navGo(S.navI - 1); };
    $("navExit").onclick = exitNav;
    // Arrow-key shortcut for step navigation — skipped in mp mode, where the whole screen
    // is the Matterport embed and arrow keys are far more likely to be an incidental key
    // press (or an attempt to look around) than an intentional "next step", which read as
    // the route advancing on its own without clicking Next/Prev.
    document.addEventListener("keydown", (e) => { if (S.mode !== "nav" || isMpMode()) return; if (e.key === "ArrowRight") navGo(S.navI + 1); if (e.key === "ArrowLeft") navGo(S.navI - 1); });
  }
  function setRouteBackground(enabled){
    if (isCampus()) return;
    try{$("mpFrame")?.contentWindow?.navmeRouteBackground?.(enabled,S.route,S.navSteps);}catch{}
  }
  async function startNav() {
    const loader = $("walkthroughWait");
    if (!S.route || S.mode === "nav") return;
    const run = ++walkLoadGeneration;
    loader.hidden = !isMpMode();
    if (isMpMode()) $("navPrev").disabled = $("navNext").disabled = true;
    try { await startWalkthrough(); }
    finally {
      if (walkLoadGeneration === run) {
        window.dispatchEvent(new Event('navme-view-change'));
        loader.hidden = true;
      }
    }
  }
  let walkLoadGeneration = 0;
  async function startWalkthrough() {
    if (!S.route || S.mode === "nav") return;
    setRouteBackground(true);
    S.mode = "nav"; document.body.classList.add("nav");

    $("navBanner").hidden = false; $("navBar").hidden = false; closePop();
    applyPadding();
    arrivedAnnounced = false;
    // Prepare the same sweep-by-sweep walk engine Tour interior uses (FLY transitions,
    // rotate-toward-next-waypoint, faceAlongRoute correction) before stepping through it,
    // one real scan point per Next/Prev click (mpNavStep) — same granularity and camera
    // handling Tour interior's own play() loop uses, just touch-driven instead of auto-play.
    if (isMpMode() && window.MpPreview && window.MpPreview.prepareWalk) {
      if (window.MpPreview.setRouteContext) {
        window.MpPreview.setRouteContext({
          startPoiId: S.from && S.from !== "me" ? S.from.id : null,
          destinationPoiId: S.to && S.to !== "me" ? S.to.id : null
        });
      }
      // The campus route planner already resolves both endpoints in parallel.
      if (window.MpPreview.ensureSavedPoiView && !document.body.classList.contains('navme-tour-bg')) {
        try {
          if (S.from && S.from !== "me") await window.MpPreview.ensureSavedPoiView(S.from);
          if (S.to && S.to !== "me") await window.MpPreview.ensureSavedPoiView(S.to);
        } catch (_) { /* nearest scan fallback remains available */ }
      }
      let total = 0;
      try { total = await window.MpPreview.prepareWalk(mpRoutePayload()); } catch (_) { /* ignore */ }
      if (S.mode !== "nav") return;
      if (!total && document.body.classList.contains("navme-tour-bg")) { exitNav(); return; }
      if (total) {
        const pt0 = window.MpPreview.sweepPointAt ? window.MpPreview.sweepPointAt(0) : null;
        updateNavBannerChrome(pt0 ? nearestNavStepIndex(pt0) : 0);
        $("navPrev").disabled = true;
        $("navNext").disabled = total <= 1;
        if (document.body.classList.contains("navme-tour-bg")) return;
        // Force the camera into the route's actual start sweep (mirrors Tour interior's
        // play() loop, which always flies to sweepIds[0] first) — the mp=1 background's
        // live camera is wherever it last was, not necessarily this route's start point.
        const startPoiId = S.from && S.from !== "me" ? S.from.id : null;
        let startedAtSaved = false;
        if (startPoiId != null && window.MpPreview.restoreSavedPoiView) {
          try { startedAtSaved = await window.MpPreview.restoreSavedPoiView(startPoiId, { start: true }); }
          catch (_) { startedAtSaved = false; }
        }
        if (!startedAtSaved && S.mode === "nav" && window.MpPreview.moveTo) await window.MpPreview.moveTo(0);
        return;
      }
    }
    navGo(S.navSteps.length > 1 ? 1 : 0);
  }
  let arrivedAnnounced = false;
  function announceArrivalOnce() {
    if (arrivedAnnounced) return;
    arrivedAnnounced = true;
    if (window.wfShowArrivalCard) {
      window.wfShowArrivalCard({
        name: S.to ? placeLabel(S.to) : "", context: "start_preview",
        fromName: nameOf(S.from), toName: nameOf(S.to),
        onDone: () => exitNav(),
        onReplay: () => { exitNav(); return startNav(); },
        replayLabel: "Replay walkthrough",
      });
    } else {
      toast(t("viewer.destinationReached") || "Destination reached");
    }
  }
  /** mp mode only: recompute the "time/distance remaining" readout from the REAL route,
   *  anchored at the scan point the camera just landed on — called after every real scan
   *  point Next/Prev's flight passes through on its way to the next/previous turn, so the
   *  banner's distance ticks down live during that flight instead of jumping once at the
   *  end of it. */
  // Baseline route-remaining-metres sampled the first time the current instruction's
  // navBanner distance is shown — lets navDist count DOWN per sweep hop ("8 m" → "5 m" →
  // "2 m" → "Now") instead of staying fixed at the instruction's starting distance for
  // its whole leg, which read as broken/non-live.
  let navLegBaselineI = -1;
  let navLegBaselineRemM = null;
  function updateMpRemaining(info) {
    if (!info || info.remainingM == null || S.mode !== "nav") return;
    const remT = Number.isFinite(S.route.time_s) && S.route.total_m>0
      ? S.route.time_s*Math.min(1,Math.max(0,info.remainingM/S.route.total_m)) : info.remainingM/1.35;
    const eta = new Date(Date.now() + remT * 1000);
    $("navEta").textContent = `${fmtMin(remT)} approx.`;
    $("navRem").textContent = `${fmtDist(info.remainingM) || (usesFeet() ? "0 ft" : "0 m")} · walking time varies by speed · ${t("viewer.arriveAt", { time: eta.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })}`;

    const s = S.navSteps[S.navI];
    if (!s) return;
    if (navLegBaselineI !== S.navI) { navLegBaselineI = S.navI; navLegBaselineRemM = info.remainingM; }
    const travelled = Math.max(0, (navLegBaselineRemM ?? info.remainingM) - info.remainingM);
    const left = Math.max(0, (s.dist || 0) - travelled);
    $("navDist").textContent = left > 0.5 ? fmtDist(left) : (s.type === "arrive" ? t("viewer.arrived") : t("viewer.now"));
    // Advancing to the next instruction is the explicit Next click's job (navGo) — this
    // only announces the one-time "Destination reached" once the final leg's flight lands.
    const landedAtDestination = info.landed === true && window.MpPreview &&
      info.index === window.MpPreview.totalSweepStops() - 1;
    if (landedAtDestination) {
      $("navDist").textContent = t("viewer.arrived");
      announceArrivalOnce();
    }
  }
  /** Icon/text/thumb/ETA chrome only — no camera move, no S.sim, no walkToIndex. */
  function updateNavBannerChrome(i) {
    const n = S.navSteps.length; i = Math.max(0, Math.min(n - 1, i)); S.navI = i;
    const s = S.navSteps[i];
    $("navIcon").textContent = s.icon;
    $("navDist").textContent = s.dist > 0.5 ? fmtDist(s.dist) : (s.type === "arrive" ? t("viewer.arrived") : t("viewer.now"));
    $("navText").textContent = s.text;
    $("navBanner").classList.toggle("stairs", s.type === "stairs" || s.type === "level");
    $("navBanner").classList.toggle("elevator", s.type === "elevator");
    const sw = (s.type === "stairs" || s.type === "level" || s.type === "elevator" || s.type === "arrive") && s.pt ? nearestSweep(s.pt) : null, th = sw && thumbFor(sw.id);
    $("navThumb").hidden = !th; if (th) { $("navThumb").src = th; $("navThumb").alt = t("viewer.viewFromScan"); }
    // remaining distance/time after the user reaches the previous action point
    let rem = 0; for (let k = i; k < n; k++) rem += S.navSteps[k].dist || 0;
    const remT = Number.isFinite(S.route.time_s) && S.route.total_m>0
      ? S.route.time_s*Math.min(1,Math.max(0,rem/S.route.total_m)) : rem/1.35;
    const eta = new Date(Date.now() + remT * 1000);
    $("navEta").textContent = `${fmtMin(remT)} approx.`;
    $("navRem").textContent = `${fmtDist(rem) || (usesFeet() ? "0 ft" : "0 m")} · walking time varies by speed · ${t("viewer.arriveAt", { time: eta.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })}`;
    $("navPrev").disabled = i <= 0; $("navNext").disabled = i >= n - 1;
    // Selecting an arrival instruction updates chrome only. The camera's confirmed
    // final landing triggers the arrival card in updateMpRemaining().
  }
  function navGo(i) {
    if (arrivedAnnounced) return;
    updateNavBannerChrome(i);
    const n = S.navSteps.length; i = S.navI;
    const s = S.navSteps[i], prev = S.navSteps[Math.max(0, i - 1)];
    // simulated position = previous action point; heading toward the next action
    const at = prev && prev.pt ? prev.pt : s.pt;
    if (at) {
      const a = wf.modelToLL(at.x, at.y), b = s.pt ? wf.modelToLL(s.pt.x, s.pt.y) : a;
      const hd = (a[0] !== b[0] || a[1] !== b[1]) ? turf.bearing(turf.point(a), turf.point(b)) : null;
      // Carry the last real heading forward instead of snapping to north (0°) when a
      // step has nowhere new to point at (e.g. the arrival step) — the route should
      // never visibly spin to face away from the direction of travel.
      const hdFinal = hd != null ? hd : ((S.sim && S.sim.heading != null) ? S.sim.heading : 0);
      S.sim = { lonlat: a, floor: at.floor, heading: hdFinal };
      if (at.floor && at.floor !== wf.currentFloor()) wf.setFloor(at.floor);
      if (isMpMode() && window.MpPreview && window.MpPreview.nearestIndexForPoint) {
        const target = s.pt || at;
        const idx = window.MpPreview.nearestIndexForPoint(target);
        if (idx >= 0 && window.MpPreview.walkToIndex) window.MpPreview.walkToIndex(idx, updateMpRemaining);
        else window.MpPreview.focusAt(at, target); // no prepared route (e.g. nothing to walk) — single hop
      }
      const v = wf.view();
      // Same chase-cam framing as the full route preview — every 3D "tour" camera
      // (step-through here, continuous fly-through in preview3D) now sits at the
      // same distance/angle instead of each using its own values.
      if (wf.is3D()) v.goTo(tourCameraFor(a, wf.modelZtoAbs(at.z), hdFinal), { duration: 800 }).catch(() => { });
      else v.goTo({ center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], zoom: TOUR_ZOOM, rotation: 0 }, { duration: 800 }).catch(() => { });
      placeMe();
    }
    if (s.type === "arrive" && !isMpMode()) announceArrivalOnce();
  }
  function exitNav() {
    ++walkLoadGeneration;
    $("walkthroughWait").hidden = true;
    try{$("mpFrame")?.contentWindow?.navmeWalkthroughBreadcrumbs?.(null);}catch{}
    setRouteBackground(false);
    window.MpPreview?.returnToNavme?.();
    if (isMpMode() && window.MpPreview && window.MpPreview.cancelWalkTo) window.MpPreview.cancelWalkTo();
    S.mode = "dir"; S.sim = null; document.body.classList.remove("nav");
    $("navBanner").hidden = true; $("navBar").hidden = true; placeMe(); applyPadding();
    if (S.route) renderDirections(S.route);
  }
  async function preview3D() {
    if (!S.route || S.previewing) return;
    S.previewing = true; toast(t("viewer.previewingRoute"), t("viewer.stop"), () => { S.previewing = false; });
    await toggle3D(true);
    // Keep the "All" floor button active for the whole preview — switching to each
    // point's own floor (as this used to) hid every other floor in turn, which read
    // as floors popping in and out while the camera flew through them.
    if (wf.currentFloor() !== "all") wf.setFloor("all");
    const v = wf.getView3d(); const pts = S.route.navPath || S.route.smoothed;
    // Carried across steps so the camera always keeps facing the way the route is
    // travelling — the route segment ahead stays pointing straight up the screen
    // instead of the heading resetting (and the view visibly swinging) on the last
    // point of a leg, where there is no further point to aim at.
    let lastHeading;
    for (let i = 0; i < pts.length && S.previewing; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)];
      const a = wf.modelToLL(p.x, p.y), b = wf.modelToLL(q.x, q.y);
      const hd = i < pts.length - 1 && (a[0] !== b[0] || a[1] !== b[1]) ? turf.bearing(turf.point(a), turf.point(b)) : lastHeading;
      if (hd != null) lastHeading = hd;
      try { await v.goTo(tourCameraFor(a, wf.modelZtoAbs(p.z) + 1, hd), { duration: 1300, easing: "linear" }); } catch (e) { break; }
    }
    S.previewing = false; hideToast();
  }


  // ---------------- Locate me (GPS → snap / Image) ----------------
  const GPS_ACC_OK = 45, GPS_INDOOR_ACC = 22, ENTRANCE_SNAP_M = 40;
  function modelBBox() { return (window.WF && WF.cfg && WF.cfg.model_bbox) || [-40, -30, 20, 25]; }
  function insideModel(x, y) { const b = modelBBox(); return x > b[0] && x < b[2] && y > b[1] && y < b[3]; }
  function nearestEntranceXY(x, y) {
    let best = null, bd = 1e9;
    POIS.filter(p => p.category === "entrance").forEach(p => {
      const d = Math.hypot((p.model && p.model.x) - x, (p.model && p.model.y) - y);
      if (d < bd) { bd = d; best = p; }
    });
    return best ? { poi: best, dist: bd } : null;
  }
  function vpsLocalizeUrl() {
    const C = window.WF_CONFIG || {};
    if (C.vpsUrl) {
      const u = C.vpsUrl.replace(/\/$/, "");
      return /\/localize$/.test(u) ? u : u + "/localize";
    }
    // Prefer platform public proxy (works over the :8780 tunnel). Stale published
    // config may still say vps_enabled=false — ignore that when apiBase is set.
    const api = (C.apiBase || "/api/v1/public/").replace(/\/?$/, "/");
    if (api.indexOf("/api/") >= 0) return api + "vps/localize";
    if (window.WF && WF.cfg && WF.cfg.vps_enabled) return "/api/v1/public/vps/localize";
    return "/localize";
  }
  function localizePageUrl() {
    // Church prototype tunnel: /localize.html; platform may not ship it — fall back to absolute app path when known
    const candidates = ["localize.html", "/localize.html", "../localize.html"];
    return candidates[0];
  }
  function floorFromVps(r) {
    const floors = (window.WF && WF.cfg && WF.cfg.floors) || [];
    const ids = floors.map(f => f.id);
    if (r.floor_id && (!ids.length || ids.includes(r.floor_id))) return r.floor_id;
    const s = String(r.floor || "");
    if (/2/.test(s) && (ids.includes("F2") || !ids.length)) return "F2";
    if (/1/.test(s) && (ids.includes("F1") || !ids.length)) return "F1";
    const cur = wf.currentFloor();
    return cur && cur !== "none" ? cur : ((window.WF && WF.cfg && WF.cfg.default_floor) || "F1");
  }
  function setLocateBusy(on) {
    const b = $("btnLocateMe"); if (b) b.classList.toggle("busy", !!on);
  }
  function applyLocated(lon, lat, meta) {
    if (meta && meta.floor) wf.setFloor(meta.floor);
    wf.localizeAt(lon, lat);
    // wf.localizeAt only updates 2D/web-mercator state (wf.lastLoc, the dot on the
    // map) — it has no isMpMode() awareness, so without this the Matterport camera
    // never moves on a GPS fix. applyVpsResult and pickOnMapMp() do their own version
    // of this with the raw model x/y they already have; this covers every other
    // caller (GPS, entrance) — skip it for those two so the camera doesn't fly twice.
    if (isMpMode() && window.MpPreview && (!meta || (meta.source !== "vps" && meta.source !== "map"))) {
      try {
        const [mx, my] = wf.llToModel(lon, lat);
        window.MpPreview.focusAt({ x: mx, y: my, z: 0 }, null);
      } catch (e) { }
    }
    if (wf.lastLoc) {
      if (meta && meta.accuracy != null) wf.lastLoc.accuracy = meta.accuracy;
      if (meta && meta.source) wf.lastLoc.source = meta.source;
      if (meta && meta.heading != null) wf.lastLoc.heading = meta.heading;
      if (meta && meta.confidence != null) wf.lastLoc.confidence = meta.confidence;
    }
    S.locMeta = {
      source: (meta && meta.source) || "gps",
      label: (meta && meta.label) || t("viewer.currentLocation"),
      accuracy: meta && meta.accuracy != null ? meta.accuracy : null,
      confidence: meta && meta.confidence != null ? meta.confidence : null
    };
    S.from = "me";
    $("btnMe").classList.remove("on");
    hideToast();
    placeMe();
    if (S.mode !== "dir") openDirections(); else { syncDirFields(); computeRoute(); }
    toast(t("viewer.locationSetSimple"));
  }
  function snapGpsToGraph(lon, lat, accuracy) {
    const [x, y] = wf.llToModel(lon, lat);
    const indoors = insideModel(x, y);
    const poor = accuracy == null || accuracy > GPS_ACC_OK || (indoors && accuracy > GPS_INDOOR_ACC);
    if (poor) return { kind: "indoor_poor", x, y, indoors };
    const ent = nearestEntranceXY(x, y);
    // Outdoors / near building: prefer entrance if close
    if ((!indoors || (ent && ent.dist < ENTRANCE_SNAP_M)) && ent && ent.dist < ENTRANCE_SNAP_M) {
      return { kind: "entrance", x, y, indoors, poi: ent.poi, dist: ent.dist };
    }
    const floor = (!indoors ? ((window.WF && WF.cfg && WF.cfg.default_floor) || "F1") : (wf.currentFloor() === "none" ? ((window.WF && WF.cfg && WF.cfg.default_floor) || "F1") : wf.currentFloor()));
    let snap = null;
    try { if (window.WFRouting && WFRouting.snap) snap = WFRouting.snap(x, y, floor); } catch (e) { }
    if (snap && snap.node) return { kind: "node", x, y, indoors, node: snap.node, dist: snap.dist, floor };
    return { kind: "raw", x, y, indoors, floor };
  }
  async function locateMe() {
    if (!navigator.geolocation) {
      showLocateFallback(t("viewer.geoUnsupported"));
      return;
    }
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const permission = await navigator.permissions.query({ name: "geolocation" });
        if (permission.state === "denied") { showLocateFallback(t("viewer.geoDeniedRetry")); return; }
      }
    } catch (_) { /* Permission queries are unsupported on some browsers. */ }
    setLocateBusy(true);
    toast(t("viewer.locating"));
    navigator.geolocation.getCurrentPosition(async (pos) => {
      setLocateBusy(false);
      const { latitude: lat, longitude: lon, accuracy } = pos.coords;
      // Do not log raw coordinates in production consoles beyond status toasts
      const snap = snapGpsToGraph(lon, lat, accuracy);
      if (snap.kind === "indoor_poor") {
        showLocateFallback(t("viewer.gpsPoorIndoor", { m: accuracy != null ? Math.round(accuracy) : "?" }), { accuracy });
        return;
      }
      if (snap.kind === "entrance") {
        const ll = snap.poi.lonlat;
        applyLocated(ll[0], ll[1], {
          source: "gps", accuracy, floor: snap.poi.floor,
          label: t("viewer.nearPlace", { name: snap.poi.name })
        });
        return;
      }
      if (snap.kind === "node") {
        const ll = wf.modelToLL(snap.node.x, snap.node.y);
        const label = snap.node.label ? t("viewer.nearPlace", { name: snap.node.label }) : t("viewer.currentLocation");
        applyLocated(ll[0], ll[1], { source: "gps", accuracy, floor: snap.node.floor || snap.floor, label });
        return;
      }
      applyLocated(lon, lat, { source: "gps", accuracy, floor: snap.floor, label: t("viewer.currentLocation") });
    }, (err) => {
      setLocateBusy(false);
      const code = err && err.code;
      const msg = code === 1 ? t("viewer.geoDeniedRetry") : code === 3 ? t("viewer.geoTimeout") : t("viewer.geoFailed");
      showLocateFallback(msg);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
  }
  function showLocateFallback(msg, extra) {
    const titleKey = [
      ["geoDeniedRetry", "geoDeniedTitle"], ["geoTimeout", "geoTimeoutTitle"],
      ["geoUnsupported", "geoUnsupportedTitle"], ["gpsPoorIndoor", "gpsPoorTitle"]
    ].find(([key]) => msg === t("viewer." + key));
    const heading = t("viewer." + (titleKey ? titleKey[1] : "geoFailedTitle"));
    setSheet(`<div class="warn"><span class="ms">my_location</span><div><strong>${esc(heading)}</strong><br>${esc(msg)}</div></div>
      <div class="actions">
        <button class="pill primary" id="dSetMe"><span class="ms">touch_app</span>${esc(t(isCampus() ? "viewer.viewIn3d" : "viewer.pickOnMap"))}</button>
        <button class="pill" id="dSearchFrom"><span class="ms">search</span>${esc(t("viewer.searchStart"))}</button>
      </div>`, "half");
    if ($("dSetMe")) $("dSetMe").onclick = () => isMpMode() ? pickOnMapMp() : startLocalize(true);
    if ($("dSearchFrom")) $("dSearchFrom").onclick = () => { $("fromQ").focus(); };
  }
  function bindLocateChooser() {
    const modal = $("locateChooser"); if (!modal || modal.dataset.bound) return;
    modal.dataset.bound = "1";
    const close = () => closeLocateChooser();
    if ($("lcClose")) $("lcClose").onclick = close;
    if ($("lcCancel")) $("lcCancel").onclick = close;
    modal.addEventListener("click", (ev) => { if (ev.target === modal) close(); });
    if ($("lcGps")) $("lcGps").onclick = () => { closeLocateChooser(); locateMe(); };
    if ($("lcCam")) $("lcCam").onclick = () => { closeLocateChooser(); openLocateModal(); };
    if ($("lcPickMap")) $("lcPickMap").onclick = () => { closeLocateChooser(); isMpMode() ? pickOnMapMp() : startLocalize(true); };
  }
  function openLocateChooser() {
    // Keep one entry point for callers, but map-pick is the only enabled location
    // method at present, so avoid an unnecessary one-option chooser.
    isMpMode() ? pickOnMapMp() : startLocalize(true);
  }
  function closeLocateChooser() { const m = $("locateChooser"); if (m) m.hidden = true; }

  let cameraStartRequest = null;
  let cameraLocateBusy = false;
  function bindLocateModal() {
    if ($("fromCamera")) $("fromCamera").onclick = event => {
      event.preventDefault(); event.stopPropagation();
      if (cameraLocateBusy) return;
      closeAc();
      cameraStartRequest = { destination: S.to };
      openLocateModal();
    };
    const f = $("locFile"); if (!f || f.dataset.bound) return;
    f.dataset.bound = "1";
    f.onchange = () => { const file = f.files && f.files[0]; if (file) runVpsLocalize(file); };
    f.addEventListener("cancel", () => { cameraStartRequest = null; });
  }
  // "Use image" used to open a chooser modal (take photo / full localize page / pick on
  // map) — now it's a single action: go straight to the camera. The full localize page
  // moved to admin (building-detail debug tools); "pick on map" moved to the Locate-me
  // chooser as its own option (see dollhouse pick-and-walk below).
  function openLocateModal() {
    closeLocateChooser();
    const f = $("locFile"); if (!f) { location.href = localizePageUrl(); return; }
    toast(t("viewer.camPermissionHint"));
    f.value = "";
    f.click();
  }
  async function shrinkImage(file, maxSide) {
    maxSide = maxSide || 1600;
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.9));
    return blob;
  }
  async function runVpsLocalize(file) {
    if (cameraLocateBusy) return;
    const startRequest = cameraStartRequest; cameraStartRequest = null;
    cameraLocateBusy = true;
    if ($("fromCamera")) { $("fromCamera").disabled = true; $("fromCamera").setAttribute("aria-busy", "true"); }
    toast(t("viewer.vpsWorking"));
    try {
      const blob = await shrinkImage(file);
      const fd = new FormData();
      fd.append("image", blob, "photo.jpg");
      const modelId = (window.WF && WF.cfg && (WF.cfg.matterport_model_id || WF.cfg.model_id)) || "";
      const bslug = (window.WF && WF.building && WF.building.slug) || new URLSearchParams(location.search).get("b") || "uncc-main-campus";
      if (modelId) fd.append("model_id", modelId);
      if (bslug) fd.append("building", bslug);
      const url = startRequest ? (window.WF_CONFIG?.photoLocateUrl || window.WF_PHOTO_LOCATE_URL || "/api/photo-localize") : vpsLocalizeUrl();
      let body = fd, headers = {};
      if (startRequest) {
        const image = await new Promise((resolve, reject) => {
          const reader = new FileReader(); reader.onerror = reject;
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.readAsDataURL(blob);
        });
        body = JSON.stringify({building: bslug, image});
        headers = {"Content-Type":"application/json"};
      }
      const resp = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(30000) });
      if (resp.status === 429) { toast("Camera positioning is busy. Please wait a moment and try again."); return; }
      if (!resp.ok) {
        wfDbg("warn", "viewer.photo", "Photo positioning request failed", { status: resp.status });
        let detail = "";
        try { detail = (await resp.json()).detail || ""; } catch (e) { try { detail = await resp.text(); } catch (e2) {} }
        if ([404, 501, 503].includes(resp.status)) { toast("Camera positioning is not available for this campus yet. Choose a starting point manually."); return; }
        if (resp.status === 404) throw new Error("Locate endpoint missing (" + url + "). Hard-refresh and retry.");
        throw new Error("HTTP " + resp.status + (detail ? (": " + detail) : ""));
      }
      const r = await resp.json();
      if (startRequest && r.building && r.building !== bslug) { toast("This photo result belongs to a different campus. Please try again."); return; }
      if (!r.success) {
        toast(/reference index/i.test(String(r.message || "")) ? "Campus camera matching needs its campus reference index. Choose a starting point manually for now." : t("viewer.vpsFailed"));
        return;
      }
      if (r.confidence != null && r.confidence < 0.3) {
        toast(t("viewer.vpsLowConf"));
        return; // An uncertain fix must not replace the user's location.
      }
      if (startRequest) {
        if (S.mode !== "dir" || S.to !== startRequest.destination) return;
        await applyCameraStart(r, startRequest);
      } else applyVpsResult(r);
    } catch (e) {
      wfDbg("warn", "viewer.photo", "Photo positioning request failed");
      toast(t("viewer.vpsError"));
    } finally {
      cameraLocateBusy = false;
      if ($("fromCamera")) { $("fromCamera").disabled = false; $("fromCamera").removeAttribute("aria-busy"); }
    }
  }
  async function applyCameraStart(r, request) {
    const nodes = await window.MpPreview?.thumbnailSweepNodes?.() || [];
    if (request && (S.mode !== "dir" || S.to !== request.destination)) return;
    const scanId = r.scan_id ?? r.sweep_id;
    let scan = scanId != null ? nodes.find(n => String(n.id) === String(scanId)) : null;
    if (!scan && [r.x, r.y, r.z].every(v => typeof v === "number" && Number.isFinite(v))) {
      let best = 8;
      for (const n of nodes) {
        if (Math.abs(n.z - r.z) > 1.5 || (r.floor_id && n.floor !== r.floor_id)) continue;
        const distance = Math.hypot(n.x-r.x,n.y-r.y,n.z-r.z);
        if (distance < best) { best = distance; scan = n; }
      }
    }
    if (!scan || ![scan.x,scan.y,scan.z].every(Number.isFinite)) {
      toast("Could not match this photo to a scan point on the correct floor. Try a clearer photo of a sign or doorway."); return;
    }
    const point = { id: `camera:${scan.id}`, name: `Your location · Scan ${r.display_id ?? scan.id}`,
      x:scan.x, y:scan.y, z:scan.z, floor:scan.floor, scanId:String(scan.id),
      sdk:{x:scan.x,y:scan.z,z:-scan.y}, is_scan_point:true, camera_located:true };
    S.from = point; S.locMeta = null; S.route = null;
    syncDirFields();
    await window.MpPreview.focusAt(point, null, undefined, {instant:true, preferredPosition:point.sdk});
    if (S.from !== point) return;
    computeRoute();
    toast(`Estimated location found · Scan ${r.display_id ?? scan.id}`);
  }
  function applyVpsResult(r) {
    if (!r || !r.success) return;
    const floor = floorFromVps(r);
    let lon = r.lon, lat = r.lat;
    if ((lon == null || lat == null) && r.x != null && r.y != null) {
      const ll = wf.modelToLL(r.x, r.y); lon = ll[0]; lat = ll[1];
    }
    if (lon == null || lat == null) { toast(t("viewer.vpsFailed")); return; }
    // Snap Image pose onto nav graph for routing stability
    let label = t("viewer.currentLocation");
    try {
      const snap = window.WFRouting && WFRouting.snap && WFRouting.snap(r.x, r.y, floor);
      if (snap && snap.node && snap.dist < 8) {
        const ll = wf.modelToLL(snap.node.x, snap.node.y);
        lon = ll[0]; lat = ll[1];
        if (snap.node.label) label = t("viewer.nearPlace", { name: snap.node.label });
      }
    } catch (e) { }
    applyLocated(lon, lat, {
      source: "vps", floor, heading: r.heading, confidence: r.confidence,
      label, accuracy: null
    });
    // applyLocated only updates 2D/web-mercator state (wf.lastLoc, the dot on the map) —
    // it has no isMpMode() awareness, so without this the Matterport camera in the MP
    // viewer would never actually move to the matched location.
    if (isMpMode() && window.MpPreview && r.x != null && r.y != null) {
      window.MpPreview.focusAt({ x: r.x, y: r.y, z: r.z || 0 }, null);
    }
  }
  // Campus visitors confirm the current panorama. Other venues use a dollhouse pick.
  async function pickOnMapMp() {
    if (!window.MpPreview || !window.MpPreview.pickOnMap) { toast(t("viewer.vpsNotConfigured") || "Not available"); return; }
    if (!isCampus()) toast(t("viewer.pickOnMapHint"));
    const pt = await window.MpPreview.pickOnMap();
    if (!pt) return; // user cancelled
    const ll = wf.modelToLL(pt.x, pt.y);
    let floor = null;
    try {
      const floors = ((window.WF && WF.cfg && WF.cfg.floors) || []).slice().sort((a, b) => a.ordinal - b.ordinal);
      if (pt.floorIndex != null && floors[pt.floorIndex]) floor = floors[pt.floorIndex].id;
    } catch (e) { }
    let lon = ll[0], lat = ll[1], label = t("viewer.currentLocation");
    try {
      const snap = window.WFRouting && WFRouting.snap && WFRouting.snap(pt.x, pt.y, floor);
      if (snap && snap.node && snap.dist < 8) {
        const sl = wf.modelToLL(snap.node.x, snap.node.y);
        lon = sl[0]; lat = sl[1];
        if (snap.node.label) label = t("viewer.nearPlace", { name: snap.node.label });
      }
    } catch (e) { }
    applyLocated(lon, lat, { source: "map", floor, label, accuracy: null });
  }

  // ---------------- you are here ----------------
  function startLocalize(thenRoute) {
    if (wf.is3D()) toggle3D(false);
    wf.startLocalize(true); $("btnMe").classList.add("on");
    S.locThenRoute = !!thenRoute;
    toast(t("viewer.tapWhereYouAreSimple"), t("common.cancel"), () => { wf.startLocalize(false); $("btnMe").classList.remove("on"); });
  }
  function onLocalized(loc, silent) {
    $("btnMe").classList.remove("on"); hideToast();
    placeMe();
    if (!S.locMeta || S.locMeta.source === "map") {
      S.locMeta = { source: (S.locMeta && S.locMeta.source) || "map", label: t("viewer.currentLocation"), accuracy: null };
    }
    if (S.mode === "dir" || S.locThenRoute) { S.from = "me"; syncDirFields(); }
    if (!silent) toast(t("viewer.locationSetSimple"));
    if (S.locThenRoute || (S.mode === "dir" && S.from === "me")) { S.locThenRoute = false; if (S.mode !== "dir") { S.from = "me"; openDirections(); } else computeRoute(); }
  }
  function placeMe() {
    const el = $("me");
    const sim = S.sim, loc = wf && wf.lastLoc;
    const src = sim ? { lon: sim.lonlat[0], lat: sim.lonlat[1], floor: sim.floor, heading: sim.heading } : loc ? { lon: loc.lon, lat: loc.lat, floor: loc.floor, heading: headingFromRoute() } : null;
    if (!src || !wf || wf.is3D()) { el.hidden = true; if (wf && wf.dotLayer) wf.dotLayer.visible = true; return; }
    const pt = wf.view2d.toScreen(new wf.esri.Point({ longitude: src.lon, latitude: src.lat }));
    if (!pt) { el.hidden = true; return; }
    wf.dotLayer.visible = false;
    el.hidden = false; el.style.left = pt.x + "px"; el.style.top = pt.y + "px";
    el.style.opacity = (src.floor === wf.currentFloor()) ? 1 : 0.45;
    el.classList.toggle("hd", src.heading != null);
    if (src.heading != null) el.style.setProperty("--hd", (src.heading - 30 + 30 - (wf.view2d.rotation || 0)) + "deg");
  }
  function headingFromRoute() {
    const r = S.route; if (!r || S.from !== "me" || r.smoothed.length < 2) return null;
    const a = wf.modelToLL(r.smoothed[0].x, r.smoothed[0].y), b = wf.modelToLL(r.smoothed[1].x, r.smoothed[1].y);
    return turf.bearing(turf.point(a), turf.point(b));
  }

  // ---------------- right controls, floors, layers ----------------
  function bindControls() {
    $("btnZoomIn").onclick = () => {
      if (isMpMode() && window.MpPreview) {
        window.MpPreview.zoomBy(1).then(ok => { if (!ok) toast(t("viewer.mpZoomDollhouseHint") || "Pinch or scroll on the view to zoom in the dollhouse"); });
        return;
      }
      const v = wf.view(); v.goTo({ zoom: v.zoom + 1 }, { duration: 250 }).catch(() => { });
    };
    $("btnZoomOut").onclick = () => {
      if (isMpMode() && window.MpPreview) {
        window.MpPreview.zoomBy(-1).then(ok => { if (!ok) toast(t("viewer.mpZoomDollhouseHint") || "Pinch or scroll on the view to zoom in the dollhouse"); });
        return;
      }
      const v = wf.view(); v.goTo({ zoom: v.zoom - 1 }, { duration: 250 }).catch(() => { });
    };
    $("btn3D").onclick = () => toggle3D(!wf.is3D());

    if ($("btnLabels")) {
      const syncLab = () => {
        const on = !!wf.showLabels;
        $("btnLabels").classList.toggle("on", on);
        $("btnLabels").setAttribute("aria-pressed", on ? "true" : "false");
        $("btnLabels").title = on ? (t("viewer.labelsOn") || "Labels on") : (t("viewer.labelsOff") || "Labels off");
      };
      $("btnLabels").onclick = () => {
        const on = !wf.showLabels;
        if (wf.setShowLabels) wf.setShowLabels(on); else { wf.showLabels = on; if (wf.redrawPOIs) wf.redrawPOIs(); }
        syncLab();
        toast(on ? (t("viewer.labelsOn") || "Labels on") : (t("viewer.labelsOff") || "Labels off"));
      };
      syncLab();
    }
    $("btnMe").onclick = () => {
      // Enter the walkthrough from the initial overview. From inside, show the
      // overview and let the next press return to the same position and direction.
      if (isMpMode() && window.MpPreview) {
        const btn = $("btnMe");
        if (btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        const panoTarget=onCampusMap() && panoramaTarget();
        if(panoTarget){
          if(directionPicker)cancelSearch(acTarget);
          const p=panoTarget;
          const face=p.rotation||(p.expected_x!=null?{x:p.expected_x,y:p.expected_y,z:p.expected_z}:p);
          focusSelectedPlace(p,face,true).finally(()=>{
            btn.disabled=false;
            btn.removeAttribute("aria-busy");
          });
          return;
        }
        // Keep an already-entered From/To route visible while the Matterport
        // camera switches between Inside and Dollhouse. The directions sheet
        // should not be discarded just because the user wants the overview.
        if (S.mode === "dir" || S.route) document.body.classList.add("dir");
        window.MpPreview.toggleHomeView().then(res => {
          if (!res || res.stale) return;
          if (window.MpPreview.setRouteMarkers && S.route) {
            const points = (S.route.smoothed && S.route.smoothed.length ? S.route.smoothed : S.route.nodes) || [];
            const first = points[0], last = points[points.length - 1];
            if (first && last) window.MpPreview.setRouteMarkers([
              { kind: "from", position: first, label: S.from === "me" ? "Your location" : nameOf(S.from) },
              { kind: "to", position: last, label: nameOf(S.to) || "Destination" },
            ]);
          }
          if (!document.body.classList.contains?.("navme-tour-bg")) {
            btn.classList.toggle("on", !!res.active);
            btn.querySelector(".ms").textContent = res.active ? "3D" : "2D";
          }
          const viewToggle = $("btnDollhouse");
          if (viewToggle && !document.body.classList.contains("navme-tour-bg")) viewToggle.querySelector(".ms").textContent = res.active ? "3D" : "2D";
          if (res.ok === false) toast(t("viewer.mpViewFailed"));
        }).catch(() => toast(t("viewer.mpViewFailed"))).finally(() => {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        });
        return;
      }
      if (wf.lastLoc && !wf.isLocalizing()) {
        if (wf.lastLoc.floor !== wf.currentFloor()) wf.setFloor(wf.lastLoc.floor);
        wf.view().goTo({ center: [wf.lastLoc.lon, wf.lastLoc.lat], zoom: Math.max(wf.view().zoom, 20.5) }, { duration: 600 }).catch(() => { });
        toast(t("viewer.showingLocation"), t("viewer.setNew"), () => startLocalize());
      } else startLocalize();
    };
    $("floorList").onclick = e => {
      const b = e.target.closest("button[data-floor]");
      if (!b || !$("floorList").contains(b)) return;
      wf.setFloor(b.dataset.floor);
      // f=0 (see mp_preview.js showcaseUrl) hides Showcase's own floor explorer — these
      // buttons are the only way to change floor in mp mode, so drive it directly.
      if (isMpMode() && window.MpPreview && window.MpPreview.setFloor) window.MpPreview.setFloor(b.dataset.floor);
      setFloorStack(false);   // picking a floor collapses the stack back
    };
    $("floorToggle").onclick = () => setFloorStack($("floorPicker").classList.contains("expanded") ? false : true);
    document.addEventListener("pointerdown", (e) => {
      const fp = $("floorPicker");
      if (fp.classList.contains("expanded") && !fp.contains(e.target)) setFloorStack(false);
    });
    $("btnLayers").onclick = () => { const p = $("layersPop"); p.hidden = !p.hidden; if (!p.hidden) { syncLayers(); p.querySelector(".sty").focus(); } };
    $("btnLayersClose").onclick = closePop;
    document.querySelectorAll(".sty").forEach(b => b.onclick = () => setStyle(b.dataset.style));
    $("togPhoto").onchange = () => { $("photoPlan").checked = $("togPhoto").checked; $("photoPlan").dispatchEvent(new Event("change")); };
    $("togGraph").onchange = () => wf.showGraph($("togGraph").checked);
    $("togHideShell").onchange = () => wf.setHideShell($("togHideShell").checked);
    $("togHideOsmBlocks").onchange = () => wf.setHideOsmBlocks($("togHideOsmBlocks").checked);
    $("togHideMesh").onchange = () => wf.setHideMesh($("togHideMesh").checked);
    $("togRealMesh").onchange = () => wf.setRealMesh($("togRealMesh").checked);
    $("togSolidBuildings").onchange = () => wf.setSolidBuildings($("togSolidBuildings").checked);
    $("meshEdgeSwatches").querySelectorAll(".swatch").forEach(sw => sw.onclick = () => {
      // "Live" has no colour yet until the scan has loaded and been averaged.
      if (sw.id === "meshEdgeLive" && !wf.meshLiveColor) return;
      $("meshEdgeSwatches").querySelectorAll(".swatch").forEach(o => { o.classList.remove("on"); o.setAttribute("aria-pressed", "false"); });
      sw.classList.add("on"); sw.setAttribute("aria-pressed", "true");
      wf.setMeshEdgeColor(sw.dataset.rgb.split(",").map(Number));
    });
    // Fill in "Live" as soon as the scan's own average colour is known (may be
    // before or after this panel is opened — loadMesh() can finish either way).
    wf.onMeshLiveColor = (rgb) => {
      const sw = $("meshEdgeLive"); if (!sw) return;
      sw.dataset.rgb = rgb.join(",");
      sw.style.background = `rgb(${rgb.join(",")})`;
      sw.disabled = false; sw.title = t("viewer.meshBorderLive");
    };
    if (wf.meshLiveColor) wf.onMeshLiveColor(wf.meshLiveColor);
    $("meshEdgeCustom").oninput = () => {
      $("meshEdgeSwatches").querySelectorAll(".swatch").forEach(o => { o.classList.remove("on"); o.setAttribute("aria-pressed", "false"); });
      const hex = $("meshEdgeCustom").value;
      const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      wf.setMeshEdgeColor(rgb);
    };
    // Coalesced to one update per animation frame — dragging fired setMeshEdgeIntensity
    // (which replaces the whole mesh symbol) on every native input event, often several
    // per frame, which is what was actually causing the lag while dragging.
    let meshIntensityRaf = 0;
    $("meshEdgeIntensity").oninput = () => {
      const v = +$("meshEdgeIntensity").value;
      $("meshEdgeIntensityVal").textContent = v + "%";
      if (meshIntensityRaf) return;
      meshIntensityRaf = requestAnimationFrame(() => {
        meshIntensityRaf = 0;
        wf.setMeshEdgeIntensity(+$("meshEdgeIntensity").value / 100);
      });
    };
    document.addEventListener("pointerdown", (e) => { const p = $("layersPop"); if (!p.hidden && !p.contains(e.target) && !$("btnLayers").contains(e.target)) closePop(); });
  }
  function closePop() { $("layersPop").hidden = true; }
  function syncLayers() { document.querySelectorAll(".sty").forEach(b => { const on = b.dataset.style === wf.style; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); $("togPhoto").checked = $("photoPlan").checked; $("togGraph").checked = $("showGraph").checked; }
  async function setStyle(s) {
    await wf.setStyle(s);
    // Marker surfaces follow the actual map style, including full-screen map mode.
    document.body.classList.toggle("map-dark", s === "dark");
    // mp=1 forces dark permanently (see mp_background.js) — never let the map-style
    // switcher (irrelevant once the map itself is hidden) strip it back off.
    if (!isMpMode()) document.body.classList.toggle("dark", s === "dark");
    syncLayers(); placeMe();
  }
  async function toggle3D(on) {
    if (on === wf.is3D()) return;
    $("btnDim").click();
    const t0 = Date.now();
    while (wf.is3D() !== on && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    if (on) { const v = wf.getView3d(); if (v) { v.ui.components = ["attribution"]; try { await v.when(); } catch (e) { } } }
    $("btn3D").textContent = on ? "2D" : "3D"; $("btn3D").setAttribute("aria-label", on ? t("viewer.switch2d") : t("viewer.switch3d"));
    applyPadding(); placeMe(); updateFloorPicker();
  }
  function updateFloorPicker() {
    const fp = $("floorPicker"); if (!wf) return;
    // Floor selection stays internal; never show a floor button in the viewer.
    const show = false;
    fp.hidden = !show;
    if (!show) setFloorStack(false);
    $("floorList").querySelectorAll("button").forEach(b => { const on = b.dataset.floor === wf.currentFloor(); b.setAttribute("aria-checked", on); });
    const cur = $("floorList").querySelector(`button[data-floor="${wf.currentFloor()}"]`);
    $("floorToggleLabel").textContent = cur ? cur.textContent : "";
    placeMe();
  }
  // Floor stack: collapsed by default, showing only the current-floor FAB — tapping it
  // expands the full floor list; picking a floor (or tapping outside) collapses it again.
  function setFloorStack(expanded) {
    $("floorPicker").classList.toggle("expanded", !!expanded);
    $("floorToggle").setAttribute("aria-expanded", String(!!expanded));
  }

  // ---------------- sheet (mobile bottom sheet / desktop panel) ----------------
  const SHEET = { collapsed: 32, peek: 168, half: 0.5, full: 0.88, placeMp: 0.4 };
  function sheetPx(state) {
    if (state === "peek" && $("sheet").classList.contains("route-summary")) {
      const overview = $("sheetBody").querySelector(".route-summary-overview");
      const controlsHeight = (overview?.offsetHeight || 0) + $("sheetHandle").offsetHeight;
      const available = drawerMaxHeight($("sheet"));
      const firstStep = $("sheetBody").querySelector(".steps li");
      if (!firstStep || innerHeight < 700) return Math.min(available, controlsHeight + 16);
      // Include the steps heading and first row when space permits.
      const sheet = $("sheet");
      const startBottom = firstStep.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top
        + firstStep.parentElement.scrollTop;
      return Math.min(available, Math.ceil(startBottom + parseFloat(getComputedStyle($("sheetBody")).paddingBottom)) + 2);
    }
    if (state === "half" && $("sheet").classList.contains("route-summary") && !document.body.classList.contains("large")) {
      // The next drag stop must stay above the content-sized initial position.
      return Math.round((sheetPx("peek") + sheetPx("full")) / 2);
    }
    const v = SHEET[state]; return Math.min(drawerMaxHeight($("sheet")),v > 1 ? v : Math.round(window.innerHeight * v));
  }
  function setSheet(html, state) {
    $("sheet").classList.remove("category-list","visitor-info");
    $("sheetBody").innerHTML = html; $("sheetBody").scrollTop = 0;
    const body = $("sheetBody"), actions = body.querySelector(':scope > .actions-row1');
    const routeSummary = !!body.querySelector('.route-summary-overview');
    body.removeAttribute("tabindex");
    if (routeSummary) {
      const details = body.querySelector('.route-summary-details');
      const steps = details.querySelector(".steps");
      steps.tabIndex = 0;
      steps.setAttribute("aria-labelledby", "routeStepsHeading");
    }
    body.classList.toggle('has-pinned-actions',!!actions);
    if (actions) {
      const pinned=document.createElement('div'), content=document.createElement('div');
      pinned.className='sheet-pinned'; content.className='sheet-scroll'; content.tabIndex=0;
      content.setAttribute('aria-label','Place details');
      while(body.firstChild){const child=body.firstChild;pinned.append(child);if(child===actions)break;}
      while(body.firstChild)content.append(body.firstChild);
      body.append(pinned,content);
    }

    $("sheet").classList.toggle("campus-place-details", isCampus() && Boolean(body.querySelector("#pDir")));
    if (isCampus()&&isDesk()) foldRoute(routeSummary);
    else if (!routeSummary || state === "peek") foldRoute(routeSummary && !isDesk());
    $("sheet").classList.toggle("route-summary", routeSummary);
    $("sheet").classList.toggle("venue-info", !!$("sheetBody").querySelector(".venue-panel"));
    $("sheet").hidden = false;
    setSheetState(state || $("sheet").dataset.state || "peek");
  }
  function setSheetState(state) {
    const sh = $("sheet");
    if(state==="collapsed" && sh.dataset.state!=="collapsed")sh.dataset.restoreState=sh.dataset.state||"half";
    if (sh.classList.contains("route-summary") && state !== sh.dataset.state && !isDesk()) {
      foldRoute(state !== "collapsed");
    }
    sh.dataset.state = state;
    $("sheetBody").inert=state==="collapsed";
    $("sheetHandle").setAttribute("aria-expanded",String(state!=="collapsed"));
    const height = isDesk() ? 0 : sheetPx(state);
    if (!isDesk()) { sh.style.height = height + "px"; document.documentElement.style.setProperty("--sheetH", height + "px"); }
    else { sh.style.height = ""; document.documentElement.style.removeProperty("--sheetH"); }
    document.body.classList.toggle("detail-sheet-raised",!isDesk() && !sh.hidden && height>innerHeight*.42);
    applyPadding();
  }
  function bindSheet() {
    const h = $("sheetHandle"), sh = $("sheet"); let y0 = null, h0 = 0;
    const order = ["collapsed", "peek", "half", "full"];
    const expandOrCycle=()=>sh.dataset.state==="collapsed"
      ?setSheetState(sh.dataset.restoreState||"half")
      :setSheetState(order[(order.indexOf(sh.dataset.state)+1)%order.length]);
    h.addEventListener("pointerdown", (e) => { if (isDesk()) return; y0 = e.clientY; h0 = sh.getBoundingClientRect().height; sh.classList.add("dragging"); h.setPointerCapture(e.pointerId); });
    h.addEventListener("pointermove", (e) => { if (y0 === null) return; const nh = Math.max(32, Math.min(drawerMaxHeight(sh), h0 + (y0 - e.clientY))); sh.style.height = nh + "px"; document.documentElement.style.setProperty("--sheetH", nh + "px"); document.body.classList.toggle("detail-sheet-raised",nh>innerHeight*.42); });
    h.addEventListener("pointerup", (e) => {
      if (y0 === null) return; sh.classList.remove("dragging");
      const dy = y0 - e.clientY; y0 = null;
      const cur = order.indexOf(sh.dataset.state);
      if (Math.abs(dy) < 8) expandOrCycle();
      else { const nh = sh.getBoundingClientRect().height; let best = "peek", bd = 1e9; order.forEach(s => { const d = Math.abs(sheetPx(s) - nh); if (d < bd) { bd = d; best = s; } }); setSheetState(best); }
    });
    h.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); expandOrCycle(); } });
    h.addEventListener("click",()=>{if(isDesk())expandOrCycle();});
    h.addEventListener("pointercancel",()=>{y0=null;sh.classList.remove("dragging");setSheetState(sh.dataset.state||"half");});
    $("sheetClose").onclick = () => {
      if (S.uxMode==="buildings") {
        closeAc();
        setUxMode("places");
        showHome();
        return;
      }
      if (["recent","help","about","language","saved","journey","meeting"].includes(S.mode) || sh.classList.contains("visitor-info")) {
        S.mode=S.filter?"list":"home";
        sh.classList.remove("visitor-info");
        closeSheet();
        return;
      }
      if (S.mode === "place" && overviewDetails) {
        overviewDetails = false;
        clearSelection();
        closeSheet();
        S.mode = S.filter ? "list" : "home";
        $("q").value = CHIPS().find(([key])=>key===S.filter)?.[1] || "";
        $("btnClearQ").hidden = !$("q").value;
        return;
      }
      if((S.mode==="dir" && S.route) || (S.mode==="place" && S.place)){
        setSheetState("collapsed");h.focus({preventScroll:true});return;
      }
      if (S.filter) {
        S.filter = null;
        S.categoryPoiIds = null;
        document.querySelectorAll("#chips .chip[data-cat]").forEach(b => { b.classList.remove("on"); b.setAttribute("aria-pressed", "false"); });
        if (wf) { wf.poiFilter = null; wf.redrawPOIs(); }
        window.dispatchEvent(new Event("wf-category-style"));
      }
      closeSheet();
    };
    window.addEventListener("resize", () => { if (!sh.hidden) setSheetState(sh.dataset.state || "peek"); });
    const viewport = window.visualViewport;
    if (viewport) {
      const handle=$("acHandle");
      const resizeLabel=handle.getAttribute('aria-label');
      const sizeSearch = () => {
        const keyboard=keyboardLayout(viewport,innerHeight);
        const typing=keyboard.open && isCampus() && (!isDesk() || matchMedia('(pointer:coarse) and (orientation:landscape)').matches)
          && document.activeElement?.matches('#top input,#overviewDirectory .directory-search input');
        document.body.classList.toggle('typing-search',!!typing);
        handle.setAttribute('aria-label',typing ? 'Hide keyboard' : resizeLabel);
        document.querySelector('#overviewDirectory .overview-handle')?.setAttribute('aria-label',typing ? 'Hide keyboard' : 'Resize Explore campus drawer');
        document.body.style.setProperty('--keyboard-top',viewport.offsetTop+'px');
        document.body.style.setProperty('--visitor-height',viewport.height+'px');
        document.body.style.setProperty('--keyboard-inset',keyboard.bottom+'px');
        document.body.classList.toggle('compact-results', viewport.height < 410 && viewport.height < innerHeight - 60 && viewport.scale === 1);
        if(!$("acList").hidden)positionSuggestions();
      };
      let pending=false;
      const scheduleSearch=()=>{
        if(pending)return;
        pending=true;
        requestAnimationFrame(()=>{pending=false;sizeSearch();});
      };
      viewport.addEventListener('resize', scheduleSearch);
      viewport.addEventListener('scroll', scheduleSearch);
      for(const type of ['focusin','focusout'])document.addEventListener(type,event=>{
        if(event.target.matches('#top input,#overviewDirectory .directory-search input'))scheduleSearch();
      });
      sizeSearch();
    }
    let limitFrame=0;
    const limitObserver=new ResizeObserver(()=>{
      if(limitFrame)return;
      limitFrame=requestAnimationFrame(()=>{limitFrame=0;
        positionSuggestions();
        document.body.style.setProperty('--visitor-top',Math.ceil($('top').getBoundingClientRect().bottom+12)+'px');
        if(!sh.hidden&&!sh.classList.contains('dragging'))setSheetState(sh.dataset.state||'peek');
        window.dispatchEvent(new Event('wf-drawer-limit'));
      });
    });
    for(const id of ['top','weatherBadge'])if($(id))limitObserver.observe($(id));
    new ResizeObserver(positionSuggestions).observe(isCampus() ? $("acSheet") : $("acList"));

  }
  function closeSheet() {
    document.body.classList.remove("detail-sheet-raised");
    const sh = $("sheet");
    sh.classList.remove("visitor-info");
    sh.hidden = true;
    sh.style.height = "";
    document.documentElement.style.setProperty("--sheetH", "0px");
    applyPadding();
  }
  function applyPadding() {
    if (!wf) return;
    const desk = isDesk(); const nav = S.mode === "nav";
    const pad = desk ? { left: nav ? 470 : (12 + 408 + 12), top: 0, right: 60, bottom: 0 }
      : { left: 0, right: 56, top: nav ? 120 : (S.mode === "dir" ? 150 : 110), bottom: nav ? 90 : ($("sheet").hidden ? 0 : sheetPx($("sheet").dataset.state || "peek")) };
    wf.view2d.padding = pad; const v3 = wf.getView3d(); if (v3) v3.padding = pad;
  }

  // ---------------- drawer / menu ----------------
  let drawerReturnFocus = null;
  const ACCOUNT_KEY = "navme_wayfinding_account";
  let accountCreateMode = false;
  let accountContinuation = null, accountAttempt = 0;
  function accountSession() {
    try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || "null"); } catch (_) { return null; }
  }
  function setAccountUi() {
    const session = accountSession();
    const label = $("viewerAccountLabel");
    const shareButton = document.querySelector(".viewer-account-share");
    if (label) label.textContent = session?.phone ? `Profile · ${session.fullName || session.phone}` : "Sign in to view your profile";
    if (shareButton) shareButton.hidden = !session?.phone;
    const signout = $("viewerAccountSignOut");
    if (signout) signout.hidden = !session?.phone;
  }
  function openAccountSheet(afterSignIn) {
    accountAttempt++; accountCreateMode = false;
    accountContinuation = typeof afterSignIn === "function" ? afterSignIn : null;
    $("accountPhone").readOnly = false;
    $("accountCountry").disabled = false;
    $("accountCountry").value = defaultPhoneCountry();
    const sheet = $("accountSheet"); if (!sheet) return;
    const session = accountSession();
    $("accountDialogIcon").textContent = session?.phone ? "account_circle" : "login";
    $("accountTitle").textContent = session?.phone ? "Your profile" : (accountCreateMode ? "Create a Wayfinding account" : "Sign in to Wayfinding");
    $("accountHint").textContent = session?.phone ? `Signed in as ${session.fullName || session.phone}. Your location is shared only when you choose Share my location.` : (accountCreateMode ? "Enter your name and phone number." : "Sign in with your phone number.");
    $("accountName").value = session?.fullName || "";
    $("accountPhone").value = session?.phone || "";
    syncPhoneCountry();
    $("accountError").hidden = true;
    $("accountProfile").hidden = !session?.phone;
    $("accountProfileEmail").textContent = session?.fullName ? `${session.fullName} · ${session.phone}` : (session?.phone || "");
    $("accountForm").hidden = !!session?.phone;
    $("accountNameWrap").hidden = !accountCreateMode || !!session?.phone;
    $("accountName").required = accountCreateMode && !session?.phone;
    $("accountSubmit").textContent = "Continue";
    $("accountCreate").textContent = "Use another phone number";
    $("accountCreate").hidden = true;
    sheet.hidden = false;
    $("accountPhone").focus();
  }
  function closeAccountSheet() { accountAttempt++; accountContinuation = null; if ($("accountSheet")) $("accountSheet").hidden = true; }
  const PHONE_CODES = {US:'1',IN:'91',CA:'1',GB:'44',AE:'971',SG:'65',AU:'61',NZ:'64',DE:'49',FR:'33',IT:'39',SA:'966',JP:'81',CN:'86',ZA:'27',BR:'55',MX:'52'};
  function defaultPhoneCountry() { return meetingBuilding()==='uncc-main-campus' ? 'US' : 'IN'; }
  function accountPhoneNumber() {
    const raw=String($("accountPhone").value||'').trim();
    if(raw.startsWith('+'))return normalizePhoneInput(raw).normalized;
    const country=$("accountCountry").value,code=PHONE_CODES[country];
    if(!code)return '';
    let digits=raw.replace(/\D/g,'');
    if(code==='1' && digits.length===11 && digits.startsWith('1'))digits=digits.slice(1);
    if(['GB','AE','AU','NZ','DE','FR','JP','ZA','IN'].includes(country))digits=digits.replace(/^0/,'');
    return digits ? '+'+code+digits : '';
  }
  function syncPhoneCountry() {
    const raw=$("accountPhone").value.trim();
    if(!raw.startsWith('+'))return;
    const digits=raw.replace(/\D/g,'');
    const selected=$("accountCountry").value;
    const country=PHONE_CODES[selected] && digits.startsWith(PHONE_CODES[selected]) ? selected
      : Object.keys(PHONE_CODES).sort((a,b)=>PHONE_CODES[b].length-PHONE_CODES[a].length).find(key=>digits.startsWith(PHONE_CODES[key]));
    if(country){$("accountCountry").value=country;$("accountPhone").value=digits.slice(PHONE_CODES[country].length);}
    else $("accountCountry").value='OTHER';
  }
  function normalizePhoneInput(value) {
    const raw = String(value || "").trim();
    const hasPlus = raw.startsWith("+");
    const digits = raw.replace(/\D/g, "");
    return { digits, normalized: (hasPlus ? "+" : "") + digits };
  }
  function formatPhoneInput(value) {
    // Keep edits and the cursor natural; normalization happens when submitting.
    return String(value||'').replace(/[^+0-9() .-]/g,'');
  }
  function validatePhoneInput(showState = true) {
    const input = $("accountPhone"), hint = $("accountPhoneHint");
    if (!input) return false;
    const digits=accountPhoneNumber().replace(/\D/g,'');
    const localDigits=input.value.replace(/\D/g,'');
    const country=$("accountCountry").value;
    const nationalLength=digits.length-(PHONE_CODES[country]?.length||0);
    const valid=digits.length>=8 && digits.length<=15 && localDigits.length>=6 && (!["US","CA","IN"].includes(country)||nationalLength===10);
    if (showState) {
      input.classList.toggle("phone-invalid", !!digits && !valid);
      input.classList.toggle("phone-valid", valid);
      input.setAttribute("aria-invalid", valid ? "false" : "true");
      if (hint) { hint.classList.toggle("invalid", !!digits && !valid); hint.textContent = valid ? "Phone number looks good." : (country==='OTHER' ? "Enter the full number beginning with + and its country code." : ['US','CA','IN'].includes(country) ? "Enter your 10-digit phone number." : "Choose your country and enter a valid phone number."); }
    }
    return valid;
  }
  function signOutViewerAccount() {
    localStorage.removeItem(ACCOUNT_KEY);
    setAccountUi();
    closeAccountSheet();
    toast("Signed out of Wayfinding.");
  }
  async function signInViewerAccount(event) {
    event.preventDefault();
    const name = $("accountName").value.trim(), phone = accountPhoneNumber();
    const error = $("accountError"), submit = $("accountSubmit"), attempt = ++accountAttempt;
    error.hidden = true; submit.disabled = true;
    try {
      if (!validatePhoneInput(true)) throw new Error("Check the country code and phone number.");
      const sb = window.WF_SUPABASE;
      if (!sb) throw new Error("Account service is still loading. Try again.");
      if (accountCreateMode && !name) throw new Error("Enter your name.");
      let response = await fetch(`${sb.url}/rpc/${accountCreateMode ? 'wayfinding_register' : 'wayfinding_login'}`, {
        method:"POST", headers:{apikey:sb.anonKey,Authorization:`Bearer ${sb.anonKey}`,"Content-Type":"application/json"},
        body:JSON.stringify(accountCreateMode ? {p_name:name,p_phone:phone} : {p_phone:phone}), signal:AbortSignal.timeout(10000)
      });
      if (attempt !== accountAttempt) return;
      if (!response.ok) throw new Error(response.status===404 ? "Wayfinding accounts are not set up for this campus yet. Please contact the campus administrator." : "Account service is unavailable. Please try again.");
      let rows = await response.json(), profile = Array.isArray(rows) ? rows[0] : rows;
      // Preserve profiles created before the country selector stored canonical numbers.
      if (!accountCreateMode && !profile?.id && $("accountCountry").value===defaultPhoneCountry()) {
        const legacy = [...new Set([$("accountPhone").value.replace(/\D/g,''),phone.replace(/^\+/,'')])].filter(value=>value!==phone);
        for(const candidate of legacy){
          if(attempt!==accountAttempt)return;
          response=await fetch(`${sb.url}/rpc/wayfinding_login`,{method:"POST",headers:{apikey:sb.anonKey,Authorization:`Bearer ${sb.anonKey}`,"Content-Type":"application/json"},body:JSON.stringify({p_phone:candidate}),signal:AbortSignal.timeout(10000)});
          if(!response.ok)throw new Error("Account service is unavailable. Please try again.");
          rows=await response.json();profile=Array.isArray(rows)?rows[0]:rows;
          if(profile?.id)break;
        }
      }
      if (attempt !== accountAttempt) return;
      if (!profile?.id && !accountCreateMode) {
        accountCreateMode = true;
        $("accountTitle").textContent = "Welcome to Wayfinding";
        $("accountHint").textContent = "You're new here. Enter your name to create your account.";
        $("accountNameWrap").hidden = false; $("accountName").required = true;
        $("accountPhone").readOnly = true; $("accountCountry").disabled = true; $("accountCreate").hidden = false;
        submit.textContent = "Create account"; $("accountName").focus(); return;
      }
      if (!profile?.id) throw new Error("Could not create your account. Please try again.");
      localStorage.setItem(ACCOUNT_KEY,JSON.stringify({fullName:profile.full_name,phone:profile.phone,userId:profile.id}));
      const next = accountContinuation;
      accountCreateMode = false; setAccountUi(); closeAccountSheet();
      toast(`Welcome, ${profile.full_name || 'user'}!`);
      if (next) next();
    } catch (err) {
      if (attempt === accountAttempt) { error.textContent = err?.name === 'TimeoutError' ? 'Account service took too long. Please try again.' : String(err?.message || 'Could not sign in.'); error.hidden = false; }
    } finally { submit.disabled = false; }
  }
  let journey = null;
  let journeyDraft = [];
  let topJourneyAdding = false;
  let journeyPreviewPending = false;
  function prepareJourneyPreview() {
    const key=JSON.stringify([journey.stops.map(p=>p.id),journey.stepFree]);
    if(journey.preview?.key!==key)journey.preview={key,names:journey.stops.map(placeLabel),distances:[],durations:[]};
    const state=journey.preview;
    state.distances[journey.index]=S.route.total_m;
    const sdkPoint=p=>p.sdk || (Number.isFinite(p.x)&&Number.isFinite(p.y)?{x:p.x,y:p.z||0,z:-p.y}:null);
    for(let i=journey.index+1;i<journey.stops.length-1;i++) {
      if(state.distances[i]!=null || state.pending?.has(i))continue;
      state.pending ||= new Set();state.pending.add(i);
      const from=journey.stops[i],to=journey.stops[i+1],a=sdkPoint(from),b=sdkPoint(to);
      if(!a || !b || !window.WFNav?.estimateProfile){state.pending.delete(i);continue;}
      WFNav.estimateProfile(meetingBuilding(),a,b,journey.stepFree?'step_free':'default',from.id,to.id)
        .then(result=>{if(result && Number.isFinite(result.total_m))state.distances[i]=result.total_m;})
        .catch(()=>{}).finally(()=>state.pending.delete(i));
    }
  }
  function isJourneyLeg() { return !!journey && String(S.from?.id)===String(journey.stops[journey.index]?.id) && String(S.to?.id)===String(journey.stops[journey.index+1]?.id); }
  window.addEventListener('wf-preview-closed', () => { setRouteBackground(false); journeyPreviewPending=false; if(journey)journey.autoPreview=false; });
  window.addEventListener('wf-preview-cancelled', () => {
    if (S.mode!=="dir" || !S.route) return;
    showCampusSelectionMap();
    $("dTourMp")?.focus({preventScroll:true});
  });
  window.addEventListener('wf-preview-select-leg', event => {
    const index=event.detail?.index;
    if(!journey || event.detail?.key!==journey.preview?.key || !Number.isInteger(index) || index<0 || index>=journey.stops.length-1)return;
    window.MpPreview?.close?.();
    journey.index=index;journey.autoPreview=true;journeyPreviewPending=true;
    runJourneyLeg();
  });
  window.addEventListener('wf-preview-complete', event => {
    if (journey?.autoPreview && isJourneyLeg() && String(event.detail?.destinationPoiId)===String(S.to?.id)) {
      if (journey.index+2 < journey.stops.length) {
        journey.index++; journeyPreviewPending=true;
        setTimeout(() => { if(journeyPreviewPending)runJourneyLeg(); },0);
        return;
      }
      journey.autoPreview=false;
    }
    const destination = byId[event.detail?.destinationPoiId] || S.to;
    showArrivalCard({context:'tour_interior',place:destination,name:destination ? placeLabel(destination) : event.detail?.toName,
      fromName:event.detail?.fromName || nameOf(S.from),toName:event.detail?.toName || nameOf(S.to),
      replayLabel:'Replay preview',
      onReplay:()=>{
        if(journey && journey.stops.length>2){
          window.MpPreview?.close?.();
          journey.index=0;journey.autoPreview=true;journeyPreviewPending=true;
          runJourneyLeg();
        }else return window.MpPreview?.replayWalk?.();
      },
      onDone: () => window.MpPreview?.close?.()});
  });

  function meetingBuilding() { return WF.building?.slug || WF.cfg?.slug || pageQuery().get('b') || ''; }
  function encodeMeetingPoint(point) {
    // Versioned, URL-safe binary: scan coordinates + view angle, followed by
    // UTF-8 metadata. No server storage or expiring redirect is required.
    const metadata = new TextEncoder().encode(JSON.stringify([point.building,point.scanId??null,point.name,point.poiId??null]));
    const bytes = new Uint8Array(21+metadata.length), view = new DataView(bytes.buffer);
    bytes[0]=1;
    [point.x??0,point.y??0,point.z??0,point.rotation?.x??0,point.rotation?.y??0]
      .forEach((value,i)=>view.setFloat32(1+i*4,value,true));
    bytes.set(metadata,21);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function decodeMeetingPoint(token) {
    if(!/^[A-Za-z0-9_-]+$/.test(token) || token.length>3000)throw new Error('Invalid meeting link');
    const text=token.replace(/-/g,'+').replace(/_/g,'/');
    const bytes=Uint8Array.from(atob(text+'='.repeat((4-text.length%4)%4)),c=>c.charCodeAt(0));
    if(bytes.length<23 || bytes[0]!==1)throw new Error('Unsupported meeting link');
    const view=new DataView(bytes.buffer), values=Array.from({length:5},(_,i)=>view.getFloat32(1+i*4,true));
    if(!values.every(Number.isFinite))throw new Error('Invalid meeting position');
    const meta=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.slice(21)));
    if(!Array.isArray(meta)||meta.length!==4||typeof meta[0]!=='string'||typeof meta[2]!=='string')throw new Error('Invalid meeting link');
    return {building:meta[0],scanId:meta[1],name:meta[2],poiId:meta[3],
      x:values[0],y:values[1],z:values[2],rotation:{x:values[3],y:values[4]}};
  }
  function journeyPlaces() {
    const places=new Map(Object.values(byId).filter(p=>p && p.id && p.name).map(p=>[String(p.id),p]));
    for(const item of savedPlaces()) {
      if(item.is_scan_point) { const p=savedScanPointPlace(item); places.set(String(p.id),p); }
    }
    return [...places.values()].sort((a,b)=>a.name.localeCompare(b.name));
  }
  function placeOptions(places) { return places.map(p=>`<option value="${esc(p.id)}">${esc(placeLabel(p))}</option>`).join(''); }
  async function captureMeetingScan() {
    const point=await window.MpPreview?.currentScanPoint?.();
    if(!point || point.scanId==null)throw new Error('Open a walkthrough scanpoint first, then try again.');
    return savedScanPointPlace({...point,id:'scan:'+point.scanId,name:'Current scanpoint',is_scan_point:true});
  }
  function openMeetingPoint() {
    closeDirectionsIfOpen();
    S.mode = "meeting";
    document.body.classList.remove("dir", "overview-directory-visible");
    const places=journeyPlaces();
    setSheet(`<section class="journey-ui" aria-labelledby="meetingTitle">
      <div class="journey-heading"><span class="ms journey-heading-icon" aria-hidden="true">share_location</span><div><h1 id="meetingTitle">Meet here</h1><p>Send a spot. Make meeting up easier.</p></div></div>
      <div class="journey-panel">
        <label class="journey-field" for="meetingName">Meeting name<input id="meetingName" maxlength="100" value="Meeting point" autocomplete="off"></label>
        <label class="journey-field" for="meetingPlace">Where to meet<select id="meetingPlace"><option value="">My current scanpoint</option>${placeOptions(places)}</select></label>
      </div>
      <p class="journey-note"><span class="ms" aria-hidden="true">info</span>A fixed meeting point, not live tracking. Recipients need access to this campus map.</p>
      <button class="journey-primary" id="meetingCreate"><span class="ms" aria-hidden="true">link</span>Create share link</button>
      <div id="meetingResult" class="meeting-result" role="status"></div></section>`, 'half');
    $('meetingCreate').onclick=async()=>{
      const button=$('meetingCreate'); button.disabled=true;
      try {
        const chosen=$('meetingPlace').value;
        const p=chosen?places.find(p=>String(p.id)===chosen):await captureMeetingScan();
        if(!p)throw new Error('Choose an available location.');
        const name=$('meetingName').value.trim()||p.name;
        const payload=p.is_scan_point?{building:meetingBuilding(),name,x:p.x,y:p.y,z:p.z,scanId:p.scanId,rotation:p.rotation}
          :{building:meetingBuilding(),name,poiId:p.id};
        const url=new URL(location.href);url.searchParams.delete('from');url.searchParams.delete('to');url.searchParams.delete('me');
        url.hash='m='+encodeMeetingPoint(payload);
        $('meetingResult').innerHTML=`<div class="journey-panel"><p class="meeting-ready"><span class="ms" aria-hidden="true">check_circle</span>Ready to share: ${esc(name)}</p><label class="journey-field" for="meetingLink">Meeting point link<input id="meetingLink" readonly></label><div class="journey-button-row"><button class="journey-secondary" id="meetingCopy"><span class="ms" aria-hidden="true">content_copy</span>Copy link</button><button class="journey-primary" id="meetingSend"><span class="ms" aria-hidden="true">share</span>Share</button></div>${['localhost','127.0.0.1'].includes(url.hostname)?'<p class="journey-note">This localhost link works only on this computer. Publish the app to share links with other devices.</p>':''}</div>`;
        $('meetingLink').value=url.href;
        $('meetingCopy').onclick=()=>copyText(url.href);
        $('meetingSend').onclick=async()=>{try {if(navigator.share)await navigator.share({title:name,url:url.href});else await copyText(url.href);}catch(error){if(error.name!=='AbortError')toast('Sharing failed. Use Copy link.');}};
      }catch(error){toast(error.message);}finally{button.disabled=false;}
    };
  }
  function addTopDestination() {
    closeAc();
    if(!S.from || !S.to || S.from==='me'){openJourneyPlanner();return;}
    if(!isJourneyLeg())journey={stops:[S.from,S.to],index:0,stepFree:S.stepFree};
    if(journey.stops.length>=20){toast('Maximum 20 stops per journey.');return;}
    topJourneyAdding=true;renderTopDestinations();
    const input=$('dirExtraStops').querySelector('[data-new-stop]');
    input?.focus();input?.click();
  }
  function renderTopDestinations() {
    const host=$('dirExtraStops');if(!host)return;
    const active=isJourneyLeg();
    if(!active){topJourneyAdding=false;host.replaceChildren();return;}
    const first=journey.index+2;
    const row=(p,index)=>`<div class="dir-extra-row dfield"><span class="dir-stop-number" aria-hidden="true">${index}</span><label class="input-frame"><input data-stop-index="${index}" ${p?'':'data-new-stop'} value="${esc(p?.name||'')}" placeholder="Add destination" aria-label="Destination ${index}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="acList" autocomplete="off"></label><button type="button" class="ib" data-remove-stop="${index}" aria-label="Remove destination ${index}"><span class="ms">close</span></button></div>`;
    host.innerHTML=journey.stops.slice(first).map((p,i)=>row(p,first+i)).join('')+(topJourneyAdding?row(null,journey.stops.length):'');
    host.querySelectorAll('input').forEach(input=>{
      acKeys(input,()=>[]);
      input.onJourneyPick=p=>{
        const i=Number(input.dataset.stopIndex);
        if(journey.stops[i-1]?.id===p.id || journey.stops[i+1]?.id===p.id){toast('Choose a different next stop.');return;}
        journey.autoPreview=false;journey.stops[i]=p;topJourneyAdding=false;
        input.blur();syncDirFields();computeRoute();applyPadding();
      };
    });
    host.querySelectorAll('[data-remove-stop]').forEach(button=>button.onclick=()=>{
      closeAc();const i=Number(button.dataset.removeStop);
      if(i<journey.stops.length)journey.stops.splice(i,1);else topJourneyAdding=false;
      journey.autoPreview=false;syncDirFields();computeRoute();applyPadding();
    });
  }
  function runJourneyLeg() {
    if(!journey || !journey.stops[journey.index+1])return;
    S.from=journey.stops[journey.index];S.to=journey.stops[journey.index+1];S.stepFree=journey.stepFree;
    S.route = null; openDirections();
  }
  function openJourneyPlanner() {
    const initial=[S.from,S.to].filter(p=>p && p!=='me');
    closeDirectionsIfOpen();
    S.mode = 'journey';
    journeyDraft = journey && initial.length===2 && initial[0].id===journey.stops[journey.index]?.id && initial[1].id===journey.stops[journey.index+1]?.id ? journey.stops.slice() : initial;
    let stepFree=journey?.stepFree??S.stepFree;
    const places=journeyPlaces();
    const render=()=>{
      setSheet(`<section class="journey-ui" aria-labelledby="journeyTitle">
        <div class="journey-heading"><span class="ms journey-heading-icon" aria-hidden="true">route</span><div><h1 id="journeyTitle">Your journey</h1><p>${journeyDraft.length ? `${journeyDraft.length} stops · in your chosen order` : 'One journey. All your campus stops.'}</p></div></div>
        <ol class="journey-stops" aria-label="Stops in travel order">${journeyDraft.map((p,i)=>`<li class="journey-stop">
          <span class="journey-stop-marker ${i===0?'origin':''}" aria-hidden="true">${i===0?'':i}</span>
          <div class="journey-stop-name"><span>${i===0?'Starting point':i===journeyDraft.length-1?'Destination':`Stop ${i}`}</span><strong>${esc(placeLabel(p))}</strong></div>
          <div class="journey-stop-controls"><button data-journey-up="${i}" ${i===0?'disabled':''} aria-label="Move ${esc(placeLabel(p))} up"><span class="ms" aria-hidden="true">arrow_upward</span></button><button data-journey-down="${i}" ${i===journeyDraft.length-1?'disabled':''} aria-label="Move ${esc(placeLabel(p))} down"><span class="ms" aria-hidden="true">arrow_downward</span></button><button data-journey-remove="${i}" aria-label="Remove ${esc(placeLabel(p))}"><span class="ms" aria-hidden="true">close</span></button></div></li>`).join('')}</ol>
        ${!journeyDraft.length?'<div class="journey-empty"><span class="ms" aria-hidden="true">trip_origin</span>Choose a starting point, then add your destinations.</div>':''}
        <div class="journey-panel">
          <label class="journey-field" for="journeyPlace">Campus locations<select id="journeyPlace">${placeOptions(places)}</select></label>
          <div class="journey-button-row"><button class="journey-secondary" id="journeyAdd"><span class="ms" aria-hidden="true">add</span>${journeyDraft.length?'Add stop':'Set start'}</button><button class="journey-text-button" id="journeyCurrent"><span class="ms" aria-hidden="true">my_location</span>Current scanpoint</button></div>
        </div>
        <label class="journey-accessibility" for="journeyStepFree"><span class="ms" aria-hidden="true">accessible</span><span><strong>Without stairs</strong><small>Use ramps and elevator connections</small></span><input id="journeyStepFree" type="checkbox" ${stepFree?'checked':''}></label>
        <p id="journeyError" class="journey-note" role="status">${journeyDraft.length<2?'Add a starting point and at least one destination.':'Use the arrows to change your stop order.'}</p>
        <div class="journey-button-row"><button class="journey-primary" id="journeyStart" ${journeyDraft.length<2?'disabled':''}><span class="ms" aria-hidden="true">directions</span>Start journey</button><button class="journey-text-button" id="journeyClear">Clear</button></div></section>`, 'half');
      const add=p=>{if(journeyDraft.length>=20){toast('Maximum 20 stops per journey.');return;}if(journeyDraft.at(-1)?.id===p.id){toast('Choose a different next stop.');return;}journeyDraft.push(p);render();};
      $('journeyAdd').onclick=()=>{const p=places.find(p=>String(p.id)===$('journeyPlace').value);if(p)add(p);};
      $('journeyStepFree').onchange=e=>{stepFree=e.target.checked;};
      $('journeyCurrent').onclick=async()=>{try{add(await captureMeetingScan());}catch(error){toast(error.message);}};
      $('sheetBody').querySelectorAll('[data-journey-remove]').forEach(b=>b.onclick=()=>{journeyDraft.splice(+b.dataset.journeyRemove,1);render();});
      for(const [attribute,delta] of [['journeyUp',-1],['journeyDown',1]])$('sheetBody').querySelectorAll(attribute==='journeyUp'?'[data-journey-up]':'[data-journey-down]').forEach(b=>b.onclick=()=>{const i=+b.dataset[attribute],j=i+delta;if(j<0||j>=journeyDraft.length)return;[journeyDraft[i],journeyDraft[j]]=[journeyDraft[j],journeyDraft[i]];render();});
      $('journeyClear').onclick=()=>{journey=null;journeyDraft=[];render();};
      $('journeyStart').onclick=()=>{if(journeyDraft.length<2)return;if(journeyDraft.some((p,i)=>i>0&&p.id===journeyDraft[i-1].id)){toast('Consecutive stops must be different.');return;}journey={stops:journeyDraft.slice(),index:0,stepFree:$('journeyStepFree').checked};runJourneyLeg();};
    };
    render();
  }
  function shareMyLocation() {
    return openMeetingPoint();
  }
  function legacyShareMyLocation() {
    const session = accountSession();
    if (!session?.phone) { openAccountSheet(legacyShareMyLocation); return; }
    if (!wf.lastLoc) { toast("Tap the location button first, then try again."); return; }
    const url = shareUrl({ kind: "view", includeMe: true });
    if (navigator.share && !isDesk()) navigator.share({ title: "My NavMe location", url }).catch(() => {});
    else copyText(url);
  }
  function syncSidebarPreferences() {
    $("togLarge").checked = document.body.classList.contains("large");
    const light = !document.body.classList.contains("dark");
    $("togHC").checked = light;
    $("appearanceSelect").value = light ? "light" : "dark";
  }
  function focusVenueSearch() {
    closeDirectionsIfOpen(); setUxMode("places");
    $("q").focus(); $("q").select(); renderAc($("q"));
  }
  function savedPlacesKey() {
    const slug = (WF.building && WF.building.slug) || (WF.cfg && WF.cfg.slug) || "default";
    const account = accountSession();
    const owner = account?.userId || account?.phone || "guest";
    return `navme_saved_places:${slug}:${owner}`;
  }
  // Keep a building-independent phone backup as well as the legacy per-building
  // key. This prevents saved places disappearing when the published building slug
  // or the login RPC's user id changes between viewer sessions.
  function savedPlacesPhoneKey() {
    const phone = String(accountSession()?.phone || "").replace(/\D/g, "");
    return phone ? `navme_saved_places:v2:${phone}` : null;
  }
  function savedPlaces() {
    try {
      const keys = [savedPlacesKey(), savedPlacesPhoneKey()].filter(Boolean);
      const account = accountSession();
      // Read older keys for this account and merge them into the canonical phone
      // key, recovering places created before the viewer switched to Matterport.
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || "";
        if (key.startsWith("navme_saved_places:") && (account?.userId && key.endsWith(`:${account.userId}`) || account?.phone && key.endsWith(`:${account.phone}`))) keys.push(key);
      }
      const merged = new Map();
      keys.forEach(key => {
        const value = JSON.parse(localStorage.getItem(key) || "[]");
        if (Array.isArray(value)) value.forEach(item => { if (item && item.id != null) merged.set(String(item.id), item); });
      });
      const out = [...merged.values()].sort((a, b) => Number(b.savedAt || 0) - Number(a.savedAt || 0)).slice(0, 50);
      const canonical = savedPlacesPhoneKey();
      if (canonical && out.length) localStorage.setItem(canonical, JSON.stringify(out));
      return out;
    } catch (_) { return []; }
  }
  function savedPlaceLabel(item) {
    const p = byId[item.id];
    if (p && (!item.label || item.label === item.name)) return placeLabel(p);
    return item.label || item.name;
  }
  function savedSearchMatches(query) {
    if (!accountSession()?.phone) return [];
    const q = String(query || "").trim().toLowerCase();
    return savedPlaces().filter(item => !q || `${item.label} ${item.name} ${item.category}`.toLowerCase().includes(q));
  }
  function savedPlaceId(p) {
    if (p && p.id != null && String(p.id).trim()) return String(p.id);
    const coords = [p?.lon, p?.lat, p?.x, p?.y, p?.z].map(v => v == null ? "" : Number(v).toFixed ? Number(v).toFixed(5) : String(v)).join(",");
    return `place:${String(p?.name || "saved").trim().toLowerCase()}|${String(p?.floor || "")}|${coords}`;
  }
  function savePlace(p, label) {
    const id = savedPlaceId(p);
    const items = savedPlaces().filter(x => String(x.id) !== id);
    items.unshift({ id, name: p.name, label: label || placeLabel(p), category: p.is_scan_point ? "Scan point" : cat(p).label, floor: p.floor || "", code: p.code || "", x: p.x, y: p.y, z: p.z, rotation: p.rotation || null, scanId: p.scanId || null, is_scan_point: !!p.is_scan_point, savedAt: Date.now() });
    const value = JSON.stringify(items.slice(0, 50));
    localStorage.setItem(savedPlacesKey(), value);
    const phoneKey = savedPlacesPhoneKey();
    if (phoneKey) localStorage.setItem(phoneKey, value);
  }
  function removeSavedPlace(id) {
    const value = JSON.stringify(savedPlaces().filter(x => String(x.id) !== String(id)));
    localStorage.setItem(savedPlacesKey(), value);
    const phoneKey = savedPlacesPhoneKey();
    if (phoneKey) localStorage.setItem(phoneKey, value);
  }
  function isSavedPlace(p) { return savedPlaces().some(x => String(x.id) === savedPlaceId(p)); }
  function syncSavedButton(button, p) {
    const saved = isSavedPlace(p); button.classList.toggle("on", saved); button.querySelector(".ms").textContent = saved ? "bookmark" : "bookmark_border"; button.title = saved ? "Remove saved place" : "Save place";
    button.setAttribute("aria-label",uiText(saved ? "Saved" : "Save"));
    button.setAttribute("aria-pressed",String(saved));
  }
  let pendingSavePlace = null;
  function openSavePlace(p, options = {}) {
    if (!p) { toast("Open a place or scan point first, then choose Save place."); return; }
    pendingSavePlace = p;
    if (!accountSession()?.phone) {
      closeSavePlace();
      openAccountSheet(() => openSavePlace(p, options));
      toast("Sign in before saving a place.");
      return;
    }
    $("savePlaceName").value = options.custom ? "" : (savedPlaces().find(item => String(item.id) === savedPlaceId(p))?.label || p.name || "Saved place");
    $("savePlaceError").hidden = true;
    $("savePlaceHint").hidden = true;
    $("savePlaceConfirm").textContent = "Save place";
    $("savePlaceSheet").hidden = false;
    $("savePlaceName").focus();
    $("savePlaceName").select();
  }
  function closeSavePlace() { pendingSavePlace = null; $("savePlaceSheet").hidden = true; }
  function toggleSavedPlace(p) {
    if (!accountSession()?.phone) { openSavePlace(p); return; }
    openSavePlace(p);
  }
  function showSavedPlaces(state) {
    if (!accountSession()?.phone) {
      closeSheet();
      openAccountSheet(() => showSavedPlaces(state));
      toast("Sign in to view and save places.");
      return;
    }
    S.mode = "saved";
    const items = savedPlaces();
    const rows = items.map(item => `<li><button type="button" class="recent-open" data-saved-open="${esc(item.id)}"><span class="ic" style="background:rgba(26,115,232,.12)"><span class="ms fill" aria-hidden="true">bookmark</span></span><span class="recent-text"><span>${esc(item.label || item.name)}</span><span class="muted">${esc(item.name)} · ${esc(item.category || "Place")}</span></span></button><button type="button" class="ib recent-remove" data-saved-remove="${esc(item.id)}" aria-label="Remove ${esc(item.label || item.name)}"><span aria-hidden="true">×</span></button></li>`).join("");
    setSheet(`<span class="ms saved-heading-icon" aria-hidden="true">bookmarks</span><div class="saved-title-row"><h1 class="pname">Saved places${items.length ? ` <span class="muted">(${items.length})</span>` : ""}</h1><button type="button" class="pill primary saved-add-btn" id="savedAddCurrent"><span class="ms">bookmark_add</span> Add</button></div>${items.length ? `<ul class="list recent-list">${rows}</ul>` : `<p class="muted">Go to a place or scan point, open its details, and save it with your own name.</p>`}`, state || "half");
    $("savedAddCurrent").onclick = async () => {
      const matterportActive = isMpMode() || document.body.classList.contains("mp-bg-mode");
      if (matterportActive && window.MpPreview?.currentScanPoint) {
        const point = await window.MpPreview.currentScanPoint();
        if (point) { openSavePlace({ ...point, id: `scan:${point.scanId || point.x + ":" + point.y}`, name: "Scan point", floor: point.floorIndex || "", is_scan_point: true }, { custom: true }); return; }
        openSavePlace({ id: `scan:pending:${Date.now()}`, name: "Scan point", is_scan_point: true, _needsCapture: true }, { custom: true });
        return;
      }
      if (S.place) { openSavePlace(S.place, { custom: true }); return; }
      toast("Open a POI or stand at a Matterport scan point first.");
    };
    $("sheetBody").querySelectorAll("[data-saved-open]").forEach(button => button.onclick = async () => {
      const item = items.find(x => String(x.id) === button.dataset.savedOpen);
      if (item?.is_scan_point && isMpMode() && window.MpPreview?.thumbnailSweepNodes && !(wf.nav.nodes || []).length) {
        const nodes = await window.MpPreview.thumbnailSweepNodes();
        if (nodes?.length) wf.nav.nodes = nodes;
      }
      const p = item && item.is_scan_point ? savedScanPointPlace(item) : byId[button.dataset.savedOpen];
      if (p) selectPlace(p, { fly: true });
    });
    $("sheetBody").querySelectorAll("[data-saved-remove]").forEach(button => button.onclick = () => { removeSavedPlace(button.dataset.savedRemove); showSavedPlaces($("sheet").dataset.state); });
  }
  function savedScanPointPlace(item) {
    const nodes = (wf && wf.nav && wf.nav.nodes) || [];
    let nearest = null, best = Infinity;
    nodes.forEach(n => {
      if (n.x == null || n.y == null || item.x == null || item.y == null) return;
      const d = Math.hypot(Number(n.x) - Number(item.x), Number(n.y) - Number(item.y));
      if (d < best) { best = d; nearest = n; }
    });
    return { id: item.id, name: item.label || item.name || "Saved scan point", code: item.scanId || "", scanId: item.scanId || null, category: "Scan point", floor: item.floor || (nearest && nearest.floor) || "", x: Number(item.x), y: Number(item.y), z: Number(item.z || 0), sdk: { x: Number(item.x), y: Number(item.z || 0), z: -Number(item.y) }, rotation: item.rotation || null, is_scan_point: true };
  }
  function showRecentSearches(state) {
    S.mode = "recent";
    const items = recent().map(id => byId[id]);
    const title = `<h1 class="pname" id="recentTitle" tabindex="-1">${esc(t("viewer.recentSearches"))}${items.length ? ` <span class="muted">(${items.length})</span>` : ""}</h1>`;
    const rows = items.map(p => {
      const c = cat(p), removeLabel = t("viewer.removeRecentSearch", {name: p.name});
      return `<li><button type="button" class="recent-open" data-recent-open="${esc(p.id)}">
        <span class="ic" style="background:${rgb(c.color)}"><span class="ms fill" aria-hidden="true">${esc(c.icon)}</span></span>
        <span class="recent-text"><span>${esc(placeLabel(p))}</span></span></button>
        <button type="button" class="ib recent-remove" data-remove-recent="${esc(p.id)}" aria-label="${esc(removeLabel)}" title="${esc(removeLabel)}"><span aria-hidden="true">×</span></button></li>`;
    }).join("");
    setSheet(title + (items.length ? `<ul class="list recent-list">${rows}</ul>`
      : `<p class="muted">${esc(t("viewer.noRecentSearches"))}</p>`), state || "half");
    $("sheetBody").querySelectorAll("[data-recent-open]").forEach(button => {
      button.onclick = () => selectPlace(byId[button.dataset.recentOpen], {fly: true});
    });
    $("sheetBody").querySelectorAll("[data-remove-recent]").forEach((button, index) => {
      button.onclick = () => {
        if (!removeRecent(button.dataset.removeRecent)) return;
        showRecentSearches($("sheet").dataset.state);
        const remaining = $("sheetBody").querySelectorAll("[data-remove-recent]");
        (remaining[Math.min(index, remaining.length - 1)] || $("recentTitle")).focus();
      };
    });
  }
  function showHelp() {
    S.mode = "help";
    setSheet(`<h1 class="pname">${esc(t("viewer.helpSupport"))}</h1>
      <ul class="facts"><li><span class="ms">search</span><div>${esc(t("viewer.helpSearch"))}</div></li>
      <li><span class="ms">directions</span><div>${esc(t("viewer.helpDirections"))}</div></li>
      <li><span class="ms">my_location</span><div>${esc(t("viewer.helpLocation"))}</div></li>
      <li><span class="ms">keyboard</span><div>${esc(t("viewer.helpKeyboard"))}</div></li></ul>
      <div class="actions"><button class="pill" id="helpSearch">${esc(t("viewer.findPlace"))}</button><button class="pill" id="helpDirections">${esc(t("viewer.getDirections"))}</button></div>`, "half");
    $("helpSearch").onclick = focusVenueSearch;
    $("helpDirections").onclick = () => openDirections();
  }
  function bindDrawer() {
    if (isCampus()) {
      const styles = $("campusMapStyle");
      styles.hidden = false;
      const root = document.documentElement;
      const selected = root.dataset.campusMap === "street" ? "street" : "satellite";
      styles.querySelector('input[value="'+selected+'"]').checked = true;
      styles.onchange = event => {
        const style = event.target.value;
        root.dataset.campusMap = style;
        try { localStorage.setItem("wf_uncc_map", style); } catch {}
        window.dispatchEvent(new Event("wf-campus-map"));
      };
    }
    $("btnMenu").onclick = openDrawer; $("scrim").onclick = closeDrawer;
    $("drawerClose").onclick = closeDrawer;
    setAccountUi();
    $("accountClose").onclick = closeAccountSheet;
    $("accountCancel").onclick = closeAccountSheet;
    $("accountSheet").addEventListener("click", event => { if (event.target === $("accountSheet")) closeAccountSheet(); });
    $("accountForm").addEventListener("submit", signInViewerAccount);
    $("accountPhone").addEventListener("input", event => {
      const raw = event.target.value;
      const formatted = formatPhoneInput(raw);
      if (raw !== formatted) event.target.value = formatted;
      validatePhoneInput(true);
    });
    $("accountCountry").onchange = () => validatePhoneInput(true);
    $("accountPhone").addEventListener("blur", () => { syncPhoneCountry(); validatePhoneInput(true); });
    $("accountCreate").onclick = () => { const next=accountContinuation; openAccountSheet(next); };
    $("accountSignOut").onclick = signOutViewerAccount;
    $("viewerAccountSignOut").onclick = signOutViewerAccount;
    $("accountProfileClose").onclick = closeAccountSheet;
    $("savePlaceClose").onclick = closeSavePlace;
    $("savePlaceCancel").onclick = closeSavePlace;
    $("savePlaceSheet").addEventListener("click", event => { if (event.target === $("savePlaceSheet")) closeSavePlace(); });
    $("savePlaceConfirm").onclick = async () => {
      if (!pendingSavePlace) return;
      const label = $("savePlaceName").value.trim();
      if (!label) { $("savePlaceError").textContent = "Enter a name for this saved place."; $("savePlaceError").hidden = false; return; }
      if (pendingSavePlace._needsCapture) {
        const point = await window.MpPreview?.currentScanPoint?.();
        if (!point) { $("savePlaceError").textContent = "Matterport is still positioning the camera. Stay on the scan point and press Save again."; $("savePlaceError").hidden = false; return; }
        pendingSavePlace = { ...pendingSavePlace, ...point, id: `scan:${point.scanId || point.x + ":" + point.y}`, name: "Scan point", _needsCapture: false };
      }
      const wasSaved = isSavedPlace(pendingSavePlace);
      savePlace(pendingSavePlace, label); const p = pendingSavePlace; closeSavePlace(); toast(wasSaved ? "Saved place updated." : "Saved to Saved places."); const button = $("pSave"); if (button && p) syncSavedButton(button, p);
    };
    $("btnMenu").setAttribute("aria-controls", "drawer");
    $("btnMenu").setAttribute("aria-expanded", "false");
    const dh = document.querySelector(".drawhead");
    if (dh) dh.onclick = () => { closeDrawer(); showBuildingPicker(); try { $("q").focus(); } catch (_) {} };
    $("togLarge").onchange = () => { document.body.classList.toggle("large", $("togLarge").checked); localStorage.setItem("wf_large", $("togLarge").checked ? "1" : "0"); };
    $("togHC").onchange = () => {
      const light = $("togHC").checked;
      document.body.classList.toggle("dark", !light);
      if (wf && wf.setStyle && !isMpMode()) {
        const target = light && wf.style === "dark" ? "map" : (!light ? "dark" : null);
        if (target) void wf.setStyle(target).catch(() => {});
      }
      localStorage.setItem("wf_theme", light ? "light" : "dark"); syncSidebarPreferences();
    };
    $("appearanceSelect").onchange = () => { $("togHC").checked = $("appearanceSelect").value === "light"; $("togHC").onchange(); };
    $("drawer").querySelectorAll("button.ditem").forEach(b => b.onclick = () => {
      if (b.id === "viewerAccountSignOut") { signOutViewerAccount(); return; }
      const a = b.dataset.act; closeDrawer();
      if (a === "building") { closeDirectionsIfOpen(); S.venueTab="about"; showBuildingHome(); $("sheet").classList.add("visitor-info"); setSheetState("half"); }
      if (a === "search") focusVenueSearch();
      if (a === "directions") { closeDirectionsIfOpen(); openDirections(); }
      if (a === "recent") { closeDirectionsIfOpen(); showRecentSearches(); }
      if (a === "saved") { closeDirectionsIfOpen(); showSavedPlaces(); }
      if (a === "meeting") openMeetingPoint();
      if (a === "journey") openJourneyPlanner();
      if (a === "share") share();
      if (a === "account") openAccountSheet();
      if (a === "share-location") shareMyLocation();
      if (a === "language") showLanguageSheet();
      if (a === "help") { closeDirectionsIfOpen(); showHelp(); }
      if (a === "dev") { const d = $("devWrap"); d.hidden = !d.hidden; toast(d.hidden ? t("viewer.devHidden") : t("viewer.devShown")); }
      if (a === "about") { closeDirectionsIfOpen(); about(); }
    });
    $("drawer").addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeDrawer(); }
      if (event.key !== "Tab") return;
      const nodes = [...$("drawer").querySelectorAll('button:not([disabled]), input:not([hidden]), select')].filter(el => !el.hidden && el.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
  }
  function closeDirectionsIfOpen() { if (S.mode === "nav") exitNav(); if (S.mode === "dir") closeDirections(); }
  function openDrawer() {
    if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:"sidebar"});
    drawerReturnFocus = document.activeElement;
    syncSidebarPreferences();
    if (window.WFVenueInfo) window.WFVenueInfo.render();
    $("drawer").hidden = false; $("scrim").hidden = false;
    $("btnMenu").setAttribute("aria-expanded", "true"); $("drawerClose").focus();
  }
  function closeDrawer() {
    const wasOpen = !$("drawer").hidden;
    $("drawer").hidden = true; $("scrim").hidden = true; $("btnMenu").setAttribute("aria-expanded", "false");
    if (wasOpen && drawerReturnFocus && drawerReturnFocus.isConnected) drawerReturnFocus.focus();
  }
  function about() {
    S.mode = "about";
    setSheet(`<h1 class="pname">${esc(t("viewer.aboutTitle"))}</h1><p>${esc(t("viewer.aboutBody", { model: WF.cfg.matterport_model_id || "" }))}</p>
      <ul class="facts"><li><span class="ms">device_thermostat</span><div>Weather: <a href="https://api.met.no/" target="_blank" rel="noopener noreferrer">MET Norway</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></div></li><li><span class="ms">map</span><div>Basemaps: OpenFreeMap (© OpenMapTiles, © OpenStreetMap contributors, ODbL) · Esri World Imagery</div></li>
      <li><span class="ms">route</span><div>Routing: ngraph.path (MIT), turf.js (MIT), networkx + shapely (BSD) · OSM footways (ODbL)</div></li>
      <li><span class="ms">search</span><div>Search: Fuse.js (Apache-2.0) · Icons: Material Symbols (Apache-2.0) · Font: Roboto (Apache-2.0)</div></li>
      <li><span class="ms">keyboard</span><div>Keyboard: <b>/</b> search · <b>↑↓ Enter</b> pick · <b>Esc</b> close · <b>← →</b> steps while navigating</div></li></ul>`, "half");
  }
  function showLanguageSheet({ preservePosition = false } = {}) {
    if (!window.WFi18n) return;
    const body = $("sheetBody");
    const scrollTop = preservePosition ? body.scrollTop : 0;
    const focusedLanguage = preservePosition && body.contains(document.activeElement)
      ? document.activeElement.dataset.lang : null;
    S.mode = "language";
    const cur = WFi18n.getLocale();
    const rows = WFi18n.enabledCatalog().map(c => `
      <li><button class="ditem lang-pick" data-lang="${esc(c.code)}" aria-pressed="${c.code === cur}">
        <span>${esc(c.native)}</span>${c.code === cur ? '<span class="ms">check</span>' : ""}
      </button></li>`).join("");
    setSheet(`<h1 class="pname">${esc(t("common.language"))}</h1><ul class="facts lang-list">${rows}</ul>`, "half");
    $("sheetBody").querySelectorAll(".lang-pick").forEach(b => b.onclick = () => WFi18n.setLocale(b.dataset.lang));
    if (focusedLanguage) {
      const button = Array.from(body.querySelectorAll(".lang-pick")).find(b => b.dataset.lang === focusedLanguage);
      if (button) button.focus({ preventScroll: true });
    }
    body.scrollTop = scrollTop;
  }

  // ---------------- toast ----------------
  let toastT = null;
  function toast(msg, action, fn) {
    const t = $("toast"); t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button id="toastBtn">${esc(action)}</button>` : ""); t.hidden = false;
    if (action) $("toastBtn").onclick = () => { hideToast(); fn && fn(); };
    clearTimeout(toastT); if (!action) toastT = setTimeout(hideToast, Math.max(5000, String(msg).length * 65));
  }
  function hideToast() { $("toast").hidden = true; }

  // ---------------- "Destination reached" card (thumbs feedback) ----------------
  // Shared across Walkthrough Wayfinding, Tour interior, and Start Preview so the
  // arrival moment and route feedback look and behave identically everywhere,
  // regardless of which feature's own overlay happens to be on screen — this renders
  // in its own fixed, top-level overlay above all of them.
  let arrivalFeedbackGiven = false;
  function submitRouteFeedback(rating, meta) {
    try {
      const slug = (window.WF && WF.building && WF.building.slug)
        || pageQuery().get("b") || (window.WF && WF.cfg && WF.cfg.slug) || "";
      if (!slug) return;
      fetch(`${window.WF_CONFIG?.apiBase || '/api/v1/public/'}buildings/${encodeURIComponent(slug)}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating, context: (meta && meta.context) || "",
          route_from: (meta && meta.fromName) || null, route_to: (meta && meta.toName) || null,
        }),
      }).catch(() => { /* best-effort — never surface a failure to the user */ });
    } catch (_) { /* ignore */ }
  }
  let restoreArrivalDirections=null;
  function hideArrivalCard() {
    restoreArrivalDirections?.();
    restoreArrivalDirections=null;
    $("wfArrivedCard")?.remove();
    document.body.classList.remove("route-arrived");
  }
  /** opts: { place, name, context, fromName, toName, onDone } */
  function showArrivalCard(opts) {
    opts = opts || {};
    const arrivedPlace = opts.place || S.to;
    hideArrivalCard();
    arrivalFeedbackGiven = false;
    const titleKey = "viewer.arrivalHeadline";
    const localizedTitle = t(titleKey);
    const arrivalTitle = localizedTitle && localizedTitle !== titleKey ? localizedTitle : "You’ve arrived";
    const destination = isCampus() ? directory.withoutRoomSuffix(opts.name) : opts.name;
    const el = document.createElement("dialog");
    el.id = "wfArrivedCard";
    el.className = "wf-arrived";
    el.setAttribute("aria-labelledby", "wfArrivedTitle");
    if (destination) el.setAttribute("aria-describedby", "wfArrivedDestination");
    el.innerHTML = `
      <div class="wf-arrived-route ui"></div>
      <div class="wf-arrived-card">
        <header class="wf-arrived-header">
          <span class="ms wf-arrived-ic" aria-hidden="true">check</span>
          <div>
            <h2 class="wf-arrived-title" id="wfArrivedTitle">${esc(arrivalTitle)}</h2>
            ${destination ? `<p id="wfArrivedDestination" class="wf-arrived-destination">${esc(destination)}</p>` : ""}
          </div>
        </header>
        <div class="wf-arrived-actions">
          <button class="wf-arrived-done" type="button" autofocus>Plan another route<span class="ms" aria-hidden="true">arrow_forward</span></button>
          ${opts.onReplay ? `<button class="wf-arrived-replay" type="button" aria-label="${esc(opts.replayLabel)}" title="${esc(opts.replayLabel)}"><span class="ms" aria-hidden="true">replay</span><span class="wf-arrived-replay-label">${esc(opts.replayLabel)}</span></button>` : ""}
          <button class="wf-arrived-explore" type="button">${isCampus() ? "Explore campus" : "Explore places"}</button>
        </div>
        <div class="wf-arrived-feedback">
          <span class="wf-arrived-feedback-lbl" aria-live="polite">${esc(t("viewer.howWasRoute") || "How was this route?")}</span>
          <div class="wf-arrived-thumbs">
            <button type="button" class="wf-thumb" data-rating="up" aria-label="${esc(t("viewer.thumbsUp") || "Good route")}"><span class="ms" aria-hidden="true">thumb_up</span></button>
            <button type="button" class="wf-thumb" data-rating="down" aria-label="${esc(t("viewer.thumbsDown") || "Bad route")}"><span class="ms" aria-hidden="true">thumb_down</span></button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(el);
    // A modal makes the rest of the document inert. Bring the live route
    // controls inside it, retaining their handlers and a single set of IDs.
    const panel=el.querySelector(".wf-arrived-route");
    const fields=$("dirBox"), chips=$("chipsWrap");
    const wasFolded=fields.classList.contains("folded");
    foldRoute(!isDesk());
    const previous=[fields,chips].map(node=>{
      const marker=document.createComment("route controls");
      node.before(marker);
      const hidden=node.hidden;
      panel.append(node);
      node.hidden=false;
      return ()=>{marker.replaceWith(node);node.hidden=hidden;};
    });
    const start=$("fromQ"), end=$("toQ");
    const oldStart=start.value, oldEnd=end.value;
    start.value=opts.fromName || nameOf(S.from) || oldStart;
    end.value=destination || opts.toName || nameOf(arrivedPlace) || oldEnd;
    syncEndpointText(start); syncEndpointText(end);
    restoreArrivalDirections=()=>{
      for(const restore of previous)restore();
      foldRoute(wasFolded);
      start.value=oldStart;
      end.value=oldEnd;
      syncEndpointText(start); syncEndpointText(end);
    };
    function editCompletedRoute(event){
      const target=event.target.closest("input,button");
      if(!target || target.id==="btnDollhouse" || !panel.contains(target))return;
      const from=start.value,to=end.value;
      hideArrivalCard();
      opts.onDone?.();
      S.mode="dir";
      document.body.classList.add("dir");
      $("searchBox").hidden=true;
      fields.hidden=false;
      start.value=from;
      end.value=to;
      syncEndpointText(start); syncEndpointText(end);
      applyPadding();
      if(target.matches("input"))target.focus();
    }
    panel.addEventListener("click",editCompletedRoute,true);
    panel.addEventListener("focusin",event=>{
      if(event.target.matches("input"))editCompletedRoute(event);
    });
    if (journey && S.to?.id === journey.stops[journey.index+1]?.id && journey.index+2<journey.stops.length) {
      const next=document.createElement('button');
      next.type='button'; next.className='wf-arrived-next'; next.textContent='Continue to '+nameOf(journey.stops[journey.index+2]);
      next.onclick=()=>{ hideArrivalCard(); window.MpPreview?.close?.(); if(S.mode==='nav')exitNav(); journey.index++; runJourneyLeg(); };
      el.querySelector('.wf-arrived-actions').prepend(next);
    }
    el.querySelectorAll(".wf-thumb").forEach(btn => {
      btn.onclick = () => {
        if (arrivalFeedbackGiven) return;
        arrivalFeedbackGiven = true;
        el.querySelectorAll(".wf-thumb").forEach(b => { b.disabled = true; });
        btn.classList.add("picked");
        submitRouteFeedback(btn.dataset.rating, opts);
        const lbl = el.querySelector(".wf-arrived-feedback-lbl");
        if (lbl) lbl.textContent = t("viewer.thanksForFeedback") || "Thanks for the feedback!";
      };
    });
    function leaveArrival(action) {
      hideArrivalCard();
      opts.onDone?.();
      journey = null;
      S.from = S.to = null;
      S.locMeta = null;
      if (action === "explore" && isCampus()) S.place = null;
      if (S.mode === "dir") closeDirections();
      if (action === "plan") {
        S.from = arrivedPlace || (wf.lastLoc ? "me" : null);
        openDirections();
      } else if (isCampus()) {
        window.dispatchEvent(new Event("wf-explore-campus"));
      } else {
        showHome();
      }
    }
    el.querySelector(".wf-arrived-done").onclick = () => leaveArrival("plan");
    const replay = el.querySelector(".wf-arrived-replay");
    if (replay) replay.onclick = () => {
      hideArrivalCard();
      Promise.resolve(opts.onReplay()).catch(error => {
        console.warn("[Wayfinding] Could not replay route", error);
        toast("Could not restart the route. Please try again.");
      });
    };
    el.querySelector(".wf-arrived-explore").onclick = () => leaveArrival("explore");
    el.oncancel = event => { event.preventDefault(); leaveArrival("explore"); };
    document.body.classList.add("route-arrived");
    el.showModal();
  }
  window.wfShowArrivalCard = showArrivalCard;
  window.wfHideArrivalCard = hideArrivalCard;

  window.wfUI = { S, categoryMarkerContext, categoryMarkerStyle, selectCategoryMarker, selectPlace: (id) => { const p = byId[id]; if (!p) { toast(t("viewer.placeMissing")); return; } selectPlace(p, { fly: true }); }, openDirections: (from, to, stepFree) => { const dest = byId[to]; if (!dest) { toast(t("viewer.placeMissing")); return; } S.from = from === "me" ? "me" : (from ? byId[from] : null); S.to = dest; S.stepFree = !!stepFree; openDirections(); },
    startNav: () => startNav(), navGo: (i) => navGo(i), exitNav: () => exitNav(), toggle3D, setStyle, share: (opts) => shareUrl(opts), toggleChip, renderAc: () => { $("q").focus(); }, preview3D, showHome, focusStep, setSheetState, toast };
})();
var wfShare;
