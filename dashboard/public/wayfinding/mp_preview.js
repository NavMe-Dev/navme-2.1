function wfDbg(level, source, message, meta) {
  try { if (window.WFDebug && WFDebug.isEnabled()) WFDebug.log(level, source, message, meta); } catch (_) {}
}
/* Matterport Showcase digital-twin route walkthrough ("Tour interior").
   Exposes window.MpPreview = { open(route), close() }.
   Loads application key from data/sdk_config.json (prototype) or a public API
   when configured; keys are domain-bound and intended for client embeds. */
(function () {
  "use strict";
  if (window.MpPreview) return;

  const DEFAULT_MODEL = "Hn36TwktGgz";
  const SDK_BOOTSTRAP = "https://static.matterport.com/showcase-sdk/bootstrap/3.0.0-0-g0517b8d76c/sdk.js";
  const SHOW_BASE = "https://my.matterport.com/show/";

  let mpSdk = null;
  let viewerEpoch = 0, backgroundSession = null, sdkConnection = null;
  function viewerTrace(event, meta) {
    try { if (window.WFViewerLifecycle) window.WFViewerLifecycle.record(event, meta); } catch (_) {}
  }
  function viewerIdentity() {
    const wf = window.WF || {}, cfg = wf.cfg || {}, building = wf.building || {};
    return JSON.stringify([building.slug || cfg.slug || cfg.building || "", cfg.matterport_model_id || cfg.model_id || ""]);
  }
  let playing = false;
  let stopped = true;
  let stepI = 0;
  let sweepIds = [];
  let excludedPreviewScans = [];
  let tourGroundPath = [];
  let sweepNodes = []; // {id,x,y,z} ordered, kind===sweep
  let routeDest = null; // final look target (last path node)
  let routeHasLookTarget = false; // only an explicitly supplied, valid arrival target has pitch
  // The authored POI viewpoint is also the route's visual anchor. Keep it separate
  // from routeDest: routeDest is a map coordinate, while this is an exact scan +
  // camera rotation captured by the admin for the POI.
  const savedPoiViews = new Map();
  let routeStartPoiId = null;
  let routeDestinationPoiId = null;
  let destName = null;  // destination POI name for display
  let fromName = null;  // origin POI name, for the shared arrival card's route feedback
  let modelId = DEFAULT_MODEL;
  let applicationKey = "";
  let navmeTourUrl = "";
  let accessToken = "";  // X-WF-Access / ?access= for twin=pin
  let connectError = "";
  let sdkScriptPromise = null;
  let categoryMarkers = null;
  let openGen = 0;
  let focusGen = 0; // a late POI lookup must not move the camera away from a newer selection
  // True when this session is reusing mp_background.js's permanent mp=1 connection
  // (see getLiveConnection/openUsingLiveConnection) instead of displaying a dedicated
  // mpSdk/#mpFrame/#mpOverlay of its own. close() must never disconnect the SDK, blank
  // the iframe, or hide the overlay while this is true — that overlay/iframe/SDK IS the
  // mp=1 background itself, not something this session is free to tear down.
  let usingLiveConnection = false;
  let navPathTour = false; // when true: INSTANT transitions + zero dwell (computed from navPath)
  let tourNavSteps = [];  // same turn-by-turn instructions Start Preview shows (route._navSteps)

  // Tour interior UX (1A HUD arrow + distance + 3A look-ahead; NO orbit peek) — Embed SDK only
  const HUD_TURN_EMPHASIS_DEG = 30;   // larger chevron when turn > 30° (never hide)
  const FACE_ROTATE_SPEED = 90;       // smooth setRotation after land (3A)
  let routeTotalM = null;             // route.total_m when provided (full path, info only)
  let routeWalkingSeconds = null;
  let playbackClock = null, playbackGeneration = 0, playbackTask = null;
  let introductionActive = false, previewFinished = false;
  const LIVE_PREVIEW_RATE = 1.25;
  // 2x now plays at the former 1x pace.
  const PREVIEW_BASE_RATE = 0.75;
  let previewSpeedChoice = 1;
  let previewSpeed = PREVIEW_BASE_RATE;
  // Measure active phases in route time, including speed changes mid-flight.
  let speedEpoch=performance.now(), elapsedRouteMs=0;
  function routeTime(now=performance.now()){
    return elapsedRouteMs+(now-speedEpoch)*previewSpeed;
  }
  let previewBudget = null;
  let previewDuration = 0;
  let journeyPreview = null;
  let previewPreparing=false;
  let lastConfirmedSweep = null, lastConfirmedRotation = null, playbackPoseSub = null;
  let latestPlaybackPose = null;
  let activeCameraMove = null, playbackDelayState = null;
  const playbackWaiters = new Set(), playbackCancellers = new Set();
  let cumDistM = [];                  // cumDistM[i] = meters along sweep path from start to sweep i
  let segDistM = [];                  // segDistM[i] = meters from sweep i → i+1 (last = to dest if any)
  let tourPaceScale = 1;              // multiplies FLY/dwell timing: >1 slower (small route), <1 faster (big route)

  function isIOSClient() {
    try {
      return (typeof navigator !== "undefined") && (
        /iPad|iPhone|iPod/.test(navigator.userAgent || "") ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
      );
    } catch (_) {
      return false;
    }
  }

  function isCoarseClient() {
    try {
      return isIOSClient() || /Android|Mobi|Tablet/i.test(navigator.userAgent || "")
        || (navigator.maxTouchPoints || 0) > 0
        || !!(window.matchMedia && matchMedia("(pointer:coarse)").matches);
    } catch (_) { return false; }
  }

  function $(id) { return document.getElementById(id); }

  function setPreviewSpeed(value) {
    const previousSpeed = previewSpeed;
    const now=performance.now();
    elapsedRouteMs=routeTime(now);
    speedEpoch=now;
    previewSpeedChoice = Math.max(.5, Math.min(2, Number(value) || 1));
    previewSpeed = PREVIEW_BASE_RATE * previewSpeedChoice;
    if(previewBudget)controlFlight({rate:previewBudget.rate*previewSpeed});
    if (previousSpeed !== previewSpeed && previewBudget?.countdown && playbackClock && !previewFinished) {
      const remaining = previewBudget.countdown.remaining(playbackClock.remainingMs() / previousSpeed);
      previewBudget.countdown = previewBudget.createCountdown(remaining * previousSpeed / previewSpeed);
      if (!playing || activeCameraMove?.stalled) previewBudget.countdown.freeze();
    }
    for (const id of ["mpSpeed", "mpSpeedDock"]) {
      const control = $(id);
      if (control && control.value !== String(previewSpeedChoice)) control.value = String(previewSpeedChoice);
    }
    updateTravelTime();
  }

  function toast(msg) {
    try {
      if (window.wfUI && typeof window.wfUI.toast === "function") return window.wfUI.toast(msg);
    } catch (_) { /* ignore */ }
    const t = $("toast");
    if (!t) return;
    t.innerHTML = `<span>${esc(msg)}</span>`;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, Math.max(5000, String(msg).length * 65));
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  let overlayBound = false;
  let previewToggle = null;
  /** Back-fill elements the static index.html overlay may predate. */
  function patchOverlayParity(ov) {
    if (!ov) return;
    if (!$("mpDest")) {
      const bar = ov.querySelector(".mp-bar");
      const title = bar && bar.querySelector(".mp-title");
      if (bar && title) {
        const d = document.createElement("div");
        d.className = "mp-dest-label";
        d.id = "mpDest";
        d.hidden = true;
        title.insertAdjacentElement("afterend", d);
      }
    }
    if (!$("mpInstr")) {
      const bar = ov.querySelector(".mp-bar");
      const dest = $("mpDest");
      if (bar) {
        const d = document.createElement("div");
        d.className = "mp-dest-label mp-instr";
        d.id = "mpInstr";
        d.hidden = true;
        if (dest) dest.insertAdjacentElement("afterend", d);
        else bar.insertBefore(d, bar.firstChild.nextSibling);
      }
    }
    if (!$("mpSpeed")) {
      const actions = ov.querySelector(".mp-actions");
      if (actions) {
        const label = document.createElement("label");
        label.className = "mp-speed-label";
        label.htmlFor = "mpSpeed";
        label.textContent = "Speed";
        const select = document.createElement("select");
        select.className = "mp-speed";
        select.id = "mpSpeed";
        select.setAttribute("aria-label", "Preview speed");
        select.innerHTML = '<option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option>';
        actions.prepend(label, select);
      }
    }
    if (!$("mpBgLoading")) {
      const wrap = ov.querySelector(".mp-frame-wrap");
      const frame = $("mpFrame");
      if (wrap) {
        const d = document.createElement("div");
        d.className = "mp-bg-loading"; d.id = "mpBgLoading"; d.hidden = true;
        d.innerHTML = '<div class="mp-bg-spinner" aria-hidden="true"></div><div id="mpBgLoadingText"></div>';
        if (frame) frame.insertAdjacentElement("afterend", d);
        else wrap.insertBefore(d, wrap.firstChild);
      }
    }
    // Exit lives in a bottom dock (matching Start Preview's #navBar / Walkthrough
    // Wayfinding's .n3d-dock) instead of a top-bar close icon — back-filled here for
    // the same reason as the elements above: index.html's static #mpOverlay predates it.
    const oldClose = $("mpClose");
    if (oldClose) oldClose.remove();
    if (!$("mpDock")) {
      const wrap = ov.querySelector(".mp-frame-wrap");
      if (wrap) {
        const d = document.createElement("div");
        d.className = "mp-dock"; d.id = "mpDock"; d.hidden = true;
        d.innerHTML = '<div class="mp-dock-eta" id="mpDockEta" hidden><div class="mp-dock-lbl" id="mpDockLbl">Distance</div><div class="mp-dock-val" id="mpDockDist">—</div></div>' +
          '<div class="nav-time" id="mpDockTime" hidden><div class="nav-time-label" id="mpDockTimeLabel">Preview time</div><div class="nav-time-value" id="mpDockTimeValue">—</div></div>' +
          '<button type="button" class="mp-replay" id="mpReplay" aria-label="Play preview again" title="Play again"><span class="ms">replay</span></button>' +
          '<button type="button" class="mp-exit mp-exit-icon" id="mpExit" aria-label="Exit tour" title="Exit"><span class="ms">close</span></button>';
        wrap.appendChild(d);
      }
    }
    if ($("mpDock") && !$("mpDockTime")) {
      const time = document.createElement("div");
      time.className = "nav-time"; time.id = "mpDockTime"; time.hidden = true;
      time.innerHTML = '<div class="nav-time-label" id="mpDockTimeLabel">Preview time</div><div class="nav-time-value" id="mpDockTimeValue">—</div>';
      $("mpDock").insertBefore(time, $("mpExit"));
    }
    if ($("mpDock") && !$("mpSpeedDock")) {
      const select = document.createElement("select");
      select.className = "mp-speed mp-speed-dock";
      select.id = "mpSpeedDock";
      select.setAttribute("aria-label", "Preview speed");
      select.innerHTML = '<option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option>';
      $("mpDock").insertBefore(select, $("mpExit"));
    }
    if ($("mpDock") && !$("mpReplay")) {
      const replay = document.createElement("button");
      replay.type = "button";
      replay.className = "mp-replay";
      replay.id = "mpReplay";
      replay.setAttribute("aria-label", "Play preview again");
      replay.title = "Play again";
      replay.innerHTML = '<span class="ms">replay</span>';
      $("mpDock").insertBefore(replay, $("mpExit"));
    }
  }

  // Draw both the fill and arrow from one distance along the curved sheet edge.
  function mountProgressCurve(host) {
    if (!host) return () => {};
    host.insertAdjacentHTML("afterbegin", `
      <svg class="preview-curve" viewBox="0 0 360 32" preserveAspectRatio="none" aria-hidden="true">
        <path class="curve-track" d="M0 31 C0 1 14 0 42 5 C91 14 125 25 180 25 C235 25 269 14 318 5 C346 0 360 1 360 31"/>
        <path class="curve-fill"/>
        <path class="curve-arrow" d="M12 0 Q12 1 10 2 L-8 10 Q-11 11 -10 8 L-6 0 L-10 -8 Q-11 -11 -8 -10 L10 -2 Q12 -1 12 0Z"/>
      </svg>`);
    const track=host.querySelector(".curve-track"), fill=host.querySelector(".curve-fill");
    const arrow=host.querySelector(".curve-arrow");
    fill.setAttribute("d",track.getAttribute("d"));
    const length=track.getTotalLength();
    const mobile=matchMedia("(max-width:767px) and (orientation:portrait)");
    const reduced=matchMedia("(prefers-reduced-motion:reduce)");
    let shown=0, target=0, frame=0;
    function draw(value) {
      shown=value;
      if (!mobile.matches) return;
      // Leave enough clearance for the arrow at both rounded corners.
      const distance=34 + (length-68)*value;
      const point=track.getPointAtLength(distance), next=track.getPointAtLength(distance+1);
      const angle=Math.atan2(next.y-point.y,next.x-point.x)*180/Math.PI;
      fill.setAttribute("stroke-dasharray",distance+" "+length);
      arrow.setAttribute("transform","translate("+point.x+" "+point.y+") rotate("+angle+")");
    }
    mobile.addEventListener?.("change",()=>draw(target));
    draw(0);
    return (fraction, immediate=false) => {
      if (!Number.isFinite(fraction)) return;
      const value=Math.max(0,Math.min(1,fraction));
      if (!immediate && value===target) return;
      target=value;
      cancelAnimationFrame(frame);
      if (immediate || !mobile.matches || reduced.matches || value===1 || Math.abs(value-shown)>.25) {
        draw(value);
        return;
      }
      const start=performance.now(), from=shown;
      function advance(now) {
        const t=Math.min(1,Math.max(0,(now-start)/120));
        draw(from+(target-from)*t);
        if (t<1) frame=requestAnimationFrame(advance);
      }
      frame=requestAnimationFrame(advance);
    };
  }
  let previewProgress, walkProgress;

  function ensureOverlay() {
    const existingExit = $("mpExit");
    if (existingExit) {
      existingExit.removeAttribute("data-i18n");
      if (document.body.classList.contains("mp-bg-mode")) existingExit.textContent = previewLabel("viewer.exit","Exit");
      else existingExit.innerHTML = '<span class="ms" aria-hidden="true">close</span>';
    }
    let ov = $("mpOverlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "mpOverlay";
      ov.className = "mp-overlay";
      ov.hidden = true;
      ov.setAttribute("role", "dialog");
      ov.setAttribute("aria-modal", "true");
      ov.setAttribute("aria-label", "Preview");
      ov.innerHTML = `
      <div class="mp-panel">
        <header class="mp-bar">
          <div class="mp-title"><span class="ms">play_circle</span><span>Preview</span></div>
          <div class="mp-dest-label" id="mpDest" hidden></div>
          <div class="mp-dest-label mp-instr" id="mpInstr" hidden></div>
          <div class="mp-step" id="mpStep">—</div>
          <div class="mp-actions">
            <label class="mp-speed-label" for="mpSpeed">Speed</label>
            <select class="mp-speed" id="mpSpeed" aria-label="Preview speed"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
            <button type="button" class="mp-btn" id="mpPlay" aria-label="Play"><span class="ms">play_arrow</span></button>
            <button type="button" class="mp-btn" id="mpPause" aria-label="Pause"><span class="ms">pause</span></button>
            <button type="button" class="mp-btn" id="mpStop" aria-label="Stop"><span class="ms">stop</span></button>
          </div>
        </header>
        <div class="mp-status" id="mpStatus" hidden></div>
        <div class="mp-frame-wrap">
          <iframe id="mpFrame" title="Matterport digital twin" allow="xr-spatial-tracking;gyroscope;accelerometer;autoplay;fullscreen;clipboard-write" webkitallowfullscreen mozallowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>
          <div id="mpBgLoading" class="mp-bg-loading" hidden><div class="mp-bg-spinner" aria-hidden="true"></div><div id="mpBgLoadingText"></div></div>
          <div id="mpDirArrow" class="mp-dir-arrow" hidden aria-hidden="true"><div class="mp-dir-arr" aria-hidden="true">➤</div></div>
          <div id="mpDistHud" class="mp-dist-hud" hidden aria-hidden="true"><span class="mp-dist-val" id="mpDistRem">—</span><span class="mp-dist-leg" id="mpDistLegRow" hidden><span class="mp-dist-sep" aria-hidden="true">·</span><span class="mp-dist-leg-val" id="mpDistLeg">—</span></span></div>
          <div class="mp-dock" id="mpDock" hidden>
            <div class="mp-dock-eta" id="mpDockEta" hidden>
              <div class="mp-dock-lbl" id="mpDockLbl">Distance</div>
              <div class="mp-dock-val" id="mpDockDist">—</div>
            </div>
            <div class="nav-time" id="mpDockTime" hidden>
              <div class="nav-time-label" id="mpDockTimeLabel">Preview time</div>
              <div class="nav-time-value" id="mpDockTimeValue">—</div>
            </div>
            <select class="mp-speed mp-speed-dock" id="mpSpeedDock" aria-label="Preview speed"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
            <button type="button" class="mp-replay" id="mpReplay" aria-label="Play preview again" title="Play again"><span class="ms">replay</span></button>
            <button type="button" class="mp-exit mp-exit-icon" id="mpExit" aria-label="Exit tour" title="Exit"><span class="ms">close</span></button>
          </div>
        </div>
      </div>`;
      document.body.appendChild(ov);
    }
    // index.html also ships a static #mpOverlay. When that one is present the template
    // above never runs, so anything added here must be back-filled.
    patchOverlayParity(ov);
    ensureDirArrowMount();
    ensureDistHudMount();
    ensureGlassHud();
    if (!overlayBound) {
      const dock=$("mpDock");
      if (dock && document.body.classList.contains("mp-bg-mode")) {
        previewProgress=mountProgressCurve(dock);
        walkProgress=mountProgressCurve($("navBar"));
        const pauseStatus = document.createElement("div");
        pauseStatus.id = "visitorPaused";
        pauseStatus.setAttribute("role","status");
        pauseStatus.hidden = true;
        dock.prepend(pauseStatus);
        previewToggle = document.createElement("button");
        previewToggle.type = "button";
        previewToggle.id = "visitorPlay";
        previewToggle.onclick = () => playing ? pause() : play();
        dock.append(previewToggle);
        syncPreviewButton();
        if(typeof ResizeObserver==="function")new ResizeObserver(()=>{
          if(!dock.hidden)document.body.style.setProperty('--preview-dock-height',dock.offsetHeight+'px');
        }).observe(dock);
      }
      const exitBtn = $("mpExit"), replayBtn = $("mpReplay"), playBtn = $("mpPlay"), pauseBtn = $("mpPause"), stopBtn = $("mpStop");
      // Go through window.MpPreview.close (not the bare local close()) so tour.html's
      // override — which navigates back to returnUrl after closing — actually fires;
      // a direct call to the closed-over local function would bypass that monkey-patch.
      if (exitBtn) exitBtn.onclick = () => window.MpPreview.close();
      if (playBtn) playBtn.onclick = () => play();
      if (pauseBtn) pauseBtn.onclick = () => pause();
      if (stopBtn) stopBtn.onclick = () => stopWalk();
      if (replayBtn) replayBtn.onclick = () => { void replayWalk(); };
      for (const id of ["mpSpeed", "mpSpeedDock"]) {
        const speed = $(id);
        if (speed) speed.onchange = () => setPreviewSpeed(speed.value);
      }
      ov.addEventListener("keydown", (e) => { if (e.key === "Escape") window.MpPreview.close(); });
      overlayBound = true;
    }
    return ov;
  }

  function syncPreviewButton(){
    const button = previewToggle;
    if(!button)return;
    if ($("visitorPaused")) $("visitorPaused").hidden = true;
    const icon=document.createElement("span");
    icon.className="ms";
    icon.setAttribute("aria-hidden","true");
    icon.textContent=playing?"pause":"play_arrow";
    button.replaceChildren(icon,playing?previewLabel("viewer.pause","Pause"):previewLabel("viewer.resume","Resume"));
  }

  function setStatus(msg, isErr) {
    const el = $("mpStatus");
    if (el) {
      if (!msg) { el.hidden = true; el.textContent = ""; }
      else { el.hidden = false; el.textContent = msg; el.classList.toggle("err", !!isErr); }
    }
    // mp_background.js hides .mp-bar/.mp-status entirely (Tour interior's own header has
    // no place in a full-bleed background), which silently dropped every status update —
    // the public MP viewer showed a plain black screen with zero loading feedback for the
    // whole connect sequence. Mirror the same messages into a centered spinner instead,
    // scoped to mp-bg-mode only so normal Tour interior (which still has .mp-status) is
    // unaffected.
    if (document.body.classList.contains("mp-bg-mode")) {
      if (window.WFStartup && window.WFStartup.pending) {
        window.WFStartup.status(msg, isErr);
        return;
      }
      const bg = $("mpBgLoading"), bgText = $("mpBgLoadingText");
      if (bg && bgText) {
        if (!msg) { bg.hidden = true; }
        else { bg.hidden = false; bgText.textContent = msg; bg.classList.toggle("err", !!isErr); }
      }
    }
  }

  let mapProgressActive=false;
  function clearMapProgress(){
    mapProgressActive=false;mapPausedPreview=null;mapWasNav=false;
    try{$("mpFrame")?.contentWindow?.navmeOverheadProgress?.(null);}catch{}
  }
  let walkthroughBreadcrumbsEnabled=false;
  function updateWalkthroughArrows() {
    try{
      const frame=$("mpFrame"), player=frame?.contentWindow;
      if(!player?.navmeWalkthroughBreadcrumbs)return;
      if(!walkthroughBreadcrumbsEnabled || !document.body.classList.contains('nav') || stepI>=sweepIds.length-1){
        player.navmeWalkthroughBreadcrumbs(null);
        return;
      }
      const view=frame.getBoundingClientRect(),bar=$("navBar")?.getBoundingClientRect();
      const center=view.left+view.width/2;
      const inset=bar?.height && bar.left<center && center<bar.right ? Math.max(0,view.bottom-bar.top) : 0;
      player.navmeWalkthroughBreadcrumbs({
        from:sweepIds[stepI],ahead:sweepIds.slice(stepI+1,stepI+9),inset
      });
    }catch{}
  }
  window.addEventListener('resize',()=>{if(walkthroughBreadcrumbsEnabled)updateWalkthroughArrows();});
  function updateStep() {
    updateWalkthroughArrows();
    const el = $("mpStep");
    if (!el) return;
    if (!sweepIds.length) { el.textContent = ""; return; }
    if (stepI >= sweepIds.length) { el.textContent = ""; return; }
    const rem = remainingDistM(stepI);
    el.textContent = (rem != null && rem > 0.5) ? fmtMeters(rem) : "";
  }

  function updateDest() {
    const el = $("mpDest");
    if (!el) return;
    if (destName) {
      el.textContent = "→ " + destName;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  /** Nearest turn-by-turn instruction (from the same list Start Preview shows) to a point. */
  function nearestTourStepText(pt) {
    if (!tourNavSteps.length || !pt || pt.x == null) return null;
    let best = null, bd = Infinity;
    tourNavSteps.forEach(s => {
      if (!s || !s.pt || s.pt.x == null) return;
      if (s.pt.floor != null && pt.floor != null && s.pt.floor !== pt.floor) return;
      const d = Math.hypot(s.pt.x - pt.x, s.pt.y - pt.y);
      if (d < bd) { bd = d; best = s; }
    });
    return best;
  }

  function routeGuidanceAt(index,isLast=false,progress=null) {
    const path=tourGroundPath;
    if(!path.length || !sweepNodes.length)return null;
    const distances=[0];
    for(let j=1;j<path.length;j++)distances.push(distances.at(-1)+Math.hypot(
      path[j].x-path[j-1].x,path[j].y-path[j-1].y,(path[j].z||0)-(path[j-1].z||0)));
    const atIndex=sweepNodes[index]?.routeIndex ?? 0;
    const total=distances.at(-1);
    const at=progress==null?(distances[Math.min(path.length-1,atIndex)]||0):Math.max(0,Math.min(total,progress));
    let cursor=0;
    const actions=[];
    for(const step of tourNavSteps){
      if(!step?.pt || step.type==='start' || step.type==='walk')continue;
      let best=cursor,error=Infinity;
      for(let j=cursor;j<path.length;j++){
        const p=path[j],q=step.pt;
        const d=Math.hypot(p.x-q.x,p.y-q.y,(p.z||0)-(q.z||0));
        if(d<error){error=d;best=j;}
      }
      // An elevator instruction spans the ride, not just its entry point.
      // Ground-path coordinates are Z-up. Retain the action until the last
      // vertical vertex before walking away from the landing.
      let end=best;
      if(step.type==='elevator'){
        let direction=0;
        for(let j=best+1;j<path.length;j++){
          const a=path[j-1],b=path[j];
          const rise=(b.z||0)-(a.z||0);
          if(Math.hypot(b.x-path[best].x,b.y-path[best].y)>1.5 ||
            Math.abs(rise)<.05 || (direction && Math.sign(rise)!==direction))break;
          direction=Math.sign(rise);end=j;
        }
      }
      cursor=best;actions.push({step,at:distances[best],end:distances[end]});
    }
    const arrived=isLast || index>=sweepNodes.length-1;
    const upcoming=actions.filter(a=>a.at>=at-.3 ||
      (a.step.type==='elevator' && a.end>a.at && at<a.end-.05));
    const action=upcoming[0],next=upcoming[1];
    const remaining=arrived?0:Math.max(0,total-at);
    const seconds=arrived?0:(routeWalkingSeconds!=null && total>0
      ?routeWalkingSeconds*remaining/total:remaining/1.35);
    return {arrived,remaining,seconds,distance:arrived?0:Math.max(0,(action?.at??total)-at),
      text:arrived?'You have arrived':(action?.step.text||'Continue to destination'),
      icon:arrived?'location_on':(action?.step.type==='elevator'?'elevator':action?.step.icon||'straight'),
      then:arrived?null:next?.step};
  }

  let cameraGuideCache;
  function cameraGuidePath(){
    if(cameraGuideCache?.nodes===sweepNodes && cameraGuideCache.ground===tourGroundPath)return cameraGuideCache;
    const points=[],stops=[],distances=[],scans=new Map((_sweepCache||[]).map(s=>[String(s.sid),s]));
    function append(p){
      const prev=points.at(-1),d=prev?Math.hypot(p.x-prev.x,p.y-prev.y,(p.z||0)-(prev.z||0)):0;
      if(prev && d<.001)return;
      points.push(p);distances.push((distances.at(-1)||0)+d);
    }
    for(let i=0;i<sweepNodes.length;i++){
      const n=sweepNodes[i],prev=sweepNodes[i-1];
      for(let j=(prev?.routeIndex??n.routeIndex)+1;j<n.routeIndex;j++){
        const p=scans.get(String(tourGroundPath[j]?.scanId))?.position;
        if(p)append({x:p.x,y:-p.z,z:p.y});
      }
      append(n);stops.push(points.length-1);
    }
    return cameraGuideCache={nodes:sweepNodes,ground:tourGroundPath,points,stops,distances};
  }

  function cameraGuidanceAt(index,isLast,pose,targetIndex){
    const {points,stops,distances}=cameraGuidePath(),last=points.length-1;
    if(last<0)return null;
    const reverse=targetIndex!=null && targetIndex<index,dir=reverse?-1:1;
    let k=stops[index]??0,at=distances[k];
    if(pose && targetIndex!=null){
      const end=stops[targetIndex];
      let best=Infinity;
      for(let i=k;i!==end && Number.isInteger(end);i+=dir){
        const a=points[i],b=points[i+dir],dx=b.x-a.x,dy=b.y-a.y,dz=(b.z||0)-(a.z||0);
        const x=pose.x-a.x,y=-pose.z-a.y,z=pose.y-(a.z||0),len=Math.hypot(dx,dy,dz);
        const t=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/(len*len)));
        const error=Math.hypot(x-t*dx,y-t*dy,z-t*dz);
        if(error<best){best=error;k=i;at=distances[i]+dir*t*len;}
      }
    }
    // The camera visits scans off the walking path. Use its progress to advance
    // the planner's instructions, keeping distances in walking-route metres.
    if (!reverse && routeTotalM > 0 && distances[last] > 0 && tourNavSteps.length) {
      const travelled = routeTotalM * at / distances[last];
      const remaining = Math.max(0, routeTotalM - travelled);
      if (isLast || k === last || remaining < .15) {
        return {arrived:true, text:'You have arrived', icon:'location_on', distance:0, remaining:0, seconds:0};
      }
      let nextAt = 0;
      for (let i = 0; i < tourNavSteps.length; i++) {
        const step = tourNavSteps[i];
        if (step.type === 'start') continue;
        nextAt += step.dist || 0;
        if (nextAt < travelled - .3 && step.type !== 'arrive') continue;
        const distance = step.type === 'arrive' ? remaining : Math.min(remaining, Math.max(0, nextAt - travelled));
        const now = step.type !== 'arrive' && distance < .5;
        return {
          remaining, distance, now, arrived:false,
          seconds:remaining * (routeWalkingSeconds ?? routeTotalM / 1.35) / routeTotalM,
          text:now ? step.text : 'Go straight',
          icon:now ? step.icon : 'straight',
          then:now ? tourNavSteps[i+1] : step
        };
      }
    }
    const remaining=Math.max(0,distances[last]-at);
    const seconds=distances[last] && routeWalkingSeconds!=null?remaining/distances[last]*routeWalkingSeconds:remaining/1.35;
    const arrived=isLast || (!reverse && k===last);
    if(arrived)return {arrived:true,text:'You have arrived',icon:'location_on',distance:0,remaining:0,seconds:0};
    if(reverse && k===0)return {text:'At starting point',icon:'location_on',distance:0,arrived:false,remaining,seconds,then:null};
    function movement(i){
      const a=points[i],b=points[i+dir],x=b.x-a.x,y=b.y-a.y,z=(b.z||0)-(a.z||0);
      return {x,y,vertical:Math.abs(z)>1 && Math.hypot(x,y)<Math.abs(z)*.5?Math.sign(z):0};
    }
    const vertical=v=>({text:v>0?'Move up':'Move down',icon:v>0?'arrow_upward':'arrow_downward'});
    const straight={text:'Go straight',icon:'straight'};
    function turn(incoming,outgoing){
      if(incoming.vertical || outgoing.vertical)return null;
      const angle=Math.atan2(incoming.x*outgoing.y-incoming.y*outgoing.x,
        incoming.x*outgoing.x+incoming.y*outgoing.y)*180/Math.PI;
      if(Math.abs(angle)<20)return null;
      if(Math.abs(angle)>=160)return {text:'Turn around',icon:'u_turn_left'};
      return angle>0?{text:'Turn left',icon:'turn_left'}:{text:'Turn right',icon:'turn_right'};
    }
    // The incoming and outgoing legs share the same vertex. Keep its cue
    // through the stationary rotation, then clear it when translation resumes.
    for(const vertex of [k,k+dir]){
      if(vertex<=0 || vertex>=last)continue;
      const offset=(at-distances[vertex])*dir;
      if(offset<-.35 || offset>.75)continue;
      const action=turn(movement(vertex-dir),movement(vertex));
      if(action)return {...action,now:true,arrived:false,distance:0,remaining,seconds,then:straight};
    }
    let prev=movement(k),initial=prev,finish=reverse?0:last,then=reverse?null:{text:'Arrive at destination',icon:'location_on'};
    for(let i=k+dir;i!==finish;i+=dir){
      const next=movement(i);
      if(prev.vertical!==next.vertical){
        finish=i;then=next.vertical?vertical(next.vertical):straight;break;
      }
      const action=turn(prev,next);
      if(action){finish=i;then=action;break;}
      prev=next;
    }
    // Straight sections can include several panorama stops before a maneuver.
    // Count down the active camera leg, then announce its actual next action.
    const nextStop=stops[targetIndex ?? (index+dir)];
    if(Number.isInteger(nextStop) && (nextStop-k)*dir>0 && (finish-nextStop)*dir>0){
      finish=nextStop;
      then=straight;
    }
    return {...(initial.vertical?vertical(initial.vertical):{text:'Go straight',icon:'straight'}),
      arrived:false,distance:Math.abs(distances[finish]-at),remaining,seconds,then};
  }

  function renderRouteGuidance(index,isLast=false,progress=null,pose=null,targetIndex=null) {
    if (previewFinished) return;
    const info=navmeTourUrl?cameraGuidanceAt(index,isLast,pose,targetIndex):routeGuidanceAt(index,isLast,progress);
    if(!info)return;
    let banner=$('mpRouteGuidance');
    if(!banner){
      banner=document.createElement('section');banner.id='mpRouteGuidance';
      banner.className='route-guidance';banner.setAttribute('aria-label','Route guidance');
      banner.innerHTML='<div class="route-guidance-main"><span class="ms guidance-icon" aria-hidden="true"></span><div><div class="guidance-distance"></div><div class="guidance-action"></div><div class="guidance-destination"></div></div></div><div class="guidance-then"><span>Then</span><span class="ms" aria-hidden="true"></span><span class="guidance-next"></span></div><div class="guidance-footer"><div class="guidance-eta"></div><strong class="guidance-goal"></strong></div>';
      document.body.appendChild(banner);
    }
    banner.hidden=false;document.body.classList.add('route-guidance-active');
    banner.querySelector('.guidance-icon').textContent=info.icon;
    banner.querySelector('.guidance-distance').textContent=navmeTourUrl && !info.arrived?'':info.arrived?'Destination':info.distance<.5?'Now':fmtMeters(info.distance);
    banner.querySelector('.guidance-action').textContent=info.now?'Now '+info.text.toLowerCase():navmeTourUrl && !info.arrived?info.text+' for '+fmtMeters(info.distance):info.text;
    banner.querySelector('.guidance-destination').textContent=!navmeTourUrl && destName?'To '+destName:'';
    const then=banner.querySelector('.guidance-then');then.hidden=!info.then;
    if(info.then){then.querySelector('.ms').textContent=info.then.icon||'straight';then.querySelector('.guidance-next').textContent=info.then.text;}
    const arrival=new Date(Date.now()+info.seconds*1000).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
    const eta=banner.querySelector('.guidance-eta');
    const goal=banner.querySelector('.guidance-goal');
    if (goal.textContent !== (destName||'')) goal.textContent=destName||'';
    eta.textContent=info.arrived?'Arrived at destination':
      `${Math.max(1,Math.ceil(info.seconds/60))} min · ${fmtMeters(info.remaining)} remaining · ETA ${arrival}`;
  }

  function hideRouteGuidance(){
    const banner=$('mpRouteGuidance');if(banner)banner.hidden=true;
    document.body.classList.remove('route-guidance-active');
  }

  function updateTourInstruction(pt, isLast) {
    renderRouteGuidance(stepI,isLast);
    const el = $("mpInstr");
    if (!el) return;
    if (isLast) {
      el.textContent = destName ? ("You have arrived at " + destName) : "You have arrived";
      el.hidden = false;
      return;
    }
    const step = nearestTourStepText(pt);
    if (step && step.text) {
      el.textContent = step.text;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  function showcaseUrl(key, startSweep, options) {
    // dh=1: Dollhouse must be enabled in the embed itself, or Mode.moveTo(DOLLHOUSE) from the
    // SDK silently no-ops during the tour's cinematic opening shot (matches threed_nav.js's dh=1).
    // f=0: hides Showcase's own floor-selector control. Without this, Inside mode starts
    // pinned to Floor 1, and switching to Dollhouse inherits that same floor filter — the
    // dollhouse opening shot renders only Floor 1, badge and all, instead of the whole
    // building. The working Mattercraft build (threed_nav.js) carries this same param for
    // exactly that reason; it never calls Floor.showAll() at all, because f=0 means there is
    // no floor filter to begin with.
    // logo=0/newtop=0/mt=0/gt=0/vr=0/search=0/pin=0/sr=0/kb=0/lp=0: the rest of Showcase's own
    // chrome (watermark logo, bottom mode-switch toolbar, guided-tour prompt, VR/search/pin/
    // share buttons, keyboard-shortcut hint, loading-progress bar) — same param set threed_nav.js
    // already uses for its own chromeless walkthrough. None of these are reachable via CSS/DOM:
    // the iframe is cross-origin (my.matterport.com), so hiding them is only possible through
    // Showcase's own embed parameters, never by styling into the iframe from this page.
    // Large spaces can exceed iOS WebKit's per-tab memory budget when Quickstart,
    // model decoding and our own camera animation all peak together. Matterport's
    // documented embed example uses play=1 without qs=1, so the mobile stability
    // path intentionally follows that gentler native startup.
    const quickstart = !(options && options.nativeStartup);
    let u = `${SHOW_BASE}?m=${encodeURIComponent(modelId)}&play=1${quickstart ? "&qs=1" : ""}&brand=0&title=0&help=0&tourcta=0&dh=1&f=0&hr=0&mls=2&logo=0&newtop=0&mt=0&gt=0&vr=0&search=0&pin=0&sr=0&kb=0&lp=0`;
    if (startSweep) u += `&ss=${encodeURIComponent(startSweep)}`;
    if (key) u += `&applicationKey=${encodeURIComponent(key)}`;
    return u;
  }

  function loadSdkScript() {
    if (window.MP_SDK) return Promise.resolve();
    if (sdkScriptPromise) return sdkScriptPromise;
    sdkScriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SDK_BOOTSTRAP;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        sdkScriptPromise = null;
        if (s.remove) s.remove();
        reject(new Error("Failed to load Matterport SDK bootstrap"));
      };
      document.head.appendChild(s);
    });
    return sdkScriptPromise;
  }

  function readAccessPolicy() {
    try {
      const cfg = (window.WF && window.WF.cfg) || {};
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
    } catch (_) {
      return { twin: "public", twin_disabled: false, twin_pin_required: false, tour_public: true, embed_tour_allowed: true };
    }
  }

  function promptAccessPin() {
    try {
      const stored = sessionStorage.getItem("wf_access_pin") || "";
      if (stored) return stored;
    } catch (_) { /* ignore */ }
    const pin = window.prompt("Enter access PIN for this building's digital twin:", "");
    if (pin == null) return null; // cancelled
    const trimmed = String(pin).trim();
    if (!trimmed) return null;
    try { sessionStorage.setItem("wf_access_pin", trimmed); } catch (_) { /* ignore */ }
    return trimmed;
  }

  function navmeTourUrlForBuilding(value, buildingSlug) {
    try {
      const url = new URL(String(value || ""));
      const match = url.pathname.match(/^\/maps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/i);
      const expected = buildingSlug === "gcu" ? "gcu-omr" : buildingSlug;
      if (url.origin !== "https://navme-maps.onrender.com" || !match || match[1] !== expected) return "";
      return url.origin + "/maps/" + match[1] + "/";
    } catch (_) { return ""; }
  }

  async function resolveNavmeTourUrl(buildingSlug) {
    const sb = window.WF_SUPABASE;
    if (!sb || !sb.url || !sb.anonKey || !buildingSlug) return "";
    const endpoint = sb.url.replace(/\/$/, "") + "/navme_media?select=media_url,metadata,is_active&is_active=eq.true";
    const response = await fetch(endpoint, { headers: { apikey: sb.anonKey, Authorization: "Bearer " + sb.anonKey }, cache: "no-store" });
    if (!response.ok) throw new Error("Could not check the NavMe map linked to this building");
    const rows = await response.json();
    for (const row of Array.isArray(rows) ? rows : []) {
      const url = navmeTourUrlForBuilding(row.media_url, buildingSlug);
      if (url) return url;
    }
    return "";
  }

  let navmeSdkScriptPromise = null;
  function loadNavmeSdkScript(tourUrl) {
    if (window.NavmeTour?.connect) return Promise.resolve();
    if (navmeSdkScriptPromise) return navmeSdkScriptPromise;
    navmeSdkScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      // Use the bridge shipped with this viewer so timing methods stay in sync.
      const viewerScript=document.querySelector('script[src*="mp_preview.js"]');
      const viewerBase=new URL(viewerScript?.src || '/wayfinding/mp_preview.js',location.href);
      script.src = new URL("navme-campus/navme-tour-sdk.js?v=glide2", viewerBase).toString();
      script.onload = resolve;
      script.onerror = () => { navmeSdkScriptPromise = null; reject(new Error("NavMe Maps SDK unavailable")); };
      document.head.appendChild(script);
    });
    return navmeSdkScriptPromise;
  }

  function adaptNavmeTourSdk(raw) {
    const toMp = p => p && ({ x:Number(p.x), y:Number(p.z), z:-Number(p.y) });
    const toTour = p => p && ({ x:Number(p.x), y:-Number(p.z), z:Number(p.y) });
    const observe = (source, map) => ({
      subscribe(cb) { return source.subscribe(value => cb(map(value))); },
      getLatest() { return map(source.get()); },
      getSnapshot() { return map(source.get()); },
      waitUntil(predicate) { return source.waitUntil(value => predicate(map(value))).then(map); }
    });
    const sweep = row => ({ ...row, id:String(row.id), sid:String(row.id), position:toMp(row.position),
      neighbors:(row.neighbors || []).map(String) });
    const pose = value => value && ({ ...value, sweep:String(value.sweep), position:toMp(value.position),
      rotation:value.worldRotation ? {x:value.worldRotation.x,y:-90-value.worldRotation.y} : value.rotation });
    const phase = { PLAYING:"appphase.playing", STARTING:"appphase.starting", WAITING:"appphase.waiting", ERROR:"appphase.error" };
    const state = { phase:phase.PLAYING };
    const appState = { getLatest:() => state, getSnapshot:() => state,
      subscribe(cb) { queueMicrotask(() => cb(state)); return {cancel(){}}; },
      waitUntil(predicate) { return predicate(state) ? Promise.resolve(state) : new Promise(() => {}); } };
    let navmeSweepMapPromise = null;
    async function navmeSweepId(value) {
      const text = String(value == null ? "" : value);
      if (/^s?\d+$/.test(text)) return Number(text.replace(/^s/, ""));
      if (!navmeSweepMapPromise) navmeSweepMapPromise = raw.Model.getData().then(data => {
        const map = new Map();
        for (const sweep of data.sweeps || []) {
          if (sweep.matterport_id) map.set(String(sweep.matterport_id), Number(sweep.id));
        }
        return map;
      }).catch(() => new Map());
      const mapped = (await navmeSweepMapPromise).get(text);
      return mapped == null ? Number(text) : mapped;
    }
    return {
      ...raw, App:{ Phase:phase, state:appState },
      Model:{ getData:async () => { const data = await raw.Model.getData(); return { ...data, sweeps:(data.sweeps || []).map(sweep) }; } },
      Sweep:{ ...raw.Sweep, data:null,
        current:observe(raw.Sweep.current, value => value && sweep(value)),
        getData:async () => (await raw.Sweep.getData()).map(sweep),
        moveTo:async (id,opts={}) => {
          const mapped = { ...opts, transition:String(opts.transition || "fly").replace(/^transition\./, "") };
          const targetId = await navmeSweepId(id);
          if(opts.nextPhoto!=null)mapped.nextPhoto=await navmeSweepId(opts.nextPhoto);
          if(opts.scanStops)mapped.scanStops=await Promise.all(opts.scanStops.map(async stop=>({...stop,id:await navmeSweepId(stop.id)})));
          if (Array.isArray(opts.path)) mapped.path = await Promise.all(opts.path.map(navmeSweepId));
          if (opts.rotation && Number.isFinite(opts.rotation.y)) {
            mapped.worldRotation = { ...opts.rotation, y:-90-opts.rotation.y };
            delete mapped.rotation;
          }
          if(opts.liftRide){
            // Manual walkthroughs and reverse steps use the same mesh path as playback.
            const generation=playbackGeneration,walk=walkGen,epoch=openGen;
            const {planLiftDolly}=await import('/lift-route.js?v=doors1');
            const origin=(await raw.Camera.getPose()).sweep;
            const plan=await planLiftDolly(raw,opts.liftRide,origin,targetId,mapped.nextPhoto==null);
            if(generation!==playbackGeneration || walk!==walkGen || epoch!==openGen)return;
            Object.assign(mapped,plan,{flightId:'lift-'+performance.now(),levelLift:true,
              scanHoldMs:200,plannedVisits:undefined,scanStops:undefined,elevatorRide:false});
          }
          return trackedRawMove(raw,targetId,mapped);
        },
        measureRoute:async (legs,excluded=[]) => raw.Sweep.measureRoute(await Promise.all(legs.map(async leg=>({
          path:await Promise.all(leg.path.map(navmeSweepId)),ground:leg.ground,
          scanStops:await Promise.all((leg.scanStops||[]).map(async stop=>({...stop,id:await navmeSweepId(stop.id)})))
        }))),await Promise.all(excluded.map(navmeSweepId))),
        Transition:{FLY:"fly",FADE:"fade",INSTANT:"instant"} },
      Camera:{ ...raw.Camera,
        pose:observe(raw.Camera.pose, pose),
        getPose:async options => pose(await raw.Camera.getPose(options)),
        lookAt:(point,opts) => raw.Camera.lookAt(toTour(point),opts),
        setRotation:(rotation,opts={}) => raw.Camera.rotateToWorld(-90-rotation.y,rotation.x,{speed:opts.speed || 650}),
        zoomTo:value => raw.Camera.zoomTo(value < 3 ? value * 180 / Math.PI : value),
        TransitionType:{FLY:"fly",FADEOUT:"fade",INSTANT:"instant"} },
      Tag:{ ...raw.Tag,
        add:tags => raw.Tag.add((Array.isArray(tags) ? tags : [tags]).map(tag => ({ ...tag,
          anchorPosition:toTour(tag.anchorPosition), stemVector:toTour(tag.stemVector) }))),
        click:{ subscribe(cb) { return raw.on("tag.click", cb); } } },
      Pointer:{ ...raw.Pointer, intersection:observe(raw.Pointer.intersection, hit => hit && ({ ...hit, position:toMp(hit.position) })) },
      disconnect:() => raw.disconnect(),
    };
  }

  async function resolveConfig(forceMatterport = false) {
    // Resolve into local values: an older request must never change the model
    // or key belonging to a newer viewer session while it awaits the network.
    let modelId = DEFAULT_MODEL, applicationKey = window.WF_CONFIG?.matterportSdkKey || "";

    // window.WF.cfg (building slug, model id, access policy) is filled in asynchronously
    // by wf-boot.js once window.WF.ready resolves. Every read of window.WF.cfg below
    // (readAccessPolicy included) silently falls back to {} until then — reliably
    // populated in practice only because showBackground() happens to run after a human
    // clicks a building, which takes far longer than wf-boot's own fetch. That's not a
    // guarantee: a fast re-trigger or a slow /manifest.json response can still race it,
    // silently resolving against an empty cfg — which is exactly how this loaded the
    // wrong (hardcoded default) Matterport model intermittently. Wait for it explicitly.
    if (window.WF && window.WF.ready && typeof window.WF.ready.then === "function") {
      await (window.WF.configReady || window.WF.ready);
    }

    const policy = readAccessPolicy();
    if (policy.twin_disabled) {
      const err = new Error("Digital twin is disabled for this building");
      err.code = "twin_disabled";
      throw err;
    }
    if (!policy.embed_tour_allowed && !policy.twin_pin_required) {
      const err = new Error("Tour / Embed is not public for this building");
      err.code = "tour_not_public";
      throw err;
    }
    if (policy.twin_pin_required && !accessToken) {
      const pin = promptAccessPin();
      if (!pin) {
        const err = new Error("Access PIN required");
        err.code = "pin_required";
        throw err;
      }
      accessToken = pin;
    }

    // Building config from platform boot (preferred model id)
    try {
      const cfg = (window.WF && window.WF.cfg) || {};
      if (cfg.matterport_model_id) modelId = cfg.matterport_model_id;
      else if (cfg.model_id) modelId = cfg.model_id;
    } catch (_) { /* ignore */ }

    const buildingSlug = String((window.WF?.building?.slug || window.WF?.cfg?.slug || window.WF_CONFIG?.building || "")).trim();
    // Native Showcase can preload any sweep. UNCC must use the filtered NavMe player.
    if (buildingSlug === "uncc-main-campus") return {modelId, applicationKey:"", tourUrl:"https://navme-maps.onrender.com/maps/uncc-main-campus/"};
    const requestedProvider = (window.WFQuery ? WFQuery() : new URLSearchParams(location.search)).get("tourProvider");
    // An explicit NavMe request must not wait on the optional Supabase media
    // lookup. That lookup can be slow/unavailable on a local or mobile
    // connection, leaving the page-level splash waiting forever even though
    // the published map URL is deterministic.
    const navmeMapSlug = buildingSlug === "gcu" ? "gcu-omr" : buildingSlug;
    const explicitNavmeUrl = requestedProvider === "navme" && navmeMapSlug
      ? "https://navme-maps.onrender.com/maps/" + encodeURIComponent(navmeMapSlug) + "/"
      : "";
    const linkedTourUrl = forceMatterport || (requestedProvider === "matterport" && !isIOSClient())
      ? ""
      : (explicitNavmeUrl || await resolveNavmeTourUrl(buildingSlug));
    if (linkedTourUrl) return { modelId, applicationKey:"", tourUrl:linkedTourUrl };

    // Fire the prototype config fetch and the platform endpoint fetch together — step 2
    // only *depends* on step 1 for precedence when applying results (step 2's model_id
    // always wins; step 1's applicationKey is used only as a fallback), not for the
    // request itself. Awaiting them one after another was a full extra network round
    // trip before the Showcase iframe could even start loading — costly on mobile.
    const cfg0 = (window.WF && window.WF.cfg) || window.WF_CONFIG || {};
    const slug0 = cfg0.slug || (window.WF && window.WF.building && window.WF.building.slug) || cfg0.building;
    const protoPromise = slug0 ? Promise.resolve(null)
      : fetch("data/sdk_config.json", { cache: "no-store" }).catch(() => null);
    const apiBase0 = (cfg0.apiBase || (window.WF_CONFIG && window.WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
    let platformPromise = null;
    if (slug0 && apiBase0) {
      const headers0 = {};
      let url0 = `${apiBase0}buildings/${encodeURIComponent(slug0)}/matterport`;
      if (accessToken) {
        headers0["X-WF-Access"] = accessToken;
        url0 += (url0.indexOf("?") >= 0 ? "&" : "?") + "access=" + encodeURIComponent(accessToken);
      }
      const pending = window.WF && window.WF.matterportRequest;
      const matches = pending && pending.slug === slug0 && pending.apiBase === apiBase0;
      if (matches) window.WF.matterportRequest = null;
      platformPromise = matches && !accessToken && !policy.twin_pin_required
        ? pending.response
        : fetch(url0, { cache: "no-store", headers: headers0 }).catch(() => null);
    }

    // 1) Prototype: data/sdk_config.json
    try {
      const r = await protoPromise;
      if (r && r.ok) {
        const d = await r.json();
        if (d.modelId) modelId = d.modelId;
        if (d.applicationKey && !applicationKey) applicationKey = d.applicationKey;
      }
    } catch (_) { /* ignore */ }

    // 2) Platform public endpoint — always refresh model_id for this building;
    //    fill key only when local config did not provide one.
    //    When twin=pin, send X-WF-Access / ?access=.
    try {
      const cfg = (window.WF && window.WF.cfg) || window.WF_CONFIG || {};
      const slug = cfg.slug || (window.WF && window.WF.building && window.WF.building.slug) || cfg.building;
      const apiBase = (cfg.apiBase || (window.WF_CONFIG && window.WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
      if (slug && apiBase && platformPromise) {
        const r = await platformPromise;
        if (!r) { /* network error already swallowed */ }
        else if (r.status === 403) {
          let detail = "Access denied";
          try { const j = await r.json(); detail = j.detail || detail; } catch (_) { /* ignore */ }
          // Wrong PIN — clear session and retry once via prompt
          try { sessionStorage.removeItem("wf_access_pin"); } catch (_) { /* ignore */ }
          accessToken = "";
          if (policy.twin_pin_required) {
            if (window.WFViewerLifecycle) window.WFViewerLifecycle.record("navigation", {action:"auth-retry"});
            const pin2 = promptAccessPin();
            if (pin2) {
              accessToken = pin2;
              const headers2 = { "X-WF-Access": pin2 };
              const url2 = `${apiBase}buildings/${encodeURIComponent(slug)}/matterport?access=${encodeURIComponent(pin2)}`;
              const r2 = await fetch(url2, { cache: "no-store", headers: headers2 });
              if (r2.ok) {
                const d2 = await r2.json();
                if (d2.model_id) modelId = d2.model_id;
                if (d2.application_key && !applicationKey) applicationKey = d2.application_key;
              } else {
                const err = new Error(detail);
                err.code = "access_denied";
                throw err;
              }
            } else {
              const err = new Error(detail);
              err.code = "access_denied";
              throw err;
            }
          } else {
            const err = new Error(detail);
            err.code = "access_denied";
            throw err;
          }
        } else if (r.ok) {
          const d = await r.json();
          if (d.model_id) modelId = d.model_id;
          if (d.application_key && !applicationKey) applicationKey = d.application_key;
        }
      }
    } catch (e) {
      if (e && e.code) throw e;
      /* ignore network — fall through to admin showcase */
    }

    // 3) Admin showcase (only if an admin token is present and still no key)
    try {
      const tok = localStorage.getItem("wf_admin_token") || sessionStorage.getItem("wf_admin_token");
      const cfg = (window.WF && window.WF.cfg) || {};
      const slug = cfg.slug || (window.WF && window.WF.building && window.WF.building.slug);
      if (tok && slug && !applicationKey) {
        const r = await fetch(`/api/v1/admin/buildings/${encodeURIComponent(slug)}/showcase`, {
          headers: { Authorization: `Bearer ${tok}` }, cache: "no-store"
        });
        if (r.ok) {
          const d = await r.json();
          if (d.url) {
            try {
              const u = new URL(d.url);
              const m = u.searchParams.get("m");
              const k = u.searchParams.get("applicationKey");
              if (m) modelId = m;
              if (k) applicationKey = k;
            } catch (_) { /* ignore */ }
          }
        }
      }
    } catch (_) { /* ignore */ }

    // DEFAULT_MODEL is a hardcoded fallback for local/prototype testing, completely
    // unrelated to any real building. If nothing above (building boot config, the
    // platform's own /matterport endpoint, or an admin override) actually resolved a
    // real model id for THIS building — e.g. the platform endpoint 404s/500s from a
    // transient network hiccup or cold-start — silently proceeding would load whatever
    // random model DEFAULT_MODEL happens to be, with no indication anything was wrong.
    // Fail loudly instead: showing an error is strictly better than showing the wrong
    // building's digital twin.
    if (modelId === DEFAULT_MODEL) {
      const err = new Error("Could not resolve this building's Matterport model — refusing to fall back to an unrelated default model. Check your connection and retry.");
      err.code = "model_unresolved";
      throw err;
    }

    return { modelId, applicationKey };
  }

  // ── Hybrid Dijkstra routing (for when route.sweep_ids is empty) ──────────────
  // Mirrors the algorithm in threed_nav.js so "Tour interior" can compute its
  // own sweep path from route.navPath when the server provides none.
  const RT_HOP_EXP = 1.35;
  const RT_FLOOR_STEP_M = 0.35;
  const RT_TELEPORT_HOP_M = 2.5;
  const RT_TELEPORT_DETOUR_MAX = 1.35;
  const RT_LEVEL_CHANGE_DETOUR_MAX = 8;
  const RT_LEVEL_CHANGE_DETOUR_ABS_M = 25;
  const RT_LEVEL_CHANGE_IMPROVEMENT = 1.05;
  const RT_STAIR_MIN_GRADE = 0.25;

  // NavMe Z-up {x=east,y=north,z=up} → Matterport Y-up
  function rtToMp(p) { return { x: +p.x, y: +(p.z || 0), z: -(+p.y) }; }

  function savedScan(sweeps,id){
    if(id==null)return null;
    return sweeps.find(s=>s.sid===String(id) || s.matterport_id===String(id) || s.aliases?.includes(String(id)));
  }
  function toCombinedLanding(p){return {x:p.x,y:p.z,z:-p.y};}
  function parseSweepEntries(vals) {
    const out = [];
    for (const sw of vals) {
      if (!sw || sw.enabled === false) continue;
      const sid = String(sw.id || sw.sid || sw.uuid || "");
      const pos = sw.position || (sw.pose && sw.pose.position) || sw.location;
      if (!sid || !pos) continue;
      const x = Number(pos.x), y = Number(pos.y), z = Number(pos.z);
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
      const nbRaw = sw.neighbors || sw.neighbours || [];
      const neighbours = [];
      if (Array.isArray(nbRaw)) {
        for (const n of nbRaw) {
          const nid = typeof n === "string" ? n : String((n && (n.id || n.sid)) || "");
          if (nid) neighbours.push(nid);
        }
      }
      const floorInfo = sw.floorInfo || {};
      out.push({ sid, landing:sw.captureSource && sw.floorPosition ? toCombinedLanding(sw.floorPosition) : null, position: { x, y, z }, neighbours, matterport_id: sw.matterport_id || null,
        aliases: Array.from(new Set([sw.id, sw.sid, sw.uuid].filter(v => typeof v === "string" && v))),
        native_floor_id: typeof floorInfo.id === "string" ? floorInfo.id : null,
        native_floor_sequence: Number.isFinite(floorInfo.sequence) ? floorInfo.sequence
          : Number.isFinite(sw.floor) ? sw.floor : null
      });
    }
    return out;
  }

  // Read full sweep data (positions + neighbours) from the SDK.
  // Model.getData() returns every sweep immediately and reliably — verified live (990
  // sweeps, available right after connect, no further waiting needed). Sweep.data (the
  // observable collection) was tried first originally, but its subscribe event never
  // actually fires in this environment/model — confirmed by direct testing, both via
  // object-form and function-form callbacks, with and without an early subscribe set up
  // right after connect (matching threed_nav.js's documented "emits once, early" pattern
  // for its own build/model) — so it's kept only as a last-resort fallback, not relied on.
  // Sweep positions don't change during a connection — re-fetching/re-parsing all of
  // them (990 for GCU) on every single POI click, arrow step, and walk hop was the real
  // cause of "point to point" lag and mobile CPU heat: the slowest fallback path even
  // sets up an SDK subscription and waits up to 8s. Cache per sdk instance so a fresh
  // connect (new object from connectSdk()) naturally invalidates it.
  let _sweepCache = null, _sweepCacheSdk = null;
  async function rtReadSweeps(sdk) {
    if (_sweepCacheSdk === sdk && _sweepCache) return _sweepCache;
    const result = await rtReadSweepsUncached(sdk);
    if (result.length) { _sweepCache = result; _sweepCacheSdk = sdk; }
    return result;
  }

  // Compact route-photo bridge for the lightweight mp=1 runtime. The public UI
  // previously found the nearest thumbnail through nav_graph.json; that graph is
  // intentionally absent from Matterport-only startup. Reuse Showcase's already
  // loaded sweep metadata instead, with the same NavMe Z-up coordinates expected
  // by ui.js, so no additional multi-megabyte graph download is needed.
  async function thumbnailSweepNodes() {
    if (!mpSdk) return [];
    const sweeps = await rtReadSweeps(mpSdk);
    return sweeps.map(s => ({
      // Published thumbnail filenames retain the source scan ID in both viewers.
      id: String(s.matterport_id || s.sid), kind: "sweep",
      x: s.position.x, y: -s.position.z, z: s.position.y,
      floor: sweepFloorId(s.position.y)
    }));
  }

  // Step images may only be captured from the existing, stationary Inside view.
  // Renderer.takeScreenShot has no offscreen camera/sweep parameter: never move
  // the visitor's camera, initialize an SDK, or create an iframe for coverage.
  const stepImageSessions = new WeakMap();
  const STEP_IMAGE_LIMIT = 16, STEP_IMAGE_BYTES = 3 * 1024 * 1024;
  const stepImageMissing = reason => ({ status: "missing", reason });
  function stepImageSession(sdk) {
    let session = stepImageSessions.get(sdk);
    if (!session) {
      session = { pending: new Map(), images: new Map(), bytes: 0 };
      stepImageSessions.set(sdk, session);
    }
    return session;
  }
  function stepImagePoint(p) {
    return p && ["x", "y", "z"].every(k => typeof p[k] === "number" && Number.isFinite(p[k]))
      ? { x: p.x, y: p.y, z: p.z } : null;
  }
  function stepImageDistance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }
  function stepImageAngle(a, b) { return Math.abs(((a - b + 540) % 360 + 360) % 360 - 180); }
  function stepImagePose(value) {
    const p = value && stepImagePoint(value.position), r = value && value.rotation;
    if (!p || !r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || typeof value.sweep !== "string") return null;
    return { sweep_id: value.sweep, position: sdkToModel(p), rotation: { pitch: r.x, yaw: r.y }, mode: value.mode,
      projection: value.projection ? Array.from(value.projection) : null };
  }
  function stepImagePoseMoved(a, b) {
    if (!a || !b || a.sweep_id !== b.sweep_id || a.mode !== b.mode
        || stepImageDistance(a.position, b.position) > 0.01
        || stepImageAngle(a.rotation.pitch, b.rotation.pitch) > 0.1
        || stepImageAngle(a.rotation.yaw, b.rotation.yaw) > 0.1) return true;
    const ap = a.projection, bp = b.projection;
    return !!(ap && bp && (ap.length !== bp.length || ap.some((v, i) => Math.abs(v - bp[i]) > 0.00001)));
  }
  function stepImageIdentity() {
    const wf = window.WF || {}, cfg = wf.cfg || {};
    return { building_slug: (wf.building && wf.building.slug) || cfg.slug || "", model_id: modelId };
  }
  function stepImageGuard(sdk) {
    const epoch = viewerEpoch, identity = viewerIdentity(), model = modelId;
    return () => mpSdk === sdk && viewerEpoch === epoch && modelId === model && viewerIdentity() === identity;
  }
  function stopStepImageSubscription(sub) {
    try {
      if (typeof sub === "function") sub();
      else if (sub && sub.cancel) sub.cancel();
      else if (sub && sub.unsubscribe) sub.unsubscribe();
    } catch (_) {}
  }
  function stepImageMonitor(sdk) {
    const state = { pose: null, sweep: null, phase: null, moved: false }, subscriptions = [], readers = [];
    const observe = (observable, accept) => {
      if (!observable) return;
      const refresh = () => { try { if (typeof observable.getLatest === "function") accept(observable.getLatest()); } catch (_) {} };
      readers.push(refresh); refresh();
      try { if (typeof observable.subscribe === "function") subscriptions.push(observable.subscribe(accept)); } catch (_) {}
    };
    observe(sdk.Camera && sdk.Camera.pose, value => {
      const next = stepImagePose(value);
      if (state.pose && stepImagePoseMoved(state.pose, next)) state.moved = true;
      state.pose = next;
    });
    observe(sdk.Sweep && sdk.Sweep.current, value => {
      const ids = value && [value.id, value.sid, value.uuid].filter(v => typeof v === "string" && v);
      const next = ids && ids.length ? { ids, enabled: value.enabled, native_floor_id: value.floorInfo && value.floorInfo.id } : null;
      if (state.sweep && (!next || !next.ids.some(id => state.sweep.ids.includes(id)))) state.moved = true;
      state.sweep = next;
    });
    observe(sdk.App && sdk.App.state, value => {
      const phase = value && value.phase;
      if (state.phase && phase !== state.phase) state.moved = true;
      state.phase = phase || null;
    });
    return { state, refresh() { readers.forEach(read => read()); }, stop() { subscriptions.forEach(stopStepImageSubscription); } };
  }
  async function stepImageMetadata(sdk, current) {
    if (!sdk.Model || typeof sdk.Model.getDetails !== "function") return stepImageMissing("model_unverified");
    let details, sweeps;
    try { [details, sweeps] = await Promise.all([sdk.Model.getDetails(), rtReadSweeps(sdk)]); }
    catch (_) { return stepImageMissing("model_unverified"); }
    if (!current()) return stepImageMissing("stale_context");
    if (!details || typeof details.sid !== "string") return stepImageMissing("model_unverified");
    if (details.sid !== modelId) return stepImageMissing("model_mismatch");
    if (!sweeps.length) return stepImageMissing("missing_sweep_data");
    return { status: "verified", sweeps: sweeps.map(sw => {
      const position = sdkToModel(sw.position), floor = sweepFloorId(sw.position.y);
      return { id: sw.sid, sweep_id: sw.sid, aliases: sw.aliases || [sw.sid], position,
        x: position.x, y: position.y, z: position.z,
        floor_id: floor == null ? null : String(floor),
        native_floor_id: sw.native_floor_id, native_floor_sequence: sw.native_floor_sequence };
    }) };
  }
  async function getStepImageContext() {
    const sdk = mpSdk;
    if (!sdk) return stepImageMissing("sdk_unavailable");
    const current = stepImageGuard(sdk), monitor = stepImageMonitor(sdk);
    try {
      const metadata = await stepImageMetadata(sdk, current);
      if (metadata.status !== "verified") return metadata;
      monitor.refresh();
      const pose = monitor.state.pose, sw = monitor.state.sweep;
      const active = pose && sw && metadata.sweeps.find(s => s.aliases.includes(pose.sweep_id)
        && s.aliases.some(id => sw.ids.includes(id)));
      return { status: "verified", ...stepImageIdentity(), generation: viewerEpoch,
        coordinate_system: "navme-z-up", sweeps: metadata.sweeps, pose,
        activeSweep: active ? active.sweep_id : null, position: pose ? pose.position : null,
        capture_supported: !!(sdk.Renderer && typeof sdk.Renderer.takeScreenShot === "function") };
    } finally { monitor.stop(); }
  }
  function stepImageBinding(value) {
    if (!value || typeof value.building_slug !== "string" || !value.building_slug
        || typeof value.model_id !== "string" || !value.model_id
        || typeof value.sweep_id !== "string" || !value.sweep_id
        || typeof value.floor_id !== "string" || !value.floor_id
        || !stepImagePoint(value.position) || !value.rotation
        || !Number.isFinite(value.rotation.pitch) || Math.abs(value.rotation.pitch) > 90
        || !Number.isFinite(value.rotation.yaw)) return null;
    return { building_slug: value.building_slug, model_id: value.model_id, sweep_id: value.sweep_id,
      floor_id: value.floor_id, position: stepImagePoint(value.position),
      rotation: { pitch: value.rotation.pitch, yaw: ((value.rotation.yaw + 540) % 360 + 360) % 360 - 180 } };
  }
  function stepImagePoseMatches(pose, binding, sweep) {
    return pose && ["mode.inside", "mode.panorama", "inside", "panorama"].includes(pose.mode)
      && sweep.aliases.includes(pose.sweep_id)
      && stepImageDistance(pose.position, binding.position) <= 0.1
      && stepImageAngle(pose.rotation.pitch, binding.rotation.pitch) <= 5
      && stepImageAngle(pose.rotation.yaw, binding.rotation.yaw) <= 5;
  }
  async function captureStepImage(value) {
    const binding = stepImageBinding(value);
    if (!binding) return stepImageMissing("invalid_binding");
    const sdk = mpSdk;
    if (!sdk) return stepImageMissing("sdk_unavailable");
    const session = stepImageSession(sdk), key = JSON.stringify(binding), epoch = viewerEpoch;
    const pendingKey = epoch + ":" + key;
    if (session.pending.has(pendingKey)) return session.pending.get(pendingKey);
    const task = captureStepImageCurrent(sdk, binding, session, key);
    session.pending.set(pendingKey, task);
    try { return await task; }
    finally { if (session.pending.get(pendingKey) === task) session.pending.delete(pendingKey); }
  }
  async function captureStepImageCurrent(sdk, binding, session, key) {
    const current = stepImageGuard(sdk), identity = stepImageIdentity();
    if (binding.building_slug !== identity.building_slug || binding.model_id !== identity.model_id) return stepImageMissing("model_mismatch");
    if (!sdk.Renderer || typeof sdk.Renderer.takeScreenShot !== "function") return stepImageMissing("capture_unsupported");
    if (playing || activeCameraMove) return stepImageMissing("viewer_moving");
    const monitor = stepImageMonitor(sdk), focus = focusGen, walk = walkGen;
    const stillCurrent = () => current() && focusGen === focus && walkGen === walk;
    let timer = null;
    try {
      const metadata = await stepImageMetadata(sdk, stillCurrent);
      if (metadata.status !== "verified") return metadata;
      const sweep = metadata.sweeps.find(sw => sw.aliases.includes(binding.sweep_id));
      if (!sweep) return stepImageMissing("missing_sweep");
      if (!sweep.floor_id) return stepImageMissing("unknown_floor");
      if (sweep.floor_id !== binding.floor_id) return stepImageMissing("floor_mismatch");
      if (stepImageDistance(sweep.position, binding.position) > 0.1) return stepImageMissing("pose_mismatch");
      const validate = () => {
        monitor.refresh();
        if (!stillCurrent()) return "stale_context";
        const state = monitor.state;
        if (state.moved || playing || activeCameraMove) return "viewer_moving";
        if (!state.pose) return "pose_unavailable";
        // Sweep.current's empty sid is the documented transition signal. Its
        // enabled flag also prevents Model.getData's older catalog from blessing
        // a subsequently disabled scan.
        if (!state.sweep || state.sweep.enabled !== true || !sweep.aliases.some(id => state.sweep.ids.includes(id))) return "viewer_moving";
        if (state.phase !== (((sdk.App && sdk.App.Phase) || {}).PLAYING || "appphase.playing")) return "viewer_not_ready";
        if (!stepImagePoseMatches(state.pose, binding, sweep)) return "pose_mismatch";
        return null;
      };
      let failure = validate();
      if (failure) return stepImageMissing(failure);
      await new Promise(resolve => { timer = setTimeout(resolve, 120); });
      clearTimeout(timer); timer = null;
      failure = validate();
      if (failure) return stepImageMissing(failure);
      if (session.images.has(key)) {
        const cached = session.images.get(key);
        session.images.delete(key); session.images.set(key, cached);
        return { status: "verified", image: { ...cached.image, position: { ...cached.image.position }, rotation: { ...cached.image.rotation } } };
      }
      const before = monitor.state.pose;
      const url = await Promise.race([
        sdk.Renderer.takeScreenShot({ width: 480, height: 270 }, { mattertags: false, sweeps: false }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("capture_timeout")), 3000); })
      ]);
      clearTimeout(timer); timer = null;
      failure = validate();
      if (failure) return stepImageMissing(failure);
      if (stepImagePoseMoved(before, monitor.state.pose)) return stepImageMissing("viewer_moving");
      if (typeof url !== "string" || url.length > 512 * 1024 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return stepImageMissing("capture_failed");
      const pose = monitor.state.pose;
      const image = { url, ...identity, sweep_id: binding.sweep_id, floor_id: sweep.floor_id,
        position: { ...pose.position }, rotation: { ...pose.rotation }, source: "sdk-current-view", verified: true };
      const bytes = url.length * 2;
      session.images.set(key, { image, bytes }); session.bytes += bytes;
      while (session.images.size > STEP_IMAGE_LIMIT || session.bytes > STEP_IMAGE_BYTES) {
        const oldest = session.images.keys().next().value;
        session.bytes -= session.images.get(oldest).bytes; session.images.delete(oldest);
      }
      return { status: "verified", image: { ...image, position: { ...image.position }, rotation: { ...image.rotation } } };
    } catch (_) { return stepImageMissing(stillCurrent() ? "capture_failed" : "stale_context"); }
    finally { clearTimeout(timer); monitor.stop(); }
  }

  async function rtReadSweepsUncached(sdk) {
    try {
      if (sdk && sdk.Model && typeof sdk.Model.getData === "function") {
        const d = await sdk.Model.getData();
        const parsed = parseSweepEntries((d && d.sweeps) || []);
        if (parsed.length) return parsed;
      }
    } catch (e) { console.warn("[MpPreview] Model.getData failed", e); }

    const sweepApi = sdk && sdk.Sweep;
    if (!sweepApi || !sweepApi.data) return [];

    // Direct dict read (the observable sometimes doubles as a keyed snapshot)
    try {
      const data = sweepApi.data;
      if (typeof data === "object" && !Array.isArray(data)) {
        const vals = Object.values(data).filter(v => v && typeof v === "object");
        const parsed = parseSweepEntries(vals);
        if (parsed.length) return parsed;
      }
    } catch (_) { /* ignore */ }

    // Subscribe, last resort
    let col = null, sub = null;
    try {
      await new Promise((resolve) => {
        try {
          sub = sweepApi.data.subscribe({
            onCollectionUpdated: (c) => { if (c) { col = c; resolve(); } },
            onChanged: () => {}
          });
        } catch (_) {
          try { sub = sweepApi.data.subscribe((c) => { if (c) { col = c; resolve(); } }); }
          catch (__) { resolve(); }
        }
        setTimeout(resolve, 8000);
      });
    } catch (_) { /* ignore */ }
    try {
      if (sub) { if (typeof sub === "function") sub(); else if (sub.cancel) sub.cancel(); }
    } catch (_) { /* ignore */ }
    if (!col) return [];
    let entries;
    if (Array.isArray(col)) entries = col;
    else if (typeof col.forEach === "function") { entries = []; col.forEach(v => entries.push(v)); }
    else entries = Object.values(col);
    return parseSweepEntries(entries);
  }

  function rtFramedSweep(rtSweeps, anchor, look) {
    // POI markers can sit slightly above or below the landing's camera height.
    // Prefer that local level before the general ground-to-camera height range,
    // which otherwise rejects a nearby landing and selects a higher stair scan.
    const localLevel = rtSweeps.filter(sw => Math.abs(sw.position.y-anchor.y) <= 0.8
      && Math.hypot(sw.position.x-anchor.x, sw.position.z-anchor.z) <= 3);
    const nearest = localLevel.length
      ? localLevel.reduce((best, sw) => !best ||
          Math.hypot(sw.position.x-anchor.x, sw.position.z-anchor.z) <
          Math.hypot(best.position.x-anchor.x, best.position.z-anchor.z) ? sw : best, null)
      : rtNearestSweep(rtSweeps, anchor);
    if (!nearest || !look) return nearest;
    const distance = p => Math.hypot(p.position.x-look.x, p.position.z-look.z);
    // Keep an already usable close view. Only step back when almost on the POI.
    if (distance(nearest) >= 1.2) return nearest;
    const linked = new Set((nearest.neighbours || []).map(String));
    let best = nearest, bestScore = Infinity;
    for (const sw of rtSweeps) {
      if (!linked.has(String(sw.sid)) || Math.abs(sw.position.y-nearest.position.y) > 0.8) continue;
      const d = distance(sw);
      const step = Math.hypot(sw.position.x-nearest.position.x, sw.position.z-nearest.position.z);
      // A small local stand-back, never a distant scan across the room.
      if (d < 1.2 || d > 3 || step > 2.5) continue;
      const score = Math.abs(d-1.8) + step*0.2;
      if (score < bestScore) { best = sw; bestScore = score; }
    }
    return best;
  }

  function rtDist3(a, b) {
    const dx = a.position.x - b.position.x, dy = a.position.y - b.position.y, dz = a.position.z - b.position.z;
    return Math.sqrt(dx*dx + dy*dy + dz*dz);
  }

  function rtNearestSweep(rtSweeps, p) {
    let best = null, bestD = Infinity;
    for (const s of rtSweeps) {
      const rise = s.position.y - p.y;
      if (rise < -0.3 || rise > 2.8) continue;
      const dx = s.position.x - p.x, dz = s.position.z - p.z;
      const d = Math.sqrt(dx*dx + dz*dz);
      if (d < bestD) { bestD = d; best = s; }
    }
    if (best) return best;
    bestD = Infinity;
    for (const s of rtSweeps) {
      const dx = s.position.x - p.x, dy = s.position.y - p.y, dz = s.position.z - p.z;
      const d = Math.sqrt(dx*dx + dz*dz) + Math.abs(dy) * 0.15;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  function rtIsLevelChange(ay, by, ax, az, bx, bz) {
    const dy = Math.abs(by - ay);
    if (dy <= RT_FLOOR_STEP_M) return false;
    const horiz = Math.sqrt((bx-ax)*(bx-ax) + (bz-az)*(bz-az));
    if (horiz < 0.1) return true;
    return dy / horiz >= RT_STAIR_MIN_GRADE;
  }

  function rtSweepsCrossLevels(u, v) {
    return rtIsLevelChange(u.position.y, v.position.y, u.position.x, u.position.z, v.position.x, v.position.z);
  }

  function rtCollapseLoops(ids) {
    const out = [], seenAt = {};
    for (const id of ids) {
      if (seenAt[id] !== undefined) {
        const prior = seenAt[id];
        out.length = prior + 1;
        for (const k in seenAt) { if (seenAt[k] > prior) delete seenAt[k]; }
      } else {
        seenAt[id] = out.length;
        out.push(id);
      }
    }
    return out;
  }

  function rtPointSegDistSq(p, a, b) {
    const abx = b.position.x-a.position.x, aby = b.position.y-a.position.y, abz = b.position.z-a.position.z;
    const lenSq = abx*abx + aby*aby + abz*abz;
    let t = 0;
    if (lenSq > 1e-9) {
      t = ((p.position.x-a.position.x)*abx + (p.position.y-a.position.y)*aby + (p.position.z-a.position.z)*abz) / lenSq;
      t = Math.max(0, Math.min(1, t));
    }
    const cx = a.position.x + abx*t - p.position.x;
    const cy = a.position.y + aby*t - p.position.y;
    const cz = a.position.z + abz*t - p.position.z;
    return cx*cx + cy*cy + cz*cz;
  }

  function rtInsertSkippedSweeps(ids, rtSweeps, byId) {
    if (ids.length < 2) return ids;
    const maxR2 = 1.6 * 1.6;
    let route = ids.slice();
    for (let pass = 0; pass < 3; pass++) {
      const out = [route[0]]; let added = 0;
      for (let i = 1; i < route.length; i++) {
        const u = byId[route[i-1]], v = byId[route[i]];
        if (!u || !v) { out.push(route[i]); continue; }
        if (Math.abs(v.position.y - u.position.y) > RT_FLOOR_STEP_M) { out.push(route[i]); continue; }
        const onRoute = {};
        for (const x of route) onRoute[x] = true;
        const between = [];
        for (const cand of rtSweeps) {
          if (onRoute[cand.sid]) continue;
          if (!u.neighbours.includes(cand.sid) || !cand.neighbours.includes(v.sid)) continue;
          if (rtPointSegDistSq(cand, u, v) > maxR2) continue;
          const ax = v.position.x-u.position.x, ay = v.position.y-u.position.y, az = v.position.z-u.position.z;
          const len2 = ax*ax+ay*ay+az*az;
          if (len2 <= 1e-9) continue;
          const t = ((cand.position.x-u.position.x)*ax+(cand.position.y-u.position.y)*ay+(cand.position.z-u.position.z)*az)/len2;
          if (t <= 0.02 || t >= 0.98) continue;
          between.push({ id: cand.sid, t });
        }
        between.sort((a, b) => a.t - b.t);
        for (const bw of between) { out.push(bw.id); added++; }
        out.push(route[i]);
      }
      route = out;
      if (!added) break;
    }
    return route;
  }

  function rtPlanLegByDistance(u, v, byId) {
    const best = {}, prev = {}, seen = {};
    best[u.sid] = 0;
    for (;;) {
      let curId = null, curCost = Infinity;
      for (const id in best) { if (!seen[id] && best[id] < curCost) { curCost = best[id]; curId = id; } }
      if (!curId || curId === v.sid) break;
      seen[curId] = true;
      const cur = byId[curId]; if (!cur) continue;
      for (const nId of cur.neighbours) {
        if (seen[nId]) continue;
        const nb = byId[nId]; if (!nb) continue;
        if (curId === u.sid && nId === v.sid) continue;
        const c = curCost + rtDist3(cur, nb);
        if (best[nId] === undefined || c < best[nId]) { best[nId] = c; prev[nId] = curId; }
      }
    }
    if (best[v.sid] === undefined) return [];
    const leg = [];
    for (let id = v.sid; id !== undefined && id !== u.sid; id = prev[id]) leg.unshift(id);
    return leg;
  }

  function rtPlanLegByLeastClimb(u, v, byId) {
    function better(a, b) { if (!b) return true; if (Math.abs(a.rise-b.rise) > 1e-6) return a.rise < b.rise; return a.dist < b.dist; }
    const best = {}, prev = {}, seen = {};
    best[u.sid] = { rise: 0, dist: 0 };
    for (;;) {
      let curId = null, curLabel = null;
      for (const id in best) { if (!seen[id] && better(best[id], curLabel)) { curLabel = best[id]; curId = id; } }
      if (!curId || curId === v.sid) break;
      seen[curId] = true;
      const cur = byId[curId]; if (!cur) continue;
      for (const nId of cur.neighbours) {
        if (seen[nId]) continue;
        const nb = byId[nId]; if (!nb) continue;
        if (curId === u.sid && nId === v.sid) continue;
        const label = { rise: Math.max(curLabel.rise, Math.abs(nb.position.y - cur.position.y)), dist: curLabel.dist + rtDist3(cur, nb) };
        if (better(label, best[nId] || null)) { best[nId] = label; prev[nId] = curId; }
      }
    }
    if (!best[v.sid]) return [];
    const leg = [];
    for (let id = v.sid; id !== undefined && id !== u.sid; id = prev[id]) leg.unshift(id);
    return leg;
  }

  function rtPlanLegMostScanPoints(u, v, rtSweeps, byId, maxDist) {
    const dir = v.position.y >= u.position.y ? 1 : -1;
    const loY = Math.min(u.position.y, v.position.y) - 0.3;
    const hiY = Math.max(u.position.y, v.position.y) + 0.3;
    const nodes = rtSweeps.filter(n => n.position.y >= loY && n.position.y <= hiY);
    nodes.sort((a, b) => dir*(a.position.y-b.position.y) || (a.sid<b.sid?-1:a.sid>b.sid?1:0));
    const rank = {};
    nodes.forEach((n, r) => { rank[n.sid] = r; });
    if (rank[u.sid] === undefined || rank[v.sid] === undefined) return [];
    const best = {};
    best[u.sid] = { count: 0, dist: 0 };
    for (const node of nodes) {
      const cur = best[node.sid]; if (!cur) continue;
      for (const nId of node.neighbours) {
        const nb = byId[nId]; if (!nb || rank[nId] === undefined) continue;
        if (rank[nId] <= rank[node.sid]) continue;
        const d = cur.dist + rtDist3(node, nb);
        if (d > maxDist) continue;
        const cand = { count: cur.count+1, dist: d, prev: node.sid };
        const ex = best[nId];
        if (!ex || cand.count > ex.count || (cand.count === ex.count && cand.dist < ex.dist)) best[nId] = cand;
      }
    }
    if (!best[v.sid]) return [];
    const leg = [];
    for (let id = v.sid; id !== undefined && id !== u.sid; id = best[id] && best[id].prev) {
      leg.unshift(id);
      if (leg.length > nodes.length) return [];
    }
    return leg;
  }

  function rtRepairTeleports(ids, rtSweeps, byId) {
    if (ids.length < 2) return ids;
    const out = [ids[0]];
    for (let i = 1; i < ids.length; i++) {
      const u = byId[ids[i-1]], v = byId[ids[i]];
      if (!u || !v) { out.push(ids[i]); continue; }
      const direct = rtDist3(u, v);
      const dy = Math.abs(v.position.y - u.position.y);
      const crossesLevels = rtSweepsCrossLevels(u, v);
      if (!crossesLevels && direct <= RT_TELEPORT_HOP_M) { out.push(ids[i]); continue; }
      const budget = crossesLevels
        ? Math.min(direct * RT_LEVEL_CHANGE_DETOUR_MAX, direct + RT_LEVEL_CHANGE_DETOUR_ABS_M)
        : direct * RT_TELEPORT_DETOUR_MAX;
      let leg = [];
      if (crossesLevels) {
        leg = rtPlanLegMostScanPoints(u, v, rtSweeps, byId, budget);
        if (leg.length <= 1) leg = rtPlanLegByLeastClimb(u, v, byId);
      } else {
        leg = rtPlanLegByDistance(u, v, byId);
      }
      if (leg.length <= 1) { out.push(ids[i]); continue; }
      let legDist = 0, legRise = 0, prev = u;
      for (const sid of leg) {
        const node = byId[sid]; if (!node) continue;
        legDist += rtDist3(prev, node);
        legRise = Math.max(legRise, Math.abs(node.position.y - prev.position.y));
        prev = node;
      }
      if (legDist > budget) { out.push(ids[i]); continue; }
      if (crossesLevels && legRise > dy * RT_LEVEL_CHANGE_IMPROVEMENT) { out.push(ids[i]); continue; }
      const already = {}, upcoming = {};
      for (const id of out) already[id] = true;
      for (let b = i+1; b < ids.length; b++) upcoming[ids[b]] = true;
      let doublesBack = false;
      for (let m = 0; m < leg.length-1; m++) { if (already[leg[m]] || upcoming[leg[m]]) { doublesBack=true; break; } }
      if (doublesBack) { out.push(ids[i]); continue; }
      for (const sid of leg) out.push(sid);
    }
    return rtCollapseLoops(out);
  }

  function rtDijkstra(fromSid, toSid, rtSweeps, byId) {
    if (fromSid === toSid) return [fromSid];
    const best = {}, prev = {}, unvisited = {};
    for (const s of rtSweeps) unvisited[s.sid] = true;
    best[fromSid] = 0;
    for (;;) {
      let curId = null, curCost = Infinity;
      for (const id in unvisited) {
        if (best[id] !== undefined && best[id] < curCost) { curCost = best[id]; curId = id; }
      }
      if (!curId || curId === toSid) break;
      delete unvisited[curId];
      const cur = byId[curId]; if (!cur) continue;
      for (const nId of cur.neighbours) {
        if (!unvisited[nId]) continue;
        const nb = byId[nId]; if (!nb) continue;
        const cost = curCost + Math.pow(rtDist3(cur, nb), RT_HOP_EXP);
        if (best[nId] === undefined || cost < best[nId]) { best[nId] = cost; prev[nId] = curId; }
      }
    }
    if (best[toSid] === undefined) return [];
    const raw = [];
    for (let id = toSid; id !== undefined; id = prev[id]) {
      raw.unshift(id);
      if (id === fromSid) break;
    }
    return raw;
  }

  // Sample stops from navPath: FROM + up to (maxTurns) sharpest turns + gap-fillers every
  // maxGapM along long straight runs (so a long corridor isn't one giant uninterrupted jump)
  // + TO. maxTotal is a safety cap — thins evenly (keeping FROM/TO) if gap-filling overshoots.
  function rtSampleKeyPoints(pts, maxTurns, maxGapM, maxTotal) {
    if (pts.length <= 2) return pts.slice();
    // Score every interior point by how sharp the turn is (1 - dot product).
    const scored = [];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
      const dx1 = cur.x - prev.x, dy1 = cur.y - prev.y;
      const dx2 = next.x - cur.x,  dy2 = next.y - cur.y;
      const len1 = Math.sqrt(dx1*dx1 + dy1*dy1);
      const len2 = Math.sqrt(dx2*dx2 + dy2*dy2);
      if (len1 < 0.5 || len2 < 0.5) continue;
      const dot = (dx1*dx2 + dy1*dy2) / (len1 * len2);
      const sharpness = 1 - dot; // 0 = straight, 2 = U-turn
      // Keep route stops for turns of about 16° or more (10° lower than the
      // previous ~26° threshold), then snap each retained point to a real sweep.
      if (sharpness > 1 - Math.cos(16 * Math.PI / 180)) scored.push({ pt: pts[i], sharpness, i });
    }
    scored.sort((a, b) => b.sharpness - a.sharpness);
    const keptIdx = new Set(scored.slice(0, maxTurns).map(s => s.i));
    keptIdx.add(0);
    keptIdx.add(pts.length - 1);

    // Fill long straight gaps so no single hop spans more than maxGapM metres.
    if (maxGapM > 0) {
      let acc = 0;
      for (let i = 1; i < pts.length - 1; i++) {
        const a = pts[i - 1], b = pts[i];
        acc += Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + ((b.z || 0) - (a.z || 0)) ** 2);
        if (keptIdx.has(i)) { acc = 0; continue; }
        if (acc >= maxGapM) { keptIdx.add(i); acc = 0; }
      }
    }

    let orderedIdx = [...keptIdx].sort((a, b) => a - b);
    // Safety cap — thin evenly (always keeping first/last) if gap-filling overshot.
    if (maxTotal && orderedIdx.length > maxTotal) {
      const stride = (orderedIdx.length - 1) / (maxTotal - 1);
      const thinned = [];
      for (let k = 0; k < maxTotal; k++) thinned.push(orderedIdx[Math.round(k * stride)]);
      orderedIdx = [...new Set(thinned)];
    }
    return orderedIdx.map(i => pts[i]);
  }

  // Build stops in distance order along the actual walking path. A nearby scan
  // in another corridor is ineligible when reaching it would require a detour.
  function navmeRouteStops(points, sweeps, canReach, instructions=[], strictStepFree=false, elevatorLinks=[]) {
    const maxLeg = 18, corridorWidth = 2;
    const path = [points[0]], distances = [0], bends = [];
    for (const p of points.slice(1)) {
      const a = path.at(-1), length = Math.hypot(p.x-a.x,p.y-a.y,p.z-a.z);
      if (length < .01) continue;
      path.push(p); distances.push(distances.at(-1)+length);
    }
    if (path.length < 2) return {nodes:[], ground:path};
    for (let i=1; i<path.length-1; i++) {
      const a=path[i-1], b=path[i], c=path[i+1];
      const x=b.x-a.x, y=b.y-a.y, u=c.x-b.x, w=c.y-b.y;
      if (Math.hypot(x,y)<.01 || Math.hypot(u,w)<.01) continue;
      const angle=Math.atan2(x*w-y*u,x*u+y*w)*180/Math.PI;
      if (Math.abs(angle)<20) continue;
      // Match guidance's +20-degree classification bias at the same vertex.
      if (Math.abs(angle)+20>=20) bends.push(distances[i]);
    }
    const candidates=[];
    // Only nearby scans can pass the eight-metre corridor test below.
    const cells=new Map(), size=16;
    for(const sw of sweeps){
      const key=Math.floor(sw.position.x/size)+','+Math.floor(-sw.position.z/size);
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push(sw);
    }
    function nearby(a,b){
      const loX=Math.floor((Math.min(a.x,b.x)-8)/size), hiX=Math.floor((Math.max(a.x,b.x)+8)/size);
      const loY=Math.floor((Math.min(a.y,b.y)-8)/size), hiY=Math.floor((Math.max(a.y,b.y)+8)/size);
      if((hiX-loX+1)*(hiY-loY+1)>cells.size)return sweeps;
      const found=[];
      for(let x=loX;x<=hiX;x++)for(let y=loY;y<=hiY;y++){
        const cell=cells.get(x+','+y);
        if(cell)found.push(...cell);
      }
      return found;
    }
    for (let i=1; i<path.length; i++) {
      const a=path[i-1], b=path[i], dx=b.x-a.x, dy=b.y-a.y, dz=b.z-a.z;
      const horizontal=dx*dx+dy*dy;
      for (const sw of nearby(a,b)) {
        const {x,y:eye,z}=sw.position;
        const t=horizontal ? Math.max(0,Math.min(1,((x-a.x)*dx+(-z-a.y)*dy)/horizontal)) : 0;
        const foot={x:a.x+t*dx,y:a.y+t*dy,z:a.z+t*dz};
        const offset=Math.hypot(x-foot.x,-z-foot.y);
        const endpoint=(i===1 && t===0)||(i===path.length-1 && t===1);
        if(offset>(endpoint?5:8) || eye-foot.z< -1.2 || eye-foot.z>2.8)continue;
        candidates.push({sw,foot,offset,at:distances[i-1]+t*(distances[i]-distances[i-1])});
      }
    }
    function pick(target,min,max,exclude=[],endpoint=false,preferred=null,maxOffset=corridorWidth) {
      const score=c=>Math.hypot(c.at-target,c.offset*1.5);
      const eligible=candidates.filter(c=>c.at>=min && c.at<=max && (endpoint || c.offset<=maxOffset) && !exclude.includes(c.sw.sid));
      const matches=c=>preferred!=null && [c.sw.sid,c.sw.matterport_id,...(c.sw.aliases||[])].some(id=>id!=null && String(id)===String(preferred));
      eligible.sort((a,b)=>Number(matches(b))-Number(matches(a)) || score(a)-score(b));
      for(const c of eligible) {
        if(c.reachable==null)c.reachable=canReach(c);
        if(c.reachable)return c;
      }
      return null;
    }
    function onPath(at) {
      let i=1;
      while(i<path.length-1 && distances[i]<at)i++;
      const t=(at-distances[i-1])/(distances[i]-distances[i-1]);
      const a=path[i-1],b=path[i];
      return {at,foot:{x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:a.z+t*(b.z-a.z)}};
    }
    // Guidance carries the original Recast vertex, including stair and entrance
    // instructions that have no horizontal bend. Keep distinct visits on loops.
    const instructionAt=new Map();
    for(const step of instructions){
      if(!step || step.type==="walk")continue;
      const ctx=step.image_context;
      const point=points[ctx?.path_index ?? step.i] || step.pt ||
        (step.point && {x:step.point.x,y:-step.point.z,z:step.point.y});
      if(!point)continue;
      const sourceIndex=ctx?.path_index ?? step.i;
      let index=Number.isInteger(sourceIndex)?path.indexOf(points[sourceIndex]):-1;
      if(index<0)index=path.findIndex(p=>Math.hypot(p.x-point.x,p.y-point.y,p.z-point.z)<.02);
      if(index>=0)instructionAt.set(distances[index],step);
    }
    // Both ends of every elevator connection are mandatory photographed stops.
    // Match in route order so the same logic works for upward and downward rides.
    const elevatorLandings=new Map();
    const nearLanding=(p,q)=>Math.hypot(p.x-q.x,p.y+q.z,p.z-q.y)<.65;
    for(let j=1;j<path.length;j++){
      if(!elevatorLinks.some(l=>(nearLanding(path[j-1],l.from)&&nearLanding(path[j],l.to))
        ||(nearLanding(path[j-1],l.to)&&nearLanding(path[j],l.from))))continue;
      elevatorLandings.set(distances[j-1],path[j-1]);
      elevatorLandings.set(distances[j],path[j]);
    }
    function landingScan(at,foot){
      const eligible=sweeps.map(sw=>({sw,foot,at,
        offset:Math.hypot(sw.position.x-foot.x,-sw.position.z-foot.y)}))
        .filter(c=>c.offset<=6 && Math.abs((c.sw.landing||c.sw.position).y-foot.z)<=.65)
        .sort((a,b)=>a.offset-b.offset);
      return eligible.find(canReach)||null;
    }
    const length=distances.at(-1),stops=[];
    // A short lobby approach can fit entirely inside the usual 18 m leg.
    // Schedule a photograph before the shaft, even on a gently rounded turn.
    const approachStops=[];
    for(let i=1;i<path.length;i++){
      const p=path[i];
      if(Math.abs(p.z-path[0].z)>1.5)break;
      if(Math.hypot(p.x-176.5,p.y-22.9)>4)continue;
      if(distances[i]>=8 && distances[i]<=30 && (strictStepFree || Math.hypot(path.at(-1).x-176.5,path.at(-1).y-22.9)<4)){
        const mid=distances[i]/2;
        if(!bends.some(d=>Math.abs(d-mid)<2))approachStops.push(mid);
      }
      break;
    }
    const guided=[...instructionAt.keys()];
    const targets=[...new Set([0,...approachStops,...bends.filter(d=>guided.every(g=>Math.abs(g-d)>.8)),...guided,...elevatorLandings.keys(),length])].sort((a,b)=>a-b);
    for(let i=0;i<targets.length;i++) {
      const t=targets[i], endpoint=i===0 || i===targets.length-1;
      const lo=i?Math.max((targets[i-1]+t)/2,t-4):0;
      const hi=i+1<targets.length?Math.min((targets[i+1]+t)/2,t+4):length;
      const landing=elevatorLandings.get(t);
      const step=instructionAt.get(t)||(landing?{type:'elevator'}:null);
      const pauseAtBend=bends.some(at=>Math.abs(at-t)<.001);
      const c=landing?landingScan(t,landing):pick(t,lo,hi,[],endpoint,step?.sweep ?? step?.image_context?.sweep_candidate);
      if((step || pauseAtBend) && c && c.sw.sid===stops.at(-1)?.sw?.sid){stops.at(-1).instruction=true;continue;}
      if(c && c.sw.sid!==stops.at(-1)?.sw?.sid)stops.push({...c,instruction:!!step || pauseAtBend});
      else if(!endpoint && (!c || Math.abs(stops.at(-1).at-t)>1))stops.push({...onPath(t),instruction:!!step || pauseAtBend});
      else if(!c && endpoint && !strictStepFree){
        // The tour must enter and finish at a real photograph.
        const sw=rtNearestSweep(sweeps,rtToMp(path[i===0?0:path.length-1]));
        if(sw)stops.push({...onPath(t),sw,instruction:!!step});
      }
      else if(!c && endpoint)stops.push({...onPath(t),instruction:!!step});
    }
    function split(a,b) {
      if(b.at-a.at<=maxLeg)return [];
      const middle=(a.at+b.at)/2;
      const c=pick(middle,a.at+1,b.at-1,[a.sw?.sid,b.sw?.sid],false,null,strictStepFree?2:8) || onPath(middle);
      return [...split(a,c),c,...split(c,b)];
    }
    const ordered=[];
    for(const stop of stops){
      if(ordered.length)ordered.push(...split(ordered.at(-1),stop));
      ordered.push(stop);
    }
    function inspectionScan(stop){
      const p=stop.foot;
      const nearby=sweeps.map(sw=>({sw,foot:p,offset:Math.hypot(sw.position.x-p.x,-sw.position.z-p.y)}))
        .filter(c=>c.offset<=(strictStepFree?2:18) && c.sw.position.y-p.z>=-1.2 && c.sw.position.y-p.z<=2.8)
        .sort((a,b)=>a.offset-b.offset);
      return nearby.find(canReach)?.sw.sid;
    }
    const ground=[], nodes=[];
    let vertex=0;
    for(const c of ordered){
      while(vertex<path.length && distances[vertex]<c.at-.001)ground.push(path[vertex++]);
      if(vertex<path.length && Math.abs(distances[vertex]-c.at)<=.001)vertex++;
      if(c.sw){
        const {x,y,z}=c.sw.position;
        nodes.push({id:c.sw.sid,x,y:-z,z:y,routeIndex:ground.length,instruction:!!c.instruction});
      }
      const photoId=!c.sw && c.instruction?inspectionScan(c):undefined;
      ground.push({...c.foot,scanId:c.sw?.sid,pause:!c.sw,holdMs:c.instruction?1400:300,photoId});
    }
    return {nodes,ground};
  }

  // Fill long camera legs after applying route edits. Search along the actual
  // walking polyline so bends do not hide photos far from the endpoint chord.
  function addDistanceStops(nodes,ground,sweeps,excluded,stepFree){
    const spacing=20.1168;
    const reserved=new Set(nodes.map(n=>String(n.id)));
    const result=[],insertions=new Map();
    for(const end of nodes){
      const start=result.at(-1);
      if(start && end.routeIndex>start.routeIndex && Math.hypot(end.x-start.x,end.y-start.y,end.z-start.z)>spacing){
        const path=[start,...ground.slice(start.routeIndex+1,end.routeIndex),end];
        let travelled=0,target=spacing;
        for(let i=1;i<path.length;i++){
          const a=path[i-1],b=path[i],dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,length=Math.hypot(dx,dy,dz);
          let lastAlong=0;
          while(target<=travelled+length && length>0){
            const t=(target-travelled)/length;
            target+=spacing/3;
            const foot={x:a.x+t*dx,y:a.y+t*dy,z:a.z+t*dz};
            const previous=result.at(-1);
            if(Math.hypot(foot.x-previous.x,foot.y-previous.y)<spacing*.78 ||
               Math.hypot(foot.x-end.x,foot.y-end.y)<spacing*.4)continue;
            const candidates=[];
            for(const sw of sweeps){
              const id=String(sw.sid),p=sw.landing||sw.position,offset=Math.hypot(p.x-foot.x,-p.z-foot.y);
              if(offset>(stepFree?2:15) || reserved.has(id) || excluded?.has(id) || Math.abs(p.y-foot.z)>(stepFree ? .65 : 2.8))continue;
              // A nearby panorama may be behind the last stop or past the bend.
              const along=((p.x-a.x)*dx+(-p.z-a.y)*dy+(p.y-a.z)*dz)/length;
              if(along<=lastAlong || along>=length)continue;
              candidates.push({sw,offset,along});
            }
            candidates.sort((u,v)=>u.offset-v.offset);
            for(const {sw,offset,along} of candidates){
              const p=sw.landing||sw.position;
              // Validate the scan against the interpolated route elevation.
              const anchor=rtToMp(foot);
              if(Math.abs(anchor.y-p.y)>(stepFree ? .65 : 1))continue;
              const link=window.WFNavmeshRoute.route(anchor,p,{shape:false});
              if(!link.ok || link.partial || link.end_gap_m>.75 || link.start_gap_m>.75 || link.length_m>offset+2)continue;
              const index=start.routeIndex+i;
              const node={id:sw.sid,x:p.x,y:-p.z,z:p.y,routeIndex:index,instruction:false};
              result.push(node);
              lastAlong=along;
              if(!insertions.has(index))insertions.set(index,[]);
              insertions.get(index).push({node,point:{...foot,scanId:sw.sid,photoId:sw.sid,pause:true,holdMs:350}});
              reserved.add(String(sw.sid));
              break;
            }
          }
          travelled+=length;
        }
      }
      result.push(end);
    }
    if(!insertions.size)return;
    const rebuilt=[],indices=[];
    for(let i=0;i<ground.length;i++){
      for(const {node,point} of insertions.get(i)||[]){
        node.routeIndex=rebuilt.length;
        rebuilt.push(point);
      }
      indices[i]=rebuilt.length;
      rebuilt.push(ground[i]);
    }
    for(const n of nodes)n.routeIndex=indices[n.routeIndex];
    ground.splice(0,ground.length,...rebuilt);
    nodes.splice(0,nodes.length,...result);
  }

  function removeOpeningBacktrack(nodes,ground,router){
    while(nodes.length>2){
      const [start,near,next]=nodes;
      const ax=near.x-start.x,ay=near.y-start.y;
      const bx=next.x-near.x,by=next.y-near.y;
      const first=Math.hypot(ax,ay),second=Math.hypot(bx,by);
      if(first>8 || second<.1 || Math.abs(near.z-start.z)>.75 ||
         Math.abs(next.z-start.z)>Math.max(.75,second*.12) ||
         (first>.05 && (ax*bx+ay*by)/(first*second)>-.7))break;
      const direct=Math.hypot(next.x-start.x,next.y-start.y,next.z-start.z);
      const link=router.route({x:start.x,y:start.z,z:-start.y},
        {x:next.x,y:next.z,z:-next.y},{shape:false});
      if(!link.ok || link.partial || link.start_gap_m>.5 || link.end_gap_m>.5 ||
         link.length_m>direct+1)break;
      for(let j=start.routeIndex+1;j<next.routeIndex;j++){
        const point=ground[j];
        if(!point)continue;
        delete point.scanId;delete point.photoId;delete point.holdMs;
        point.pause=false;
      }
      nodes.splice(1,1);
    }
  }

  function savedScanRouteKey(slug, model, route) {
    const profile = route.routing_profile === 'step_free' || route._stepFree ? 'step_free' : 'default';
    const points = route.navPath || route.smoothed || route.nodes || [];
    // Bind to the directed walking path, not its auto-generated camera stops.
    // Geometry changes intentionally require a new edit, preventing old stops
    // from carrying visitors onto a different mesh route.
    const geometry = JSON.stringify(points.map(p => [p.x,p.y,p.z || 0]));
    let hash = 2166136261;
    for (let i=0;i<geometry.length;i++) hash = Math.imul(hash ^ geometry.charCodeAt(i),16777619);
    return 'navme-route-scans:v2:' + JSON.stringify([slug,model,profile,
      route._fromPoi?.id || null,route._toPoi?.id || route.toPoi || null,
      points.length,(hash >>> 0).toString(16)]);
  }

  async function editPreviewScans(nodes, scans, route, sdk) {
    if (!navmeTourUrl) return;
    const slug = window.WF?.building?.slug || new URLSearchParams(location.search).get('b');
    const key = savedScanRouteKey(slug,modelId,route);
    const legacyKey = 'navme-route-scans:' + JSON.stringify([slug,modelId,route.routing_profile,route._stepFree,nodes.map(n=>n.id)]);
    const profile = route.routing_profile === 'step_free' || route._stepFree ? 'step_free' : 'default';
    let copies = window.WFNav?.routeScanCopies || {};
    if (window.WFNav?.refreshRouteScanCopies) {
      try { copies = await window.WFNav.refreshRouteScanCopies(slug,profile); }
      catch (error) { console.warn('[Scanpoints] Using last loaded saved stops:',error.message); }
    }
    const {readCombinedScans}=await import('/combined-scanpoints.js?v=publish-local2');
    const combined=await readCombinedScans(key);
    let saved = copies[key] || copies[legacyKey];
    // Minor path differences across deployments can change the geometry hash.
    // Reuse only an unambiguous edit for the same directed POIs and profile,
    // whose saved anchors still lie along this walking path.
    if (route._fromPoi?.id && route._toPoi?.id) {
      const prefix='navme-route-scans:v2:';
      const identity=JSON.parse(key.slice(prefix.length)).slice(0,5);
      // Path sampling can differ between the hosted viewer and Studio. An
      // anchor between two mesh vertices is still on that corridor.
      function alongPath(anchor){
        if(!anchor)return false;
        return tourGroundPath.some((a,i)=>{
          const b=tourGroundPath[i+1]||a;
          const dx=b.x-a.x,dy=b.y-a.y,dz=(b.z||0)-(a.z||0);
          const x=anchor.x-a.x,y=anchor.y-a.y,z=anchor.z-(a.z||0);
          const t=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz||1)));
          return Math.abs(z-t*dz)<1 && Math.hypot(x-t*dx,y-t*dy)<=3;
        });
      }
      const matches=Object.entries(copies).filter(([k,copy])=>{
        if(!k.startsWith(prefix)||copy?.version!==2||!copy.stops?.length)return false;
        try{
          const parts=JSON.parse(k.slice(prefix.length));
          return identity.every((v,i)=>v===parts[i]) && (k===key || copy.stops.every(s=>alongPath(s.anchor)));
        }catch{return false;}
      }).map(([,copy])=>copy);
      const dated=matches.filter(copy=>Number.isFinite(copy.savedAt)).sort((a,b)=>b.savedAt-a.savedAt);
      if(dated.length && dated[0].savedAt!==dated[1]?.savedAt)saved=dated[0];
      else if(!saved && matches.length===1)saved=matches[0];
    }
    // An explicit edit belongs to this directed POI pair, even when the
    // hosted router samples the same journey with different mesh vertices.
    const pair=JSON.parse(key.slice('navme-route-scans:v2:'.length)).slice(0,5);
    if(pair[3]!=null && pair[4]!=null){
      const latest=copies['navme-route-scans:latest:'+JSON.stringify(pair)];
      if(typeof latest==='string' && copies[latest]?.stops?.length)saved=copies[latest];
    }
    saved = combined || saved || {};
    const editor = new URLSearchParams(location.search).has('editScans');
    if (!editor && !Object.keys(saved).length) return;
    const byId = new Map(scans.map(s=>[String(s.sid),s]));
    const original = nodes.map(n=>String(n.id));
    const baseGround=tourGroundPath;
    // The mesh defines walking directions. A preview stop is an authored camera
    // position and may stand back from the route for a better view.
    function cameraAnchor(id,hint){
      const scan=byId.get(String(id));
      if(!scan)return hint;
      let best=hint, score=Infinity;
      baseGround.forEach((p,i)=>{
        const d=Math.hypot(p.x-scan.position.x,p.y+scan.position.z,(p.z??0)-scan.position.y);
        if(d<score || (d===score && Math.abs(i-hint)<Math.abs(best-hint))){score=d;best=i;}
      });
      return best;
    }
    function readStops(copy){
      if(copy.version===2 && Array.isArray(copy.stops)){
        copy={...copy,stops:copy.stops.filter(stop=>byId.has(String(stop.id)))};
      }
      const defaults=nodes.map((node,i)=>({source:i,id:byId.has(String(copy[i]))?String(copy[i]):original[i],at:node.routeIndex}));
      if(copy.version===2 && Array.isArray(copy.stops) && copy.stops.length>=2 &&
        copy.stops.every(entry=>byId.has(String(entry.id)))){
        return copy.stops.map(entry=>{
          const index=original.indexOf(String(entry.sourceId));
          let at=cameraAnchor(entry.id,index<0?0:nodes[index].routeIndex);
          if(entry.anchor && ['x','y','z'].every(k=>Number.isFinite(entry.anchor[k]))){
            let distance=Infinity;
            baseGround.forEach((point,i)=>{
              const d=Math.hypot(point.x-entry.anchor.x,point.y-entry.anchor.y,(point.z||0)-entry.anchor.z);
              if(d<distance){distance=d;at=i;}
            });
          }
          return {source:index<0?null:index,id:String(entry.id),at};
        });
      }
      if(!Array.isArray(copy.stops))return defaults;
      const stops=[];
      for(const entry of copy.stops){
        if(entry?.source===null){
          const id=String(entry.id);
          if(byId.has(id))stops.push({source:null,id,at:cameraAnchor(id,stops.at(-1)?.at??0)});
        }else if(Number.isInteger(entry?.source) && defaults[entry.source]){
          const i=entry.source,id=String(entry.id);
          stops.push({...defaults[i],id:byId.has(id)?id:original[i]});
        }
      }
      const sources=stops.filter(stop=>stop.source!==null);
      return sources.length===nodes.length && new Set(sources.map(stop=>stop.source)).size===nodes.length &&
        stops[0]?.source===0 && stops.at(-1)?.source===nodes.length-1 ? stops:defaults;
    }
    const replaced = new Set((saved.replacedIds || []).map(String));
    function excludedScans(stops){
      const ids = new Set(replaced);
      for(const stop of stops){
        const sourceId = stop.source == null ? null : original[stop.source];
        if(sourceId != null && sourceId !== stop.id) ids.add(sourceId);
      }
      for(const entry of saved.stops || []){
        if(entry.sourceId != null && String(entry.sourceId) !== String(entry.id)) ids.add(String(entry.sourceId));
      }
      for(const stop of stops) ids.delete(String(stop.id));
      return ids;
    }
    function buildPreview(stops){
      const ground=[], ordered=[];
      stops.forEach(({source,id,at},i)=>{
        if(i && Number.isInteger(at)){
          const prev=stops[i-1].at, dir=Math.sign(at-prev);
          if(Number.isInteger(prev) && dir)for(let j=prev+dir;j!==at;j+=dir){
            const point={...baseGround[j]};
            // Authored stops own panorama visits. Intermediate mesh vertices
            // retain the walking path, never stale automatic camera stops.
            delete point.scanId;
            delete point.photoId;
            point.pause=false;
            delete point.holdMs;
            ground.push(point);
          }
        }
        const pos=byId.get(id)?.position;
        const node={...(nodes[source]||{}),id};
        if(pos)Object.assign(node,{x:pos.x,y:-pos.z,z:pos.y});
        node.routeIndex=ground.length;
        ground.push({...baseGround[at],scanId:id,photoId:id,x:baseGround[at]?.x??node.x,y:baseGround[at]?.y??node.y,z:baseGround[at]?.z??node.z});
        ordered.push(node);
      });
      return {ground,ordered};
    }
    if(editor){
      const panel=document.createElement('aside');
      panel.setAttribute('aria-label','Preview scanpoints');
      panel.style.cssText='position:fixed;left:max(8px,env(safe-area-inset-left));top:18%;z-index:2147483646;width:min(205px,65vw);max-height:66dvh;display:flex;flex-direction:column;gap:6px;padding:10px;background:white;color:#172033;border-radius:12px;box-shadow:0 3px 18px #0004;font:14px system-ui';
      panel.innerHTML='<strong>Scanpoints · '+(profile==='step_free'?'Without stairs / elevator':'Stairs allowed')+'</strong><small>Nearest same-floor scan ring</small><label>Scan ID<input data-scan-search list="editorScanIds" placeholder="Search scan ID" style="width:100%;box-sizing:border-box;font-size:16px"></label><datalist id="editorScanIds"></datalist><button data-open-scan>Move to scan</button><div data-list style="overflow:auto;max-height:30dvh"></div><small>Drag to look around. Tap a scan ring to move there.</small><button data-leg>Preview from previous point</button><button data-update>Update this scan point</button><button data-add>Add scan point</button><button data-delete>Delete selected point</button><small role="status"></small><button data-save>Save and preview</button><button data-cancel>Use saved stops</button>';
      const list=panel.querySelector('[data-list]');
      const update=panel.querySelector('[data-update]'), save=panel.querySelector('[data-save]'), cancel=panel.querySelector('[data-cancel]'), status=panel.querySelector('[role=status]');
      const previewLeg=panel.querySelector('[data-leg]');
      let locked=true;
      const draft=readStops(saved), buttons=[];
      const add=panel.querySelector('[data-add]');
      const remove=panel.querySelector('[data-delete]');
      const scanSearch=panel.querySelector('[data-scan-search]');
      const openScan=panel.querySelector('[data-open-scan]');
      const options=panel.querySelector('datalist');
      for(const scan of scans){
        const option=document.createElement('option');
        option.value=String(scan.sid);
        options.append(option);
      }
      openScan.onclick=()=>{
        const id=scanSearch.value.trim();
        if(locked)return;
        if(!byId.has(id)){status.textContent='Choose a scan ID from the list.';return;}
        visit(id);
      };
      const serialize=()=>({version:2,replacedIds:[...excludedScans(draft)],stops:draft.map(({source,id,at})=>({
        source,id,sourceId:source===null?null:original[source],
        anchor:baseGround[at]?{x:baseGround[at].x,y:baseGround[at].y,z:baseGround[at].z||0}:null
      }))});
      let persisted=JSON.stringify(serialize());
      let active=-1, viewed=null;
      function lock(value){
        locked=value;
        document.body.classList.toggle('scan-editor-moving',locked);
        openScan.disabled=locked;
        previewLeg.disabled=locked || active<1 || draft[active-1]?.id===null;
        for(const button of [...buttons,save,cancel])button.disabled=locked;
        update.disabled=locked || !viewed || viewed===draft[active]?.id;
        remove.disabled=locked || active<=0 || active>=draft.length-1;
        add.disabled=locked || !viewed || active>=draft.length-1 || draft.some(stop=>stop.id===null);
      }
      async function visit(id){
        viewed=null;lock(true);status.textContent='Moving to scan…';
        try{
          await sdk.Sweep.moveTo(id,{transition:'transition.fly'});
          viewed=id;status.textContent='Viewing scan '+id;
        }catch(error){status.textContent=error.message || 'Could not open this scan.';}
        finally{lock(false);}
      }
      function choose(index){
        active=index;
        buttons.forEach((button,i)=>{button.setAttribute('aria-pressed',String(i===index));button.style.background=i===index?'#dceaff':'';});
        if(draft[index].id===null){status.textContent='Move to the scan for Point '+(index+1)+', then update it.';lock(false);return;}
        return visit(draft[index].id);
      }
      function reorder(from,to){
        if(locked || from===to || Math.min(from,to)<1 || Math.max(from,to)>=draft.length-1)return;
        const selected=draft[active];
        draft.splice(to,0,draft.splice(from,1)[0]);
        active=draft.indexOf(selected);renderStops();lock(false);
      }
      function renderStops(){
        list.replaceChildren();buttons.length=0;
        draft.forEach((stop,i)=>{
          const row=document.createElement('div'),button=document.createElement('button');
          row.dataset.stopIndex=i;row.style.cssText='display:flex;align-items:center';
          button.textContent='Point '+(i+1)+' · '+(stop.id??'Choose scan');
          button.style.cssText='flex:1;text-align:left;padding:5px';
          button.style.background=i===active?'#dceaff':'';
          button.setAttribute('aria-pressed',String(i===active));
          button.onclick=()=>choose(i);buttons.push(button);row.append(button);
          if(i>0 && i<draft.length-1){
            const handle=document.createElement('button');
            handle.textContent='☰';handle.title='Drag to reorder, or use the up and down arrow keys';
            handle.setAttribute('aria-label','Reorder point '+(i+1));
            handle.style.cssText='touch-action:none;cursor:grab;padding:6px';
            let target=i;
            handle.onpointerdown=e=>{
              if(locked || e.button!==0)return;
              target=i;handle.setPointerCapture(e.pointerId);
            };
            handle.onpointermove=e=>{
              if(!handle.hasPointerCapture(e.pointerId))return;
              const bounds=list.getBoundingClientRect();
              if(e.clientY<bounds.top+18)list.scrollTop-=12;
              if(e.clientY>bounds.bottom-18)list.scrollTop+=12;
              const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-stop-index]');
              if(over && list.contains(over)){
                target=Math.max(1,Math.min(draft.length-2,+over.dataset.stopIndex));
                status.textContent='Drop at point '+(target+1);
              }
            };
            handle.onpointerup=e=>{if(handle.hasPointerCapture(e.pointerId))reorder(i,target);};
            handle.onkeydown=e=>{
              if(!['ArrowUp','ArrowDown'].includes(e.key))return;
              e.preventDefault();const to=i+(e.key==='ArrowUp'?-1:1);reorder(i,to);
              list.children[to]?.querySelector('[aria-label^="Reorder"]')?.focus();
            };
            row.append(handle);
          }
          list.append(row);
        });
      }
      async function persist(){
        if(draft.some(stop=>stop.id===null))throw Error('Choose a scan for the new point first.');
        const copy=serialize(), value=JSON.stringify(copy);
        if(value===persisted)return;
        const {saveRouteScans}=await import('/combined-scanpoints.js');
        copy.savedAt=Date.now();
        await saveRouteScans(slug,key,copy,route.routing_profile==='step_free'||route._stepFree?'step_free':'default');
        saved=copy;persisted=value;
        if(window.WFNav)window.WFNav.routeScanCopies={...window.WFNav.routeScanCopies,[key]:copy};
      }
      async function saveChange(message){
        lock(true);status.textContent='Saving…';
        try{await persist();status.textContent=message;}
        catch(error){status.textContent='Not saved: '+error.message+' Retry with Save and preview.';}
        finally{lock(false);}
      }
      remove.onclick=async()=>{
        if(remove.disabled)return;
        const [removed]=draft.splice(active,1);
        if(removed.id!=null)replaced.add(String(removed.id));
        if(removed.source!=null)replaced.add(original[removed.source]);
        syncExcludedMarkers();
        renderStops();
        await visit(draft[active].id);
        await saveChange('Scanpoint deleted.');
      };
      add.onclick=async()=>{
        if(add.disabled)return;
        const id=draft.some(stop=>stop.id===viewed)?null:viewed;
        const at=cameraAnchor(viewed,draft[active].at);
        active++;
        draft.splice(active,0,{source:null,id,at});
        renderStops();lock(false);
        if(id!==null)await saveChange('Saved point '+(active+1)+' · '+id);
        else status.textContent='Point '+(active+1)+' inserted. Move to its scan and click Update this scan point.';
      };
      renderStops();
      const subscription=sdk.Sweep.current.subscribe(scan=>{
        if(locked || active<0 || scan?.id==null)return;
        viewed=String(scan.id);
        status.textContent='Viewing scan '+viewed;
        lock(false);
      });
      update.onclick=async()=>{
        if(!viewed || !byId.has(viewed))return;
        const stop=draft[active];
        if(draft.some((other,i)=>i!==active && other.id===viewed)){status.textContent='That scan is already a stop. Move to another scan.';return;}
        if(stop.source===null)stop.at=cameraAnchor(viewed,stop.at);
        if(stop.id!=null && stop.id!==viewed) replaced.add(String(stop.id));
        stop.id=viewed;
        syncExcludedMarkers();
        renderStops();
        await saveChange('Saved point '+(active+1)+' · '+viewed);
      };
      previewLeg.onclick=async()=>{
        const index=active,target=viewed || draft[index].id,from=index-1;
        if(from<0)return;
        const stops=draft.map((stop,i)=>i===index?{...stop,id:target}:stop);
        const {ordered,ground}=buildPreview(stops), ids=stops.map(stop=>stop.id);
        const options=navmeLegOptions(index,{fromIndex:from,transition:'fly'},ids,ordered,ground);
        viewed=null;lock(true);status.textContent='Previewing point '+index+' → '+(index+1);
        try{
          await sdk.Sweep.moveTo(ids[from],{transition:'instant'});
          if(!panel.isConnected)return;
          await sdk.Sweep.moveTo(target,options);
          viewed=target;status.textContent='Viewing scan '+target;
        }catch(error){status.textContent=error.message || 'Could not preview this leg.';}
        finally{lock(false);}
      };
      const selectionFrame=document.getElementById('mpFrame');
      function syncExcludedMarkers(){
        if(selectionFrame) selectionFrame.dataset.replacedScans=JSON.stringify([...excludedScans(draft)]);
      }
      if(selectionFrame)selectionFrame.dataset.scanScope='nearby';
      syncExcludedMarkers();
      selectionFrame?.classList.add('scanpoint-picker');
      document.body.classList.add('scan-editor-open');
      document.body.append(panel);
      await new Promise(resolve=>{
        save.onclick=async()=>{
          if(!update.disabled){status.textContent='Click Update this scan point to use the scan you are viewing.';return;}
          lock(true);
          try{
            await persist();
            resolve();
          }catch(error){status.textContent=error.message;lock(false);}
        };
        cancel.onclick=resolve;
        choose(0);
      });
      subscription.cancel();
      if(selectionFrame){delete selectionFrame.dataset.replacedScans;delete selectionFrame.dataset.scanScope;}
      selectionFrame?.classList.remove('scanpoint-picker');
      document.body.classList.remove('scan-editor-open','scan-editor-moving');
      panel.remove();
    }
    if(Object.keys(saved).length){
      const chosen=readStops(saved);
      const excluded=excludedScans(chosen);
      excluded.authored = saved.version === 2;
      const {ordered,ground}=buildPreview(chosen);
      nodes.splice(0,nodes.length,...ordered);
      tourGroundPath=ground;
      return excluded;
    }
  }

  // When route.sweep_ids is empty but route.navPath exists:
  // 1. Sample key turning points from navPath (FROM + direction-change guides + TO)
  // 2. Snap each to the nearest Matterport scan point
  // 3. Set sweepIds/sweepNodes for fast INSTANT-transition auto-play
  async function fillSweepIdsFromNavPath(sdk, route) {
    await Promise.all([ensureSavedPoiView(route._fromPoi), ensureSavedPoiView(route._toPoi)]);
    const pts = (route.navPath || route.smoothed || route.nodes || [])
      .filter(p => isFinite(p.x) && isFinite(p.y));
    if (pts.length < 2) return;

    const allSweeps=await rtReadSweeps(sdk);
    // These captures are on the library entrance spur. Their distance from
    // the through sidewalk is within the normal intermediate-scan radius.
    const library='triple-atkins-library-entrance';
    const visitsLibrary=[route._fromPoi,route._toPoi].some(p=>String(p?.id)===library);
    const entranceIds=new Set(['83','111','333','345','804','883','1011','1036','1474','1624','1655','1859','1976','2389','2636','3251','3277','3339','3410']);
    const rtSweeps=visitsLibrary?allSweeps:allSweeps.filter(s=>!entranceIds.has(String(s.sid)));
    if (!rtSweeps.length) {
      console.warn("[MpPreview] Sweep data unavailable — cannot compute tour route from navPath");
      return;
    }
    const campusDrafts=window.WF_POI_DESCRIPTION_DRAFTS;
    function endpointScan(poiId){
      const view=savedPoiViews.get(String(poiId));
      if(view?.modelId===modelId){
        const match=rtSweeps.find(s=>[s.sid,s.matterport_id,...(s.aliases||[])].some(id=>id!=null && String(id)===String(view.sweepId)));
        if(match)return match;
        if(view.position)return rtNearestSweep(rtSweeps,view.position);
      }
      const draft=campusDrafts?.building===window.WF?.building?.slug && campusDrafts.pois?.[poiId];
      const poi=[route._fromPoi,route._toPoi].find(p=>p && p.id===poiId);
      if(poi && Number.isFinite(poi.x) && Number.isFinite(poi.y)){
        const target=modelToSdk(poi);
        const authored=capturedViewpoint(poi.camera_viewpoint);
        if(authored?.model_id===modelId){
          const p=authored.camera_position;
          return savedScan(rtSweeps,authored.sweep_id) || rtNearestSweep(rtSweeps,{x:p.x,y:target.y,z:p.z});
        }
        const look=[poi.expected_x,poi.expected_y,poi.expected_z].every(Number.isFinite)
          ? modelToSdk({x:poi.expected_x,y:poi.expected_y,z:poi.expected_z}) : target;
        return rtFramedSweep(rtSweeps,target,look);
      }
      return draft?.scanSource==='saved_viewpoint' ? rtSweeps.find(s=>String(s.sid)===String(draft.scanId)) : null;
    }
    const startId=route._fromPoi?.id ?? routeStartPoiId;
    const endId=route._toPoi?.id ?? routeDestinationPoiId;
    let nodes=[];
    if (usesNavmeRoutes() && route.source === "navmesh") {
      const stepFree = route.routing_profile === 'step_free' || route._stepFree === true;
      let cameraPoints=pts;
      let instructions=tourNavSteps.length?tourNavSteps:(route.instructions || route.steps || []);
      const origin=endpointScan(startId);
      const liftArea=p=>Math.hypot(p.x-176.5,p.y-22.9)<4;
      const boarding=pts.findIndex((p,i)=>i>0 && liftArea(p) &&
        Math.abs(p.z-pts[0].z)<1.5 && Math.hypot(p.x-pts[0].x,p.y-pts[0].y)<=25);
      const liftApproach=boarding>0 && (stepFree || liftArea(pts.at(-1)));
      if(origin && liftApproach){
        const start=origin.landing||origin.position;
        const link=window.WFNavmeshRoute.route(start,rtToMp(pts[0]),{shape:true});
        if(link.ok && !link.partial && link.start_gap_m<=1 && link.end_gap_m<=.5){
          const prefix=link.path.slice(0,-1).map(p=>({x:p.x,y:-p.z,z:p.y}));
          cameraPoints=prefix.concat(pts);
          instructions=instructions.map(step=>{
            const i=step.image_context?.path_index ?? step.i;
            return Number.isInteger(i)?{...step,i:i+prefix.length,image_context:{...step.image_context,path_index:i+prefix.length}}:step;
          });
        }
      } else if(origin){
        // Join the outgoing corridor from the photographed start. Routing via
        // the POI pin first can send the camera behind the selected viewpoint.
        const start=origin.position;
        let at=0;
        for(let i=1;i<pts.length;i++){
          const a=pts[i-1],b=pts[i],length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
          if(!length)continue;
          const t=Math.min(1,(20-at)/length);
          const join={x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:a.z+t*(b.z-a.z)};
          if(at+length<20 && i<pts.length-1){at+=length;continue;}
          // Preserve vertical connectors and the selected routing profile.
          if(pts.slice(0,i).some(p=>Math.abs(p.z-join.z)>1.5))break;
          const link=window.WFNavmeshRoute.route(start,rtToMp(join),{shape:false});
          if(link.ok && !link.partial && link.start_gap_m<=1 && link.end_gap_m<=.5 && link.path.length>=2){
            cameraPoints=link.path.map(p=>({x:p.x,y:-p.z,z:p.y})).concat(pts.slice(t===1?i+1:i));
            instructions=instructions.flatMap(step=>{
              const original=pts[step.image_context?.path_index ?? step.i];
              if(!original)return [step];
              const index=cameraPoints.indexOf(original);
              return index<0?[]:[{...step,i:index,image_context:{...step.image_context,path_index:index}}];
            });
          }
          break;
        }
      }
      const plan=navmeRouteStops(cameraPoints,rtSweeps,c=>{
        const foot=rtToMp(c.foot), scan=c.sw.landing||c.sw.position;
        // Check the actual scan landing on the selected mesh. Flattening
        // the height lets a scan on an overlapping stair flight pass.
        if(Math.abs(scan.y-foot.y)>(stepFree ? .65 : 1))return false;
        const link=window.WFNavmeshRoute.route(foot,scan,{shape:false});
        return link.ok && !link.partial && link.start_gap_m<=.5 && link.end_gap_m<=.5 &&
          link.length_m<=c.offset+.75;
      },instructions,stepFree,
        stepFree?(window.WFNavmeshRoute?.getElevatorLinks?.()||[]):[]);
      nodes=plan.nodes; tourGroundPath=plan.ground;
    } else {
      const keyPts = rtSampleKeyPoints(pts, 22, 5, 40);

      // For each key waypoint, find the nearest scan point in Matterport Y-up space.
      for (const p of keyPts) {
        const sw = rtNearestSweep(rtSweeps, rtToMp(p));
        if (!sw) continue;
        const routeIndex = pts.indexOf(p);
        if (nodes.length && nodes.at(-1).id === sw.sid) {
          if (routeIndex === pts.length - 1) nodes.at(-1).routeIndex = routeIndex;
          continue;
        }
        nodes.push({id:sw.sid, x:sw.position.x, y:-sw.position.z, z:sw.position.y, routeIndex});
      }
      tourGroundPath = route.source === "navmesh" ? pts : [];
    }
    if (!nodes.length) return;
    // Use the authored viewing scan, including its stand-back position, at both
    // ends. Native NavMe IDs may differ from saved Matterport sweep IDs.
    function applyEndpointViews(){
    for (const [poiId,index] of [[startId,0],[endId,nodes.length-1]]) {
      const sw=endpointScan(poiId);
      if(!sw)continue;
      const view=savedPoiViews.get(String(poiId));
      if(view?.modelId===modelId)view.sweepId=String(sw.sid);
      const old = nodes[index];
      nodes[index] = {...old,id:sw.sid,x:sw.position.x,y:-sw.position.z,z:sw.position.y};
      const ground = tourGroundPath[old.routeIndex];
      if (ground) {
        ground.scanId=sw.sid;
        ground.photoId=sw.sid;
        ground.x=sw.position.x;
        ground.y=-sw.position.z;
        ground.z=sw.position.y;
      }
    }
    }
    applyEndpointViews();
    const seen=new Set([String(nodes[0].id),String(nodes.at(-1).id)]);
    nodes=nodes.filter((node,i,all)=>{
      if(i===0 || i===all.length-1)return true;
      const id=String(node.id);
      if(seen.has(id))return false;
      seen.add(id);return true;
    });
    const excluded=await editPreviewScans(nodes,allSweeps,route,sdk);
    excludedPreviewScans=Array.from(excluded||[]);
    // Automatic endpoint framing and spacing must not rewrite an authored route.
    if (!excluded?.authored) applyEndpointViews();
    if(!excluded?.authored && navmeTourUrl && route.source==='navmesh'){
      addDistanceStops(nodes,tourGroundPath,rtSweeps,excluded,route.routing_profile==='step_free'||route._stepFree===true);
    }
    if(!excluded?.authored && navmeTourUrl && endpointScan(startId)){
      removeOpeningBacktrack(nodes,tourGroundPath,window.WFNavmeshRoute);
    }
    if(route._stepFree || route.routing_profile==='step_free'){
      const lift=await import('/lift-route.js?v=doors1');lift.markLiftRides(nodes,route,{preserveStops:!!excluded?.authored});
    }
    const ids = nodes.map(n => n.id);
    sweepIds = ids;
    sweepNodes = nodes;
    stepI = 0;
    // Point at the destination POI's own xyz when passed (more exact than the navPath's
    // terminal point, which often stops at a doorway rather than the POI's in-room position).
    const lookTarget = suppliedLookTarget(route);
    routeHasLookTarget = !!lookTarget;
    if (lookTarget) {
      routeDest = lookTarget;
    } else {
      const destPt = pts[pts.length - 1];
      routeDest = { x: destPt.x, y: destPt.y, z: destPt.z || 0 };
    }
    navPathTour = true;
    buildSweepDistances({});
    updateStep();
    console.info("[MpPreview] Tour route from navPath:", ids.length, "key waypoints");
  }
  // ─────────────────────────────────────────────────────────────────────────────

  function dedupeConsecutive(ids) {
    const out = [];
    for (const id of ids || []) {
      if (!id) continue;
      if (!out.length || out[out.length - 1] !== id) out.push(id);
    }
    return out;
  }

  function suppliedLookTarget(route) {
    const p = route && route._destXYZ;
    if (!p || ![p.x, p.y, p.z].every(value =>
      value != null && typeof value !== "boolean" && String(value).trim() !== "" && Number.isFinite(Number(value)))) return null;
    return {x: +p.x, y: +p.y, z: +p.z};
  }

  function prepareRoute(route) {
    routeWalkingSeconds=Number.isFinite(route?.time_s)?route.time_s:null;
    previewBudget = null;
    tourGroundPath = [];
    excludedPreviewScans=[];
    navPathTour = false;
    const savedIds = dedupeConsecutive(route && route.sweep_ids);
    // Rebuild a stale route from the active sweeps rather than joining across a removed stop.
    const ids = savedIds.some(id=>window.UnccScanExclusions?.blocksRouteId(id)) ? [] : savedIds;
    const allNodes = (route && route.nodes) || [];
    const nodes = allNodes.filter(n => n && n.kind === "sweep" && !window.UnccScanExclusions?.blocksRouteId(n.id));
    const byId = new Map();
    for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, n);
    sweepNodes = ids.map(id => byId.get(id) || { id });
    sweepIds = ids;
    stepI = 0;
    // Final look target: the destination POI's own xyz when the caller passed one — more
    // exact than the path's terminal node, which often stops at a doorway/corridor point
    // rather than the POI's actual in-room position. Falls back to the path-derived point.
    routeDest = suppliedLookTarget(route);
    routeHasLookTarget = !!routeDest;
    if (!routeDest) {
      for (let k = allNodes.length - 1; k >= 0; k--) {
        const n = allNodes[k];
        if (n && n.x != null && n.y != null) { routeDest = n; break; }
      }
    }
    if (!routeDest && sweepNodes.length) routeDest = sweepNodes[sweepNodes.length - 1];
    routeTotalM = (route && route.total_m != null && Number.isFinite(+route.total_m)) ? +route.total_m : null;
    buildSweepDistances(route);
    return ids;
  }

  /** Horizontal meters in model Z-up (x,y). Prefer route link lengths when they match consecutive sweeps. */
  function horizM(a, b) {
    if (!a || !b || a.x == null || b.x == null || a.y == null || b.y == null) return null;
    return Math.hypot((+b.x) - (+a.x), (+b.y) - (+a.y));
  }

  function buildSweepDistances(route) {
    segDistM = [];
    cumDistM = [];
    const n = sweepNodes.length;
    if (!n) return;
    // Optional: map of undirected sweep-pair → length from route.links
    const linkLen = new Map();
    const links = (route && route.links) || [];
    for (const L of links) {
      if (!L || L.length == null) continue;
      const u = L.u, v = L.v;
      if (u == null || v == null) continue;
      const key = u < v ? u + "|" + v : v + "|" + u;
      if (!linkLen.has(key)) linkLen.set(key, +L.length);
    }
    cumDistM = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) {
      let d = null;
      const a = sweepNodes[i], b = sweepNodes[i + 1];
      if(tourGroundPath.length && Number.isInteger(a?.routeIndex) && Number.isInteger(b?.routeIndex)){
        d=0;
        for(let j=Math.min(a.routeIndex,b.routeIndex)+1;j<=Math.max(a.routeIndex,b.routeIndex);j++){
          const p=tourGroundPath[j-1],q=tourGroundPath[j];
          d+=Math.hypot(q.x-p.x,q.y-p.y,(q.z||0)-(p.z||0));
        }
      }
      if (d==null && a && b && a.id && b.id) {
        const key = a.id < b.id ? a.id + "|" + b.id : b.id + "|" + a.id;
        if (linkLen.has(key)) d = linkLen.get(key);
      }
      if (d == null || !Number.isFinite(d)) d = horizM(a, b);
      if (d == null || !Number.isFinite(d)) d = 0;
      segDistM[i] = Math.max(0, d);
      cumDistM[i + 1] = cumDistM[i] + segDistM[i];
    }
    // Last "leg" toward dest if dest is beyond final sweep
    if (n >= 1 && routeDest && !tourGroundPath.length) {
      const last = sweepNodes[n - 1];
      const same = last && routeDest.id && last.id === routeDest.id;
      const near = last && routeDest.x != null && last.x != null &&
        Math.hypot((+routeDest.x) - (+last.x), (+routeDest.y) - (+last.y)) < 0.15;
      if (!same && !near) {
        const d = horizM(last, routeDest);
        segDistM[n - 1] = (d != null && Number.isFinite(d)) ? Math.max(0, d) : 0;
      } else {
        segDistM[n - 1] = 0;
      }
    } else {
      segDistM[n - 1] = 0;
    }
    const totalM = cumDistM[n - 1] + (segDistM[n - 1] || 0);
    tourPaceScale = computeTourPaceScale(totalM);
  }

  /** Big routes play faster (less dead time covering lots of ground); small routes play
   *  slower (more cinematic lingering since there isn't much distance to cover anyway). */
  function computeTourPaceScale(totalM) {
    if (!Number.isFinite(totalM) || totalM <= 0) return 1;
    const SHORT_M = 20, SHORT_SCALE = 1.5;   // short hop between neighbouring rooms
    const LONG_M = 200, LONG_SCALE = 0.6;    // long cross-building trek
    if (totalM <= SHORT_M) return SHORT_SCALE;
    if (totalM >= LONG_M) return LONG_SCALE;
    const t = (totalM - SHORT_M) / (LONG_M - SHORT_M);
    return SHORT_SCALE + (LONG_SCALE - SHORT_SCALE) * t;
  }

  /** Remaining meters from stop i to end of tour (sweeps + final dest leg). */
  function remainingDistM(i) {
    const n = sweepNodes.length;
    if (!n || i == null || i < 0) return null;
    if (i >= n - 1) {
      const lastLeg = segDistM[n - 1];
      return (lastLeg != null && Number.isFinite(lastLeg)) ? lastLeg : 0;
    }
    const totalPath = cumDistM[n - 1] != null ? cumDistM[n - 1] : 0;
    const at = cumDistM[i] != null ? cumDistM[i] : 0;
    const tail = segDistM[n - 1] || 0;
    const fromSweeps = Math.max(0, totalPath - at + tail);
    // Fallback: scale route.total_m when sweep xyz/links yielded nothing usable
    if (fromSweeps < 0.05 && routeTotalM != null && routeTotalM > 0 && n > 1) {
      return Math.max(0, routeTotalM * ((n - 1 - i) / (n - 1)));
    }
    return fromSweeps;
  }

  function nextLegDistM(i) {
    if (i == null || i < 0 || i >= segDistM.length) return null;
    const d = segDistM[i];
    return (d != null && Number.isFinite(d) && d > 0.05) ? d : null;
  }

  function usesFeet() {
    const current = window.WF || {};
    return ((current.building && current.building.slug) || (current.cfg && current.cfg.slug)) === "uncc-main-campus";
  }

  function fmtMeters(m) {
    if (m == null || !Number.isFinite(m)) return "—";
    if (usesFeet()) {
      const feet = Math.max(0, m) / 0.3048;
      return feet === 0 ? "0 ft" : feet < 1 ? "<1 ft" : Math.round(feet) + " ft";
    }
    if (m < 1) return "<1 m";
    if (m >= 1000) return (m / 1000).toFixed(1) + " km";
    return Math.round(m) + " m";
  }

  // MatterPak / nav graph: Z-up, horizontal x,y. Showcase Camera: Y-up (x, y-up, z≈-y).

  function modelToSdk(p) {
    if (!p || p.x == null || p.y == null) return null;
    return { x: +p.x, y: (p.z != null ? +p.z : 0), z: -(+p.y) };
  }

  function normDeltaDeg(d) {
    return ((d + 540) % 360) - 180;
  }

  /** Build 1A nav pointer via DOM (createElementNS) — never inject SVG via innerHTML/HTML parse. */
  function buildNavPointerInner() {
    const inner = document.createElement("div");
    inner.className = "mp-dir-arr";
    inner.setAttribute("aria-hidden", "true");
    try {
      const NS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("class", "mp-dir-svg");
      svg.setAttribute("viewBox", "0 0 72 72");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(NS, "path");
      path.setAttribute("fill", "#1a73e8");
      path.setAttribute("stroke", "#ffffff");
      path.setAttribute("stroke-width", "3.5");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("d", "M36 6 L62 58 L36 46 L10 58 Z");
      svg.appendChild(path);
      inner.appendChild(svg);
    } catch (_) {
      // Fallback: simple blue glyph (pre-tour1e working arrow)
      inner.textContent = "➤";
    }
    return inner;
  }

  function ensureDirArrowMount() {
    const wrap = document.querySelector("#mpOverlay .mp-frame-wrap");
    if (!wrap) return null;
    let el = $("mpDirArrow");
    if (!el) {
      el = document.createElement("div");
      el.id = "mpDirArrow";
      el.className = "mp-dir-arrow";
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.appendChild(buildNavPointerInner());
      wrap.appendChild(el);
    } else if (el.parentElement !== wrap) {
      // Re-parent if static shell / ensureOverlay diverged
      wrap.appendChild(el);
    }
    // Upgrade legacy text glyph → DOM SVG pointer (safe; no HTML-string SVG)
    if (!el.querySelector(".mp-dir-svg")) {
      el.textContent = "";
      el.appendChild(buildNavPointerInner());
    }
    // Keep above iframe compositor layer (Safari/WebKit paints transformed iframes on top)
    el.style.zIndex = "30";
    el.style.pointerEvents = "none";
    return el;
  }

  function hideDirArrow() {
    const el = $("mpDirArrow");
    if (el) {
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.classList.remove("big", "subtle", "visible");
    }
  }

  /** Small distance label under nav pointer (no pill panel). */
  const DIST_LABEL_HTML =
    '<span class="mp-dist-val" id="mpDistRem">—</span>' +
    '<span class="mp-dist-leg" id="mpDistLegRow" hidden>' +
    '<span class="mp-dist-sep" aria-hidden="true">·</span>' +
    '<span class="mp-dist-leg-val" id="mpDistLeg">—</span>' +
    '</span>';

  function ensureDistHudMount() {
    const wrap = document.querySelector("#mpOverlay .mp-frame-wrap");
    if (!wrap) return null;
    let el = $("mpDistHud");
    if (!el) {
      el = document.createElement("div");
      el.id = "mpDistHud";
      el.className = "mp-dist-hud";
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = DIST_LABEL_HTML;
      wrap.appendChild(el);
    } else if (el.parentElement !== wrap) {
      wrap.appendChild(el);
    }
    // Upgrade legacy pill chip markup → plain label
    if (!el.querySelector("#mpDistRem") || el.querySelector(".mp-dist-rem") || el.querySelector(".mp-dist-lbl")) {
      el.innerHTML = DIST_LABEL_HTML;
    }
    el.style.zIndex = "30";
    el.style.pointerEvents = "none";
    return el;
  }

  function hideDistHud() {
    const el = $("mpDistHud");
    if (el) {
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.classList.remove("visible");
    }
    const dockEta = $("mpDockEta");
    if (dockEta) dockEta.hidden = true;
    const time = $("mpDockTime");
    if (time) time.hidden = true;
  }

  function updateDistHud(i) {
    const el = ensureDistHudMount();
    if (!el) return;
    if (!playing || stopped || !sweepIds.length) {
      hideDistHud();
      return;
    }
    const loader=$("mpPreviewLoader");
    if(loader && !introductionActive)loader.hidden=true;
    const idx = i != null ? i : stepI;
    const rem = remainingDistM(idx);
    const leg = nextLegDistM(idx);
    const remEl = $("mpDistRem");
    const legEl = $("mpDistLeg");
    const legRow = $("mpDistLegRow");
    if (remEl) remEl.textContent = fmtMeters(rem);
    if (legEl) legEl.textContent = leg != null ? fmtMeters(leg) : "";
    if (legRow) legRow.hidden = leg == null;
    el.hidden = false;
    el.removeAttribute("hidden");
    el.setAttribute("aria-hidden", "false");
    el.classList.add("visible");
    // The From-to-To route total remains stable throughout the automated preview.
    const dockEta = $("mpDockEta"), dockVal = $("mpDockDist"), dockLbl = $("mpDockLbl");
    const routeDistance = routeTotalM != null && routeTotalM >= 0 ? routeTotalM : remainingDistM(0);
    if (dockVal) dockVal.textContent = routeDistance == null ? "—" : Math.round(Math.max(0,routeDistance)/0.3048) + " ft";
    if (dockLbl) dockLbl.textContent = previewLabel("viewer.routeDistance", "Distance");
    if (dockEta) dockEta.hidden = false;
    updateTravelTime(rem);
  }

  function previewLabel(key, fallback) {
    const result = window.WFi18n && typeof WFi18n.t === "function" ? WFi18n.t(key) : null;
    return result && result !== key ? result : fallback;
  }
  function updateJourneyProgress(currentMs) {
    const dock=$('mpDock');if(!dock)return;
    let panel=$('mpJourneyProgress');
    const state=journeyPreview?.state,index=journeyPreview?.index || 0;
    if(!state || state.names.length<3){if(panel)panel.hidden=true;return;}
    if(!panel){
      panel=document.createElement('section');panel.id='mpJourneyProgress';dock.prepend(panel);
      if(typeof ResizeObserver==='function'){
        const observer=new ResizeObserver(()=>document.body.style.setProperty('--preview-dock-height',dock.getBoundingClientRect().height+'px'));
        observer.observe(dock);
      }
    }
    panel.hidden=false;
    const key=state.key+':'+index;
    if(panel.dataset.leg!==key){
      panel.dataset.leg=key;panel.replaceChildren();
      const title=document.createElement('strong');title.className='journey-preview-title';panel.appendChild(title);
      const names=document.createElement('span');names.className='journey-preview-names';
      names.textContent=state.names[index]+' → '+state.names[index+1];panel.appendChild(names);
      const bar=document.createElement('div');bar.className='journey-preview-bar';bar.setAttribute('role','progressbar');
      bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax',String(state.names.length-1));
      for(let i=0;i<state.names.length-1;i++){
        const segment=document.createElement('span');segment.className=i<index?'complete':i===index?'current':'';
        segment.title=state.names[i]+' → '+state.names[i+1];bar.appendChild(segment);
      }
      panel.appendChild(bar);
      const toggle=document.createElement('button');toggle.type='button';toggle.className='journey-preview-toggle';
      toggle.textContent=previewLabel('viewer.journeyAllLegs','All legs');
      toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','mpJourneyLegs');
      const list=document.createElement('ol');list.id='mpJourneyLegs';list.hidden=true;
      for(let i=0;i<state.names.length-1;i++){
        const item=document.createElement('li');
        const status=i<index?'journeyCompleted':i===index?'journeyCurrent':'journeyUpcoming';
        const statusText=document.createElement('small');statusText.textContent=previewLabel('viewer.'+status,i<index?'Completed':i===index?'Current':'Upcoming');
        if(i===index)item.setAttribute('aria-current','step');
        const name=document.createElement('button');name.type='button';name.className='journey-leg-pick';
        name.textContent=state.names[i]+' → '+state.names[i+1];
        name.onclick=()=>window.dispatchEvent(new CustomEvent('wf-preview-select-leg',{detail:{key:state.key,index:i}}));
        const distance=document.createElement('span');distance.className='journey-leg-distance';distance.dataset.legDistance=i;
        item.append(name,distance,statusText);list.appendChild(item);
      }
      toggle.onclick=()=>{list.hidden=!list.hidden;toggle.setAttribute('aria-expanded',String(!list.hidden));toggle.textContent=list.hidden?previewLabel('viewer.journeyAllLegs','All legs'):previewLabel('common.close','Close');};
      panel.append(toggle,list);
    }
    panel.querySelectorAll('[data-leg-distance]').forEach(el=>{
      const metres=state.distances[Number(el.dataset.legDistance)];
      const label=Number.isFinite(metres)?fmtMeters(metres):'—';
      if(el.textContent!==label)el.textContent=label;
    });
    const caption=window.WFi18n?.t('viewer.journeyLeg',{current:index+1,total:state.names.length-1}) || `Leg ${index+1} of ${state.names.length-1}`;
    panel.querySelector('strong').textContent=caption;
    const duration=state.durations[index]/previewSpeed;
    const progress=duration>0?Math.max(0,Math.min(1,1-currentMs/duration)):0;
    const bar=panel.querySelector('.journey-preview-bar');bar.setAttribute('aria-label',caption);
    bar.setAttribute('aria-valuenow',String(index+progress));
    panel.querySelector('.current')?.style.setProperty('--leg-progress',(progress*100)+'%');
  }
  function updateTravelTime() {
    const group = $("mpDockTime"), value = $("mpDockTimeValue"), label = $("mpDockTimeLabel");
    if (!group || !value) return;
    if (!playbackClock || !window.WFPreviewTiming) { group.hidden = true; return; }
    const phaseRemaining=playbackClock.remainingMs() / previewSpeed;
    const remaining=previewBudget?.countdown?.remaining(phaseRemaining) ?? phaseRemaining;
    if (label) label.textContent = previewLabel('viewer.previewRemaining', 'Preview time remaining');
    const current=previewFinished?0:Math.max(1,remaining);
    const total=journeyPreview?.state && window.WFJourneyPreview
      ? WFJourneyPreview.remaining(journeyPreview.state,journeyPreview.index,current,previewSpeed) : current;
    if(journeyPreview?.state && label)label.textContent=previewLabel('viewer.journeyPreviewRemaining','All legs remaining · approx.');
    const text = total==null ? (journeyPreview?.state?.pending?.size ? previewLabel('viewer.journeyCalculating','Calculating…') : '—') : WFPreviewTiming.formatMMSS(total);
    if (previewDuration > 0) previewProgress?.(1-current*previewSpeed/previewDuration);
    updateJourneyProgress(current);
    if (value.textContent !== text) value.textContent = text;
    group.hidden = false;
  }
  function ensurePlaybackClock() {
    if (!playbackClock && window.WFPreviewTiming) {
      playbackClock = WFPreviewTiming.create({now:routeTime,onUpdate: () => updateTravelTime()});
      const {freeze,resume}=playbackClock;
      playbackClock.freeze=()=>{previewBudget?.countdown?.freeze();freeze();};
      playbackClock.resume=()=>{previewBudget?.countdown?.resume();resume();};
    }
    return playbackClock;
  }
  function playbackCurrent(run) { return run === playbackGeneration && !stopped; }
  function releasePlaybackWaiters() {
    for (const resolve of playbackWaiters) resolve();
    playbackWaiters.clear();
  }
  async function waitForPlayback(run) {
    while (playbackCurrent(run) && !playing) await new Promise(resolve => playbackWaiters.add(resolve));
    return playbackCurrent(run);
  }
  function controlFlight(command) {
    const active=activeCameraMove;
    if(active?.flightId)active.sdk.Sweep.controlFlight(active.flightId,command).catch(()=>{});
  }
  function cachePlaybackPose(pose) {
    const sample = pose && pose.position && pose.rotation ?
      [pose.position.x, pose.position.y, pose.position.z, pose.rotation.x, pose.rotation.y] : null;
    const active = activeCameraMove;
    if(active?.flightId && pose?.flightId===active.flightId && Number.isInteger(pose.segment)){
      const target=Math.min(active.endIndex,active.startIndex+pose.segment);
      if(target>active.guidanceIndex){
        active.guidanceIndex=target;
        stepI=target-1;
        active.fromSid=lastConfirmedSweep=sweepIds[stepI];
        updateDirArrow(stepI).catch(()=>{});
        updateStep();
        updateDistHud(stepI);
        updateTourInstruction(sweepNodes[stepI],false);
      }
    }
    if(active?.started && Number.isInteger(active.guidanceIndex) && pose?.position &&
      performance.now()-(active.guidancePaint||0)>250){
      const target=active.guidanceIndex,from=Math.max(0,target-1);
      const lo=sweepNodes[from]?.routeIndex,hi=sweepNodes[target]?.routeIndex;
      if(navmeTourUrl){
        renderRouteGuidance(from,false,null,pose.position,target);
        active.guidancePaint=performance.now();
      }else if(Number.isInteger(lo) && Number.isInteger(hi) && hi>lo){
        const p={x:pose.position.x,y:-pose.position.z,z:pose.position.y};
        let distance=0,best=Infinity,progress=0;
        for(let j=1;j<tourGroundPath.length && j<=hi;j++){
          const a=tourGroundPath[j-1],b=tourGroundPath[j];
          const dx=b.x-a.x,dy=b.y-a.y,dz=(b.z||0)-(a.z||0),length=Math.hypot(dx,dy,dz);
          if(j>lo && length>0){
            const u=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy+(p.z-(a.z||0))*dz)/(length*length)));
            const error=Math.hypot(p.x-a.x-u*dx,p.y-a.y-u*dy,p.z-(a.z||0)-u*dz);
            if(error<best){best=error;progress=distance+u*length;}
          }
          distance+=length;
        }
        if(best<4){renderRouteGuidance(from,false,progress);active.guidancePaint=performance.now();}
      }
    }
    if (sample && sample.every(Number.isFinite)) {
      const moved = latestPlaybackPose && sample.some((value, i) => Math.abs(value - latestPlaybackPose[i]) > 0.0001);
      latestPlaybackPose = sample;
      if (active && active.started && moved) {
        active.lastMotion = performance.now();
        if (active.stalled) {
          active.stalled = false;
          if (playing && playbackClock) playbackClock.resume();
        }
      }
    }
    const sid = pose && (pose.sweep || pose.sweepId);
    if (typeof sid === "string" && sid) lastConfirmedSweep = sid;
    if (pose && pose.rotation && Number.isFinite(pose.rotation.x) && Number.isFinite(pose.rotation.y)) {
      lastConfirmedRotation = {x:pose.rotation.x,y:pose.rotation.y};
    }
  }
  function clearPlaybackPose() {
    try {
      if (typeof playbackPoseSub === "function") playbackPoseSub();
      else if (playbackPoseSub && playbackPoseSub.cancel) playbackPoseSub.cancel();
      else if (playbackPoseSub && playbackPoseSub.unsubscribe) playbackPoseSub.unsubscribe();
    } catch (_) {}
    playbackPoseSub = null;
  }
  function interruptPlaybackMove() {
    controlFlight({cancel:true});
    const active = activeCameraMove;
    activeCameraMove = null;
    if (active) clearInterval(active.watch);
    // Sweep exposes no cancellation API. Replace an unfinished flight with the
    // last confirmed scan where possible, keeping the same SDK and iframe.
    if (!active || !active.started || !active.fromSid || !active.sdk || !active.sdk.Sweep) return;
    const options = {transition:(active.sdk.Sweep.Transition || {}).INSTANT || "transition.instant"};
    if (active.rotation) options.rotation = active.rotation;
    try { Promise.resolve(active.sdk.Sweep.moveTo(active.fromSid, options)).catch(() => {}); } catch (_) {}
  }
  function cancelPlayback() {
    playbackGeneration++;
    playing = false; stopped = true; introductionActive = false;
    if (playbackClock) playbackClock.cancel();
    if (playbackDelayState) playbackDelayState.cancel();
    for (const cancel of playbackCancellers) cancel();
    playbackCancellers.clear(); releasePlaybackWaiters(); clearPlaybackPose();
    interruptPlaybackMove();
    playbackTask = null;
  }
  function scheduledMoveMs(i) {
    if(previewBudget?.legs[i])return previewBudget.legs[i].moveMs;
    const hop = i > 0 && segDistM[i-1] != null ? +segDistM[i-1] : 0;
    let duration = !navPathTour && i === 0 ? Math.round(1000 * tourPaceScale) : flyTransitionMs(hop);
    if (!navmeTourUrl && i === sweepIds.length-1 && i > 0) duration = Math.min(Math.round(duration*1.5),4500);
    return duration;
  }
  function scheduledDwellMs(i) {
    if(previewBudget?.legs[i])return previewBudget.legs[i].dwellMs;
    if(navmeTourUrl)return 0;
    if (sweepNodes[i]?.instruction) return 1400;
    return Math.round((i < 2 ? 400 : 220) * Math.max(0.5,Math.min(1.6,tourPaceScale)));
  }
  function remainingPlaybackSchedule(from) {
    let total = 0;
    for (let i=from;i<sweepIds.length;i++) total += scheduledMoveMs(i) + (navmeTourUrl ? 0 : 180) + scheduledDwellMs(i)
      + (previewBudget?.legs[i]?.overheadMs || 0);
    if(navmeTourUrl && from<sweepIds.length)total+=450; // final destination framing
    return total;
  }
  function beginPlayback(from, prefixMs = 0) {
    cancelPlayback();
    const run = playbackGeneration;
    mapProgressActive=true;
    document.body.classList.add("preview-session-active");
    playing = true; stopped = false; previewFinished = false;
    syncPreviewButton();
    lastConfirmedSweep = null; lastConfirmedRotation = null; latestPlaybackPose = null;
    const sdk = mpSdk;
    try {
      if (sdk && sdk.Camera && sdk.Camera.pose && sdk.Camera.pose.subscribe) {
        playbackPoseSub = sdk.Camera.pose.subscribe(pose => { if (playbackCurrent(run)) cachePlaybackPose(pose); });
      }
      if (sdk && sdk.Camera && sdk.Camera.getPose) Promise.resolve(sdk.Camera.getPose()).then(pose => {
        if (playbackCurrent(run)) cachePlaybackPose(pose);
      }).catch(() => {});
    } catch (_) {}
    const clock = ensurePlaybackClock();
    const duration=prefixMs+remainingPlaybackSchedule(from);
    previewDuration = duration;
    previewProgress?.(0,true);
    if(previewBudget)previewBudget.countdown=previewBudget.createCountdown(duration / previewSpeed);
    if(journeyPreview?.state)journeyPreview.state.durations[journeyPreview.index]=duration;
    if(clock)clock.reset(duration);
    return run;
  }
  async function playbackDelay(ms, run) {
    let left = ms / previewSpeed;
    while (left > 0 && await waitForPlayback(run)) {
      const result = await new Promise(resolve => {
        const started = performance.now();
        let timer = null, done = false;
        const settle = kind => {
          if (done) return; done = true; clearTimeout(timer);
          left = Math.max(0,left-(performance.now()-started));
          playbackDelayState = null; resolve(kind);
        };
        playbackDelayState = {freeze:()=>settle("paused"),cancel:()=>settle("cancelled")};
        timer = setTimeout(()=>settle("finished"),left);
      });
      if (result === "cancelled") return false;
    }
    return playbackCurrent(run);
  }
  async function playbackPhase(duration, action, run) {
    if (!(await waitForPlayback(run))) return false;
    const clock = ensurePlaybackClock();
    if (clock) clock.begin(duration);
    let cancel;
    const cancelled = new Promise(resolve => { cancel=()=>resolve({cancelled:true}); playbackCancellers.add(cancel); });
    try {
      const result = await Promise.race([Promise.resolve().then(async () => {
        if (!(await waitForPlayback(run))) return;
        return action();
      }).then(value=>({value})),cancelled]);
      if (result.cancelled || !(await waitForPlayback(run))) return false;
      if (clock) clock.complete();
      return true;
    } catch (error) {
      // A rejected transition is over. Consume its reserved budget before a
      // retry is added, so failed flights cannot leave phantom time behind.
      if (playbackCurrent(run) && clock) clock.complete();
      throw error;
    } finally { playbackCancellers.delete(cancel); }
  }
  function startCameraActivity(active) {
    if (!active) return;
    active.started = true;
    active.lastMotion = performance.now();
    clearInterval(active.watch);
    // Pose is the SDK's existing movement observable. If it stops changing,
    // hold the current phase too, rather than spending its remaining time.
    if (playbackPoseSub) active.watch = setInterval(() => {
      if (activeCameraMove !== active || !playing || active.stalled) return;
      if (performance.now() - active.lastMotion > 500) {
        active.stalled = true;
        if (playbackClock) playbackClock.freeze();
      }
    }, 200);
  }
  async function withCameraActivity(run, action) {
    const active = {sdk:mpSdk,fromSid:lastConfirmedSweep,rotation:lastConfirmedRotation};
    activeCameraMove = active;
    try {
      return await action(active);
    } finally {
      clearInterval(active.watch);
      if (activeCameraMove === active) {
        activeCameraMove = null;
        if (active.stalled && playing && playbackCurrent(run) && playbackClock) playbackClock.resume();
      }
    }
  }
  async function timedCameraMove(id, options, run) {
    if (run == null) { await mpSdk.Sweep.moveTo(id,options); return true; }
    return withCameraActivity(run, active => playbackPhase((options.transitionTime || 0)+(options.previewTurnMs || 0), () => {
      active.guidanceIndex=options.guidanceIndex;
      if(options.flightId)Object.assign(active,{flightId:options.flightId,startIndex:options.guidanceIndex,endIndex:options.endIndex});
      startCameraActivity(active);
      return active.sdk.Sweep.moveTo(id, options);
    }, run));
  }
  function timedFacing(i, run) {
    return withCameraActivity(run, active => playbackPhase(180, () => faceAlongRoute(i, run, active), run));
  }

  async function getPoseYaw() {
    if (!mpSdk || !mpSdk.Camera) return null;
    try {
      if (typeof mpSdk.Camera.getPose === "function") {
        const pose = await mpSdk.Camera.getPose();
        if (pose && pose.rotation && pose.rotation.y != null) return +pose.rotation.y;
      }
    } catch (_) { /* ignore */ }
    try {
      if (mpSdk.Camera.pose && typeof mpSdk.Camera.pose.getLatest === "function") {
        const pose = mpSdk.Camera.pose.getLatest();
        if (pose && pose.rotation && pose.rotation.y != null) return +pose.rotation.y;
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  /**
   * 1A: Nav pointer — ALWAYS visible while tour is playing; tip points toward next waypoint
   * (or dest at last). SVG tip is screen-up at 0°, so rotate(rel) only (no -90° ➤ offset).
   * Do NOT use low-opacity "subtle" when aligned.
   */
  async function updateDirArrow(i) {
    const el = ensureDirArrowMount();
    if (!el) return;
    if (!playing || stopped || !sweepIds.length) {
      hideDirArrow();
      return;
    }
    const want = headingToward(i != null ? i : stepI);
    // Keep pointer up even if heading unknown (still signals "touring").
    const poseYaw = await getPoseYaw();
    let rel = 0;
    if (want != null && Number.isFinite(want) && poseYaw != null) {
      rel = normDeltaDeg(want - poseYaw);
    }
    const absRel = Math.abs(rel);
    el.hidden = false;
    el.removeAttribute("hidden");
    el.setAttribute("aria-hidden", "false");
    el.classList.add("visible");
    el.classList.toggle("big", absRel > HUD_TURN_EMPHASIS_DEG);
    el.classList.remove("subtle"); // never fade — always high-contrast while playing
    const glyph = el.querySelector(".mp-dir-arr");
    if (glyph) {
      glyph.style.transform = `rotate(${rel}deg)`;
      glyph.style.opacity = "1";
    }
  }

  /**
   * Showcase / Three.js yaw (deg): identity looks down −Z; positive y turns right.
   * Forward = (−sin(y), 0, −cos(y)) ⇒ y = atan2(−dx, −dz). Using atan2(dx, dz) faces REVERSE.
   * `from`/`to` are Showcase Y-up positions ({x,y,z}).
   */
  function yawSdk(from, to) {
    if (!from || !to || from.x == null || to.x == null) return null;
    const dx = (+to.x) - (+from.x);
    const dz = (+to.z) - (+from.z);
    if (Math.hypot(dx, dz) < 1e-4) return null;
    return Math.atan2(-dx, -dz) * 180 / Math.PI;
  }

  function facingRotationSdk(from, to, includePitch) {
    const yaw = yawSdk(from, to);
    if (yaw == null || !Number.isFinite(yaw)) return null;
    const rotation = {x: 0, y: yaw};
    if (includePitch && Number.isFinite(+from.y) && Number.isFinite(+to.y)) {
      const horizontal = Math.hypot(to.x - from.x, to.z - from.z);
      const pitch = Math.atan2(to.y - from.y, horizontal) * 180 / Math.PI;
      rotation.x = Math.max(-58, Math.min(28, pitch));
    }
    return rotation;
  }

  function facingRotationNavme(from, to) {
    const yaw = yawSdk(from, to);
    if (yaw == null || !Number.isFinite(yaw)) return null;
    const horizontal = Math.hypot(to.x - from.x, to.z - from.z);
    const pitch = Math.atan2(to.y - from.y, horizontal) * 180 / Math.PI;
    return {x:Math.max(-85, Math.min(85, pitch)), y:yaw};
  }

  // POI coordinates can describe a floor anchor, and legacy saved views may
  // contain near-vertical pitch. Keep place framing readable without changing
  // the unrestricted camera rotation used by elevator travel or manual looking.
  function poiFacingRotation(rotation) {
    if (!rotation || !Number.isFinite(rotation.x) || !Number.isFinite(rotation.y)) return null;
    // POI viewpoints are authored at different camera heights and often carry
    // a stale pitch from the capture. Keep the horizontal heading, but level
    // the arrival camera so the place is framed instead of the ceiling/floor.
    return {x:0, y:rotation.y};
  }

  /** Look-ahead: current sweep → next (or dest). Model Z-up via modelToSdk. */
  function headingToward(i) {
    const a = modelToSdk(sweepNodes[i]);
    let b = null;
    if (i + 1 < sweepNodes.length) b = modelToSdk(sweepNodes[i + 1]);
    else if (routeDest) b = modelToSdk(routeDest);
    return yawSdk(a, b);
  }


  async function sdkSweepPosition(id) {
    if (!mpSdk || !id) return null;
    try {
      const data = mpSdk.Sweep && mpSdk.Sweep.data;
      if (!data) return null;
      let sw = null;
      if (typeof data.get === "function") sw = data.get(id);
      else if (data[id]) sw = data[id];
      if (!sw && typeof data.then === "function") {
        const m = await data;
        sw = (m && m.get) ? m.get(id) : (m && m[id]);
      }
      if (sw && sw.position) return { x: sw.position.x, y: sw.position.y, z: sw.position.z };
    } catch (_) { /* ignore */ }
    const n = sweepNodes.find(s => s && s.id === id);
    return modelToSdk(n);
  }

  /** @returns {boolean|undefined} false if pose is ~reverse (>90°) of want; true/undefined otherwise */
  async function assertFacingYaw(wantYaw, label) {
    if (wantYaw == null || !Number.isFinite(wantYaw)) return;
    try {
      const got = await getPoseYaw();
      if (got == null) return;
      const delta = Math.abs(normDeltaDeg(wantYaw - got));
      if (delta > 15) {
        console.warn("look-ahead yaw mismatch", { label: label || "face", want: wantYaw, got, delta });
      }
      if (delta > 90) return false; // treat as reverse — caller should try lookAt
      return true;
    } catch (_) { /* ignore */ }
  }

  /**
   * 3A: Point camera along the route toward the **next waypoint** (or dest on last stop).
   * Prefer smooth Camera.setRotation({speed}); lookAt second; INSTANT Sweep.moveTo last (avoid remount thrash).
   */
  async function faceAlongRoute(i, run, activity) {
    const ready = () => run == null ? Promise.resolve(true) : waitForPlayback(run);
    if (!mpSdk || !mpSdk.Camera || !(await ready())) return;
    // This settling pause is part of the playback schedule. SDK corrections
    // after it can take longer; they never consume the next flight's budget.
    if (run != null && !(await playbackDelay(180, run))) return;
    const fromId = sweepIds[i];
    const from = await sdkSweepPosition(fromId) || modelToSdk(sweepNodes[i]);
    if (!(await ready())) return;
    let to = null;
    // Look-ahead: next sweep when available — not always final dest (indoor corridors).
    if (i + 1 < sweepIds.length) {
      to = await sdkSweepPosition(sweepIds[i + 1]) || modelToSdk(sweepNodes[i + 1]);
    } else if (routeDest) {
      to = modelToSdk(routeDest);
    } else if (i > 0) {
      const prev = await sdkSweepPosition(sweepIds[i - 1]) || modelToSdk(sweepNodes[i - 1]);
      if (prev && from) {
        to = { x: from.x + (from.x - prev.x), y: from.y, z: from.z + (from.z - prev.z) };
      }
    }
    if (!(await ready()) || !from || !to) return;
    const finalTarget = i === sweepIds.length - 1 && routeHasLookTarget;
    const rotation = facingRotationSdk(from, to, finalTarget);
    if (!rotation) return;
    const yaw = rotation.y;

    // moveTo() already set this same look-ahead heading as the in-flight rotation target,
    // so the camera should already be facing here on fast devices — skip if close to avoid
    // any perceptible residual snap on arrival (this call is now just a safety net, not the
    // primary turn). On some Android/lower-powered renderers, the FLY transition's in-flight
    // rotation hasn't actually finished settling by the time Sweep.moveTo's promise resolves
    // — a single immediate pose read can look "close enough" while the camera is still
    // mid-rotation, which skipped the correction below and left it facing the wrong way.
    // Confirm with a second read a beat later before trusting the skip; only bail out if
    // BOTH agree. This never changes behaviour where the first read was already correct
    // (iOS/desktop today) — it only catches the case where it wasn't really done yet.
    try {
      const got1 = await getPoseYaw();
      if (!(await ready())) return;
      if (rotation.x === 0 && got1 != null && Math.abs(normDeltaDeg(yaw - got1)) < 6) {
        if (run == null) await new Promise(r => setTimeout(r, 180));
        const got2 = await getPoseYaw();
        if (!(await ready())) return;
        if (got2 == null || Math.abs(normDeltaDeg(yaw - got2)) < 6) return;
      }
    } catch (_) { /* ignore */ }
    const target = { x: to.x, y: finalTarget ? to.y : from.y, z: to.z };

    // Prefer smooth setRotation with Showcase −Z forward yaw; lookAt recovers if pose still reverse.
    if (typeof mpSdk.Camera.setRotation === "function") {
      try {
        if (!(await ready())) return;
        if (activity) startCameraActivity(activity);
        await mpSdk.Camera.setRotation(rotation, { speed: FACE_ROTATE_SPEED });
        const ok = await assertFacingYaw(yaw, "setRotation+speed");
        if (ok !== false) return;
      } catch (e) { console.warn("Camera.setRotation(speed) failed", e); }
      try {
        if (!(await ready())) return;
        if (activity) startCameraActivity(activity);
        await mpSdk.Camera.setRotation(rotation);
        const ok = await assertFacingYaw(yaw, "setRotation");
        if (ok !== false) return;
      } catch (e2) { console.warn("Camera.setRotation failed", e2); }
    }

    try {
      if (typeof mpSdk.Camera.lookAt === "function") {
        if (!(await ready())) return;
        if (activity) startCameraActivity(activity);
        await mpSdk.Camera.lookAt(target);
        await assertFacingYaw(yaw, "lookAt");
        return;
      }
    } catch (e) { console.warn("Camera.lookAt failed", e); }

    // Last resort: same-sweep INSTANT with rotation (can thrash WebGL — avoid if possible)
    try {
      if (!(await ready())) return;
      if (activity) startCameraActivity(activity);
      await mpSdk.Sweep.moveTo(fromId, {
        rotation: rotation,
        transition: (mpSdk.Sweep.Transition && mpSdk.Sweep.Transition.INSTANT) || undefined,
      });
      await assertFacingYaw(yaw, "moveTo-instant");
    } catch (_) { /* ignore */ }
  }


  function waitIframeLoad(iframe, gen) {
    return new Promise((resolve) => {
      let settled = false, timer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        iframe.removeEventListener("load", onLoad);
        resolve();
      };
      const onLoad = () => {
        try {
          const src = iframe.getAttribute("src") || "";
          if (!src || src === "about:blank") return; // ignore blank reset
        } catch (_) { /* ignore */ }
        done();
      };
      iframe.addEventListener("load", onLoad);
      timer = setTimeout(done, 12000);
      // If already complete for a real URL
      try {
        const src = iframe.getAttribute("src") || "";
        if (src && src !== "about:blank" && iframe.contentWindow) {
          // cannot read cross-origin readyState; rely on load / timeout
        }
      } catch (_) { /* ignore */ }
      void gen;
    });
  }

  function phaseConsts(sdk) {
    const P = (sdk && sdk.App && sdk.App.Phase) || {};
    return {
      PLAYING: P.PLAYING || "appphase.playing",
      WAITING: P.WAITING || "appphase.waiting",
      STARTING: P.STARTING || "appphase.starting",
      LOADING: P.LOADING || "appphase.loading",
      ERROR: P.ERROR || "appphase.error",
    };
  }

  async function readPhase(sdk, run) {
    if (!sdk || !sdk.App || !sdk.App.state) return null;
    try {
      if (sdk.App.state && typeof sdk.App.state.getLatest === "function") {
        const st = sdk.App.state.getLatest();
        if (st && st.phase) return st.phase;
      }
    } catch (_) { /* ignore */ }
    return await new Promise((resolve) => {
      let done = false, timer = null, unsub = null;
      const cleanup = () => {
        clearTimeout(timer);
        try {
          if (typeof unsub === "function") unsub();
          else if (unsub && unsub.cancel) unsub.cancel();
          else if (unsub && unsub.unsubscribe) unsub.unsubscribe();
        } catch (_) {}
      };
      const cancel = () => fin(null);
      const fin = (p) => {
        if (done) return; done = true;
        cleanup(); playbackCancellers.delete(cancel); resolve(p);
      };
      if (run != null) playbackCancellers.add(cancel);
      try {
        unsub = sdk.App.state.subscribe((st) => fin(st && st.phase));
      } catch (_) { fin(null); }
      if (done) cleanup();
      else timer = setTimeout(() => fin(null), 1500);
    });
  }

  async function waitPlaying(sdk, timeoutMs, onWaiting, isCurrent) {
    if (!sdk || !sdk.App || !sdk.App.state) return false;
    const Ph = phaseConsts(sdk);
    const deadline = Date.now() + (timeoutMs || 60000);
    let prompted = false;
    try {
      // Poll + waitUntil so we never treat WAITING as ready (older bug: empty Phase made waitUntil resolve immediately).
      while (Date.now() < deadline) {
        if (isCurrent && !isCurrent()) return false;
        const phase = await readPhase(sdk);
        if (isCurrent && !isCurrent()) return false;
        if (phase === Ph.ERROR) {
          connectError = "Showcase reported an error phase";
          return false;
        }
        if (phase === Ph.PLAYING) return true;
        if ((phase === Ph.WAITING || phase === Ph.LOADING || phase === Ph.STARTING || !phase) && !prompted) {
          prompted = true;
          if (typeof onWaiting === "function") onWaiting(phase || Ph.WAITING);
        }
        const remaining = Math.max(500, deadline - Date.now());
        let pollTimer = null;
        try {
          await Promise.race([
            sdk.App.state.waitUntil(st => st && st.phase === Ph.PLAYING),
            new Promise((r) => { pollTimer = setTimeout(r, Math.min(4000, remaining)); })
          ]);
        } catch (_) {
          await new Promise(r => setTimeout(r, 400));
        } finally { clearTimeout(pollTimer); }
      }
      connectError = "timeout waiting for PLAYING (still on Matterport launch/Enter screen?)";
      return false;
    } catch (e) {
      connectError = (connectError || "") + (connectError ? "; " : "") + ((e && e.message) || "Showcase not ready");
      return false;
    }
  }

  function connectSdk(iframe, epoch = viewerEpoch, canCommit = () => true) {
    const source = iframe.getAttribute ? iframe.getAttribute("src") : iframe.src;
    if (sdkConnection && sdkConnection.iframe === iframe && sdkConnection.epoch === epoch && sdkConnection.source === source) {
      viewerTrace("navigation", {action:"background-open", reason:"duplicate"});
      return sdkConnection.promise;
    }
    const entry = {iframe, epoch, source, model:modelId};
    sdkConnection = entry;
    const key = applicationKey;
    const current = () => sdkConnection === entry && viewerEpoch === epoch && canCommit()
      && entry.model === modelId && source === (iframe.getAttribute ? iframe.getAttribute("src") : iframe.src);
    entry.promise = (async () => {
      if (navmeTourUrl) {
        try {
          await loadNavmeSdkScript(navmeTourUrl);
          if (!current()) return null;
          const raw = await window.NavmeTour.connect(iframe);
          if (!current()) { raw.disconnect(); return null; }
          const connected = adaptNavmeTourSdk(raw);
          mpSdk = connected;
          window.__mpSdk = connected;
          connectError = "";
          return connected;
        } catch (error) {
          if (current()) { connectError = String(error?.message || error); console.warn("[NavMe Maps] connection failed", error); }
          return null;
        }
      }
      if (!key) return null;
      try {
        await loadSdkScript();
        if (!current()) { viewerTrace("operation.stale", {reason:"stale"}); return null; }
        if (!window.MP_SDK || !window.MP_SDK.connect) throw new Error("SDK bootstrap unavailable");
        viewerTrace("sdk.init.start", {generation:epoch, modelId:entry.model});
        const connected = await window.MP_SDK.connect(iframe, key, "");
        if (!current()) {
          viewerTrace("operation.stale", {reason:"stale", generation:epoch});
          try { if (connected !== mpSdk && connected && connected.disconnect) connected.disconnect(); } catch (_) {}
          return null;
        }
        connectError = "";
        mpSdk = connected;
        window.__mpSdk = connected;
        viewerTrace("sdk.init.success", {generation:epoch, modelId:entry.model});
        if (window.WFVenueInfo && connected.Model && connected.Model.getDetails) {
          const wf = window.WF || {}, cfg = wf.cfg || {}, building = wf.building || {};
          const context = {slug:building.slug || cfg.slug, modelId:entry.model,
            name:building.name || cfg.name, address:building.address || cfg.address};
          void window.WFVenueInfo.load(context);
          void Promise.resolve().then(() => connected.Model.getDetails()).then(details => {
            const slug = (window.WF && WF.building && WF.building.slug) || (window.WF && WF.cfg && WF.cfg.slug);
            if (current() && mpSdk === connected && slug === context.slug) window.WFVenueInfo.acceptSdk(details, context);
          }).catch(() => {});
        }
        return connected;
      } catch (error) {
        if (!current()) { viewerTrace("operation.stale", {reason:"stale", generation:epoch}); return null; }
        connectError = "Digital twin connection failed";
        viewerTrace("sdk.init.failure", {generation:epoch, reason:"failure"});
        // A stale failure must never clear a newer connected SDK.
        return null;
      }
    })();
    return entry.promise;
  }

  async function knownSweepIds(sdk) {
    const collect = value => {
      const ids = new Set();
      const add = sw => {
        if (!sw || typeof sw !== "object") return;
        for (const value of [sw.id, sw.sid, sw.uuid, sw.matterport_id]) {
          if (value != null && String(value)) ids.add(String(value));
        }
      };
      if (Array.isArray(value)) value.forEach(add);
      else if (value && typeof value === "object") {
        const values = Object.values(value);
        if (values.some(item => item && typeof item === "object")) values.forEach(add);
        else Object.keys(value).forEach(id => ids.add(String(id)));
      }
      return ids;
    };
    try {
      const data = sdk.Sweep && sdk.Sweep.data;
      if (data) {
        const ids = collect(data);
        if (ids.size) return ids;
      }
    } catch (_) { /* ignore */ }
    try {
      if (sdk.Sweep && typeof sdk.Sweep.getData === "function") {
        const d = await sdk.Sweep.getData();
        const ids = collect(d);
        if (ids.size) return ids;
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  // ── Floor control for ui.js's floor-picker buttons (Showcase's own floor explorer is
  // hidden — see f=0 in showcaseUrl). Matterport's native Floor API turned out to be a dead
  // end for this content: Floor.getData() reports totalFloors:1 here (floors were never
  // tagged in Matterport's own capture tool), so Floor.moveTo() is a silent no-op — verified
  // live (moveTo(0) resolves but currentFloor stays -1). Our 5 floors are a NavMe-only
  // construct, built from each sweep's real height (WF.cfg.floors[].elevation, same SDK Y-up
  // units as sweep.position.y — see WFNavmeshRoute.floorAt, already used by the navmesh
  // router for the same height→floor lookup).
  //
  // First version flew the camera into a representative sweep on that floor (Sweep.moveTo),
  // which switches Showcase out of Dollhouse into first-person Panorama mode — not what was
  // asked for ("show the floors in the dollhouse view"). Camera.lookAt(target), verified live,
  // re-centres the Dollhouse orbit on a point WITHOUT leaving Dollhouse mode (confirmed via
  // Camera.getPose(): mode stayed "mode.dollhouse", position moved toward the target, rotation
  // unchanged) — so floor buttons now stay in Dollhouse and just refocus on that floor. ──
  function sweepFloorId(sdkY) {
    try {
      const floors = (window.WF && WF.cfg && WF.cfg.floors) || [];
      if (window.WFNavmeshRoute && WFNavmeshRoute.floorAt) {
        const f = WFNavmeshRoute.floorAt(sdkY, floors);
        return f ? f.id : null;
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  async function ensureDollhouse(sdk = mpSdk, isCurrent = () => sdk === mpSdk) {
    if (!sdk || !isCurrent()) return false;
    const Mode = sdk.Mode;
    if (!Mode || !Mode.moveTo || !Mode.Mode) return false;
    const dh = Mode.Mode.DOLLHOUSE || Mode.Mode.Dollhouse || "mode.dollhouse";
    const isIOS = typeof isIOSClient === "function" ? isIOSClient() : false;
    const tr = (sdk.Camera && sdk.Camera.TransitionType) || Mode.TransitionType || Mode.Transition;
    const transition = isIOS
      ? ((tr && (tr.FADEOUT || tr.INSTANT)) || undefined)
      : ((tr && tr.FLY) || undefined);
    await Mode.moveTo(dh, { transition });
    if (!isCurrent()) return false;
    await frameWholeBuilding(sdk, isCurrent);
    return isCurrent();
  }

  async function showDollhouse() {
    const sdk = mpSdk || getLiveConnection()?.sdk;
    if (!sdk) return false;
    return ensureDollhouse(sdk, () => sdk === mpSdk || sdk === getLiveConnection()?.sdk);
  }

  /**
   * Re-centre the Dollhouse camera on the whole building's bounding-box centre instead
   * of leaving Showcase's own default framing, which here lands off-centre (the model
   * pushed to one side of frame, a lot of empty space on the other) rather than zoomed
   * out enough to show the whole footprint. Dollhouse has no SDK zoom API at all —
   * Camera.zoomTo/zoomBy both reject live with "Zoom controls are currently only
   * supported in Panorama mode" (verified directly against this model) — so re-centring
   * via Camera.lookAt (which DOES work in Dollhouse, confirmed live) is the only lever
   * available; Showcase itself still picks the final framing distance for that point.
   * Best-effort: swallows failures so a slow/missing sweep list never blocks entry.
   */
  async function frameWholeBuilding(sdk, isCurrent = () => sdk === mpSdk) {
    if (!sdk || !sdk.Camera || !isCurrent()) return;
    try {
      const sweeps = await rtReadSweeps(sdk);
      if (!isCurrent() || !sweeps.length) return;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const s of sweeps) {
        const p = s.position;
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
      }
      const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
      await sdk.Camera.lookAt(center);
    } catch (e) { console.warn("[MpBackground] frameWholeBuilding failed", e && (e.message || e)); }
  }

  /** floorId: one of WF.cfg.floors[].id (e.g. "F1"), or "all"/falsy to reset to the default,
   *  unfiltered Dollhouse overview this background view already opens into. */
  async function setFloor(floorId) {
    const sdk = mpSdk;
    if (!sdk) return false;
    if (!floorId || floorId === "all") {
      try { return await ensureDollhouse(sdk); }
      catch (e) { console.warn("[MpPreview] setFloor(all) failed", e); return false; }
    }
    const rtSweeps = await rtReadSweeps(sdk);
    if (sdk !== mpSdk || !rtSweeps.length) return false;
    const onFloor = rtSweeps.filter(s => sweepFloorId(s.position.y) === floorId);
    if (!onFloor.length) return false;
    // Centroid of that floor's sweeps — the point the Dollhouse camera re-centres on.
    const cx = onFloor.reduce((a, s) => a + s.position.x, 0) / onFloor.length;
    const cy = onFloor.reduce((a, s) => a + s.position.y, 0) / onFloor.length;
    const cz = onFloor.reduce((a, s) => a + s.position.z, 0) / onFloor.length;
    try {
      if (!(await ensureDollhouse(sdk))) return false;
      await sdk.Camera.lookAt({ x: cx, y: cy, z: cz });
      return true;
    } catch (e) { console.warn("[MpPreview] setFloor lookAt failed", e); return false; }
  }

  /** Camera.zoomBy is only valid in first-person Inside mode (pose.mode === "mode.inside" —
   *  verified live; Dollhouse rejects it with "Zoom controls are currently only supported in
   *  Panorama mode", a misleading message since the real mode string is "inside" not
   *  "panorama"). Dollhouse has NO zoom/dolly API at all: moveInDirection is Inside-only too,
   *  orbit() turned out to be an auto-spin toggle (not a manual nudge), and Camera.lookAt —
   *  the only way to reposition in Dollhouse — snaps to ITS OWN preferred framing distance for
   *  whatever point it's given, not a proportional move toward it (verified live: aiming it at
   *  a point just 10m ahead from ~200 units out away moved the camera 146 units in one step,
   *  the opposite of a gentle zoom step). So Dollhouse zoom is left as a no-op here — the
   *  dollhouse view still supports native pinch/scroll zoom by interacting with it directly. */
  async function zoomBy(delta) {
    viewerTrace("navigation", {action:"camera-zoom"});
    const sdk = mpSdk;
    if (!sdk || !sdk.Camera) return false;
    try {
      const pose = await sdk.Camera.getPose();
      if (sdk !== mpSdk) return false;
      if (pose && pose.mode === "mode.inside" && typeof sdk.Camera.zoomBy === "function") {
        await sdk.Camera.zoomBy(delta);
        return true;
      }
    } catch (e) { console.warn("[MpPreview] zoomBy failed", e); }
    return false;
  }

  /** "Your location" has no GPS/map meaning in mp mode — repurposed as a home/reset button. */
  async function resetView() { return setFloor(null); }

  // An initial overview has no saved sweep to return to: enter Showcase's native
  // Inside view instead of requesting the same Dollhouse view again. From Inside,
  // remember the scan and viewing direction so the overview button can bring both back.
  let homeTogglePose = null, homeToggleTask = null;
  let mapPausedPreview=null, mapWasNav=false, pendingRawMove=null;
  async function trackedRawMove(raw,id,options){
    const task=Promise.resolve().then(()=>raw.Sweep.moveTo(id,options));
    pendingRawMove=task;
    try{return await task;}finally{if(pendingRawMove===task)pendingRawMove=null;}
  }
  let routeMarkerLayer = null, routeMarkerPoseSub = null, routeMarkerRaf = 0;

  function clearRouteMarkers() {
    if (routeMarkerRaf) cancelAnimationFrame(routeMarkerRaf);
    routeMarkerRaf = 0;
    if (routeMarkerPoseSub) { try { routeMarkerPoseSub(); } catch (_) {} routeMarkerPoseSub = null; }
    if (routeMarkerLayer) { routeMarkerLayer.remove(); routeMarkerLayer = null; }
  }
  function setRouteMarkers(markers) {
    clearRouteMarkers();
    const sdk = mpSdk, iframe = $("mpFrame");
    if (!sdk || !iframe || !Array.isArray(markers) || !markers.length || !sdk.Conversion?.worldToScreen) return;
    const container = iframe.parentElement; if (!container) return;
    routeMarkerLayer = document.createElement("div");
    routeMarkerLayer.className = "mp-route-markers";
    routeMarkerLayer.setAttribute("aria-label", "Route endpoints");
    markers.slice(0, 2).forEach((m) => {
      const el = document.createElement("div");
      el.className = "mp-route-marker " + (m.kind === "to" ? "to" : "from");
      el.innerHTML = `<span class="mp-route-marker-pin">${m.kind === "to" ? "📍" : "●"}</span><span>${esc(m.label || (m.kind === "to" ? "To" : "From"))}</span>`;
      routeMarkerLayer.appendChild(el); m.el = el;
    });
    container.appendChild(routeMarkerLayer);
    const draw = async () => {
      if (!routeMarkerLayer || !mpSdk || !sdk.Camera?.getPose) return;
      const pose = await sdk.Camera.getPose().catch(() => null); if (!pose) return;
      const bounds = container.getBoundingClientRect(), frame = iframe.getBoundingClientRect();
      const size = { w: iframe.clientWidth, h: iframe.clientHeight };
      markers.slice(0, 2).forEach((m) => {
        let p = null; try { p = sdk.Conversion.worldToScreen(modelToSdk(m.position), pose, size); } catch (_) {}
        const el = m.el;
        if (!el || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) { if (el) el.hidden = true; return; }
        el.hidden = false; el.style.left = (frame.left - bounds.left + p.x * frame.width / size.w) + "px";
        el.style.top = (frame.top - bounds.top + p.y * frame.height / size.h) + "px";
      });
    };
    const schedule = () => { if (!routeMarkerRaf) routeMarkerRaf = requestAnimationFrame(() => { routeMarkerRaf = 0; void draw(); }); };
    routeMarkerPoseSub = sdk.Camera.pose?.subscribe ? sdk.Camera.pose.subscribe(schedule) : null;
    schedule();
  }
  function toggleHomeView() {
    const sdk = mpSdk;
    if (!sdk) return Promise.resolve({ active: false, ok: false });
    const epoch = viewerEpoch, session = backgroundSession;
    const current = () => sdk === mpSdk && epoch === viewerEpoch && session === backgroundSession;
    if (homeToggleTask && homeToggleTask.sdk === sdk && homeToggleTask.epoch === epoch && homeToggleTask.session === session) {
      return homeToggleTask.promise;
    }
    const campus=navmeTourUrl && window.WF?.building?.slug==="uncc-main-campus";
    let local;
    if(campus){
      try{
        const player=$("mpFrame")?.contentWindow;
        if(player?.navmeSwitchView)local=player;
      }catch(_){ /* External tour providers use the SDK fallback below. */ }
    }
    if(playing){mapPausedPreview=playbackGeneration;mapWasNav=document.body.classList.contains('nav');pause();}
    const entry = { sdk, epoch, session };
    const stale = () => ({ active: false, ok: false, stale: true });
    const run = async () => {
      let inOverview = !!homeTogglePose;
      try {
        if(local){
          inOverview=local.navmeOverviewMode();
          const active=await local.navmeSwitchView(!inOverview);
          if(!current())return stale();
          document.body.classList.toggle("route-map-open",active);
          window.dispatchEvent(new Event("navme-view-change"));
          if(!active){
            const resume=mapPausedPreview;
            mapPausedPreview=null;mapWasNav=false;
            if(resume!==null && playbackCurrent(resume))void play(resume);
          }
          return {active,ok:true};
        }
        // Finish the current camera hop before changing mode; the paused loop
        // cannot launch another hop or spend the remaining preview countdown.
        if(pendingRawMove)await pendingRawMove.catch(()=>{});
        const pose = sdk.Camera && typeof sdk.Camera.getPose === "function" ? await sdk.Camera.getPose() : null;
        if (!current()) return stale();
        if (!pose) return { active: !!homeTogglePose, ok: false };
        const Mode = sdk.Mode, modes = (Mode && Mode.Mode) || {};
        const sid = pose.sweepId || pose.sweep;
        const inside = pose.mode === (modes.INSIDE || "mode.inside") || pose.mode === "mode.inside" || pose.mode === "inside";
        inOverview = !inside;
        const isIOS = isIOSClient();
        if (inOverview) {
          if (homeTogglePose) {
            if (!sdk.Sweep || typeof sdk.Sweep.moveTo !== "function") return { active: true, ok: false };
            const tr = sdk.Sweep.Transition;
            const transition = isIOS ? ((tr && (tr.FADEOUT || tr.INSTANT)) || undefined) : ((tr && tr.FLY) || undefined);
            const options = { transition };
            if (homeTogglePose.rotation) options.rotation = { ...homeTogglePose.rotation };
            await sdk.Sweep.moveTo(homeTogglePose.sweep, options);
          } else {
            if (!Mode || typeof Mode.moveTo !== "function") return { active: false, ok: false };
            const tr = (sdk.Camera && sdk.Camera.TransitionType) || Mode.TransitionType || Mode.Transition;
            const transition = isIOS ? ((tr && (tr.FADEOUT || tr.INSTANT)) || undefined) : ((tr && tr.FLY) || undefined);
            await Mode.moveTo(modes.INSIDE || "mode.inside", { transition });
          }
          if (!current()) return stale();
          homeTogglePose = null;
          document.body.classList.remove('route-map-open');
          if(mapWasNav)document.body.classList.add('nav');
          const resume=mapPausedPreview;mapPausedPreview=null;mapWasNav=false;
          if(resume!==null && playbackCurrent(resume))void play(resume);
          return { active: false, ok: true };
        }
        if (typeof sid !== "string" || !sid) return { active: false, ok: false };
        const saved = { sweep: sid };
        if (pose.rotation && Number.isFinite(pose.rotation.x) && Number.isFinite(pose.rotation.y)) {
          saved.rotation = { x: pose.rotation.x, y: pose.rotation.y };
        }
        if (!(await ensureDollhouse(sdk, current))) return current() ? { active: false, ok: false } : stale();
        if (!current()) return stale();
        homeTogglePose = saved;
        document.body.classList.add("route-map-open");
        if (typeof document !== "undefined" && document.body) document.body.classList.remove("nav");
        try { if (categoryMarkers && typeof categoryMarkers.refresh === "function") categoryMarkers.refresh(); } catch (_) { /* Labels cannot fail a completed camera move. */ }
        return { active: true, ok: true };
      } catch (e) {
        if (!current()) return stale();
        if(!inOverview && mapPausedPreview!==null){
          const resume=mapPausedPreview;mapPausedPreview=null;mapWasNav=false;
          if(playbackCurrent(resume))void play(resume);
        }
        console.warn("[MpPreview] toggleHomeView failed", e);
        return { active: inOverview && !!homeTogglePose, ok: false };
      }
    };
    homeToggleTask = entry;
    entry.promise = run().finally(() => { if (homeToggleTask === entry) homeToggleTask = null; });
    return entry.promise;
  }
  async function currentScanPoint() {
    const live = mpSdk ? { sdk: mpSdk } : (getLiveConnection() || null);
    const sdk = live && live.sdk;
    if (!sdk || !sdk.Camera || typeof sdk.Camera.getPose !== "function") return null;
    let pose = await sdk.Camera.getPose().catch(() => null);
    if (!pose && sdk.Camera.pose?.subscribe) {
      pose = await new Promise(resolve => {
        let done = false, sub = null;
        const finish = value => { if (done) return; done = true; try { if (typeof sub === "function") sub(); else sub?.cancel?.(); } catch (_) {} resolve(value || null); };
        try { sub = sdk.Camera.pose.subscribe(value => { if (value?.position) finish(value); }); } catch (_) { finish(null); }
        setTimeout(() => finish(null), 1200);
      });
    }
    if (!pose || !pose.position) return null;
    const p = sdkToModel(pose.position);
    if (!p) return null;
    return { x: p.x, y: p.y, z: p.z || 0, rotation: pose.rotation || null, scanId: pose.sweepId || pose.sweep || null, floorIndex: pose.floorIndex ?? null };
  }

  async function alignSweepIds(sdk) {
    const known = await knownSweepIds(sdk);
    if (!known || !known.size || !sweepIds.length) return sweepIds;
    const missing = sweepIds.filter(id => !known.has(id));
    if (!missing.length) return sweepIds;
    // case-insensitive remap
    const lower = new Map([...known].map(id => [id.toLowerCase(), id]));
    const mapped = sweepIds.map(id => (known.has(id) ? id : (lower.get(String(id).toLowerCase()) || id)));
    const stillBad = mapped.filter(id => !known.has(id));
    sweepIds = mapped;
    sweepNodes = sweepIds.map((id, i) => Object.assign({}, sweepNodes[i] || {}, { id }));
    if (stillBad.length === sweepIds.length) {
      setStatus("We couldn't find the information needed to guide you through this building. Please try again later.", true);
      return [];
    }
    if (stillBad.length) {
      sweepNodes = sweepNodes.filter(node => known.has(node.id));
      sweepIds = sweepNodes.map(node => node.id);
      buildSweepDistances({});
      setStatus("Some tour stops aren't available. You can explore the remaining " + sweepIds.length + (sweepIds.length === 1 ? " stop." : " stops."), false);
    }
    updateStep();
    return sweepIds;
  }

  /** FLY duration from hop length (metres). Longer, sweeping pans feel more like a tracked
   *  movie shot than a snap-cut; short neighbour hops still stay reasonably brisk. Scaled by
   *  tourPaceScale so the whole tour speeds up on big routes and slows down on small ones. */
  function flyTransitionMs(hopM) {
    if(navmeTourUrl)return Math.max(1,Math.round(Math.max(0,Number(hopM)||0)/1.5*1000));
    let base;
    if (hopM == null || !Number.isFinite(hopM) || hopM <= 0) base = 1400;
    else if (hopM < 1.5) base = 1100;
    else if (hopM < 4) base = 1700;
    else if (hopM < 8) base = 2600;
    else if (hopM < 15) base = 3600;
    else base = 4400; // cap — very long LOS shortcuts
    return Math.round(base * tourPaceScale);
  }

  async function faceNavmeNextStop(i, run, turnMs=650) {
    if (!navmeTourUrl || !mpSdk?.Camera?.setRotation) return true;
    const sdk = mpSdk;
    let to = await sdkSweepPosition(sweepIds[i]) || modelToSdk(sweepNodes[i]);
    if (!to) {
      const sweeps = await rtReadSweeps(sdk);
      to = sweeps.find(row => row.sid === sweepIds[i])?.position || null;
    }
    const pose = await sdk.Camera.getPose().catch(() => null);
    if (run != null && !playbackCurrent(run)) return false;
    const changesLevel=i>0 && Math.abs(sweepNodes[i]?.z-sweepNodes[i-1]?.z)>1;
    const leg=changesLevel ? navmeLegOptions(i,{fromIndex:i-1}) : {};
    if(pose?.position && (leg.liftRide || leg.elevatorEntry)){
      // Aim at the boarding door at eye level, even when the next sweep is upstairs.
      const landing=leg.liftRide ? {x:176.55,z:-22.86} : leg.elevatorEntry;
      to={x:landing.x,y:pose.position.y,z:landing.z};
    }
    const rotation = pose?.position && to && facingRotationNavme(pose.position,to);
    if (!rotation || sdk!==mpSdk) return true;
    try { await sdk.Camera.setRotation(rotation,{speed:turnMs}); }
    catch (e) { console.warn("NavMe camera turn failed", e); }
    return run == null || playbackCurrent(run);
  }

  async function faceNavmeDestination(i, current = () => true) {
    if (!navmeTourUrl || i !== sweepIds.length - 1) return;
    const sdk = mpSdk;
    if(!sdk?.Camera || !current())return;
    const pose = await sdk.Camera.getPose().catch(() => null);
    if(sdk!==mpSdk || !current() || !pose?.position)return;
    // The route already ends at the resolved destination viewing scan. Never
    // move to a second cached scan at arrival; only restore matching framing.
    const destinationView = routeDestinationPoiId == null ? null : savedPoiViews.get(String(routeDestinationPoiId));
    const position=destinationView?.position, rotation=destinationView?.rotation;
    const arrivedScan=destinationView && savedScan(await rtReadSweeps(sdk),destinationView.sweepId);
    if(sdk!==mpSdk || !current())return;
    if(destinationView?.modelId===modelId && position && rotation &&
      (arrivedScan?String(pose.sweep)===arrivedScan.sid:Math.hypot(pose.position.x-position.x,pose.position.y-position.y,pose.position.z-position.z)<.75) &&
      Number.isFinite(rotation.pitch) && Number.isFinite(rotation.yaw)){
      await sdk.Camera.setRotation(poiFacingRotation({x:rotation.pitch,y:rotation.yaw}),{speed:450});
      return;
    }
    if (!routeHasLookTarget || !routeDest) return;
    const target = modelToSdk(routeDest);
    if (!sdk?.Camera?.setRotation || !target) return;
    const facing = poiFacingRotation(facingRotationNavme(pose.position, target));
    if (!facing) return;
    try { await sdk.Camera.setRotation(facing,{speed:450}); }
    catch (e) { console.warn("NavMe destination facing failed", e); }
  }

  function navmeLegOptions(i, options, ids=sweepIds, nodes=sweepNodes, ground=tourGroundPath) {
    if (!navmeTourUrl) return options;
    options={...options,guidanceIndex:i};
    // During the preview introduction stepI already names the next stop.
    const from = options.fromIndex ?? (i === stepI && i > 0 && lastConfirmedSweep === sweepIds[i-1] ? i-1 : stepI);
    if(playing && previewBudget?.legs[i])options={...options,
      playbackRate:previewBudget.rate * previewSpeed,plannedVisits:previewBudget.legs[i].visits,nextPhoto:ids[i+1],previewFlightMs:previewBudget.legs[i].moveMs,previewTurnMs:previewBudget.legs[i].turnMs / previewSpeed};
    if (from === i) return options;
    if(i>from && !nodes[i+1]?.liftRide)options.nextPhoto=ids[i+1];
    else delete options.nextPhoto;
    if(playing && previewBudget?.legs[i])options.glideMs=previewBudget.legs[i].moveMs*previewBudget.rate;
    const ride = i===from+1 ? nodes[i]?.liftRide : from===i+1 ? nodes[from]?.liftRide : null;
    if(ride)options.liftRide=i>from?ride:{from:ride.to,to:ride.from};
    const path = from < i ? ids.slice(from,i+1) : ids.slice(i,from+1).reverse();
    const a = nodes[from]?.routeIndex, b = nodes[i]?.routeIndex;
    if (!ground.length || a == null || b == null) return {...options, path};
    const visits=ground.slice(Math.min(a,b),Math.max(a,b)+1);
    if(a>b)visits.reverse();
    const elevatorLinks = window.WFNavmeshRoute?.getElevatorLinks?.() || [];
    const near = (p,q) => Math.hypot(p.x-q.x,p.y+q.z,p.z-q.y)<.65;
    // Long vertical rides can contain inserted route vertices. Match both
    // authored landings in route order, not only consecutive vertices.
    let elevatorEntry=null, elevatorStart=Infinity;
    for (const link of elevatorLinks) {
      for (const [entry,exit] of [[link.from,link.to],[link.to,link.from]]) {
        const start=visits.findIndex(p=>near(p,entry));
        const end=visits.findIndex((p,j)=>j>start && near(p,exit));
        if(start>=0 && start<elevatorStart && end>start && visits.slice(start,end+1).every(p=>
          Math.hypot(p.x-entry.x,p.y+entry.z)<=1.5)) {
          elevatorEntry=rtToMp(visits[start]);elevatorStart=start;
        }
      }
    }
    if (elevatorEntry && !ride) {
      options = {...options, levelLift:true, elevatorEntry,
        cabin:{board:0,land:1,turnMs:750}};
    }
    const scanStops=[];
    const planned=new Set(path.map(String));
    for(const visit of visits){
      const id=visit.scanId ?? visit.photoId;
      if(id==null || !planned.has(String(id)))continue;
      const previous=scanStops.at(-1);
      if(previous && previous.id===id){
        previous.holdMs=Math.max(previous.holdMs,visit.pause?visit.holdMs:0);
      }else scanStops.push({id,holdMs:visit.pause?visit.holdMs:0});
    }
    if(scanStops[0]?.id!==path[0] || scanStops.at(-1)?.id!==path.at(-1))return {...options,path};
    // Send mesh vertices separately from the panorama capture IDs.
    const geometry=visits.map(p=>({x:p.x,y:p.y,z:p.z??0}));
    let stopIndex=0;
    visits.forEach((visit,index)=>{
      const id=visit.scanId??visit.photoId;
      if(id!=null && scanStops[stopIndex]?.id===id)scanStops[stopIndex++].vertex=index;
    });
    return {...options,path,scanStops:path.map(id=>scanStops.find(s=>String(s.id)===String(id))||{id}),ground:geometry};
  }

  async function moveTo(i, run) {
    if (!mpSdk || i < 0 || i >= sweepIds.length || (run != null && !(await waitForPlayback(run)))) return false;
    const id = sweepIds[i];
    const tr = mpSdk.Sweep.Transition;
    if (navmeTourUrl && !tourGroundPath.length && matchMedia('(prefers-reduced-motion: reduce)').matches && !(await faceNavmeNextStop(Math.min(stepI+1,i), run))) return false;
    // navPathTour: same distance-scaled cinematic FLY as the standard branch — this used
    // to be a hardcoded fast 600ms regardless of hop length, which read as "teleporting".
    if (navPathTour) {
      const tFly = scheduledMoveMs(i);
      // Rotate toward the NEXT waypoint (look-ahead) DURING the flight itself, so the turn
      // happens smoothly mid-transit and the camera lands already facing where it's going
      // next — instead of arriving facing backward and snap-rotating after stopping.
      const navOpts = { transition: (tr && tr.FLY) || "transition.fly", transitionTime: tFly };
      const hNav = headingToward(i);
      if (!navmeTourUrl && hNav != null && Number.isFinite(hNav)) navOpts.rotation = { x: 0, y: hNav };
      try {
        if (!(await timedCameraMove(id,navmeLegOptions(i,navOpts),run))) return false;
        if (run != null) lastConfirmedSweep = id;
      } catch (e) {
        console.warn("Sweep.moveTo failed", id, e);
        return false;
      }
      // Safety-net correction only — the in-flight rotation above should already have
      // landed on this heading, so faceAlongRoute is a no-op unless something drifted.
      if (!navmeTourUrl) {
        if (run != null) {
          if (!(await timedFacing(i, run))) return false;
        } else try { await faceAlongRoute(i); } catch (_) {}
      }
      if (run != null && !playbackCurrent(run)) return false;
      if(!(await finishArrivalFacing(i,run)))return false;
      lastConfirmedSweep=id;
      stepI = i;
      updateStep();
      try { await updateDirArrow(i); } catch (_) { /* ignore */ }
      try { updateDistHud(i); } catch (_) { /* ignore */ }
      try { updateTourInstruction(sweepNodes[i], i === sweepIds.length - 1); } catch (_) { /* ignore */ }
      return true;
    }
    // Standard FLY transition for routes with server-provided sweep IDs.
    const tFly = scheduledMoveMs(i);
    const opts = { transition: (tr && tr.FLY) || "transition.fly", transitionTime: tFly };
    // Rotate toward the NEXT waypoint (look-ahead) during the flight so the turn happens
    // mid-transit, landing already facing onward instead of snap-rotating after arrival.
    const h = headingToward(i);
    if (!navmeTourUrl && h != null && Number.isFinite(h)) opts.rotation = { x: 0, y: h };
    try {
      if (!(await timedCameraMove(id,navmeLegOptions(i,opts),run))) return false;
      if (run != null) lastConfirmedSweep = id;
    } catch (e1) {
      try {
        if (run != null) { if (!playbackCurrent(run)) return false; if (playbackClock) playbackClock.reset(playbackClock.remainingMs()+tFly); }
        if(navmeTourUrl)return false;
        if (!(await timedCameraMove(id,{transition:(tr && tr.FLY)||"transition.fly",transitionTime:tFly},run))) return false;
        if (run != null) lastConfirmedSweep = id;
      } catch (e2) {
        console.warn("Sweep.moveTo failed", id, e2); wfDbg("warn","tour.sweep","Sweep.moveTo failed "+id+" "+(e2&&e2.message||e2));
        return false;
      }
    }
    if (!navmeTourUrl) {
      if (run != null) {
        if (!(await timedFacing(i, run))) return false;
      } else try { await faceAlongRoute(i); } catch (e3) { console.warn("faceAlongRoute",e3); }
    }
    if (run != null && !playbackCurrent(run)) return false;
    if(!(await finishArrivalFacing(i,run)))return false;
    lastConfirmedSweep=id;
    stepI = i;
    updateStep();
    try { await updateDirArrow(i); } catch (_) { /* ignore */ }
    try { updateDistHud(i); } catch (_) { /* ignore */ }
    try { updateTourInstruction(sweepNodes[i], i === sweepIds.length - 1); } catch (_) { /* ignore */ }
    return true;
  }

  async function finishArrivalFacing(i,run){
    if(navmeTourUrl && i<sweepIds.length-1 && matchMedia('(prefers-reduced-motion: reduce)').matches){
      if(run!=null){const turnMs=previewBudget?.legs[i]?.arrivalTurnMs??650;if(!(await playbackPhase(turnMs,()=>faceNavmeNextStop(i+1,run,turnMs / previewSpeed),run)))return false;}
      else await faceNavmeNextStop(i+1);
    }
    if(navmeTourUrl && i===sweepIds.length-1){
      if(run!=null)return playbackPhase(450,()=>faceNavmeDestination(i,()=>playbackCurrent(run)),run);
      await faceNavmeDestination(i);
    }
    return run==null || playbackCurrent(run);
  }

  // One mesh flight per walking stretch. Only the last scan hands back to
  // the stationary panorama viewer. The pose stream updates guidance en route.
  async function glideThrough(first,last,run) {
    const lift=previewBudget.legs[first].liftPlan;
    const path=lift?.path ?? sweepIds.slice(first-1,last+1);
    // Reserve a short stop inside each existing leg budget, scaled with playback.
    const scanTiming=lift?.scanTiming ?? previewBudget.legs.slice(first,last+1).map(leg=>leg.moveMs*previewBudget.rate-(leg.cabin?.turnMs||0));
    const scanHoldMs=200*PREVIEW_BASE_RATE*previewBudget.rate;
    const cabin=lift?.cabin ?? previewBudget.legs[first].cabin;
    const ms=(scanTiming.reduce((sum,time)=>sum+time,0)+(cabin?.turnMs||0))/previewBudget.rate;
    const options={path,cabin,scanTiming,scanHoldMs,transition:"fly",transitionTime:ms,glideMs:ms*previewBudget.rate,
      playbackRate:previewBudget.rate*previewSpeed,guidanceIndex:first,endIndex:last,
      flightId:run+"-"+first};
    if(lift || previewBudget.legs[first].elevator){
      options.levelLift=true;
      options.nextPhoto=sweepIds[last+1];
    }
    try {
      if(!await timedCameraMove(path.at(-1),options,run))return false;
    } catch(error) {
      console.warn("Continuous preview interrupted",error);
      return false;
    }
    if(!await finishArrivalFacing(last,run))return false;
    stepI=last;
    lastConfirmedSweep=path.at(-1);
    updateStep();
    await updateDirArrow(last);
    updateDistHud(last);
    updateTourInstruction(sweepNodes[last],last===sweepIds.length-1);
    return true;
  }

  function play(existingRun) {
    if (!mpSdk || !sweepIds.length) return Promise.resolve();
    if (playbackTask || introductionActive) {
      controlFlight({paused:false});
      playing = true;
      syncPreviewButton();
      if (playbackClock && !(activeCameraMove && activeCameraMove.stalled)) playbackClock.resume();
      releasePlaybackWaiters();
      setStatus("");
      return playbackTask || Promise.resolve();
    }
    const run = existingRun != null ? existingRun : beginPlayback(stepI);
    if (!playbackCurrent(run)) return Promise.resolve();
    playing = true;
    const task = (async () => {
      const phase = await readPhase(mpSdk, run);
      if (!playbackCurrent(run)) return;
      if (phase && phase !== phaseConsts(mpSdk).PLAYING) {
        pause();
        setStatus("Tap Enter in the 3D view, then press Play here to start your tour.", true);
      }
      if (!(await waitForPlayback(run))) return;
      setStatus("");
      updateDistHud(stepI);
      // Both renderers visit the same ordered stops selected from the route.
      for (let i=stepI; i<sweepIds.length; i++) {
        if (!(await waitForPlayback(run))) return;
        const canGlide=navmeTourUrl && previewBudget && mpSdk.Sweep.controlFlight &&
          !matchMedia('(prefers-reduced-motion: reduce)').matches;
        const end=canGlide?previewBudget.walkEnd(sweepIds,i):i;
        const useDolly=canGlide && (end>i || previewBudget.legs[i]?.liftPlan || previewBudget.legs[i]?.elevator);
        const ok = useDolly ? await glideThrough(i,end,run) : await moveTo(i,run);
        if(ok)i=end;
        if (!playbackCurrent(run)) return;
        if (!ok) {
          stepI=i;
          pause();
          setStatus("This stop could not load. Press Play to retry this stop; the preview has not skipped ahead.",true);
          return;
        }
        const dwell = scheduledDwellMs(i);
        if (dwell > 0 && !(await playbackPhase(dwell, () => playbackDelay(dwell, run), run))) return;
        if(previewBudget?.countdown && playbackClock)previewBudget.countdown.checkpoint(playbackClock.remainingMs() / previewSpeed);
      }
      if (!playbackCurrent(run)) return;
      previewFinished = true;
      if (playbackClock) playbackClock.finish();
      playing = false;
      clearPlaybackPose();
      hideDirArrow();
      hideDistHud();
      hideRouteGuidance();
      $("mpDock").hidden = true;
      $("mpInstr").hidden = true;
      setStatus("");
      const destinationPoiId=routeDestinationPoiId;
      setTimeout(()=>{if(playbackCurrent(run)&&previewFinished)window.dispatchEvent(new CustomEvent('wf-preview-complete',{detail:{destinationPoiId,fromName,toName:destName}}));},0);
    })().catch(error => {
      if (!playbackCurrent(run)) return;
      pause();
      console.warn("[Tour] playback interrupted", error);
      setStatus("The preview stopped. You can press Play to continue or Exit to return.", true);
    });
    // Assign before the first SDK await can resolve, so repeated Play cannot
    // create a second camera loop.
    playbackTask = task;
    task.finally(() => { if (playbackTask === task) playbackTask = null; });
    return task;
  }

  function pause() {
    controlFlight({paused:true});
    playing = false;
    syncPreviewButton();
    if (playbackClock) playbackClock.freeze();
    if (playbackDelayState) playbackDelayState.freeze();
    const status=$("visitorPaused");
    if(status){status.textContent=previewLabel("viewer.previewPaused","Preview paused");status.hidden=false;}
    setStatus("Preview paused.");
  }

  function stopWalk() {
    hideRouteGuidance();
    cancelPlayback();
    stepI = 0;
    hideDirArrow();
    hideDistHud();
    updateStep();
    setStatus("");
  }

  async function replayWalk() {
    if (!mpSdk || !sweepIds.length || previewPreparing) return;
    window.wfHideArrivalCard?.();
    stopWalk();
    previewFinished = false;
    const dock = $("mpDock");
    if (dock) dock.hidden = false;
    setStatus("Preparing preview…");
    try { await startRoutePlayback(0, 0, 0); }
    catch (error) { setStatus("The preview couldn't restart. Please try again.", true); console.warn("[Tour] replay failed", error); }
  }

  async function startRoutePlayback(entryMs, leadMs = 0, tailMs = 0) {
    walkthroughBreadcrumbsEnabled=false;updateStep();
    const planningGeneration=openGen,planningSdk=mpSdk;
    previewBudget=null;previewPreparing=true;
    setStatus('Preparing preview…');
    if(navmeTourUrl)entryMs=0;
    if(sweepNodes[0]?.instruction)tailMs=Math.max(tailMs,scheduledDwellMs(0));
    if(navmeTourUrl){
      let measured=[];
      if(mpSdk.Sweep.measureRoute){
        try{measured=await mpSdk.Sweep.measureRoute(sweepIds.slice(1).map((_,j)=>{
          const options=navmeLegOptions(j+1,{fromIndex:j});
          return {path:options.path||sweepIds.slice(j,j+2),scanStops:options.scanStops,ground:options.ground};
        }),excludedPreviewScans);}catch(error){console.warn('Preview timing unavailable',error);previewPreparing=false;setStatus('Preview timing could not load. Please retry.',true);return;}
      }
      const {planPreview,previewCountdown,walkEnd}=await import('/preview-schedule.mjs?v=dolly5');
      const rawLegs=[];
      for(let i=1;i<sweepIds.length;i++){
        const options=navmeLegOptions(i,{fromIndex:i-1});
        let moveMs=measured[i-1]?.durationMs ?? scheduledMoveMs(i);
        let liftPlan;
        if(options.liftRide){
          const {planLiftDolly}=await import('/lift-route.js?v=doors1');
          liftPlan=await planLiftDolly(planningSdk,options.liftRide,sweepIds[i-1],sweepIds[i],i===sweepIds.length-1);
          moveMs=liftPlan.glideMs;
        }
        const cabin=options.cabin;
        if(cabin)moveMs+=cabin.turnMs;
        rawLegs.push({moveMs,liftPlan,cabin,dwellMs:scheduledDwellMs(i),final:i===sweepIds.length-1,
          elevator:!!options.elevatorEntry,liftRide:!!options.liftRide,visits:measured[i-1]?.visits});
      }
      if(planningGeneration!==openGen || planningSdk!==mpSdk)return;
      previewBudget=planPreview(rawLegs,leadMs+entryMs+tailMs+450,isCoarseClient()?1:LIVE_PREVIEW_RATE,!isCoarseClient());
      for(const leg of previewBudget.legs.slice(1)){
        if(leg.liftPlan)continue;
        leg.moveMs+=leg.overheadMs;
        leg.turnMs=leg.arrivalTurnMs=leg.overheadMs=0;
      }
      previewBudget.walkEnd=(ids,i)=>walkEnd(previewBudget.legs,ids,i);
      previewBudget.createCountdown=previewCountdown;
    }
    previewPreparing=false;
    if(planningGeneration!==openGen || planningSdk!==mpSdk)return;
    const startView = savedPoiViews.get(String(routeStartPoiId));
    const entryTurnMs=0;
    const run = beginPlayback(1, leadMs + entryMs + tailMs + entryTurnMs + (!navmeTourUrl && !startView?180:0));
    introductionActive = true;
    updateDistHud(0);
    try {
      if (leadMs && !(await playbackPhase(leadMs, () => playbackDelay(leadMs, run), run))) return;
      const tr = mpSdk.Sweep && mpSdk.Sweep.Transition;
      const options = {transition:(tr && tr.FLY) || "transition.fly", transitionTime:entryMs};
      if(navmeTourUrl){
        // Position at the selected origin before starting the journey.
        // Flying here from the previous destination bypassed all route stops.
        options.transition="instant";
        options.transitionTime=0;
        options.previewFlightMs=0;
        options.previewTurnMs=entryTurnMs;
      }
      const heading = headingToward(0);
      if (heading != null && Number.isFinite(heading)) options.rotation = {x:0,y:heading};
      if (navmeTourUrl) renderRouteGuidance(0,false);
      if (navmeTourUrl && startView?.rotation && String(startView.sweepId)===String(sweepIds[0])) {
        options.rotation={x:startView.rotation.pitch,y:startView.rotation.yaw};
      }
      const pose=navmeTourUrl ? await planningSdk.Camera.getPose().catch(()=>null) : null;
      if(!playbackCurrent(run))return;
      const alreadyAtStart=pose && /inside|panorama/i.test(String(pose.mode))
        && String(pose.sweep)===String(sweepIds[0]);
      if (!alreadyAtStart && !(await timedCameraMove(sweepIds[0], options, run))) return;
      lastConfirmedSweep = sweepIds[0];
      if (tailMs && !(await playbackPhase(tailMs, () => playbackDelay(tailMs, run), run))) return;
      if (!navmeTourUrl && !startView && !(await timedFacing(0, run))) return;
      if (!playbackCurrent(run)) return;
      renderRouteGuidance(0,false);
      stepI = 1;
      const loader = $("mpPreviewLoader");
      if (loader) loader.hidden = true;
      updateStep();
    } catch (error) {
      if (playbackCurrent(run)) {
        cancelPlayback();
        setStatus("The preview couldn't start. Choose Exit to return and try again.", true);
        console.warn("[Tour] entry failed", error);
      }
      return;
    } finally { if (run === playbackGeneration) introductionActive = false; }
    if (playbackCurrent(run)) await play(run);
  }

  // ---- Media-in-twin Option 4: Tag hotspot → glass_v1 HUD (image/video/text + CTA buttons) ----
  let mediaPanels = [];
  let tagSidToPanel = Object.create(null);
  let mediaTagUnsubs = [];
  let mediaTagsInjected = false;

  function modelToSdkPos(p) {
    if (!p || p.x == null || p.y == null) return null;
    return { x: +p.x, y: (p.z != null ? +p.z : 0), z: -(+p.y) };
  }

  function modelToSdkVec(n) {
    if (!n || n.x == null || n.y == null) return null;
    return { x: +n.x, y: (n.z != null ? +n.z : 0), z: -(+n.y) };
  }

  function resolveMediaUrl(src) {
    if (!src) return "";
    const s = String(src).trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s) || s.startsWith("blob:") || s.startsWith("data:")) return s;
    if (s.startsWith("/api/")) return s;
    const cfg = (window.WF && window.WF.cfg) || window.WF_CONFIG || {};
    const slug = cfg.slug || (window.WF && window.WF.building && window.WF.building.slug) || "";
    const apiBase = (cfg.apiBase || (window.WF_CONFIG && window.WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
    if (s.startsWith("media/") && slug) {
      return apiBase + "buildings/" + encodeURIComponent(slug) + "/data/" + s.replace(/^\//, "");
    }
    // relative path under published data
    if (slug && !s.includes("://")) {
      return apiBase + "buildings/" + encodeURIComponent(slug) + "/data/" + s.replace(/^\//, "");
    }
    return s;
  }

  async function loadMediaPanels() {
    mediaPanels = [];
    const cfg = (window.WF && window.WF.cfg) || {};
    if (Array.isArray(cfg.media_panels) && cfg.media_panels.length) {
      mediaPanels = cfg.media_panels.filter(p => p && p.published !== false);
      return mediaPanels;
    }
    const slug = cfg.slug || (window.WF && window.WF.building && window.WF.building.slug);
    const apiBase = (cfg.apiBase || (window.WF_CONFIG && window.WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
    const files = (cfg.files && cfg.files.media_panels) || "media_panels.json";
    if (slug) {
      try {
        const r = await fetch(apiBase + "buildings/" + encodeURIComponent(slug) + "/data/" + files, { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          const list = Array.isArray(d) ? d : (d.panels || d.media_panels || []);
          mediaPanels = list.filter(p => p && p.published !== false);
          if (mediaPanels.length) return mediaPanels;
        }
      } catch (_) { /* ignore */ }
    }
    // Draft fallback: admin JWT → pipeline_config.media_panels (pre-publish preview)
    try {
      const tok = localStorage.getItem("wf_admin_token") || sessionStorage.getItem("wf_admin_token");
      if (tok && slug) {
        const r = await fetch("/api/v1/admin/buildings/" + encodeURIComponent(slug), {
          headers: { Authorization: "Bearer " + tok }, cache: "no-store"
        });
        if (r.ok) {
          const d = await r.json();
          const list = (d.pipeline_config && d.pipeline_config.media_panels) || [];
          mediaPanels = (Array.isArray(list) ? list : []).filter(p => p && p.published !== false);
        }
      }
    } catch (_) { /* ignore */ }
    return mediaPanels;
  }

  function ensureGlassHud() {
    const wrap = document.querySelector("#mpOverlay .mp-frame-wrap");
    if (!wrap) return null;
    let el = $("mpMediaGlass");
    if (!el) {
      el = document.createElement("div");
      el.id = "mpMediaGlass";
      el.className = "mp-media-glass";
      el.hidden = true;
      el.innerHTML = `
        <div class="mp-media-glass-card" id="mpMediaGlassCard" role="dialog" aria-modal="true" aria-label="Media panel">
          <button type="button" class="mp-media-glass-close" id="mpMediaGlassClose" aria-label="Close">×</button>
          <div class="mp-media-glass-title" id="mpMediaGlassTitle"></div>
          <div class="mp-media-glass-well" id="mpMediaGlassWell"></div>
          <div class="mp-media-glass-body" id="mpMediaGlassBody" hidden></div>
          <div class="mp-media-glass-ctas" id="mpMediaGlassCtas" hidden></div>
        </div>`;
      wrap.appendChild(el);
      const closeBtn = $("mpMediaGlassClose");
      if (closeBtn) closeBtn.onclick = (e) => { e.preventDefault(); closeGlassHud(); };
      el.addEventListener("click", (e) => { if (e.target === el) closeGlassHud(); });
    }
    return el;
  }

  function closeGlassHud() {
    const el = $("mpMediaGlass");
    if (!el) return;
    const well = $("mpMediaGlassWell");
    if (well) {
      const vid = well.querySelector("video");
      if (vid) { try { vid.pause(); } catch (_) {} }
      well.innerHTML = "";
    }
    const body = $("mpMediaGlassBody");
    if (body) { body.innerHTML = ""; body.hidden = true; }
    const ctas = $("mpMediaGlassCtas");
    if (ctas) { ctas.innerHTML = ""; ctas.hidden = true; }
    el.hidden = true;
  }

  /** Lightweight markdown → safe HTML (escape text; bold/italic/code/links/breaks). */
  function renderPanelMarkdown(src) {
    const raw = String(src == null ? "" : src);
    // Tokenize links on raw text so hrefs are not double-escaped
    const parts = [];
    let last = 0;
    const linkRe = /\[([^\]\n]{1,80})\]\(([^)\s]{1,500})\)/g;
    let m;
    while ((m = linkRe.exec(raw)) !== null) {
      parts.push({ t: "text", v: raw.slice(last, m.index) });
      const u = String(m[2]).trim();
      if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(u)) {
        parts.push({ t: "a", label: m[1], url: u });
      } else {
        parts.push({ t: "text", v: m[0] });
      }
      last = m.index + m[0].length;
    }
    parts.push({ t: "text", v: raw.slice(last) });
    function fmtInline(chunk) {
      let s = esc(chunk);
      s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
      return s;
    }
    let html = parts.map(function (p) {
      if (p.t === "a") {
        return '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.label) + "</a>";
      }
      return fmtInline(p.v);
    }).join("");
    html = html.replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br>");
    return "<p>" + html + "</p>";
  }

  function safeCtaUrl(url) {
    const u = String(url || "").trim();
    if (!u) return "";
    if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(u)) return u;
    return "";
  }

  function openCtaUrl(url) {
    const u = safeCtaUrl(url);
    if (!u) return;
    try {
      if (u.startsWith("/") || u.startsWith("#")) {
        window.open(u, "_blank", "noopener,noreferrer");
      } else {
        window.open(u, "_blank", "noopener,noreferrer");
      }
    } catch (_) {
      try { location.assign(u); } catch (__) {}
    }
  }

  function renderGlassCtas(panel) {
    const host = $("mpMediaGlassCtas");
    if (!host) return;
    host.innerHTML = "";
    const list = Array.isArray(panel.buttons) ? panel.buttons : (Array.isArray(panel.ctas) ? panel.ctas : []);
    let n = 0;
    list.forEach(function (b) {
      if (!b) return;
      const label = String(b.label != null ? b.label : (b.text || "")).trim();
      const url = safeCtaUrl(b.url != null ? b.url : b.href);
      if (!label || !url) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mp-media-glass-cta";
      btn.textContent = label;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openCtaUrl(url);
      });
      host.appendChild(btn);
      n += 1;
    });
    host.hidden = n === 0;
  }

  function openGlassHud(panel) {
    if (!panel) return;
    ensureOverlay();
    const el = ensureGlassHud();
    if (!el) return;
    const title = $("mpMediaGlassTitle");
    const well = $("mpMediaGlassWell");
    const bodyEl = $("mpMediaGlassBody");
    const card = $("mpMediaGlassCard");
    if (title) title.textContent = panel.name || panel.id || "Media";
    if (well) { well.innerHTML = ""; well.hidden = false; well.classList.remove("text-only"); }
    if (bodyEl) { bodyEl.innerHTML = ""; bodyEl.hidden = true; }
    const url = resolveMediaUrl(panel.src);
    const kind = String(panel.kind || "image").toLowerCase();
    const bodyText = panel.body != null ? String(panel.body) : (panel.text != null ? String(panel.text) : "");
    if (card) {
      // Prefer dark glass for video; text panels use light readable glass.
      card.classList.toggle("dark", kind === "video");
      card.classList.toggle("text-panel", kind === "text");
    }
    if (kind === "text") {
      if (url && well) {
        const img = document.createElement("img");
        img.alt = panel.name || panel.id || "Image";
        img.src = url;
        well.appendChild(img);
        well.classList.add("text-hero");
      } else if (well) {
        well.hidden = true;
        well.classList.add("text-only");
      }
      if (bodyEl) {
        if (bodyText.trim()) {
          bodyEl.innerHTML = renderPanelMarkdown(bodyText);
          bodyEl.hidden = false;
        } else {
          bodyEl.hidden = true;
        }
      }
    } else if (!url) {
      if (well) well.innerHTML = "<p style='color:#fff;padding:16px;font:13px system-ui'>No media URL</p>";
    } else if (kind === "video") {
      const v = document.createElement("video");
      v.controls = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.setAttribute("webkit-playsinline", "");
      v.preload = "metadata";
      v.muted = true; // Safari autoplay policy; user can unmute via controls
      if (panel.poster) v.poster = resolveMediaUrl(panel.poster);
      v.src = url;
      if (well) well.appendChild(v);
      try { v.play().catch(() => {}); } catch (_) {}
    } else {
      const img = document.createElement("img");
      img.alt = panel.name || panel.id || "Image";
      img.src = url;
      if (well) well.appendChild(img);
    }
    renderGlassCtas(panel);
    el.hidden = false;
  }

  function clearMediaTags() {
    mediaTagUnsubs.forEach(u => { try { if (typeof u === "function") u(); } catch (_) {} });
    mediaTagUnsubs = [];
    tagSidToPanel = Object.create(null);
    mediaTagsInjected = false;
    closeGlassHud();
  }

  async function injectMediaTags(sdk) {
    clearMediaTags();
    if (!sdk || !sdk.Tag || typeof sdk.Tag.add !== "function") return 0;
    await loadMediaPanels();
    const panels = (mediaPanels || []).filter(p => {
      if (!p || !p.model || p.model.x == null || p.model.y == null) return false;
      const k = String(p.kind || "image").toLowerCase();
      if (k === "text") {
        const body = (p.body != null ? String(p.body) : (p.text != null ? String(p.text) : "")).trim();
        const btns = Array.isArray(p.buttons) ? p.buttons : [];
        return !!(body || p.src || btns.length);
      }
      return !!p.src;
    });
    if (!panels.length) return 0;
    const payloads = [];
    const order = [];
    for (const p of panels) {
      const anchor = modelToSdkPos(p.model);
      if (!anchor) continue;
      let stem = modelToSdkVec(p.normal);
      if (!stem || (Math.abs(stem.x) + Math.abs(stem.y) + Math.abs(stem.z)) < 1e-6) {
        stem = { x: 0, y: 0.35, z: 0 };
      } else {
        // Normalize to ~0.35 m stem length
        const len = Math.hypot(stem.x, stem.y, stem.z) || 1;
        const s = 0.35 / len;
        stem = { x: stem.x * s, y: stem.y * s, z: stem.z * s };
      }
      const kind = String(p.kind || "").toLowerCase();
      const tagColor = kind === "video"
        ? { r: 0.49, g: 0.3, b: 1 }
        : (kind === "text" ? { r: 0.05, g: 0.62, b: 0.43 } : { r: 0.1, g: 0.45, b: 0.91 });
      payloads.push({
        label: p.name || p.id || "Media",
        description: "",
        anchorPosition: anchor,
        stemVector: stem,
        color: tagColor,
      });
      order.push(p);
    }
    if (!payloads.length) return 0;
    let ids = [];
    try {
      ids = await sdk.Tag.add(payloads);
    } catch (e1) {
      // Some SDK builds take one object at a time
      ids = [];
      for (const one of payloads) {
        try {
          const got = await sdk.Tag.add(one);
          if (Array.isArray(got)) ids.push(...got);
          else if (got) ids.push(got);
        } catch (e2) {
          console.warn("Tag.add failed", e2);
        }
      }
    }
    if (!Array.isArray(ids)) ids = ids ? [ids] : [];
    ids.forEach((sid, i) => {
      if (sid && order[i]) tagSidToPanel[sid] = order[i];
    });
    const onOpen = (sid) => {
      const id = typeof sid === "string" ? sid : (sid && (sid.id || sid.sid || sid.tagId));
      const panel = id && tagSidToPanel[id];
      if (!panel) return;
      openGlassHud(panel);
      // Dismiss Matterport billboard dock so our glass card is the playback surface
      try {
        if (sdk.Tag && typeof sdk.Tag.close === "function") sdk.Tag.close(id);
      } catch (_) { /* ignore */ }
    };
    try {
      if (sdk.Tag.open && typeof sdk.Tag.open.subscribe === "function") {
        mediaTagUnsubs.push(sdk.Tag.open.subscribe(onOpen));
      }
    } catch (_) { /* ignore */ }
    try {
      // Fallback: some builds expose click
      if (sdk.Tag.click && typeof sdk.Tag.click.subscribe === "function") {
        mediaTagUnsubs.push(sdk.Tag.click.subscribe(onOpen));
      }
    } catch (_) { /* ignore */ }
    mediaTagsInjected = ids.length > 0;
    return ids.length;
  }


  /**
   * The already-connected sdk+iframe, including a dismissed preview or the
   * permanent Matterport background, if one is live right now. Letting open() reuse this instead of
   * reconnecting is what removes a full second "load digital twin / connect SDK /
   * wait for ready" cycle every time Tour interior is opened on top of a background
   * that is, from the user's point of view, already showing the exact same space.
   */
  function getLiveConnection(includeDismissedPreview) {
    if (!mpSdk) return null;
    // Other controllers expect a visible permanent background. Only open()
    // opts into reusing a dedicated preview whose overlay was dismissed.
    if (!includeDismissedPreview && !document.body.classList.contains("mp-bg-mode")) return null;
    const iframe = $("mpFrame");
    if (!iframe) return null;
    return { sdk: mpSdk, iframe };
  }

  /**
   * Fast path: reuse the live mp=1 background connection instead of disconnecting
   * and reconnecting the same iframe from scratch. No page handoff either — there is
   * nothing to protect it from (no second Esri context exists in mp=1 mode, see
   * app.js's isMpMode() guard around its own 3D view), so there is no reason left to
   * ever leave this page for Tour interior here.
   */
  async function openUsingLiveConnection(route, live) {
    cancelPlayback();
    cancelWalkTo();
    hideDistHud();
    const gen = ++openGen;
    usingLiveConnection = document.body.classList.contains("mp-bg-mode");
    destName = (route && route._destName) || null;
    fromName = (route && route._fromName) || null;
    tourNavSteps = Array.isArray(route && route._navSteps) ? route._navSteps : [];
    mpSdk = live.sdk;
    const overlay = $("mpOverlay"); if (overlay) overlay.hidden = false;
    document.body.classList.add("mp-open");
    document.body.classList.add("nav"); // hide search/top chrome — see ui.css body.nav rule
    { const d = $("mpDock"); if (d) d.hidden = false; }
    setStatus("");
    const ids = prepareRoute(route || {});
    updateStep();
    updateDest();
    if (!ids.length) {
      setStatus("We couldn't find the information needed to guide you through this building. Please try again later.", true);
    }
    if ((!sweepIds.length || (navmeTourUrl && route?.navPath?.length)) && route && (route.navPath || route.smoothed || route.nodes)) {
      await fillSweepIdsFromNavPath(mpSdk, route);
      if (gen !== openGen) return;
    }
    const aligned = await alignSweepIds(mpSdk);
    if (gen !== openGen) return;
    updateStep();
    if (!aligned.length) {
      setStatus("We couldn't find the information needed to guide you through this building. Please try again later.");
      return;
    }
    await startRoutePlayback(Math.round(2000 * tourPaceScale));
  }

  // Hybrid lifecycle: NavMe owns browsing; a single deferred Showcase owns routes.
  let hybrid = null, hybridRequest = 0;
  let hybridLoadingVisible = false, hybridLastError = "";
  function showHybridLoading(show) {
    hybridLoadingVisible = show;
    const frame = hybrid?.frame;
    if (!frame || hybrid.active) return;
    frame.style.opacity = show ? "1" : "0";
    frame.style.pointerEvents = show ? "auto" : "none";
    frame.style.zIndex = show ? "2" : "1";
    if (show) { frame.removeAttribute("aria-hidden"); frame.removeAttribute("tabindex"); }
    else { frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1; }
  }
  function disposeHybrid() {
    const h = hybrid; hybrid = null;
    if (!h) return;
    clearTimeout(h.expiry);
    for (const sub of h.poseSubs || []) { try { typeof sub === "function" ? sub() : sub?.cancel?.(); } catch (_) {} }
    try { h.sdk?.disconnect?.(); } catch (_) {}
    if (h.frame) { h.frame.src = "about:blank"; h.frame.remove(); }
  }
  function expireHybrid(h) {
    clearTimeout(h.expiry);
    // Release the spare WebGL context after inactivity, especially on phones.
    h.expiry = setTimeout(() => { if (hybrid === h && !h.active) disposeHybrid(); }, 60000);
  }
  function usesNavmeRoutes() {
    return !!navmeTourUrl && (new URL(navmeTourUrl).pathname === "/maps/uncc-main-campus/" || isIOSClient() || new URLSearchParams(location.search).get("tourProvider") !== "hybrid");
  }
  async function warmMatterport(startSweep) {
    // iOS keeps one renderer: browsing, Preview and Walkthrough all use NavMe.
    if (usesNavmeRoutes()) return null;
    if (!navmeTourUrl && !hybrid?.active) return null;
    const identity = viewerIdentity();
    if (hybrid && hybrid.identity !== identity) disposeHybrid();
    if (hybrid) { if (!hybrid.active) expireHybrid(hybrid); return hybrid.promise; }
    const h = {identity, active:false, sdk:null, frame:null}; hybrid = h; hybridLastError = "";
    const prepare = (async () => {
      const config = await resolveConfig(true);
      if (hybrid !== h || identity !== viewerIdentity()) return null;
      if (!config.applicationKey) throw new Error("Matterport is unavailable for this building");
      const frame = document.createElement("iframe"); h.frame = frame;
      frame.id = "mpWarmFrame"; frame.title = "Preparing walkthrough";
      frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1;
      frame.allow = "autoplay;fullscreen;xr-spatial-tracking;gyroscope;accelerometer";
      // Sized but invisible: some browsers suspend a display:none Showcase.
      frame.style.cssText = "position:absolute;width:100%;height:100%;inset:0;opacity:0;pointer-events:none;border:0;";
      const url = new URL(showcaseUrl(config.applicationKey, startSweep, {nativeStartup:false}));
      url.searchParams.set("m", config.modelId);
      url.searchParams.set("dh", "0");
      const loaded = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Walkthrough load timed out")), 90000);
        frame.addEventListener("load", () => { clearTimeout(timer); resolve(); }, {once:true});
        frame.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Walkthrough failed to load")); }, {once:true});
      });
      frame.src = url.toString(); $("mpFrame").parentElement.appendChild(frame);
      showHybridLoading(hybridLoadingVisible);
      await Promise.all([loaded, loadSdkScript()]);
      if (hybrid !== h) return null;
      const sdk = await window.MP_SDK.connect(frame, config.applicationKey, "");
      if (hybrid !== h) { sdk.disconnect?.(); return null; }
      h.sdk = sdk;
      h.poseSubs = [];
      if (sdk.Camera?.pose?.subscribe) h.poseSubs.push(sdk.Camera.pose.subscribe(pose => { h.pose = pose; }));
      if (sdk.Sweep?.current?.subscribe) h.poseSubs.push(sdk.Sweep.current.subscribe(sweep => { h.sweep = sweep; }));
      if (!(await waitPlaying(sdk, 60000, null, () => hybrid === h))) throw new Error("Walkthrough is not ready yet");
      if (hybrid !== h) return null;
      expireHybrid(h);
      return h;
    })();
    h.promise = Promise.race([prepare, new Promise((_, reject) => {
      h.deadline = setTimeout(() => reject(new Error("Walkthrough preparation timed out")), 120000);
    })]).finally(() => clearTimeout(h.deadline)).catch(error => {
      if (hybrid === h) disposeHybrid();
      console.warn("[Hybrid] preparation failed", error.message);
      hybridLastError = String(error.message || error);
      return null;
    });
    return h.promise;
  }
  async function enterMatterportRoute() {
    if (usesNavmeRoutes()) return getLiveConnection(true);
    if (hybrid?.returning) await hybrid.returning;
    if (hybrid?.active) return getLiveConnection(true);
    if (!navmeTourUrl) return getLiveConnection(true);
    const request = ++hybridRequest;
    const button = document.createElement("button");
    button.type = "button"; button.textContent = "Preparing walkthrough… Cancel";
    button.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:9999;padding:12px 20px;border-radius:20px;border:0;background:white;color:#123;";
    button.onclick = () => { hybridRequest++; showHybridLoading(false); button.remove(); };
    document.body.appendChild(button);
    // Let visitors interact with Showcase's launch or verification screen.
    // An invisible frame cannot complete a browser-required interaction.
    showHybridLoading(true);
    const h = await warmMatterport(); button.remove();
    if (request !== hybridRequest) return null;
    if (!h || hybrid !== h || h.identity !== viewerIdentity()) {
      showHybridLoading(false);
      toast(/key\/referrer mismatch/i.test(hybridLastError)
        ? "Walkthrough unavailable: this website must be added to the Matterport SDK key’s allowed domains."
        : "Walkthrough could not load. Your NavMe map is still available. Please try again."); return null;
    }
    clearTimeout(h.expiry);
    focusGen++; cancelWalkTo(); cancelPlayback();
    h.navme = {sdk:mpSdk, frame:$("mpFrame"), url:navmeTourUrl};
    h.navme.frame.id = "navmeBrowseFrame"; h.navme.frame.hidden = true;
    h.frame.id = "mpFrame"; h.frame.style.opacity = "1"; h.frame.style.pointerEvents = "auto";
    h.frame.removeAttribute("aria-hidden"); h.frame.removeAttribute("tabindex");
    mpSdk = h.sdk; window.__mpSdk = h.sdk; navmeTourUrl = ""; h.active = true;
    document.body.classList.remove("navme-tour-bg");
    document.body.classList.add("hybrid-route-active");
    return {sdk:h.sdk, iframe:h.frame};
  }
  function returnToNavme() {
    hybridRequest++;
    showHybridLoading(false);
    const h = hybrid;
    if (!h?.active) return Promise.resolve();
    if (h.returning) return h.returning;
    focusGen++; cancelWalkTo(); cancelPlayback();
    // Keep Matterport on screen while the matching NavMe panorama renders behind it.
    h.returning = (async () => {
      const pose = h.pose || h.sdk.Camera?.pose?.getLatest?.();
      const sid = h.sweep?.sid || h.sweep?.id || pose?.sweep;
      h.navme.frame.style.opacity = "0";
      h.navme.frame.hidden = false;
      try {
        if (pose?.position || sid) {
          const sweeps = await h.navme.sdk.Sweep.getData();
          if (hybrid !== h) return;
          let target = sid && sweeps.find(s => String(s.matterport_id) === String(sid));
          if (!target && pose?.position) {
            const p = pose.position;
            target = sweeps.filter(s => s.position && Math.abs(s.position.y-p.y)<1)
              .sort((a,b) => Math.hypot(a.position.x-p.x,a.position.y-p.y,a.position.z-p.z)
                - Math.hypot(b.position.x-p.x,b.position.y-p.y,b.position.z-p.z))[0];
          }
          if (!target) throw new Error("No matching NavMe scan for the current walkthrough position");
          await h.navme.sdk.Mode.moveTo("mode.inside", {transition:"instant"});
          if (hybrid !== h) return;
          const rotation = pose?.rotation;
          await h.navme.sdk.Sweep.moveTo(target.id, {transition:"instant",
            ...(rotation && Number.isFinite(rotation.x) && Number.isFinite(rotation.y) ? {rotation:{x:rotation.x,y:rotation.y}} : {})});
        }
      } catch (error) {
        console.warn("[Hybrid] return position sync failed", error.message);
        toast("Couldn't match the walkthrough position. Returning to your previous map view.");
      }
      if (hybrid !== h || !h.active) return;
      h.frame.id = "mpWarmFrame"; h.frame.style.opacity = "0"; h.frame.style.pointerEvents = "none";
      h.frame.setAttribute("aria-hidden", "true"); h.frame.tabIndex = -1;
      h.navme.frame.id = "mpFrame"; h.navme.frame.style.opacity = "1";
      mpSdk = h.navme.sdk; window.__mpSdk = mpSdk; navmeTourUrl = h.navme.url; h.active = false;
      document.body.classList.add("navme-tour-bg");
      document.body.classList.remove("hybrid-route-active");
      expireHybrid(h);
    })().finally(() => { h.returning = null; });
    return h.returning;
  }

  let previewRequest=0;
  async function open(route) {
    clearMapProgress();
    const request=++previewRequest;
    const overlay=ensureOverlay(),dock=$("mpDock");
    const continuing=route?._journey?.state && route._journey.state===journeyPreview?.state;
    journeyPreview=route?._journey || null;
    if(!continuing)setPreviewSpeed(1);
    updateJourneyProgress(0);
    let loader=$("mpPreviewLoader");
    if(!loader){
      loader=document.createElement("div");
      loader.id="mpPreviewLoader";
      loader.setAttribute("role","status");
      loader.className="poi-loading preview-opening";
      loader.innerHTML='<div class="opening-card"><span class="poi-loading-spinner" aria-hidden="true"></span><div><strong></strong><span class="opening-route"></span></div><button type="button" id="cancelPreview"></button></div>';
      const cancel = loader.querySelector("button");
      cancel.onclick = () => {
        if (loader.hidden) return;
        window.MpPreview.close();
        window.dispatchEvent(new Event("wf-preview-cancelled"));
      };
      loader.onkeydown = event => {
        if (event.key === "Escape") cancel.click();
      };
      $("mpFrame").parentElement.appendChild(loader);
    }
    hideDistHud();
    overlay.hidden=false;
    dock.hidden=false;
    const origin=route?._fromName, destination=route?._destName;
    const title=previewLabel("viewer.preparingPreview","Preparing preview");
    loader.querySelector("strong").textContent=title;
    loader.querySelector("button").textContent=previewLabel("common.cancel","Cancel");
    loader.querySelector(".opening-route").textContent=[origin,destination].filter(Boolean).join(" \u2192 ");
    loader.hidden=false;
    document.body.classList.add("mp-open");
    loader.querySelector("button").focus({preventScroll:true});
    try { await openPreview(route,request); }
    finally { if(request===previewRequest)loader.hidden=true; }
  }

  async function openPreview(route,request) {
    if (window.UnccScanExclusions?.isCurrentCampus() && !getLiveConnection(true)) {
      if (!await showBackground() || request!==previewRequest) return;
    }
    cancelPickOnMap();
    viewerTrace("navigation", {action:"route-preview"});
    const requestedOpen = ++openGen;
    // A preview requested during startup joins the existing model load. It
    // never competes with that load for the iframe or SDK.
    if (backgroundSession && !backgroundSession.ready) {
      const session = backgroundSession;
      if (!(await session.promise) || backgroundSession !== session || requestedOpen !== openGen) return;
    }
    usingLiveConnection = false;
    const live = navmeTourUrl ? await enterMatterportRoute() : getLiveConnection(true);
    if (requestedOpen !== openGen || (navmeTourUrl && !live)) return;
    if (live) return openUsingLiveConnection(route, live);
    cancelPlayback();
    cancelWalkTo();
    hideDistHud();
    const gen = ++openGen;
    destName = (route && route._destName) || null;
    fromName = (route && route._fromName) || null;
    tourNavSteps = Array.isArray(route && route._navSteps) ? route._navSteps : [];
    ensureOverlay();
    const ov = $("mpOverlay");
    ov.hidden = false;
    document.body.classList.add("mp-open");
    document.body.classList.add("nav"); // hide search/top chrome — see ui.css body.nav rule
    { const d = $("mpDock"); if (d) d.hidden = false; }
    try {
      const mobile = window.matchMedia && window.matchMedia("(max-width: 900px), (pointer: coarse)").matches;
      document.body.classList.toggle("mp-mobile", !!mobile);
    } catch (_) { document.body.classList.add("mp-mobile"); }
    setStatus("Loading digital twin…");
    updateStep();
    updateDest();

    try {
      const resolved = await resolveConfig();
      if (gen !== openGen) return;
      modelId = resolved.modelId; applicationKey = resolved.applicationKey;
    } catch (e) {
      console.warn("[MpPreview] configuration failed", e && e.code);
      const msg = "We couldn't open the 3D view right now. You can continue using the regular map.";
      toast(msg);
      setStatus(msg, true);
      try {
        ov.hidden = true;
        document.body.classList.remove("mp-open", "nav");
        const d = $("mpDock"); if (d) d.hidden = true;
      } catch (_) {}
      return;
    }
    if (gen !== openGen) return;
    const ids = prepareRoute(route || {});
    updateStep();

    const startedOutdoors = !!(route && route.nodes && route.nodes.length && route.nodes[0].kind !== "sweep" && ids.length);
    if (startedOutdoors) toast("Starting at building entrance");

    if (!ids.length) {
      setStatus("We couldn't find the information needed to guide you through this building. Please try again later.", true);
    }

    // No starting sweep on the MAIN iframe load — Matterport's own default with no ss=
    // param is Dollhouse with no floor selected (confirmed against a bare /show/?m= link),
    // which is exactly the opening shot we want. Forcing ss=<sweep> here was what caused
    // the Inside-mode-at-a-floor flash before our JS even got a chance to run: that flash
    // was the iframe's OWN initial render, which happens before Mode.moveTo/Floor.showAll
    // can execute, so no amount of reordering those calls could have fixed it.
    const url = showcaseUrl(applicationKey, null);

    const iframe = $("mpFrame");
    const epoch = ++viewerEpoch;
    sdkConnection = null;
    mpSdk = null;
    playing = false;
    stopped = true;
    stepI = 0;
    updateStep();

    // Attach load listener BEFORE navigating so we do not miss the event
    const loadP = waitIframeLoad(iframe, gen);
    if (gen !== openGen) return;
    iframe.src = url;
    await loadP;
    if (gen !== openGen) return;

    if (!applicationKey) {
      setStatus("The indoor tour isn't available right now. Please try again later.", true);
      return;
    }

    setStatus("Connecting to digital twin…");
    const sdk = await connectSdk(iframe, epoch, () => gen === openGen);
    if (gen !== openGen) return;
    if (!sdk) {
      setStatus(
        "We couldn't open the 3D view right now. You can continue using the regular map.",
        true
      );
      return;
    }

    setStatus("Waiting for twin to be ready…");
    const ready = await waitPlaying(sdk, 90000, (phase) => {
      // User needs to tap the Matterport "Enter" launch screen before anything else can run.
      setStatus(
        "Tap Enter inside the Matterport window to leave the dark launch screen" +
        (phase ? " (" + phase.replace(/^appphase\./, "") + ")" : "") +
        ". The tour will start automatically after that.",
        false
      );
    });
    if (gen !== openGen) return;
    if (!ready) {
      setStatus(
        "Tap Enter in the 3D view, then press Play here to start your tour.",
        true
      );
      return;
    }

    // ── Step 1: View Dollhouse — same as clicking Showcase's own "View Dollhouse" button. ──
    setStatus("Entering building…");
    try {
      const Mode = sdk.Mode;
      if (Mode && Mode.moveTo && Mode.Mode) {
        const dh = Mode.Mode.DOLLHOUSE || Mode.Mode.Dollhouse || "mode.dollhouse";
        await Mode.moveTo(dh, { transition: (Mode.Transition && Mode.Transition.FLY) || undefined });
      }
    } catch (e) { console.warn("[Tour] dollhouse moveTo failed", e && (e.message || e)); }
    if (gen !== openGen) return;

    // ── Compute route while the dollhouse view is up ─────────────
    if ((!sweepIds.length || (navmeTourUrl && route?.navPath?.length)) && route && (route.navPath || route.smoothed || route.nodes)) {
      await fillSweepIdsFromNavPath(sdk, route);
      if (gen !== openGen) return;
    }

    const aligned = await alignSweepIds(sdk);
    if (gen !== openGen) return;
    updateStep();

    if (!aligned.length) {
      setStatus("We couldn't find the information needed to guide you through this building. Please try again later.");
      return;
    }


    // Schedule the configured dollhouse pause, entry flight and settling pause
    // alongside the remaining route. SDK loading is deliberately not timed.
    await startRoutePlayback(Math.round(3000 * tourPaceScale), 1500, 700);
  }

  function close() {
    journeyPreview=null;updateJourneyProgress(0);
    document.body.classList.remove("preview-session-active");
    clearMapProgress();
    window.wfHideArrivalCard?.();
    previewRequest++;
    const loader=$("mpPreviewLoader");
    if(loader)loader.hidden=true;
    window.dispatchEvent(new Event("wf-preview-closed"));
    hideRouteGuidance();
    returnToNavme();
    cancelPickOnMap();
    viewerTrace("navigation", {action:"route-exit"});
    openGen++;
    cancelPlayback();
    cancelWalkTo();
    hideDirArrow();
    hideDistHud();
    clearMediaTags();
    tourNavSteps = [];
    { const el = $("mpInstr"); if (el) el.hidden = true; }
    { const d = $("mpDock"); if (d) d.hidden = true; }
    // Only drop body.nav if ui.js's own Start Preview isn't ALSO relying on it right
    // now (S.mode stays "nav" for the life of that separate feature) — same guard
    // threed_nav.js's close() uses, since both overlays can hide the search chrome.
    try {
      if (!(window.wfUI && window.wfUI.S && window.wfUI.S.mode === "nav")) {
        document.body.classList.remove("nav");
      }
    } catch (e) { document.body.classList.remove("nav"); }
    if (usingLiveConnection || document.body.classList.contains("mp-bg-mode")) {
      // This session never owned mpSdk/#mpFrame/#mpOverlay — they're mp_background.js's
      // permanent mp=1 connection (see openUsingLiveConnection). Disconnecting the SDK,
      // blanking the iframe, or hiding the overlay here would kill the live background
      // out from under the whole page, not just this Tour interior session.
      usingLiveConnection = false;
      document.body.classList.remove("mp-open", "mp-mobile");
      setStatus("");
      return;
    }
    // Keep a dedicated viewer connected too: Exit only dismisses its overlay,
    // and the next preview reuses this iframe/SDK through getLiveConnection().
    const ov = $("mpOverlay");
    if (ov) ov.hidden = true;
    document.body.classList.remove("mp-open", "mp-mobile");
    setStatus("");
  }

  // ── Matterport public viewer (background mode) ──────────────────────────────
  // Lighter-weight sibling of open(): connects the same Showcase iframe/SDK and
  // shows the Dollhouse opening (f=0 means no floor filter), then enters the
  // native Inside view, like Showcase's Explore 3D Space control. Unlike open(),
  // there is no route/tour to prepare; it remains the page's live background. mp_background.js
  // calls this once; focusAt() (below) handles every camera move after that.
  function showBackground(options) {
    returnToNavme(); disposeHybrid();
    const identity = viewerIdentity(), retry = !!(options && options.retry);
    if (backgroundSession && backgroundSession.identity === identity && !retry) {
      viewerTrace("navigation", {action:"background-open", reason:"reuse"});
      return backgroundSession.promise;
    }
    cancelPickOnMap();
    const previous = backgroundSession;
    const session = {identity, epoch:++viewerEpoch, previousModel:previous ? previous.model : null,
      restore:retry && previous ? previous.pose : null, chromeReady:!!(window.WFStartup && window.WFStartup.chromeReady)};
    backgroundSession = session;
    homeTogglePose = null;
    homeToggleTask = null;
    focusGen++;
    cancelPlayback(); cancelWalkTo();
    if (previous && previous.cleanup) previous.cleanup();
    try { if (mpSdk && mpSdk.disconnect) mpSdk.disconnect(); } catch (_) {}
    mpSdk = null; window.__mpSdk = null; sdkConnection = null;
    viewerTrace("navigation", {action:"background-open", reason:retry ? "retry" : previous ? "model-change" : "initial"});
    session.promise = initializeBackground(session).catch(() => {
      if (backgroundSession === session && window.WFStartup) window.WFStartup.fail(session.generation);
      return false;
    });
    window.__mpBackgroundPromise = session.promise;
    return session.promise;
  }

  async function initializeBackground(session) {
    if (categoryMarkers) { categoryMarkers.dispose(); categoryMarkers = null; }
    const gen = ++openGen;
    session.generation = gen;
    ensureOverlay();
    const ov = $("mpOverlay");
    ov.hidden = false;
    document.body.classList.add("mp-open");
    document.body.classList.remove("mp-frame-loaded");
    const startup = window.WFStartup;
    if (startup) startup.begin(gen);
    const current = () => backgroundSession === session && viewerEpoch === session.epoch && (!startup || startup.isCurrent(gen));
    const fail = () => { if (backgroundSession === session && startup) startup.fail(gen); return false; };
    setStatus("Loading digital twin…");
    try {
      if (window.WF) await (window.WF.configReady || window.WF.ready);
      if (!current()) return false;
      const requestedIdentity = viewerIdentity();
      session.identity = requestedIdentity;
      const resolved = await resolveConfig();
      if (!current()) return false;
      if (viewerIdentity() !== requestedIdentity) {
        viewerTrace("operation.stale", {reason:"stale", generation:session.epoch});
        return showBackground();
      }
      modelId = resolved.modelId; applicationKey = resolved.applicationKey;
      navmeTourUrl = resolved.tourUrl || "";
      document.body.classList.toggle("navme-tour-bg", Boolean(navmeTourUrl));
      session.model = modelId;
      viewerTrace("model.change", {generation:session.epoch, modelId, previousModelId:session.previousModel});
    } catch (e) {
      if (!current()) return false;
      console.warn("[MpPreview] configuration failed", e && e.code);
      setStatus("We couldn't open the 3D view right now. You can continue using the regular map.", true);
      return fail();
    }
    if (!current()) return false;
    // iOS WebKit is much more sensitive to the Quickstart + dollhouse burst.
    // Let Showcase use its native, incremental startup there instead.
    // Avoid Matterport quickstart's full startup burst on phones. Native,
    // incremental startup still keeps the initial Dollhouse available via dh=1.
    const nativeStartup = isCoarseClient();
    const url = navmeTourUrl ? (() => {
      const embed = new URL(new URL(navmeTourUrl).pathname === "/maps/uncc-main-campus/"
        ? "navme-campus/index.html" : navmeTourUrl, new URL("./wayfinding/", location.origin));
      const campus = embed.pathname.endsWith("/navme-campus/index.html");
      embed.searchParams.set("ui", "0");
      embed.searchParams.set("novoice", "1");
      embed.searchParams.set("embed", "1");
      embed.searchParams.set("mode", "dollhouse");
      if(campus)embed.searchParams.set("basemap","esri");
      return embed.toString();
    })() : showcaseUrl(applicationKey, null, { nativeStartup });
    const iframe = $("mpFrame");
    iframe.title = navmeTourUrl ? "NavMe Maps tour" : "Matterport digital twin";
    mpSdk = null;
    const loadP = waitIframeLoad(iframe, gen);
    if (!current()) return false;
    iframe.src = url;
    // The SDK bootstrap does not depend on the iframe document finishing.
    // connectSdk still handles any failure when it uses this same promise.
    if (!navmeTourUrl) void loadSdkScript().catch(() => {});
    await loadP;
    if (!current()) return false;
    if (navmeTourUrl) {
      setStatus("Connecting to NavMe map…");
      const sdk = await connectSdk(iframe, session.epoch, current);
      if (!current() || !sdk) { setStatus(connectError || "NavMe map could not load", true); return fail(); }
      if(new URL(iframe.src).origin===location.origin){
        const frame=iframe.contentWindow?.navmeOverviewFirstFrame;
        if(frame){
          let timeout;
          const drawn=await Promise.race([frame,new Promise(resolve=>{
            timeout=setTimeout(()=>resolve(false),90000);
          })]).finally(()=>clearTimeout(timeout));
          if(!current())return false;
          if(!drawn)return fail();
        }
      }
      if (startup) { startup.modelVisible(gen); startup.modelReady(gen); if (session.chromeReady) startup.uiReady(gen); }
      else document.body.classList.add("mp-frame-loaded");
      session.ready = true;
      setStatus("");
      monitorBackground(session, sdk);
      void mountNavmeCategoryLabels(session, sdk, current);
      if (!window.__mpBackgroundReady) {
        window.__mpBackgroundReady = true;
        window.dispatchEvent(new Event("mp-background-ready"));
      }
      return true;
    }
    // iframe.load only means its document loaded, not that a model frame exists.
    // Keep the branded surface until PLAYING and the existing camera setup finish.
    if (!applicationKey) { setStatus("We couldn't open the 3D view right now. You can continue using the regular map.", true); return fail(); }
    setStatus("Connecting to digital twin…");
    const sdk = await connectSdk(iframe, session.epoch, current);
    if (!current()) return false;
    if (!sdk) { setStatus("We couldn't open the 3D view right now. You can continue using the regular map.", true); return fail(); }
    // Optional labels observe this existing camera; their data request never
    // participates in startup readiness and never remounts the Matterport scene.
    // On large mobile spaces mount them after Showcase has settled, avoiding a
    // competing request/layout burst while WebGL textures are being decoded.
    const mountCategoryMarkers = () => { try {
      if (window.WFCategoryMarkers) categoryMarkers = window.WFCategoryMarkers.mount({
        sdk, iframe, container: iframe.parentElement,
        config: (window.WF_CONFIG && window.WF_CONFIG.categoryMarkers) || {},
        getContext: () => window.wfUI && window.wfUI.categoryMarkerContext
          ? window.wfUI.categoryMarkerContext() : { venue: (window.WF && WF.building && WF.building.slug) || (window.WF && WF.cfg && WF.cfg.slug) },
        getStyle: category => window.wfUI && window.wfUI.categoryMarkerStyle ? window.wfUI.categoryMarkerStyle(category) : {},
        onSelect: (id, poiIds, name) => { if (window.wfUI && window.wfUI.selectCategoryMarker) window.wfUI.selectCategoryMarker(id, poiIds, name); },
        fetchData: async (slug, signal) => {
          const base = ((window.WF_CONFIG && window.WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
          const response = await fetch(base + "buildings/" + encodeURIComponent(slug) + "/category-marker-data", { signal });
          if (!response.ok) throw new Error("Category data unavailable");
          return response.json();
        },
      });
    } catch (_) { console.warn("[Category markers] optional layer unavailable"); } };
    setStatus("Waiting for twin to be ready…");
    // Let Matterport's own entrance animation remain visible. STARTING means
    // the transition into the model has begun; PLAYING means interaction is ready.
    // Neither iframe.load nor a percentage is evidence of a model being drawn.
    let revealPromise = null;
    const revealModel = () => {
      if (!revealPromise) revealPromise = new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }).then(() => {
        if (!current()) return;
        if (startup) startup.modelVisible(gen);
        else document.body.classList.add("mp-frame-loaded");
      });
      return revealPromise;
    };
    let introSubscription = null;
    try {
      if (sdk.App && sdk.App.state && sdk.App.state.subscribe) {
        const phases = phaseConsts(sdk);
        introSubscription = sdk.App.state.subscribe(state => {
          if (current() && state && (state.phase === phases.STARTING || state.phase === phases.PLAYING)) {
            void revealModel();
          }
        });
      }
      const ready = await waitPlaying(sdk, 90000, undefined, current);
      if (!current()) return false;
      if (!ready) return fail();
      // Cached models may already be PLAYING by the time we subscribe. Reveal
      // them before the existing dollhouse fly-to and camera framing, too.
      await revealModel();
      if (!current()) return false;
    } finally {
      try {
        if (typeof introSubscription === "function") introSubscription();
        else if (introSubscription && introSubscription.cancel) introSubscription.cancel();
      } catch (_) { /* SDK subscription cleanup is best effort. */ }
    }
    const isIOS = (() => {
      try {
        if (typeof isIOSClient === "function") return isIOSClient();
        return (typeof navigator !== "undefined") && (
          /iPad|iPhone|iPod/.test(navigator.userAgent || "") ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
        );
      } catch (_) { return false; }
    })();
      try {
      const Mode = sdk.Mode;
      // Do not force a dollhouse transition on iOS. The extra WebGL transition
      // frequently leaves cross-origin Matterport iframes black or suspended.
      if (!isIOS && Mode && Mode.moveTo && Mode.Mode) {
        const dh = Mode.Mode.DOLLHOUSE || Mode.Mode.Dollhouse || "mode.dollhouse";
        const tr = (sdk.Camera && sdk.Camera.TransitionType) || Mode.TransitionType || Mode.Transition;
        const transition = isIOS
          ? ((tr && (tr.FADEOUT || tr.INSTANT)) || undefined)
          : ((tr && tr.FLY) || undefined);
        await Mode.moveTo(dh, { transition });
      }
    } catch (e) {
      console.warn("[MpBackground] dollhouse moveTo warning", e && (e.name || e.message));
    }
    if (!current()) return false;
    await frameWholeBuilding(sdk, current);
    if (!current()) return false;
    // Keep preparation and hidden controls through the visible fly-in. Only
    // completed mode/camera setup and UI readiness can finish startup.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!current()) return false;
    mountCategoryMarkers();
    const hasDeepLink = (() => {
      try {
        const q = (typeof WFQuery === "function" ? WFQuery()
          : (typeof window !== "undefined" && typeof window.WFQuery === "function" ? window.WFQuery()
          : (typeof location !== "undefined" && new URLSearchParams(location.search))));
        return !!(q && (q.get("to") || q.get("sweep") || q.get("poi") || q.get("place") || q.get("from") || q.get("mode") === "dir"));
      } catch (_) { return false; }
    })();
    const wf = window.WF || {}, cfg = wf.cfg || {}, building = wf.building || {};
    const selectedSlug = String(building.slug || cfg.slug || "").toLowerCase();
    const restoringPose = !!(session.restore && session.model === session.previousModel);
    const autoEnter = selectedSlug === "gcu" && !hasDeepLink && !restoringPose;
    let compactStartup = isIOS;
    try { compactStartup = compactStartup || !!(window.matchMedia && window.matchMedia("(max-width: 900px), (pointer: coarse)").matches); }
    catch (_) { /* Keep the existing device classification when media queries are unavailable. */ }
    if (autoEnter) {
      // Let visitors see the framed campus before moving into its native entrance.
      // Controls remain in startup until that move finishes; deep-link cameras run
      // afterward through the existing background promise.
      document.body.classList.add("mp-startup-intro");
      let introMs = 900;
      try {
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) introMs = 0;
        else if (compactStartup) introMs = 600;
      } catch (_) { /* Keep the short desktop opening when media queries are unavailable. */ }
      if (introMs) await new Promise(resolve => setTimeout(resolve, introMs));
      if (!current()) return false;
    }
    if (!restoringPose && (hasDeepLink || autoEnter)) {
      try {
        const inside = sdk.Mode.Mode.INSIDE || "mode.inside";
        const transition = (sdk.Camera && sdk.Camera.TransitionType) || sdk.Mode.TransitionType || sdk.Mode.Transition;
        const insideTransition = isIOS
          ? ((transition && (transition.FADEOUT || transition.INSTANT)) || undefined)
          : ((transition && transition.FLY) || undefined);
        const insideOptions = { transition: insideTransition };
        const courtyardEntry = autoEnter && modelId === "jdjvM17BPEh";
        const courtyardRotation = { x: 0, y: compactStartup ? 105 : 95 };
        const entryFocusGen = focusGen;
        if (courtyardEntry) insideOptions.rotation = courtyardRotation;
        await sdk.Mode.moveTo(inside, insideOptions);
        if (!current()) return false;
        if (courtyardEntry && !compactStartup && entryFocusGen === focusGen && sdk.Camera && typeof sdk.Camera.zoomTo === "function") {
          try {
            await sdk.Camera.zoomTo(0.7);
            if (!current()) return false;
            // Zoom can shift the native camera's aim. Preserve a newer explicit
            // focus instead of applying this opening direction over it.
            if (entryFocusGen === focusGen && typeof sdk.Camera.setRotation === "function") {
              await sdk.Camera.setRotation(courtyardRotation);
              if (!current()) return false;
            }
          } catch (e) {
            if (!current()) return false;
            console.warn("[MpBackground] courtyard framing warning", e && e.name);
          }
        }
      } catch (e) {
        if (!current()) return false;
        console.warn("[MpBackground] enter inside failed", e && e.name);
        toast("We couldn't open the walkthrough right now. You can still explore the 3D view.");
      }
    }
    if (!current()) return false;
    if (startup) startup.modelReady(gen);
    else document.body.classList.add("mp-frame-loaded");
    setStatus("");
    if (session.chromeReady && startup) startup.uiReady(gen);
    session.ready = true;
    monitorBackground(session, sdk);
    if (!session.runtimeFailed && !window.__mpBackgroundReady) {
      window.__mpBackgroundReady = true;
      if (typeof window.dispatchEvent === "function" && typeof Event === "function") window.dispatchEvent(new Event("mp-background-ready"));
    }
    return true;
  }

  function recoverBackground() {
    // Only a real runtime failure can use viewer-only recovery. A failed first
    // page bootstrap still needs its existing explicit full-page retry.
    if (!backgroundSession || !backgroundSession.ready || !backgroundSession.runtimeFailed || !window.wfUI) return false;
    viewerTrace("recovery", {reason:"user", retryable:true});
    void showBackground({retry:true});
    return true;
  }

  async function mountNavmeCategoryLabels(session, sdk, current) {
    try {
      const slug = window.WF?.building?.slug || window.WF?.cfg?.slug;
      // Boot already has the normalized categories and source SDK coordinates.
      // Reuse them: the optional category endpoint may be unavailable.
      await window.WF.ready;
      const data = window.WF.cfg;
      if (!current()) return;
      const markers = window.WFCategoryMarkers.calculate(data.categories, data.pois, {venue:slug}).markers;
      await sdk.Tag.add(markers.map(m => {
        const style=window.wfUI?.categoryMarkerStyle?.(m) || {};
        return {id:"category:"+m.id,label:m.name,icon:m.icon_key||style.icon||"map-pin",anchorPosition:m.position,
          color:Array.isArray(style.color)?`rgb(${style.color.join(",")})`:"#268bd2"};
      }));
      const sub = sdk.on("category.select", event => {
        if (!current() || mpSdk !== sdk) return;
        const marker = markers.find(m => m.id === event.id);
        if (marker) window.wfUI?.selectCategoryMarker?.(marker.id, marker.poiIds, marker.name);
      });
      const cleanup = session.cleanup;
      session.cleanup = () => { cleanup?.(); sub?.cancel?.(); };
    } catch (error) { console.warn("[NavMe overview]", error.message); }
  }

  function monitorBackground(session, sdk) {
    const subscriptions = [];
    let phase = null, lastCameraEvent = 0;
    const current = () => backgroundSession === session && viewerEpoch === session.epoch && mpSdk === sdk;
    const observe = (observable, callback) => {
      try { if (observable && observable.subscribe) subscriptions.push(observable.subscribe(callback)); } catch (_) {}
    };
    if (navmeTourUrl) observe(sdk.Mode?.current, mode => {
      const button = $("btnMe");
      if (!button || !current() || !mode) return;
      const inside = mode === "mode.inside" || mode === "inside";
      const campus=window.WF?.building?.slug==="uncc-main-campus";
      const label = inside ? (campus ? "Show campus map" : "Show 2D map") : "Show 3D panorama";
      // Use vector outlines so the icon is available before any webfont loads.
      const map='<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="m2.5 5 6-2.5 7 2.5 6-2.5V19l-6 2.5-7-2.5-6 2.5zM8.5 2.5V19m7-14v16.5"/></svg>';
      const panorama='<svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10V5.5q10 4 20 0V10M5 20q8-3 18 0M20 17l3 3-3 2.5"/><path d="M5 11q1-1 2.7-.4c1.3.6 1.1 2.3-.5 2.7 2 .1 2.1 2.6.3 3q-1.5.4-2.7-.5M14 10.4q-3.6 0-3.6 4c0 2.6 3.8 2.6 3.8.2 0-2.2-2.9-2.1-3.8-.6M16.4 12.4c0-2.8 3.9-2.8 3.9 0v2c0 2.8-3.9 2.8-3.9 0z" stroke-width="1.4"/><circle cx="23" cy="11" r="1.1" stroke-width="1.3"/></svg>';
      const render=el=>{
        const icon=el.querySelector('.ms');
        if(campus)icon.innerHTML=inside?map:panorama;
        else icon.textContent=inside?"2D":"3D";
        icon.setAttribute('aria-hidden','true');
        el.classList.add('dimension-toggle');
        el.setAttribute('aria-label',label);
        el.title=label;
      };
      button.classList.toggle('on',inside);
      button.removeAttribute("data-i18n-aria-label");
      render(button);
      const toggle=$("btnDollhouse");
      if(toggle)render(toggle);
    });
    observe(sdk.App && sdk.App.state, state => {
      if (!current() || !state || state.phase === phase) return;
      phase = state.phase;
      viewerTrace("app.phase", {phase, generation:session.epoch});
      // Matterport's internal loading/starting phases can occur during a camera
      // move. They are not a request to reload or reconnect the host viewer.
      if (phase === phaseConsts(sdk).ERROR) {
        session.runtimeFailed = true;
        window.__mpBackgroundReady = false;
        viewerTrace("recovery", {reason:"failure", retryable:true});
        if (window.WFStartup && window.WFStartup.runtimeFailure) window.WFStartup.runtimeFailure(session.generation);
      }
    });
    observe(sdk.Camera && sdk.Camera.pose, pose => {
      if (current() && pose && typeof pose.sweep === "string" && pose.sweep && pose.rotation) {
        const previous = session.pose;
        if (previous && (previous.sweep !== pose.sweep || Math.abs(previous.rotation.x - pose.rotation.x) > 0.01
            || Math.abs(previous.rotation.y - pose.rotation.y) > 0.01) && Date.now() - lastCameraEvent > 1000) {
          viewerTrace("navigation", {action:previous.sweep !== pose.sweep ? "camera-move" : "camera-rotate"});
          lastCameraEvent = Date.now();
        }
        session.pose = {sweep:pose.sweep, rotation:{x:pose.rotation.x, y:pose.rotation.y}};
      }
    });
    session.cleanup = () => {
      for (const subscription of subscriptions) try {
        if (typeof subscription === "function") subscription();
        else if (subscription && subscription.cancel) subscription.cancel();
        else if (subscription && subscription.unsubscribe) subscription.unsubscribe();
      } catch (_) {}
    };
    if (session.restore && session.model === session.previousModel && sdk.Sweep && sdk.Sweep.moveTo) {
      void Promise.resolve().then(() => {
        if (current()) return sdk.Sweep.moveTo(session.restore.sweep, {
          transition:(sdk.Sweep.Transition || {}).INSTANT, rotation:session.restore.rotation
        });
      }).catch(() => { viewerTrace("recovery", {reason:"failure"}); });
    }
  }

  /**
   * Single-shot camera move: fly to the real Matterport sweep nearest `target`
   * (model Z-up {x,y,z}), optionally facing toward `face` (also model Z-up).
   * Used for POI "to"/"from" selection and turn-by-turn step clicks in MP
   * background mode — the same Sweep.moveTo + yawSdk mechanics moveTo()/
   * faceAlongRoute() use internally for the auto-played tour, just standalone.
   */
  async function focusAt(target, face, requestId, view = {}) {
    viewerTrace("navigation", {action:"camera-focus"});
    const gen = requestId == null ? ++focusGen : requestId;
    if (!mpSdk || !target || target.x == null || target.y == null) return false;
    const sdk = mpSdk;
    const current = () => gen === focusGen && sdk === mpSdk;
    const rtSweeps = await rtReadSweeps(sdk);
    if (!current() || !rtSweeps.length) return false;
    const mpTarget = modelToSdk(target);
    const preferred = navmeTourUrl && view.preferredPosition;
    const preferredPoint = preferred && [preferred.x,preferred.z].every(Number.isFinite)
      ? {x:preferred.x,y:mpTarget.y,z:preferred.z} : null;
    const mpFace = (face && face.x != null) ? modelToSdk(face) : null;
    const sw = (view.preferredId && savedScan(rtSweeps,view.preferredId)) || (preferredPoint ? rtNearestSweep(rtSweeps, preferredPoint)
      : navmeTourUrl ? rtFramedSweep(rtSweeps, mpTarget, mpFace || mpTarget)
        : rtNearestSweep(rtSweeps, mpTarget));
    if (!sw) return false;
    if (navmeTourUrl && !document.body.classList.contains("nav")) {
      // Use the source Matterport ID, never NavMe's numeric sweep index.
      const sourceId = sw.matterport_id || null;
      void warmMatterport(sourceId);
    }
    const tr = sdk.Sweep && sdk.Sweep.Transition;
    const opts = { transition:(tr && tr.FLY)||"transition.fly", transitionTime:1200 };
    const jump=!!view.instant;
    const direct=!!(navmeTourUrl && view.direct);
    if(direct){opts.transition=(tr && tr.FADE)||"fade";opts.transitionTime=550;}
    if(jump){opts.transition="transition.instant";opts.transitionTime=0;}
    const separateTarget = face && ["x", "y", "z"].some(axis => +face[axis] !== +target[axis]);
    const savedRotation = navmeTourUrl && view.rotation;
    const rotation = savedRotation && Number.isFinite(savedRotation.pitch) && Number.isFinite(savedRotation.yaw)
      ? {x:savedRotation.pitch,y:savedRotation.yaw}
      : mpFace ? (navmeTourUrl
        ? facingRotationNavme(sw.position, mpFace)
        : facingRotationSdk(sw.position, mpFace, separateTarget)) : null;
    const arrivalRotation = navmeTourUrl ? poiFacingRotation(rotation) : rotation;
    if (arrivalRotation) opts.rotation = arrivalRotation;
    try {
      await sdk.Sweep.moveTo(sw.sid, opts);
    } catch (e) {
      console.warn("[MpBackground] focusAt moveTo failed", sw.sid, e && (e.message || e));
      return false;
    }
    if (!current()) return false;
    if (navmeTourUrl && arrivalRotation && !jump && !direct && sdk.Camera?.setRotation) {
      try { await sdk.Camera.setRotation(arrivalRotation, {speed:650}); }
      catch (e) { console.warn("[MpBackground] POI arrival turn failed", e); }
      if (!current()) return false;
    }
    // Matterport's default Inside/Panorama zoom (~1.0-1.1) lands too tight/close-up for a
    // POI preview — Camera.zoomTo DOES work in this mode (unlike Dollhouse, where it
    // rejects live with "Zoom controls are currently only supported in Panorama mode").
    // Best-effort/fire-and-forget: a rejection here should never block the POI focus.
    if (!navmeTourUrl) {
      try { if (sdk.Camera && sdk.Camera.zoomTo) sdk.Camera.zoomTo(0.7).catch(() => {}); } catch (_) { /* ignore */ }
    }
    return true;
  }
  async function restoreScanPoint(target, rotation, options = {}) {
    if (!mpSdk || !target || target.x == null || target.y == null) return false;
    const sdk = mpSdk, sweeps = await rtReadSweeps(sdk);
    const sw = (target.scanId!=null && sweeps.find(s=>String(s.sid)===String(target.scanId)))
      || rtNearestSweep(sweeps, modelToSdk(target));
    if (!sw || !sdk.Sweep?.moveTo) return false;
    const tr = sdk.Sweep.Transition;
    const opts = { transition: (tr && (tr.FLY || tr.INSTANT)) || "transition.fly", transitionTime: 1200 };
    if(options.instant){opts.transition="transition.instant";opts.transitionTime=0;}
    if (rotation && Number.isFinite(rotation.x) && Number.isFinite(rotation.y)) opts.rotation = { x: rotation.x, y: rotation.y };
    await sdk.Sweep.moveTo(sw.sid, opts).catch(() => false);
    return true;
  }

  async function moveToSavedPoiView(view, options = {}) {
    const sdk = mpSdk;
    if (!sdk || !view || view.modelId !== modelId || !sdk.Sweep?.moveTo) return false;
    const current = typeof options.current === "function" ? options.current : () => true;
    if (!current()) return false;
    let sweeps = [];
    try { sweeps = await rtReadSweeps(sdk); } catch (_) { return false; }
    const wanted = String(view.sweepId || "");
    const sw = sweeps.find(row => String(row.sid) === wanted || String(row.matterport_id || "") === wanted
      || (Array.isArray(row.aliases) && row.aliases.some(alias => String(alias) === wanted)))
      || (navmeTourUrl && view.position ? rtNearestSweep(sweeps, view.position) : null);
    if (!sw || !current()) return false;
    const tr = sdk.Sweep.Transition;
    const opts = {
      transition: options.instant ? ((tr && tr.INSTANT) || "transition.instant") : ((tr && tr.FLY) || "transition.fly"),
      transitionTime: options.instant ? 0 : 1200
    };
    if (view.rotation && Number.isFinite(view.rotation.pitch) && Number.isFinite(view.rotation.yaw)) {
      opts.rotation = { x: view.rotation.pitch, y: view.rotation.yaw };
    }
    try { await sdk.Sweep.moveTo(sw.sid, opts); } catch (_) { return false; }
    if (!current()) return false;
    if (opts.rotation && sdk.Camera?.setRotation) {
      try { await sdk.Camera.setRotation(opts.rotation, { speed: options.instant ? 0 : 650 }); }
      catch (_) { /* the sweep move still landed even if a rotation correction is unavailable */ }
    }
    stepI = Math.max(0, Math.min(sweepIds.length - 1, stepI));
    updateStep();
    return true;
  }

  function rememberSavedPoiView(poi, saved, activeModel) {
    if (!poi || !saved || saved.model_id !== activeModel) return;
    const view = {
      poiId: String(poi.id), modelId: saved.model_id, sweepId: String(saved.sweep_id),
      position: { ...saved.camera_position }, rotation: { ...saved.camera_rotation }
    };
    savedPoiViews.set(view.poiId, view);
  }

  /** Load an authored POI viewpoint without moving the camera. */
  async function ensureSavedPoiView(poi) {
    if (!poi || poi.id == null || !navmeTourUrl || !mpSdk) return false;
    const key=String(poi.id);
    if(key.startsWith('triple-')){
      const local=capturedViewpoint(poi.camera_viewpoint);
      if(local && local.model_id===modelId){rememberSavedPoiView(poi,local,modelId);return true;}
    }
    if (savedPoiViews.get(key)?.modelId === modelId) return true;
    savedPoiViews.delete(key);
    const cfg = (window.WF && WF.cfg) || {};
    const slug = (window.WF && WF.building && WF.building.slug) || cfg.slug || "";
    const embedded=capturedViewpoint(poi.camera_viewpoint);
    if(embedded?.model_id===modelId)rememberSavedPoiView(poi,embedded,modelId);
    if (!slug || typeof fetch !== "function") return savedPoiViews.has(key);
    const apiBase = (cfg.apiBase || (window.WF_CONFIG && WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
    try {
      const response = await fetch(apiBase + "buildings/" + encodeURIComponent(slug)
        + "/camera-viewpoints/" + encodeURIComponent(key), { cache: "no-store", headers: { Accept: "application/json" } });
      if (!response.ok) return savedPoiViews.has(key);
      const data = await response.json();
      if (data && data.building_slug === slug && String(data.location_id) === key
          && data.model_id === modelId && data.status === "saved") {
        const saved = capturedViewpoint(data.viewpoint);
        if (saved) { rememberSavedPoiView(poi, saved, modelId); return true; }
      }
    } catch (_) { /* embedded viewpoint stays available offline */ }
    return savedPoiViews.has(key);
  }

  function setRouteContext(context = {}) {
    routeStartPoiId = context.startPoiId == null || context.startPoiId === "me" ? null : String(context.startPoiId);
    routeDestinationPoiId = context.destinationPoiId == null ? null : String(context.destinationPoiId);
  }

  async function restoreSavedPoiView(poiId, options = {}) {
    const view = poiId == null ? null : savedPoiViews.get(String(poiId));
    if (!view) return false;
    const restored = await moveToSavedPoiView(view, options);
    if (restored && options.start) {
      stepI = 0;
      lastConfirmedSweep = null;
      updateStep();
      renderRouteGuidance(0,false);
    }
    return restored;
  }

  function capturedViewpoint(value) {
    if (!value || typeof value !== "object"
        || typeof value.model_id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(value.model_id)
        || typeof value.sweep_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value.sweep_id)) return null;
    const position = value.camera_position, rotation = value.camera_rotation;
    if (!position || !rotation
        || !["x", "y", "z"].every(axis => typeof position[axis] === "number"
          && Number.isFinite(position[axis]) && Math.abs(position[axis]) <= 100000)
        || typeof rotation.pitch !== "number" || !Number.isFinite(rotation.pitch) || Math.abs(rotation.pitch) > 90
        || typeof rotation.yaw !== "number" || !Number.isFinite(rotation.yaw) || Math.abs(rotation.yaw) > 180) return null;
    return value;
  }

  /** Restore a location's captured scan and direction on the current connection.
   * Marker coordinates remain the fallback anchor; a captured position is never
   * used as an arbitrary walkthrough destination. */
  const poiCameraImages=new Map();
  function poiCameraImage(id){
    return {enabled:!!navmeTourUrl,url:poiCameraImages.get(modelId+':'+String(id))||null};
  }
  let cardPhotoQueue=Promise.resolve();
  const pendingCardPhotos=new Map();
  function preparePoiCameraImage(poi, options = {}){
    if(!navmeTourUrl||!mpSdk||!poi)return Promise.resolve(null);
    const key=modelId+':'+String(poi.id),sdk=mpSdk,model=modelId;
    if(poiCameraImages.has(key))return Promise.resolve(poiCameraImages.get(key));
    if(pendingCardPhotos.has(key))return pendingCardPhotos.get(key);
    const relevant=()=>sdk===mpSdk&&model===modelId&&!playing&&!previewPreparing&&(!options.isRelevant||options.isRelevant());
    const task=cardPhotoQueue.then(async()=>{
      if(!relevant())return null;
      // Give interaction and animation frames priority over background card photos.
      await new Promise(resolve=>window.requestIdleCallback ? requestIdleCallback(resolve,{timeout:400}) : setTimeout(resolve,32));
      if(!relevant())return null;
      let saved=capturedViewpoint(poi.camera_viewpoint);
      const cfg=window.WF?.cfg||{},slug=window.WF?.building?.slug||cfg.slug;
      if(options.publishedOnly && saved?.model_id!==model)return null;
      if(slug && !options.publishedOnly){try{
        const base=(cfg.apiBase||window.WF_CONFIG?.apiBase||'/api/v1/public/').replace(/\/?$/,'/');
        const response=await fetch(base+'buildings/'+encodeURIComponent(slug)+'/camera-viewpoints/'+encodeURIComponent(poi.id),{signal:AbortSignal.timeout(1500)});
        if(response.ok){const data=await response.json();if(data.status==='saved'&&data.model_id===model&&String(data.location_id)===String(poi.id))saved=capturedViewpoint(data.viewpoint);}
      }catch(_){}}
      if(saved?.model_id!==model)saved=null;
      const target=modelToSdk(poi),expected=[poi.expected_x,poi.expected_y,poi.expected_z];
      const face=expected.every(v=>v!=null&&Number.isFinite(Number(v)))?modelToSdk({x:+expected[0],y:+expected[1],z:+expected[2]}):target;
      const sweeps=await rtReadSweeps(sdk);
      const preferred=saved?.camera_position;
      const scan=savedScan(sweeps,saved?.sweep_id) || (preferred?rtNearestSweep(sweeps,{x:preferred.x,y:target.y,z:preferred.z}):rtFramedSweep(sweeps,target,face));
      if(!scan||!relevant())return null;
      const rotation=saved?{x:saved.camera_rotation.pitch,y:saved.camera_rotation.yaw}:facingRotationNavme(scan.position,face);
      if(!rotation)return null;
      const pose=await sdk.Camera.getPose({thumbnail:{scan:Number(scan.sid),yaw:-90-rotation.y,pitch:rotation.x}});
      if(sdk!==mpSdk||model!==modelId||typeof pose?.image!=='string'||!/^data:image\/jpeg;base64,/.test(pose.image)||pose.image.length>512*1024)return null;
      if(!poiCameraImages.has(key))poiCameraImages.set(key,pose.image);
      while(poiCameraImages.size>32)poiCameraImages.delete(poiCameraImages.keys().next().value);
      window.dispatchEvent(new CustomEvent('wf-poi-camera-image',{detail:{id:String(poi.id)}}));
      return poiCameraImages.get(key);
    }).catch(()=>null).finally(()=>pendingCardPhotos.delete(key));
    cardPhotoQueue=task;pendingCardPhotos.set(key,task);return task;
  }
  async function focusPoi(poi, options) {
    viewerTrace("navigation", {action:"poi-select"});
    const gen = ++focusGen, sdk = mpSdk, activeModel = modelId;
    if (!sdk || !poi || poi.id == null) return false;
    const current = () => gen === focusGen && sdk === mpSdk && activeModel === modelId;
    if (navmeTourUrl) {
      // Legacy camera_viewpoints contain Matterport scan IDs. A NavMe Maps tour
      // has its own scan IDs, so navigate from the authored POI position instead.
      const point = { x:Number(poi.x), y:Number(poi.y), z:Number(poi.z ?? 0) };
      if (poi.x == null || poi.y == null || ![point.x, point.y, point.z].every(Number.isFinite)) {
        if (current()) toast("This location has no position on the NavMe map.");
        return false;
      }
      const expected = [poi.expected_x, poi.expected_y, poi.expected_z];
      const face = expected.every(v => v != null && Number.isFinite(Number(v)))
        ? {x:Number(expected[0]),y:Number(expected[1]),z:Number(expected[2])}
        : (options && options.legacyFace && Number.isFinite(Number(options.legacyFace.x))
          ? options.legacyFace : point);
      const cfg = (window.WF && WF.cfg) || {};
      const slug = (window.WF && WF.building && WF.building.slug) || cfg.slug || "";
      let saved = capturedViewpoint(poi.camera_viewpoint);
      if (slug && !String(poi.id).startsWith("triple-") && typeof fetch === "function") {
        const apiBase = (cfg.apiBase || (window.WF_CONFIG && WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
        try {
          const response = await fetch(apiBase + "buildings/" + encodeURIComponent(slug)
            + "/camera-viewpoints/" + encodeURIComponent(String(poi.id)), {
              cache:"no-store",headers:{Accept:"application/json"},signal:AbortSignal.timeout(1500)
            });
          if (!current()) return false;
          if (response.ok) {
            const data = await response.json();
            if (!current()) return false;
            if (data && data.building_slug === slug && String(data.location_id) === String(poi.id)
                && data.model_id === activeModel && data.status === "saved") {
              saved = capturedViewpoint(data.viewpoint);
            }
          }
        } catch (_) { /* the nearest framed scan remains available offline */ }
      }
      if (!current()) return false;
      const view = saved && saved.model_id === activeModel
        ? {preferredPosition:saved.camera_position,preferredId:saved.sweep_id,rotation:saved.camera_rotation} : {};
      // Load the destination panorama at its final heading and fade directly to it.
      const focused = await focusAt(point, face, gen, {...view,direct:true,instant:!!options?.instant});
      if (focused && saved) rememberSavedPoiView(poi, saved, activeModel);
      if (focused && current()) {
        // Remember the view actually shown by NavMe, including its stand-back
        // scan and computed facing angle when no authored viewpoint exists.
        const pose = await sdk.Camera.getPose().catch(() => null);
        const captureWhenIdle=async()=>{
          if(!current())return;
          const imagePose=await sdk.Camera.getPose({capture:true}).catch(()=>null);
          if(current() && typeof imagePose?.image==='string' && /^data:image\/jpeg;base64,/.test(imagePose.image) && imagePose.image.length<512*1024){
            const key=activeModel+':'+String(poi.id);
            poiCameraImages.delete(key);poiCameraImages.set(key,imagePose.image);
            while(poiCameraImages.size>32)poiCameraImages.delete(poiCameraImages.keys().next().value);
            window.dispatchEvent(new CustomEvent('wf-poi-camera-image',{detail:{id:String(poi.id)}}));
          }
        };
        if(window.requestIdleCallback)requestIdleCallback(captureWhenIdle,{timeout:1500});
        else setTimeout(captureWhenIdle,250);
        const sweeps = await rtReadSweeps(sdk);
        const scan = sweeps.find(s=>String(s.sid)===String(pose?.sweep))
          || (pose?.position ? rtNearestSweep(sweeps, pose.position) : null);
        if (current() && !saved && scan && pose.rotation) savedPoiViews.set(String(poi.id), {
          poiId:String(poi.id),modelId:activeModel,sweepId:String(scan.sid),
          position:{...scan.position},
          rotation:{pitch:pose.rotation.x,yaw:pose.rotation.y}
        });
      }
      return focused;
    }
    const unavailable = () => { if (current()) toast("This saved view is no longer available. Please choose another location."); return false; };
    const cfg = (window.WF && WF.cfg) || {};
    const slug = (window.WF && WF.building && WF.building.slug) || cfg.slug || "";
    let viewpoint = poi.camera_viewpoint || null, status = viewpoint ? "saved" : "missing";
    if (slug && poi.id != null && typeof fetch === "function") {
      const apiBase = (cfg.apiBase || (window.WF_CONFIG && WF_CONFIG.apiBase) || "/api/v1/public/").replace(/\/?$/, "/");
      try {
        const response = await fetch(apiBase + "buildings/" + encodeURIComponent(slug)
          + "/camera-viewpoints/" + encodeURIComponent(String(poi.id)), {
          cache: "no-store", headers: { Accept: "application/json" }
        });
        if (!current()) return false;
        if (response.status === 404) {
          viewpoint = null; status = "missing";
        } else if (response.ok) {
          const data = await response.json();
          if (!current()) return false;
          if (!data || data.building_slug !== slug || String(data.location_id) !== String(poi.id)
              || data.model_id !== activeModel || !["saved", "missing", "incompatible"].includes(data.status)) return unavailable();
          viewpoint = data.viewpoint;
          status = data.status;
          if (status === "missing" && viewpoint != null) return unavailable();
        } else if (response.status >= 500) {
          throw new Error("Viewpoint lookup unavailable");
        } else return unavailable();
      } catch (_) {
        // A network failure may retain the already loaded, model-bound snapshot.
        // The legacy marker focus remains available if no saved view was loaded.
        if (!current()) return false;
        if (!viewpoint) toast("Couldn't load the saved view. Showing the location instead.");
      }
    }
    if (!current()) return false;
    if (status === "missing" || (status === "incompatible" && viewpoint == null)) {
      // History remains private when a model changes or its active view is
      // removed. The ordinary marker focus is still a valid navigation fallback.
      if (status === "incompatible") unavailable();
      poi.camera_viewpoint = null;
      if (![poi.x, poi.y].every(Number.isFinite)) {
        if (status === "missing") toast("No saved view is available for this location.");
        return false;
      }
      const face = options && Object.prototype.hasOwnProperty.call(options, "legacyFace") ? options.legacyFace
        : poi.expected_x != null ? { x: poi.expected_x, y: poi.expected_y, z: poi.expected_z }
          : { x: poi.x, y: poi.y, z: poi.z };
      return focusAt({ x: poi.x, y: poi.y, z: poi.z }, face, gen);
    }
    const saved = capturedViewpoint(viewpoint);
    if (status !== "saved" || !saved || saved.model_id !== activeModel) return unavailable();
    const sweeps = await rtReadSweeps(sdk);
    if (!current()) return false;
    // rtReadSweeps excludes disabled scans. A removed scan cannot be replaced by
    // the marker's XYZ without changing the administrator's captured viewpoint.
    if (!sweeps.some(sweep => sweep.sid === saved.sweep_id) || !sdk.Sweep || typeof sdk.Sweep.moveTo !== "function") return unavailable();
    const tr = sdk.Sweep.Transition;
    try {
      await sdk.Sweep.moveTo(saved.sweep_id, {
        transition: (tr && tr.FLY) || "transition.fly", transitionTime: 1200,
        rotation: { x: saved.camera_rotation.pitch, y: saved.camera_rotation.yaw }
      });
    } catch (_) { return unavailable(); }
    if (!current()) return false;
    poi.camera_viewpoint = saved;
    rememberSavedPoiView(poi, saved, activeModel);
    return true;
  }

  function sdkToModel(p) {
    if (!p || p.x == null || p.y == null) return null;
    return { x: +p.x, y: -(+p.z), z: +p.y };
  }

  function ensurePickOverlay() {
    const wrap = document.querySelector("#mpOverlay .mp-frame-wrap");
    if (!wrap) return null;
    let el = $("mpPickBar");
    if (!el) {
      el = document.createElement("div");
      el.id = "mpPickBar";
      el.className = "mp-pick-bar";
      el.hidden = true;
      el.innerHTML = `
        <div class="mp-pick-hint" id="mpPickHint">Tap/drag to orbit the dollhouse, aim at where you are, then confirm.</div>
        <div class="mp-pick-actions">
          <button type="button" class="pill" id="mpPickCancel">Cancel</button>
          <button type="button" class="pill primary" id="mpPickGo">Go here</button>
        </div>`;
      wrap.appendChild(el);
    } else if (el.parentElement !== wrap) {
      wrap.appendChild(el);
    }
    return el;
  }

  let pickGen = 0, activePick = null;
  function cancelPickOnMap() {
    pickGen++;
    if (activePick) activePick.finish(null);
  }
  /** UNCC confirms the current panorama position. Other MP venues switch to Dollhouse, let the user aim (orbit/pan — native
   *  Showcase dollhouse controls, untouched), track Pointer.intersection for the live 3D
   *  point under the pointer, and on confirm walk there (same focusAt() FLY used by
   *  POI selection) and resolve with the picked point so the caller can set it as the
   *  route's "from". Resolves null if the user cancels or nothing was ever picked.
   *  There's no reliable cross-origin click signal from the iframe (Pointer.intersection
   *  itself just tracks hover/drag continuously) — hence the explicit confirm button
   *  instead of a single tap-to-commit gesture. */
  async function pickOnMap() {
    cancelPickOnMap();
    const gen = pickGen, sdk = mpSdk;
    if (!sdk) return null;
    const panoramaPick = !!navmeTourUrl && window.WF?.building?.slug === "uncc-main-campus";
    const bar = ensurePickOverlay();
    const goBtn = $("mpPickGo"), cancelBtn = $("mpPickCancel");
    if (!bar || !goBtn || !cancelBtn) return null;
    const result = await new Promise((resolve) => {
      let sub = null, timer = null, settled = false, lastHit = null;
      const session = { finish: null };
      activePick = session;
      const current = () => activePick === session && gen === pickGen && sdk === mpSdk;
      const confirm = () => session.finish(lastHit), cancel = () => session.finish(null);
      session.finish = (hit) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        try {
          if (typeof sub === "function") sub();
          else if (sub && sub.cancel) sub.cancel();
          else if (sub && sub.unsubscribe) sub.unsubscribe();
        } catch (_) { /* SDK cleanup is best effort. */ }
        if (goBtn.onclick === confirm) goBtn.onclick = null;
        if (cancelBtn.onclick === cancel) cancelBtn.onclick = null;
        if (activePick === session) { activePick = null; bar.hidden = true; }
        resolve(hit);
      };
      // Cancellation settles this request even if an SDK transition is still pending.
      void (async () => {
        try {
          const Mode = sdk.Mode;
          if (!panoramaPick && Mode && Mode.moveTo && Mode.Mode) {
            const dh = Mode.Mode.DOLLHOUSE || Mode.Mode.Dollhouse || "mode.dollhouse";
            await Mode.moveTo(dh, { transition: (Mode.Transition && Mode.Transition.FLY) || undefined });
          }
          if (!current()) { session.finish(null); return; }
          if (panoramaPick) {
            // The visible scan position is already in the 3D tour's coordinate system.
            $("mpPickHint").textContent = previewLabel("viewer.pickInTour", "Move to your starting point in 3D, then confirm.");
            goBtn.textContent = previewLabel("viewer.useThisSpot", "Use this spot");
            sub = sdk.Camera.pose.subscribe(pose => {
              if (current() && pose?.position) lastHit = pose;
            });
          } else {
            sub = sdk.Pointer.intersection.subscribe(d => {
              if (current() && d?.object === "intersectedobject.model") lastHit = d;
            });
          }
          if (!current()) { session.finish(null); return; }
          bar.hidden = false;
          goBtn.disabled = !lastHit;
          goBtn.onclick = confirm;
          cancelBtn.onclick = cancel;
          timer = setInterval(() => {
            if (!current()) { session.finish(null); return; }
            goBtn.disabled = !lastHit;
          }, 150);
        } catch (e) {
          console.warn("[MpBackground] map picker failed", e && (e.message || e));
          session.finish(null);
        }
      })();
    });
    if (gen !== pickGen || sdk !== mpSdk || !result) return null;
    const modelPt = sdkToModel(result.position);
    if (!modelPt) return null;
    modelPt.floorIndex = result.floorIndex;
    if (panoramaPick) return modelPt;
    try { await focusAt(modelPt, null); } catch (_) { /* ignore — point is still valid even if the fly-there animation fails */ }
    return gen === pickGen && sdk === mpSdk ? modelPt : null;
  }

  // ── "Start Preview" walkthrough: the exact same sweep-by-sweep engine Tour interior
  // uses (prepareRoute/fillSweepIdsFromNavPath/alignSweepIds/moveTo — FLY transitions,
  // rotate-toward-next-waypoint mid-flight, faceAlongRoute correction on arrival) driven
  // by ui.js's own Start Preview buttons instead of the Tour overlay's play/pause/stop. ──
  let walkGen = 0;

  /** Prepare the module's sweepIds/sweepNodes/distances for `route`, reusing mpSdk
   *  that's already connected in mp background mode (see showBackground()). */
  async function prepareWalk(route) {
    walkProgress?.(0,true);
    clearMapProgress();previewFinished=false;
    if (navmeTourUrl && !(await enterMatterportRoute())) return 0;
    if (!document.body.classList.contains("nav")) return 0;
    const generation = ++walkGen;
    cancelPickOnMap();
    tourNavSteps = Array.isArray(route && route._navSteps) ? route._navSteps : [];
    destName = (route && route._destName) || null;
    fromName = (route && route._fromName) || null;
    const ids = prepareRoute(route || {});
    if ((!ids.length || (navmeTourUrl && route?.navPath?.length)) && mpSdk && route && (route.navPath || route.smoothed || route.nodes)) {
      try { await fillSweepIdsFromNavPath(mpSdk, route); } catch (_) { /* ignore */ }
    }
    if (mpSdk && sweepIds.length) {
      try { await alignSweepIds(mpSdk); } catch (_) { /* ignore */ }
    }
    if (generation !== walkGen) return 0;
    stepI = 0;
    lastConfirmedSweep = null;
    if (navmeTourUrl && sweepIds.length) {
      const pose = await mpSdk.Camera.getPose();
      if (generation !== walkGen) return 0;
      if (!/inside|panorama/i.test(String(pose?.mode)) || String(pose?.sweep) !== String(sweepIds[0])) {
        await mpSdk.Sweep.moveTo(sweepIds[0], {transition:"instant"});
      }
      if (generation !== walkGen) return 0;
      if (sweepIds.length > 1) await faceNavmeNextStop(1);
      if (generation !== walkGen) return 0;
      lastConfirmedSweep = sweepIds[0];
      renderRouteGuidance(0,false);
    }
    mapProgressActive=true;
    walkthroughBreadcrumbsEnabled=true;
    updateStep();
    return sweepIds.length;
  }

  /** Nearest prepared sweep-stop index (from prepareWalk) to a model Z-up point. */
  function nearestIndexForPoint(pt) {
    if (!sweepNodes.length || !pt || pt.x == null) return -1;
    let best = -1, bd = Infinity;
    sweepNodes.forEach((n, i) => {
      if (!n || n.x == null) return;
      if (n.floor != null && pt.floor != null && n.floor !== pt.floor) return;
      const d = Math.hypot(n.x - pt.x, n.y - pt.y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  /**
   * Walk (FLY + rotate) from the current stop to sweep index `targetIdx` in one FLY
   * transition. Callers are expected to pass an ADJACENT index (stepI ± 1) — ui.js's
   * Next/Prev now step through `sweepIds` one real scan point at a time, exactly like
   * Tour interior's own play() loop (see moveTo(i) above), just driven by touch instead
   * of autoplay. targetIdx is still accepted generically (and still a single FLY rather
   * than a chain of hops) so a non-adjacent jump degrades gracefully instead of hopping
   * through every index in between, but normal Next/Prev usage never asks for one.
   *
   * Cancellable — a newer call supersedes an older one still in flight (e.g. the user
   * tapping Next again before the camera lands). `onStep`, if given, fires on an interval
   * during the flight with the remaining distance interpolated by elapsed time (so a
   * caller's distance readout still ticks down live instead of jumping once at the very
   * end), plus once more with the exact value on arrival.
   */
  async function walkToIndex(targetIdx, onStep) {
    if (!mpSdk || targetIdx < 0 || targetIdx >= sweepIds.length) return false;
    const gen = ++walkGen;
    const fromIdx = stepI;
    if (fromIdx === targetIdx) return true;
    const id = sweepIds[targetIdx];
    const tr = mpSdk.Sweep && mpSdk.Sweep.Transition;
    const lo = Math.min(fromIdx, targetIdx), hi = Math.max(fromIdx, targetIdx);
    let hopM = 0;
    for (let k = lo; k < hi; k++) { if (segDistM[k] != null) hopM += segDistM[k]; }
    const isLastStop = targetIdx === sweepIds.length - 1;
    let tFly = flyTransitionMs(hopM);
    if (!navmeTourUrl && isLastStop && targetIdx > 0) tFly = Math.min(Math.round(tFly * 1.5), 4500);
    if (navmeTourUrl && !tourGroundPath.length && matchMedia('(prefers-reduced-motion: reduce)').matches && !(await faceNavmeNextStop(targetIdx))) return false;
    const opts = { transition: (tr && tr.FLY) || "transition.fly", transitionTime: tFly };
    const h = headingToward(targetIdx);
    if (!navmeTourUrl && h != null && Number.isFinite(h)) opts.rotation = { x: 0, y: h };
    const legOptions=navmeLegOptions(targetIdx,opts);
    if(gen!==walkGen)return false;

    const fromRemaining = remainingDistM(fromIdx);
    const toRemaining = remainingDistM(targetIdx);
    // The last sweep can still have a short offset to the POI. Only count
    // the distance the walkthrough camera actually covers.
    const tail=remainingDistM(sweepIds.length-1) || 0;
    const span=remainingDistM(0)-tail;
    const walkFraction=(remaining,index)=>span>0 && remaining!=null
      ? 1-(remaining-tail)/span : index/Math.max(1,sweepIds.length-1);
    let tickTimer = null;
    if (typeof onStep === "function" && fromRemaining != null && toRemaining != null) {
      const start = Date.now();
      tickTimer = setInterval(() => {
        if (gen !== walkGen) { clearInterval(tickTimer); return; }
        const frac = Math.min(1, (Date.now() - start) / Math.max(1, tFly));
        const interp = fromRemaining + (toRemaining - fromRemaining) * frac;
        walkProgress?.(walkFraction(interp,fromIdx+(targetIdx-fromIdx)*frac));
        try { onStep({ index: targetIdx, remainingM: interp, nextLegM: nextLegDistM(targetIdx), landed: false }); } catch (_) { /* ignore */ }
      }, 120);
    }
    let guidanceSub;
    if(navmeTourUrl){
      renderRouteGuidance(fromIdx,false,null,null,targetIdx);
      let lastPaint=-Infinity;
      guidanceSub=mpSdk.Camera?.pose?.subscribe(pose=>{
        if(gen!==walkGen || !pose?.position || performance.now()-lastPaint<250)return;
        lastPaint=performance.now();
        renderRouteGuidance(fromIdx,false,null,pose.position,targetIdx);
      });
    }
    try {
      try {
        await mpSdk.Sweep.moveTo(id, legOptions);
      } catch (e1) {
        if(legOptions.liftRide)throw e1;
        await mpSdk.Sweep.moveTo(id, { transition: (tr && tr.FLY) || "transition.fly", transitionTime: tFly });
      }
    } catch (e2) {
      if (tickTimer) clearInterval(tickTimer);
      if (gen===walkGen) walkProgress?.(walkFraction(fromRemaining,fromIdx),true);
      console.warn("Sweep.moveTo failed", id, e2);
      return false;
    }finally{guidanceSub?.cancel?.();}
    if (tickTimer) clearInterval(tickTimer);
    if (gen !== walkGen) return false;
    if (!navmeTourUrl) try { await faceAlongRoute(targetIdx); } catch (_) { /* ignore */ }
    if (gen !== walkGen) return false;
    if(navmeTourUrl && targetIdx<sweepIds.length-1 && (targetIdx<fromIdx || matchMedia('(prefers-reduced-motion: reduce)').matches)){
      await faceNavmeNextStop(targetIdx+1);
      if(gen!==walkGen)return false;
    }
    if (navmeTourUrl) await faceNavmeDestination(targetIdx, () => gen === walkGen);
    stepI = targetIdx;
    walkProgress?.(walkFraction(toRemaining,targetIdx));
    updateStep();
    try { await updateDirArrow(targetIdx); } catch (_) { /* ignore */ }
    try { updateDistHud(targetIdx); } catch (_) { /* ignore */ }
    try { updateTourInstruction(sweepNodes[targetIdx], isLastStop); } catch (_) { /* ignore */ }
    if (typeof onStep === "function") {
      try { onStep({ index: targetIdx, remainingM: toRemaining, nextLegM: nextLegDistM(targetIdx), landed: true }); } catch (_) { /* ignore */ }
    }
    return true;
  }

  /** Cancel any in-flight walkToIndex loop (e.g. on exiting Start Preview). */
  function cancelWalkTo() { clearMapProgress();walkthroughBreadcrumbsEnabled=false;updateStep();walkGen++; hideRouteGuidance(); }

  /** Where walkToIndex/moveTo last actually landed, and how many stops prepareWalk found —
   *  lets a caller (ui.js's Next/Prev arrows) step exactly one scan point at a time instead
   *  of jumping to wherever a turn-by-turn instruction's nearest sweep happens to be. */
  function currentSweepIndex() { return stepI; }
  function totalSweepStops() { return sweepIds.length; }

  /** Model Z-up {x,y,z} of prepared sweep stop `i` — lets a caller match its own turn-by-turn
   *  instruction text to wherever the camera actually lands after each one-scan-point step. */
  function sweepPointAt(i) {
    if (i < 0 || i >= sweepNodes.length) return null;
    const n = sweepNodes[i];
    return (n && n.x != null) ? { x: n.x, y: n.y, z: n.z } : null;
  }

  // Yield automatic playback to an explicit floor-plan camera request.
  // Keep the existing connection, iframe, route and sweep catalog intact.
  function pauseForPlanNavigation() { if (playing) pause(); cancelWalkTo(); }

  function mapVisitProgress(){
    if(!mapProgressActive || !sweepNodes.length || !sweepIds.length)return null;
    let index=Math.max(0,Math.min(stepI,sweepNodes.length-1));
    // A paused hop can have arrived before the playback loop advances stepI.
    if(lastConfirmedSweep!=null && String(sweepIds[index+1])===String(lastConfirmedSweep))index++;
    return {from:routeStartPoiId,to:routeDestinationPoiId,index,
      stops:sweepNodes.map(n=>({x:n.x,y:n.y,z:n.z})),finished:previewFinished};
  }
  window.MpPreview = {
    mapVisitProgress, enterMatterportRoute, returnToNavme,
    open, close, showBackground, recoverBackground, focusAt, focusPoi, restoreScanPoint, setFloor, zoomBy, resetView, toggleHomeView, currentScanPoint, setRouteMarkers, clearRouteMarkers,
    prepareWalk, nearestIndexForPoint, walkToIndex, cancelWalkTo, moveTo, replayWalk,
    setRouteContext, ensureSavedPoiView, restoreSavedPoiView,
    currentSweepIndex, totalSweepStops, sweepPointAt, pickOnMap, getLiveConnection, showDollhouse,
    thumbnailSweepNodes, pauseForPlanNavigation, getStepImageContext, captureStepImage, poiCameraImage, preparePoiCameraImage
  };
})();
