// Scan IDs and poses match the panorama player's two campus catalogs.
// Recast and the editor use Y-up, while the player stores Z-up coordinates.
export function campusScans(registry,overview,extra,excluded){
  const scans=[];
  function add(scan,x,y,z,floor){
    if(excluded.has(scan.matterport_id) || ![x,y,z].every(Number.isFinite))return;
    scans.push({sid:String(scan.id),matterport_id:scan.matterport_id,
      position:{x,y:z,z:-y},landing:Number.isFinite(floor)?{x,y:floor,z:-y}:null});
  }
  for(const scan of registry.scans){
    const pose=overview.capturePoses[scan.id];
    if(pose)add(scan,pose[0],pose[1],scan.z);
  }
  for(const scan of extra.scans)add(scan,scan.x,scan.y,scan.z,scan.floor);
  return scans;
}

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const toPlayer=p=>({x:p.x,y:-p.z,z:p.y});

function scanRouter(query,links,mesh){
  return {
    getElevatorLinks:()=>links,
    canWalkDirect:(a,b)=>globalThis.NavmeScanPlanner.clearSegment(query,a,b,mesh),
    route(from,to,{shape}={}){
      const a=query.findClosestPoint(from),b=query.findClosestPoint(to);
      if(!a.polyRef || !b.polyRef)return {ok:false};
      const result=query.computePath(a.point,b.point,{maxPathPolys:4096});
      if(!result.success || !result.path?.length)return {ok:false};
      const path=shape?globalThis.WFNavmeshRoute.centerPath(query,result.path):result.path;
      const start_gap_m=distance(from,path[0]),end_gap_m=distance(to,path.at(-1));
      return {ok:true,path,start_gap_m,end_gap_m,partial:start_gap_m>2 || end_gap_m>2,
        length_m:path.slice(1).reduce((sum,p,i)=>sum+distance(path[i],p),0)};
    }
  };
}

export function nearbyScans(query,origin,candidates,{previous,next}={}){
  const a=query.findClosestPoint(origin);
  if(!a.polyRef || distance(a.point,origin)>1.2)return [];
  const result=[];
  for(const {id,point} of candidates){
    if(result.length===8)break;
    const b=query.findClosestPoint(point);
    if(!b.polyRef || distance(b.point,point)>1 || Math.abs(a.point.y-b.point.y)>.75)continue;
    // A Euclidean neighbor may be in the room behind a wall.
    const hit=query.raycast(a.polyRef,a.point,b.point);
    if(!hit.success || hit.t<.99999)continue;
    const path=query.computePath(a.point,b.point,{maxPathPolys:128}).path;
    if(!path?.length || distance(path.at(-1),b.point)>.15 ||
      path.slice(1).reduce((m,p,i)=>m+distance(path[i],p),0)>distance(a.point,b.point)+.8)continue;
    const planner=globalThis.NavmeScanPlanner;
    result.push({id,distance:distance(origin,point),
      gapBefore:!!previous && !planner.clearSegment(query,previous,point),
      gapAfter:!!next && !planner.clearSegment(query,point,next)});
  }
  return result;
}

export function scanChoices(scans,stops,index,positions){
  const used=new Set(stops.map(s=>s.id));
  const center=scans.find(s=>s.sid===stops[index].id);
  const origin=center.landing||center.position;
  const before=positions?.get(stops[index-1]?.id)??0;
  const after=positions?.get(stops[index+1]?.id)??Infinity;
  const candidates=scans.filter(s=>{
    const at=positions?.get(s.sid);
    return !used.has(s.sid) && (!positions || (at>=before && at<=after));
  }).map(s=>({id:s.sid,point:s.landing||s.position}))
    .filter(c=>Math.abs(c.point.y-origin.y)<=.85 && distance(c.point,origin)<=9)
    .sort((a,b)=>distance(origin,a.point)-distance(origin,b.point)).slice(0,40);
  const position=i=>{
    const sw=scans.find(s=>s.sid===stops[i]?.id);
    return sw?.landing||sw?.position;
  };
  return {origin,candidates,
    previous:stops[index].liftRide?undefined:position(index-1),
    next:stops[index+1]?.liftRide?undefined:position(index+1)};
}

export function editorStops(query,path,data,planner,markLiftRides,mesh){
  const {fromPoi,toPoi,scans}=data.scanInput;
  const stepFree=data.profile==='step_free';
  const liftLinks=data.links.filter(l=>l.area===63 || data.elevatorIds.includes(l.userId) ||
    (Math.abs(l.startPosition.y-l.endPosition.y)>=2 &&
     Math.hypot(l.startPosition.x-l.endPosition.x,l.startPosition.z-l.endPosition.z)<=1.2))
    .map(l=>({from:l.startPosition,to:l.endPosition}));
  const router=scanRouter(query,liftLinks,mesh);
  const steps=globalThis.WFNavmeshRoute.guidance(path,{elevatorLinks:liftLinks,explicitElevatorsOnly:true});
  const route={_fromPoi:fromPoi,_toPoi:toPoi,routing_profile:data.profile,navPath:path.map(toPlayer),steps};
  const sweeps=planner.routeSweeps(scans,route);
  const plan=planner.planScanRoute(route.navPath,sweeps,router,stepFree,null,steps);
  const {ground}=plan;
  let {nodes}=plan;
  if(nodes.length<2)throw Error('Choose a longer route with at least two available scans.');
  const used=new Set([nodes[0].id,nodes.at(-1).id]);
  nodes=nodes.filter((n,i)=>{
    if(!i || i===nodes.length-1)return true;
    if(used.has(n.id))return false;
    used.add(n.id);return true;
  });
  planner.addDistanceStops(nodes,ground,sweeps,null,stepFree,router);
  planner.removeOpeningBacktrack(nodes,ground,router);
  if(stepFree)markLiftRides(nodes,route);
  planner.checkScanGaps(nodes,sweeps,router);
  const stops=nodes.map((n,source)=>{
    const {x,y,z}=ground[n.routeIndex];
    return {source,id:String(n.id),sourceId:String(n.id),anchor:{x,y,z},
      liftRide:!!n.liftRide,gapFrom:n.gap?String(nodes[source-1].id):undefined};
  });
  const key=planner.savedScanRouteKey('uncc-main-campus','kQBN52JqFE9',route);
  return {key,stops,walkingLine:ground.map(({x,y,z})=>({x,y,z}))};
}

export function scanDraft(stops,saved,byId){
  const authored=saved?.version===2 && Array.isArray(saved.stops) &&
    saved.stops.length>=2 && saved.stops.every(s=>byId.has(String(s.id)));
  return (authored?saved.stops:stops).map(s=>({...s,id:String(s.id)}));
}

export function replaceScan(stops,index,id,choices){
  const choice=choices.find(c=>c.id===id);
  if(!stops[index] || !choice || stops.some(s=>s.id===id))return stops;
  return stops.map((s,i)=>{
    if(i===index)return {...s,id,gapFrom:choice.gapBefore?stops[i-1]?.id:undefined};
    if(i===index+1 && (s.gapFrom || choice.gapAfter))return {...s,gapFrom:choice.gapAfter?id:undefined};
    return s;
  });
}

export function serializeScans(stops,previous){
  const ids=new Set((previous?.replacedIds||[]).map(String));
  for(const s of [...(previous?.stops||[]),...stops]){
    if(s.sourceId!=null)ids.add(String(s.sourceId));
    ids.add(String(s.id));
  }
  for(const s of stops)ids.delete(s.id);
  return {version:2,savedAt:Date.now(),stops,replacedIds:[...ids]};
}
