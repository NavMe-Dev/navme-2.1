// Store the combined map's edits independently of the original campus project.
function storageKey(key){
  const identity=JSON.parse(key.slice('navme-route-scans:v2:'.length));
  const hasEndpoints=identity[3]!=null && identity[4]!=null;
  return 'combined-uncc:route-stops:'+JSON.stringify(hasEndpoints?identity.slice(0,5):identity);
}
export function readCombinedScans(key){
  try{return JSON.parse(localStorage.getItem(storageKey(key)));}
  catch{return null;}
}
export function saveRouteScans(slug,key,copy){
  localStorage.setItem(storageKey(key),JSON.stringify(copy));
}
