import * as THREE from './vendor/three.module.min.js';

// Keep POIs, scan points and the mesh in their native coordinates. Project the
// imagery corners back into that space using the saved admin affine transform.
export async function addEsriOverview(scene,overview,host,cam){
  const wf=window.parent.WF;
  if(wf?.building?.slug!=='uncc-main-campus')return false;
  const source=window.parent.WF_SUPABASE;
  let alignment;
  if(source?.buildingSlug===wf.building.slug){
    const query=new URLSearchParams({select:'metadata->esri_alignment',poi_type:'eq.'+source.navmeshProject,'metadata->esri_alignment':'not.is.null',limit:'1'});
    try{
      const res=await fetch(source.url+'/navme_media?'+query,{headers:{apikey:source.anonKey,Authorization:'Bearer '+source.anonKey},cache:'no-store'});
      if(res.ok)alignment=(await res.json())[0]?.esri_alignment;
    }catch{}
  }
  let georef;
  try{georef=(await wf.viewerData)?.georef;}catch{}
  if(!alignment&&!georef?.model_to_epsg3857_affine){
    const response=await fetch(wf.D(wf.cfg.files?.georef||'georef.json'),{cache:'no-store'});
    if(!response.ok)return false;
    georef=await response.json();
  }
  const [[a,b,tx],[c,d,ty]]=alignment||georef.model_to_epsg3857_affine;
  const det=a*d-b*c;
  if(!Number.isFinite(det)||Math.abs(det)<1e-9)return false;
  const zPlane=overview.bounds.min.z-.25;
  const ground=new THREE.Plane(new THREE.Vector3(0,0,1),-zPlane);
  const ray=new THREE.Raycaster(), hit=new THREE.Vector3();
  const halfWorld=20037508.342789244;
  const loader=new THREE.TextureLoader(), tiles=new Map();
  const group=new THREE.Group();
  scene.add(group);
  let worker=null;
  const pending=new Map();
  const tileBase='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
  function legacy(key,request){
    loader.load(tileBase+key,request.loaded,undefined,request.failed);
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
    worker.postMessage({key,url:tileBase+key});
  }
  let active=0,tilesChanged=false;
  const update=()=>{
    if(!host.clientWidth||!host.clientHeight)return;
    cam.updateMatrixWorld();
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
    const pixels=Math.min(1600,Math.max(host.clientWidth,host.clientHeight));
    const zoom=Math.max(0,Math.min(19,Math.round(Math.log2(2*halfWorld*pixels/(256*span)))));
    const count=2**zoom,size=2*halfWorld/count;
    const index=v=>Math.max(0,Math.min(count-1,Math.floor(v/size)));
    const left=index(extent.min.x+halfWorld),right=index(extent.max.x+halfWorld);
    const top=index(halfWorld-extent.max.y),bottom=index(halfWorld-extent.min.y);
    const now=performance.now();
    let complete=true;
    for(let col=left;col<=right;col++)for(let row=top;row<=bottom;row++){
      const key=[zoom,row,col].join('/');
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
        tile.mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,depthWrite:false}));
        tile.mesh.renderOrder=-100+zoom;group.add(tile.mesh);tilesChanged=true;tile.loading=false;active--;
      },()=>{tile.loading=false;tile.retry=performance.now()+5000;active--;});
    }
    tick.ready=complete;
    if(tiles.size>96){
      for(const [key,tile] of [...tiles].sort((a,b)=>a[1].seen-b[1].seen)){
        if(tiles.size<=80||tile.seen===now)break;
        if(tile.loading)continue;
        if(tile.mesh){group.remove(tile.mesh);tilesChanged=true;tile.mesh.material.map.dispose();tile.mesh.material.dispose();tile.mesh.geometry.dispose();}
        tiles.delete(key);
      }
    }
  };
  let lastUpdate=-Infinity;
  const tick=()=>{
    const now=performance.now();
    if(now-lastUpdate>=100){lastUpdate=now;update();}
    const changed=tilesChanged;tilesChanged=false;return changed;
  };
  tick.ready=false;
  return tick;
}
