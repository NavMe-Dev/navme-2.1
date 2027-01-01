import * as THREE from './vendor/three.module.min.js';
import {createBuildingSelection} from './building-selection.js?v=walkfast1';
import {campusImageryTransform} from './campus-geometry.js?v=picker2';

const worldImagery = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';

const worldStreet='https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer';

// Both sources use the same Web Mercator grid and row-first addressing.
export function tileURL(street,zoom,row,col){
  return (street?worldStreet:worldImagery)+'/tile/'+[zoom,row,col].join('/');
}

// Soften the street layer's yellow campus fill while retaining road labels,
// water and white paths. Satellite textures use the unmodified material.
function streetPalette(shader){
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
    #include <map_fragment>
    vec3 rgb=diffuseColor.rgb;
    float campus=smoothstep(.04,.24,min(rgb.r,rgb.g)-rgb.b);
    diffuseColor.rgb=mix(rgb,vec3(.90,1.0,.97)*rgb.g,campus);
  `);
}

// Keep POIs, scan points and the mesh in their native coordinates.
export async function addEsriOverview(scene,overview,host,cam,onBuildingSelect){
  const wf=window.parent.WF;
  if(wf?.building?.slug!=='uncc-main-campus')return false;
  const alignment=await wf.campusAlignment;
  let georef;
  if(!alignment)try{georef=(await wf.viewerData)?.georef;}catch{}
  if(!alignment&&!georef?.model_to_epsg3857_affine){
    const response=await fetch(wf.D(wf.cfg.files?.georef||'georef.json'),{cache:'no-store'});
    if(!response.ok)return false;
    georef=await response.json();
  }
  const [[a,b,tx],[c,d,ty]]=campusImageryTransform(alignment||georef.model_to_epsg3857_affine);
  const det=a*d-b*c;
  if(!Number.isFinite(det)||Math.abs(det)<1e-9)return false;
  const zPlane=overview.bounds.min.z-.25;
  const toLocal=(lon,lat)=>{
    const dx=6378137*lon*Math.PI/180-tx;
    const dy=6378137*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))-ty;
    return {x:(d*dx-b*dy)/det,y:(a*dy-c*dx)/det};
  };
  let buildings=null,street=false;
  let buildingTags=[],route=[],openBuilding=null;
  createBuildingSelection(scene,host,cam,toLocal,zPlane,onBuildingSelect).then(value=>{
    if(value.homeCorners.length)overview.homeCorners=value.homeCorners;
    buildings=value;buildings.setGlass(street);buildings.setTags(buildingTags);buildings.setRoute(route);
    buildings.open(openBuilding);
  }).catch(error=>console.warn(error.message));
  const ground=new THREE.Plane(new THREE.Vector3(0,0,1),-zPlane);
  const ray=new THREE.Raycaster(), hit=new THREE.Vector3();
  const halfWorld=20037508.342789244;
  const loader=new THREE.TextureLoader(), tiles=new Map();
  const group=new THREE.Group();
  const satelliteTiles=new THREE.Group(),streetTiles=new THREE.Group();
  streetTiles.visible=false;
  group.add(satelliteTiles,streetTiles);
  scene.add(group);
  let worker=null;
  const pending=new Map();
  // Raster tiles cover startup and devices where SceneView cannot initialize.
  let globe=null, globeHost=null, globeLoading=false, retryGlobe=0, lastCamera='';
  window.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    globe?.destroy();
    globeHost?.remove();
  },{once:true});
  async function prepareGlobe(){
    if(globe || globeLoading || performance.now()<retryGlobe || !window.parent.require)return;
    globeLoading=true;
    try{
      const [EsriMap,Basemap,TileLayer,SceneView]=await new Promise((resolve,reject)=>
        window.parent.require(['esri/Map','esri/Basemap','esri/layers/TileLayer','esri/views/SceneView'],(...modules)=>resolve(modules),reject));
      // Share the overview viewport so local route overlays stay above the globe.
      const frame=window.frameElement;
      if(!frame)throw Error('Campus map frame unavailable');
      globeHost=document.createElement('div');
      globeHost.style.cssText='position:absolute;inset:0;pointer-events:none;visibility:hidden;overflow:hidden';
      host.prepend(globeHost);
      host.querySelector('canvas').style.position='relative';
      if (!document.querySelector('link[data-globe-theme]')) {
        const css=window.parent.document.querySelector('link[href*="/themes/"]');
        if(css){const link=css.cloneNode();link.dataset.globeTheme='';document.head.append(link);}
      }
      const layer=new TileLayer({url:worldImagery});
      const view=new SceneView({container:globeHost,map:new EsriMap({basemap:new Basemap({baseLayers:[layer]})}),
        viewingMode:'global',qualityProfile:'low',ui:{components:['attribution']},
        environment:{starsEnabled:false,atmosphereEnabled:true}});
      try{await view.when();}catch(error){view.destroy();throw error;}
      view.constraints.altitude.min=1;
      globe=view;
    }catch(error){globeHost?.remove();globeHost=null;retryGlobe=performance.now()+30000;}
    finally{globeLoading=false;}
  }
  function legacy(key,request){
    loader.load(key,request.loaded,undefined,request.failed);
  }
  if(typeof Worker==='function' && typeof createImageBitmap==='function'){
    try{
      worker=new Worker(new URL('./esri-tile-worker.js',import.meta.url));
      worker.onmessage=({data:{key,bitmap}})=>{
        const request=pending.get(key);
        pending.delete(key);
        if(!request){bitmap?.close();return;}
        if(!bitmap){legacy(key,request);return;}
        const texture=new THREE.Texture(bitmap);
        texture.needsUpdate=true;
        texture.addEventListener('dispose',()=>bitmap.close());
        request.loaded(texture);
      };
      worker.onerror=()=>{
        worker?.terminate();
        worker=null;
        for(const [key,request] of pending)legacy(key,request);
        pending.clear();
      };
    }catch{}
  }
  function loadTile(key,loaded,failed){
    if(!worker){legacy(key,{loaded,failed});return;}
    pending.set(key,{loaded,failed});
    worker.postMessage({key,url:key});
  }
  let active=0,tilesChanged=false;
  const update=()=>{
    if(!host.clientWidth||!host.clientHeight)return;
    cam.updateMatrixWorld();
    const altitude=Math.abs(cam.position.z-zPlane);
    const far=Math.max(3000,altitude*8);
    // Keep roof trim and slabs at distinct depths even on 16-bit mobile buffers.
    const near=Math.max(.1,Math.min(50,(altitude-32)*.12));
    if(Math.abs(cam.far-far)>.01||Math.abs(cam.near-near)>.0001){
      cam.near=near;cam.far=far;cam.updateProjectionMatrix();tilesChanged=true;
    }
    const extent=new THREE.Box2();
    for(const x of [-1,1])for(const y of [-1,1]){
      ray.setFromCamera({x,y},cam);
      if(!ray.ray.intersectPlane(ground,hit))return;
      extent.expandByPoint(new THREE.Vector2(a*hit.x+b*hit.y+tx,c*hit.x+d*hit.y+ty));
    }
    const span=Math.max(extent.max.x-extent.min.x,extent.max.y-extent.min.y,1);
    const boot=window.parent.NavmeExperienceBoot;
    if(boot){
      const center=extent.getCenter(new THREE.Vector2());
      const latitude=(2*Math.atan(Math.exp(center.y/6378137))-Math.PI/2)*180/Math.PI;
      boot.mapTarget={longitude:center.x/6378137*180/Math.PI,latitude,
        z:span*Math.cos(latitude*Math.PI/180)/(2*Math.tan(55*Math.PI/360))};
    }
    // The globe camera has a separate projection. Keep local buildings, map
    // tiles and routes on the same perspective camera throughout campus zoom.
    if(!street&&span>8000)prepareGlobe();
    else if(globeHost)globeHost.style.visibility='hidden';
    group.visible=true;
    if(!street&&globe&&span>8000){
      const active=host.offsetWidth>0 && host.offsetHeight>0;
      globeHost.style.visibility=active?'visible':'hidden';
      if(active){
        const center=extent.getCenter(new THREE.Vector2()), radius=6378137;
        const lat=2*Math.atan(Math.exp(center.y/radius))-Math.PI/2;
        const heading=Math.atan2(a*cam.matrixWorld.elements[4]+b*cam.matrixWorld.elements[5],
          c*cam.matrixWorld.elements[4]+d*cam.matrixWorld.elements[5])*180/Math.PI;
        const position={longitude:center.x/radius*180/Math.PI,latitude:lat*180/Math.PI,
          z:altitude*Math.sqrt(Math.abs(det))*Math.cos(lat)};
        const key=[position.longitude,position.latitude,position.z,heading,cam.aspect].join(',');
        if(key!==lastCamera){
          lastCamera=key;
          globe.camera={position,heading,tilt:0,fov:2*Math.atan(Math.tan(cam.fov*Math.PI/360)*Math.hypot(1,cam.aspect))*180/Math.PI};
        }
        if(!globe.updating || host.dataset.globe==='ready'){
          host.dataset.globe='ready';
          scene.background=null;
          group.visible=false;
          tick.ready=true;
          return;
        }
      }
    }
    const pixels=Math.min(1600,Math.max(host.clientWidth,host.clientHeight));
    const zoom=Math.max(0,Math.min(19,Math.ceil(Math.log2(2*halfWorld*pixels/(256*span)))));
    const count=2**zoom,size=2*halfWorld/count;
    const index=v=>Math.max(0,Math.min(count-1,Math.floor(v/size)));
    const left=index(extent.min.x+halfWorld),right=index(extent.max.x+halfWorld);
    const top=index(halfWorld-extent.max.y),bottom=index(halfWorld-extent.min.y);
    const now=performance.now();
    const layer=street?streetTiles:satelliteTiles;
    let complete=true;
    for(let col=left;col<=right;col++)for(let row=top;row<=bottom;row++){
      const key=tileURL(street,zoom,row,col);
      let tile=tiles.get(key);
      if(!tile){tile={};tiles.set(key,tile);}
      tile.seen=now;
      if(!tile.mesh)complete=false;
      if(tile.mesh||tile.loading||tile.retry>now||active>=6)continue;
      tile.loading=true;active++;
      loadTile(key,texture=>{
        texture.colorSpace=THREE.SRGBColorSpace;
        const positions=[];
        for(const [u,v] of [[0,0],[1,0],[0,1],[1,1]]){
          const dx=(col+u)*size-halfWorld-tx,dy=halfWorld-(row+1-v)*size-ty;
          positions.push((d*dx-b*dy)/det,(a*dy-c*dx)/det,zPlane);
        }
        const geo=new THREE.BufferGeometry();
        geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
        geo.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));
        geo.setIndex([0,1,2,1,3,2]);
        tile.mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,depthWrite:false,toneMapped:false}));
        if(layer===streetTiles)tile.mesh.material.onBeforeCompile=streetPalette;
        tile.mesh.renderOrder=-100+zoom;layer.add(tile.mesh);tilesChanged=true;tile.loading=false;active--;
        if(layer.visible)tick.hasImagery=true;
      },()=>{tile.loading=false;tile.retry=performance.now()+5000;active--;});
    }
    tick.ready=complete;
    if(tiles.size>96){
      for(const [key,tile] of [...tiles].sort((a,b)=>a[1].seen-b[1].seen)){
        if(tiles.size<=80||tile.seen===now)break;
        if(tile.loading)continue;
        if(tile.mesh){tile.mesh.removeFromParent();tilesChanged=true;tile.mesh.material.map.dispose();tile.mesh.material.dispose();tile.mesh.geometry.dispose();}
        tiles.delete(key);
      }
    }
  };
  let lastUpdate=-Infinity,viewKey='';
  const tick=()=>{
    const now=performance.now();
    if(now-lastUpdate>=100){
      lastUpdate=now;
      const next=[cam.aspect,cam.fov,cam.zoom,host.clientWidth,host.clientHeight,
        ...cam.position.toArray(),...cam.quaternion.toArray()].map(n=>n.toFixed(6)).join(',');
      if(!tick.ready||globeHost?.style.visibility==='visible'||next!==viewKey){
        viewKey=next;update();
      }
    }
    const buildingChanged=buildings?.update();
    const changed=tilesChanged||buildingChanged;tilesChanged=false;return changed;
  };
  tick.setTags=tags=>{buildingTags=tags;buildings?.setTags(tags);};
  tick.setStreet=value=>{
    if(street===value)return;
    street=value;
    streetTiles.visible=street;
    satelliteTiles.visible=!street;
    buildings?.setGlass(street);
    if(globeHost)globeHost.style.visibility='hidden';
    group.visible=true;
    tick.ready=false;tick.hasImagery=false;
    viewKey='';lastUpdate=-Infinity;tilesChanged=true;
  };
  tick.setRoute=points=>{route=points;buildings?.setRoute(points);};
  tick.open=name=>{openBuilding=name;buildings?.open(name);};
  tick.pickBuilding=ray=>buildings?.pick(ray);
  tick.roofCenter=id=>buildings?.roofCenter(id);
  tick.selectedCorners=()=>buildings?.selectedCorners();
  tick.hoverBuilding=entry=>buildings?.hover(entry);
  tick.selectBuilding=(entry,point)=>buildings?.select(entry,point);
  tick.tapBuildingTag=(id,event)=>buildings?.tapTag(id,event);
  tick.cancelBuildingTap=()=>buildings?.cancelTap();
  tick.selectBuildingTag=id=>buildings?.selectTag(id);
  tick.hide=()=>{viewKey='';if(globeHost)globeHost.style.visibility='hidden';};
  tick.ready=false;
  return tick;
}
