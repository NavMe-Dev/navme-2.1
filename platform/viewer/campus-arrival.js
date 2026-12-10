/* Lightweight geographic arrival animation; no map SDK, textures or network. */
(function () {
  const root = document.getElementById("navmeExperienceBoot");
  if (!root) return;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  root.prepend(canvas);
  const style = document.createElement("style");
  style.textContent = `
    #navmeExperienceBoot canvas{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
    #navmeExperienceBoot:after{display:none}
    #navmeExperienceBoot .navme-boot-card{position:absolute;bottom:max(6vh,24px);gap:10px}
    #navmeExperienceBoot .navme-boot-orbit{display:none}
    #navmeExperienceBoot .navme-boot-mark{width:44px;height:44px;animation:none}
    #navmeExperienceBoot .navme-boot-sub{max-width:340px}
  `;
  document.head.append(style);
  const ctx = canvas.getContext("2d"), title = root.querySelector(".navme-boot-title");
  const sub = root.querySelector(".navme-boot-sub");
  title.textContent = "Finding your campus";
  sub.textContent = "Preparing your map";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Coarse continent outlines are decorative; the campus pin uses its published coordinates.
  const land = [
    [[-168,65],[-140,70],[-125,58],[-110,72],[-75,78],[-53,50],[-66,44],[-80,25],[-90,20],[-98,16],[-118,32],[-130,50],[-168,65]],
    [[-81,10],[-65,10],[-50,0],[-35,-8],[-45,-25],[-68,-55],[-76,-35],[-81,10]],
    [[-17,36],[10,37],[34,31],[43,12],[51,10],[40,-15],[20,-35],[10,-5],[-15,10],[-17,36]],
    [[-10,36],[-10,60],[20,71],[50,70],[95,78],[170,65],[180,50],[140,35],[120,20],[105,0],[80,8],[65,25],[43,12],[34,31],[-10,36]],
    [[112,-12],[135,-10],[153,-25],[145,-39],[115,-35],[112,-12]],
    [[-52,60],[-20,70],[-35,83],[-60,80],[-52,60]]
  ];
  let width, height, raf, finished = false, last = -Infinity;
  const start = performance.now();
  function resize() {
    width = innerWidth; height = innerHeight;
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = width * ratio; canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  function paint(now) {
    if (finished) return;
    raf = requestAnimationFrame(paint);
    if (now - last < 33 || document.hidden) return;
    last = now;
    const building = window.WF?.building || window.WF?.cfg || {};
    const center = building.center || window.WF?.cfg?.center;
    const located = center && Number.isFinite(center.lat) && Number.isFinite(center.lon);
    const progress = reduced ? 1 : Math.min((now - start) / 5200, 1);
    const ease = progress * progress * (3 - 2 * progress);
    const lat = located ? center.lat : 15, lon = located ? center.lon : -30;
    const bearing = (lon + (1 - ease) * 70) * Math.PI / 180;
    const tilt = lat * ease * Math.PI / 180;
    const radius = Math.min(width * .36, height * .26) * (1 + ease * .62);
    const cx = width / 2, cy = height * .38;
    const project = (lng, lt) => {
      const a = lng * Math.PI / 180 - bearing, b = lt * Math.PI / 180;
      const x = Math.cos(b) * Math.sin(a), y = Math.sin(b), z = Math.cos(b) * Math.cos(a);
      return [cx + radius * x, cy - radius * (y * Math.cos(tilt) - z * Math.sin(tilt)), y * Math.sin(tilt) + z * Math.cos(tilt)];
    };
    ctx.clearRect(0, 0, width, height);
    const gradient = ctx.createRadialGradient(cx-radius*.3, cy-radius*.3, 0, cx, cy, radius);
    gradient.addColorStop(0, "#23657a"); gradient.addColorStop(1, "#091e35");
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI*2);
    ctx.fillStyle = gradient; ctx.fill(); ctx.strokeStyle = "#69c9df"; ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); ctx.clip();
    function line(points, fill) {
      ctx.beginPath(); let previous = false;
      for (const [lng, lt] of points) {
        const [x,y,z] = project(lng,lt);
        if (z >= 0) { if (previous) ctx.lineTo(x,y); else ctx.moveTo(x,y); }
        previous = z >= 0;
      }
      if (fill && points.every(p => project(...p)[2] >= 0)) { ctx.closePath(); ctx.fillStyle = "#3b8f89"; ctx.fill(); }
      ctx.stroke();
    }
    ctx.strokeStyle = "#6fa8a94d";
    for (let lt=-60;lt<=60;lt+=30) line(Array.from({length:181},(_,i)=>[-180+i*2,lt]));
    for (let lng=-180;lng<180;lng+=30) line(Array.from({length:91},(_,i)=>[lng,-90+i*2]));
    ctx.strokeStyle = "#83c4ae"; ctx.lineWidth=1.4;
    land.forEach(points=>line(points,true));
    ctx.restore();
    if (located) {
      const [x,y,z] = project(lon,lat);
      if (z>0) {
        ctx.beginPath(); ctx.arc(x,y,12+(reduced?0:4*Math.sin(now/500)),0,Math.PI*2);
        ctx.strokeStyle="#9ce9da"; ctx.stroke();
        ctx.beginPath(); ctx.arc(x,y,5,0,Math.PI*2); ctx.fillStyle="#c6fff1"; ctx.fill();
      }
      title.textContent = building.name || "Your campus";
      sub.textContent = "Preparing your campus map";
    }
  }
  function cleanup() { cancelAnimationFrame(raf); removeEventListener("resize",resize); }
  window.NavmeExperienceBoot = {finish() {
    if (finished) return;
    finished = true; cleanup(); clearTimeout(deadline);
    root.classList.add("is-leaving");
    setTimeout(()=>{root.hidden=true;}, reduced ? 0 : 650);
  }};
  // Hand off to the existing loader/error surface if startup takes unusually long.
  // This does not declare the map ready or expose unfinished navigation controls.
  const deadline = setTimeout(()=>window.NavmeExperienceBoot.finish(),30000);
  addEventListener("resize",resize);
  addEventListener("pagehide",cleanup,{once:true});
  resize(); raf=requestAnimationFrame(paint);
})();

