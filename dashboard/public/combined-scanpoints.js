// Shared authored scan stops for the combined UNCC map. The deployed viewer is
// static, so edits are published as small JSON objects in the legacy NavMe 2.0
// Storage project (the same project used for map assets).
function storageKey(key){
  const identity=JSON.parse(key.slice('navme-route-scans:v2:'.length));
  const hasEndpoints=identity[3]!=null && identity[4]!=null;
  return 'combined-uncc:route-stops:'+JSON.stringify(hasEndpoints?identity.slice(0,5):identity);
}
const STORAGE_BUCKET='project-media', STORAGE_PREFIX='Uncc_Navme/route-scans/';
function storageConfig(){const config=window.WF_CONFIG||{};return {url:String(config.storageUrl||'').replace(/\/$/,''),key:String(config.storageAnonKey||'')};}
function storageObjectName(key){let hash=2166136261;for(const ch of String(key)){hash^=ch.charCodeAt(0);hash=Math.imul(hash,16777619);}return STORAGE_PREFIX+(hash>>>0).toString(36)+'.json';}
function storagePublicUrl(key){const {url}=storageConfig();return url?`${url}/storage/v1/object/public/${STORAGE_BUCKET}/${storageObjectName(key)}`:'';}
async function readStorageCopy(key){const {url, key:anon}=storageConfig();if(!url)return null;try{const response=await fetch(storagePublicUrl(key),{cache:'no-store',headers:anon?{apikey:anon}:undefined});if(!response.ok)return null;const copy=await response.json();return copy?.version===2&&Array.isArray(copy.stops)&&copy.stops.length>=2?copy:null;}catch(_){return null;}}
export async function readCombinedScans(key,{publishLocal=true}={}){
  const response=await fetch('/triple/route-scans.json',{cache:'no-store'});
  const copies=response.ok?await response.json():{};
  // The editor and viewer can bake different vertices for the same two
  // POIs. Read previous geometry-specific objects as well as the pair key.
  const identity=storageKey(key);
  const [shared,legacy]=await Promise.all([readStorageCopy(identity),readStorageCopy(key)]);
  const newest=[copies[identity],shared,legacy].filter(Boolean).sort((a,b)=>Number(b.savedAt||0)-Number(a.savedAt||0))[0]||null;
  if(['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
    let local;try{local=JSON.parse(localStorage.getItem(storageKey(key)));}catch{}
    if(local?.version===2&&local.stops?.length>=2&&(!newest||Number(local.savedAt)>Number(newest.savedAt||0))){if(publishLocal)try{await saveRouteScans(null,key,local);}catch(_){}return local;}
  }
  return newest;
}
export async function saveRouteScans(slug,key,copy){
  const identity=storageKey(key), payload=JSON.stringify({...copy,version:2,savedAt:Number(copy.savedAt)||Date.now()});
  const {url:storageUrl,key:anon}=storageConfig();let storageError=null;
  if(storageUrl){try{const response=await fetch(`${storageUrl}/storage/v1/object/${STORAGE_BUCKET}/${storageObjectName(identity)}`,{method:'POST',headers:{apikey:anon,Authorization:`Bearer ${anon}`,'Content-Type':'application/json','x-upsert':'true'},body:payload});if(response.ok){localStorage.setItem(identity,payload);return JSON.parse(payload);}storageError=await response.text();}catch(error){storageError=error?.message||String(error);}}
  if(['localhost','127.0.0.1','[::1]'].includes(location.hostname)){try{const response=await fetch('/editor/save-route-scans',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:identity,copy:JSON.parse(payload)})});if(response.ok){localStorage.setItem(identity,payload);return JSON.parse(payload);}}catch(_){} }
  localStorage.setItem(identity,payload);
  throw Error(storageError?`Scanpoint publication failed: ${storageError}`:'Scanpoint publication is unavailable.');
}
