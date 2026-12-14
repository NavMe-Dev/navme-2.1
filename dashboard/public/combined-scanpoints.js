// Store the combined map's edits independently of the original campus project.
function storageKey(key){
  const identity=JSON.parse(key.slice('navme-route-scans:v2:'.length));
  const hasEndpoints=identity[3]!=null && identity[4]!=null;
  return 'combined-uncc:route-stops:'+JSON.stringify(hasEndpoints?identity.slice(0,5):identity);
}
export async function readCombinedScans(key){
  const response=await fetch('/triple/route-scans.json',{cache:'no-store'});
  const copies=response.ok?await response.json():{};
  const published=copies[storageKey(key)];
  if(['localhost','127.0.0.1'].includes(location.hostname)){
    let local;
    try{local=JSON.parse(localStorage.getItem(storageKey(key)));}catch{}
    if(local?.version===2 && local.stops?.length>=2 && (!published || Number(local.savedAt)>Number(published.savedAt||0))){
      await saveRouteScans(null,key,local);
      return local;
    }
  }
  return published || null;
}
export async function saveRouteScans(slug,key,copy){
  const response=await fetch('/editor/save-route-scans',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:storageKey(key),copy})});
  if(!response.ok)throw Error('Scanpoint publication failed: '+await response.text());
  localStorage.setItem(storageKey(key),JSON.stringify(copy));
}
