(function(){
  const root=document.getElementById('campusLoadingLabel');
  if(!document.documentElement.classList.contains('navme-starting') || !root)return;
  const atlas=root.querySelector('.arrival-map'),credit=root.querySelector('.arrival-credit');
  root.querySelector('canvas')?.remove();
  const container=document.createElement('div');
  container.style.cssText='position:absolute;inset:0;pointer-events:none;opacity:0';
  root.prepend(container);
  const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
  const lat=Number(root.dataset.lat),lon=Number(root.dataset.lon);
  const building=window.WFQuery?.().get('b') || window.WF_CONFIG?.building;
  const useAprilImagery=building==='uncc-main-campus';
  const liveImagery='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
  // Same Wayback release as navme-campus/esri-overview.js, including the April 22 campus capture.
  const aprilTiles='https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/3692/';
  let view=null,appReady=false,mapReady=false,closed=false,failed=false,frameReady=false,handoffStarted=false;
  function finish(){
    if(closed || !appReady || !mapReady)return;
    if(!frameReady && !failed){
      window.NavmeExperienceBoot.wantsMapFrame=true;
      return;
    }
    closed=true;clearTimeout(timeout);
    root.classList.add('leaving');
    setTimeout(()=>{
      view?.destroy();view=null;
      document.documentElement.classList.remove('navme-starting');
      root.remove();
    },reduce?0:360);
  }
  window.NavmeExperienceBoot.finish=function(){appReady=true;window.NavmeExperienceBoot.wantsMapFrame=true;finish();};
  // Fade directly into the live rendered frame at its exact viewport.
  window.NavmeExperienceBoot.setMapFrame=function(){
    if(closed || handoffStarted || !appReady)return;
    handoffStarted=true;
    window.NavmeExperienceBoot.wantsMapFrame=false;
    frameReady=true;
    // A rendered live map is sufficient; never wait for intro tiles or flight.
    mapReady=true;
    finish();
  };
  function fallback(){
    if(closed || failed)return;
    failed=true;
    view?.destroy();view=null;container.remove();
    if(frameReady){mapReady=true;finish();return;}
    const metres=6378137,x=metres*lon*Math.PI/180,y=metres*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
    const ratio=Math.max(.48,Math.min(2.2,innerWidth/innerHeight));
    const params=new URLSearchParams({bbox:[x-900*ratio,y-900,x+900*ratio,y+900].join(','),bboxSR:'3857',imageSR:'3857',size:'720,720',format:'jpg',f:'image'});
    atlas.onload=()=>{atlas.classList.add('ready');credit.hidden=false;mapReady=true;finish();};
    atlas.onerror=()=>{mapReady=true;finish();};
    if(useAprilImagery){
      const level=14, tiles=2**level, halfWorld=Math.PI*metres;
      const col=Math.floor((x+halfWorld)/(2*halfWorld)*tiles);
      const row=Math.floor((halfWorld-y)/(2*halfWorld)*tiles);
      atlas.src=aprilTiles+`${level}/${row}/${col}`;
    }else{
      atlas.src=liveImagery+'/export?'+params;
    }
    // A network failure must not trap a ready application behind the overlay.
    setTimeout(()=>{mapReady=true;finish();},5000);
  }
  const timeout=setTimeout(fallback,9500);
  async function start(){
    try{
      const [Map,SceneView,reactiveUtils,Basemap,TileLayer,WebTileLayer]=await new Promise((resolve,reject)=>{
        window.require(['esri/Map','esri/views/SceneView','esri/core/reactiveUtils','esri/Basemap','esri/layers/TileLayer','esri/layers/WebTileLayer'],(...modules)=>resolve(modules),reject);
      });
      if(closed || failed)return;
      const imagery=useAprilImagery
        ? new WebTileLayer({urlTemplate:aprilTiles+'{level}/{row}/{col}',copyright:'Imagery © Esri, Vantor and contributors'})
        : new TileLayer({url:liveImagery});
      view=new SceneView({
        container,map:new Map({basemap:new Basemap({baseLayers:[imagery]})}),viewingMode:'global',
        camera:{position:{longitude:lon-35,latitude:lat*.6,z:22000000},tilt:0,heading:0},
        qualityProfile:'low',ui:{components:['attribution']},
        environment:{atmosphereEnabled:true,starsEnabled:false}
      });
      await view.when();
      if(closed || failed)return;
      await reactiveUtils.whenOnce(()=>!view?.updating);
      if(closed || failed)return;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      container.style.opacity='1';
      // Use the app's framed extent when available.
      const waitUntil=performance.now()+350;
      while(!window.NavmeExperienceBoot.mapTarget && !appReady && performance.now()<waitUntil && !failed){
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(closed || failed)return;
      const target=window.NavmeExperienceBoot.mapTarget||{longitude:lon,latitude:lat,z:1700};
      await view.goTo({position:target,tilt:0,heading:0},
        {animate:!reduce,duration:3000,easing:'in-out-cubic'});
      if(closed || failed)return;
      await reactiveUtils.whenOnce(()=>!view?.updating);
      if(closed || failed)return;
      clearTimeout(timeout);mapReady=true;finish();
      setTimeout(()=>{if(!frameReady && !closed){failed=true;finish();}},2500);
    }catch(error){fallback();}
  }
  if(!document.querySelector('link[href*="js.arcgis.com/4.34/esri/themes"]')){
    const style=document.createElement('link');style.rel='stylesheet';
    style.href='https://js.arcgis.com/4.34/esri/themes/light/main.css';document.head.append(style);
  }
  if(typeof window.require==='function')start();
  else{
    const script=document.createElement('script');script.src='https://js.arcgis.com/4.34/';
    script.onload=start;script.onerror=fallback;document.head.append(script);
  }
})();
