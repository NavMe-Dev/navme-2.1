// Both the panorama viewer and Studio use the same scan ordering. Walking
// paths are Z-up here. Recast and sweep positions are Y-up.
(function(){
  'use strict';
  function rtToMp(p) { return { x: +p.x, y: +(p.z || 0), z: -(+p.y) }; }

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

  const spacing=60*.3048, corridorWidth=2;
  function projectScans(path,distances,sweeps){
    const closest=new Map();
    const cells=new Map(), size=8;
    for(const sw of sweeps){
      const key=Math.floor(sw.position.x/size)+','+Math.floor(-sw.position.z/size);
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push(sw);
    }
    function nearby(a,b){
      const loX=Math.floor((Math.min(a.x,b.x)-corridorWidth)/size), hiX=Math.floor((Math.max(a.x,b.x)+corridorWidth)/size);
      const loY=Math.floor((Math.min(a.y,b.y)-corridorWidth)/size), hiY=Math.floor((Math.max(a.y,b.y)+corridorWidth)/size);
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
      const stair=horizontal>=1e-8 && Math.abs(dz)>.22*Math.sqrt(horizontal);
      if(horizontal<1e-8 && Math.abs(dz)<.01)continue;
      for (const sw of nearby(a,b)) {
        const {x,y:floor,z}=sw.landing||sw.position;
        // On a vertical elevator link only the two landings are walkable.
        const t=horizontal<1e-8 ? Number(Math.abs(floor-b.z)<Math.abs(floor-a.z))
          : Math.max(0,Math.min(1,((x-a.x)*dx+(-z-a.y)*dy)/horizontal));
        const foot={x:a.x+t*dx,y:a.y+t*dy,z:a.z+t*dz};
        const offset=Math.hypot(x-foot.x,-z-foot.y);
        if(offset>corridorWidth || (stair ? floor-foot.z>1 || foot.z-floor>1.55 : Math.abs(floor-foot.z)>1))continue;
        // A scan on the return side of a hairpin can also project onto
        // the approach. Give it one location, on the closest leg in 3D.
        const error=Math.hypot(offset,(floor-foot.z)*(stair ? .35 : 1));
        if(!closest.has(sw.sid) || closest.get(sw.sid).error>error){
          closest.set(sw.sid,{sw,foot,offset,error,stair,index:i,at:distances[i-1]+t*(distances[i]-distances[i-1])});
        }
      }
    }
    return [...closest.values()].sort((a,b)=>a.at-b.at);
  }

  // A saved POI pair can outlive its mesh. Check the actual captures against
  // the current walking line, never the anchors stored with the old route.
  function routeScanPositions(path,sweeps){
    return new Map(projectScans(path,pathDistances(path),sweeps).map(c=>[String(c.sw.sid),c.at]));
  }

  function matchesScanRoute(stops,positions){
    if(!Array.isArray(stops) || stops.length<2)return false;
    let furthest=0;
    for(const stop of stops){
      const at=positions.get(String(stop?.id));
      // Allow small projection differences at corners on differently sampled meshes.
      if(at==null || at<furthest-.5)return false;
      furthest=Math.max(furthest,at);
    }
    return true;
  }

  function reachable(c,router,stepFree){
    if(c.reachable!=null)return c.reachable;
    const foot=rtToMp(c.foot),scan=c.sw.landing||c.sw.position;
    // The mesh can sit above the catalog floor, especially on ramps.
    // Require a vertical snap to the connected surface at route height.
    // Stair captures can be recorded below the reconstructed tread.
    // Only the rising normal-route segment can accept this correction.
    const stair=c.stair && !stepFree && !c.sw.landing && c.offset<=1.5;
    const tolerance=stair ? 1.45 : c.sw.landing ? .95 : .8;
    if(scan.y-foot.y>(stepFree ? .65 : 1) || foot.y-scan.y>(stair?1.55:tolerance))return c.reachable=false;
    const link=router.route(foot,scan,{shape:false});
    if(!link.ok || link.partial || link.start_gap_m>.5 || link.length_m>c.offset+.75)return c.reachable=false;
    const snapped=link.path?.at(-1);
    c.reachable=link.end_gap_m<=.5 || !!(snapped &&
      Math.hypot(snapped.x-scan.x,snapped.z-scan.z)<=.35 &&
      snapped.y>scan.y && snapped.y-scan.y<=tolerance &&
      (!c.sw.landing || snapped.y<c.sw.position.y) &&
      Math.abs(snapped.y-foot.y)<=(stair ? .2+c.offset*.7 : .35));
    if(stair && c.reachable && snapped && snapped.y-scan.y>.8){
      c.support={x:scan.x,y:snapped.y,z:scan.z,sid:c.sw.sid};
    }
    return c.reachable;
  }

  const minSpacing=6*.3048, maxDeviation=2*.3048;

  // Group nearby, same-direction changes into one maneuver. A rounded
  // hairpin shouldn't schedule a pause at every tessellated vertex.
  function turns(path,distances){
    const groups=[];
    let group;
    for(let i=1;i<path.length-1;i++){
      const a=path[i-1],b=path[i],c=path[i+1];
      const x=b.x-a.x,y=b.y-a.y,u=c.x-b.x,w=c.y-b.y;
      if(Math.hypot(x,y)<.01 || Math.hypot(u,w)<.01){group=null;continue;}
      const angle=Math.atan2(x*w-y*u,x*u+y*w)*180/Math.PI;
      if(Math.abs(angle)<1e-6)continue;
      if(!group || angle*group.angle<0 || distances[i]-distances[group.last]>3){
        group={first:i,last:i,angle:0};
        groups.push(group);
      }
      group.angle+=angle;
      group.last=i;
    }
    return groups.filter(g=>Math.abs(g.angle)>=25-1e-6);
  }

  function pathDistances(path){
    const distances=[0];
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i];
      distances.push(distances[i-1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));
    }
    return distances;
  }

  function turnTargets(path,distances){
    const targets=[];
    for(const {first,last,angle} of turns(path,distances)){
      const start=distances[first],end=distances[last],mid=(start+end)/2;
      const size=Math.abs(angle);
      if(size<=90)targets.push(mid);
      else{
        // Spread the approach and exit even for a sharp single-vertex turn.
        const span=Math.max((end-start)/2,size>=135?minSpacing:minSpacing/2);
        targets.push(Math.max(0,mid-span),Math.min(distances.at(-1),mid+span));
        if(size>=135)targets.push(mid);
      }
    }
    return targets;
  }

  // Build stops in distance order along the actual walking path. A nearby scan
  // in another corridor is ineligible when reaching it would require a detour.
  function navmeRouteStops(points, sweeps, canReach, instructions=[], strictStepFree=false, elevatorLinks=[]) {
    const path = [points[0]], distances = [0];
    for (const p of points.slice(1)) {
      const a = path.at(-1), length = Math.hypot(p.x-a.x,p.y-a.y,p.z-a.z);
      if (length < .01) continue;
      path.push(p); distances.push(distances.at(-1)+length);
    }
    if (path.length < 2) return {nodes:[], ground:path};
    const bends=turnTargets(path,distances);
    const candidates=projectScans(path,distances,sweeps);
    function pick(target,min,max,endpoint,preferred) {
      const score=c=>Math.hypot(c.at-target,c.offset*1.5);
      // When an endpoint has no coverage, move along this path to the
      // first available capture instead of looking in a neighboring room.
      const eligible=candidates.filter(c=>c.at>=min && c.at<=max);
      const matches=c=>preferred!=null && [c.sw.sid,c.sw.matterport_id,...(c.sw.aliases||[])].some(id=>id!=null && String(id)===String(preferred));
      eligible.sort((a,b)=>score(a)-score(b) || Number(matches(b))-Number(matches(a)));
      for(const c of eligible) {
        if(canReach(c))return c;
      }
      if(endpoint)return (target===0?candidates:[...candidates].reverse()).find(canReach);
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
      if(!step || step.type==="walk" || step.type==="turn")continue;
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
        .filter(c=>c.offset<=corridorWidth && Math.abs((c.sw.landing||c.sw.position).y-foot.z)<=.65)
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
    const targets=[...new Set([0,...approachStops,...bends,...guided,...elevatorLandings.keys(),length])].sort((a,b)=>a-b);
    for(let i=0;i<targets.length;i++) {
      const t=targets[i], endpoint=i===0 || i===targets.length-1;
      const lo=i?Math.max((targets[i-1]+t)/2,t-4):0;
      const hi=i+1<targets.length?Math.min((targets[i+1]+t)/2,t+4):length;
      const landing=elevatorLandings.get(t);
      const step=instructionAt.get(t)||(landing?{type:'elevator'}:null);
      const pauseAtBend=bends.some(at=>Math.abs(at-t)<.001);
      const c=landing?landingScan(t,landing):pick(t,lo,hi,endpoint,step?.sweep ?? step?.image_context?.sweep_candidate);
      if(c && c.at<stops.at(-1)?.at)continue;
      if((step || pauseAtBend) && c && c.sw.sid===stops.at(-1)?.sw?.sid){stops.at(-1).instruction=true;continue;}
      if(c && c.sw.sid!==stops.at(-1)?.sw?.sid)stops.push({...c,instruction:!!step || pauseAtBend,landing:!!landing,turn:pauseAtBend && !step && !endpoint});
      else if(!c && endpoint)stops.push({...onPath(t),instruction:!!step});
    }
    const ground=[], nodes=[];
    let vertex=0;
    for(const c of stops){
      while(vertex<path.length && distances[vertex]<c.at-.001)ground.push(path[vertex++]);
      if(vertex<path.length && Math.abs(distances[vertex]-c.at)<=.001)vertex++;
      if(c.sw){
        const {x,y,z}=c.sw.position;
        nodes.push({id:c.sw.sid,x,y:-z,z:y,routeIndex:ground.length,instruction:!!c.instruction,
          turn:!!c.turn,landing:!!c.landing,support:c.support});
      }
      ground.push({...c.foot,scanId:c.sw?.sid,pause:false,holdMs:c.instruction?1400:300});
    }
    ground.push(...path.slice(vertex));
    return {nodes,ground};
  }

  // The ray must remain on the connected surface. An XZ hit alone can
  // silently accept a different level directly above the destination.
  function clearSegment(query,a,b,mesh){
    const snap=p=>{
      const hit=query.findClosestPoint(p);
      return hit.polyRef && Math.hypot(hit.point.x-p.x,hit.point.z-p.z)<=.5 &&
        Math.abs(hit.point.y-p.y)<=1 ? hit : null;
    };
    const from=snap(a),to=snap(b);
    if(!from || !to)return false;
    if(from.polyRef===to.polyRef)return true;
    const ray=query.raycast(from.polyRef,from.point,to.point);
    if(!ray.success || ray.t<.99999)return !!mesh && clearBridgeSegment(query,mesh,from,to);
    const ref=ray.path?.at(-1);
    if(ref===to.polyRef)return true;
    const height=ref && query.getPolyHeight(ref,to.point);
    if(height?.success)return Math.abs(height.height-to.point.y)<.15;
    // Some Recast builds return no polygon list from raycast.
    const move=query.moveAlongSurface(from.polyRef,from.point,to.point);
    const last=move.visited?.at(-1);
    if(!move.success || !last)return false;
    if(last===to.polyRef)return true;
    const h=query.getPolyHeight(last,to.point);
    return h.success && Math.abs(h.height-to.point.y)<.15;
  }

  // Detour rays stop at layer seams. Accept a bridge only if every
  // surface portion is clear, and both ends of each zero-span seam are
  // on the camera chord. Elevators and other off-mesh links never qualify.
  function clearBridgeSegment(query,mesh,from,to){
    const result=query.findPath(from.polyRef,to.polyRef,from.point,to.point,{maxPathPolys:128});
    try{
      const refs=result.polys.toTypedArray();
      if(!result.success || refs.at(-1)!==to.polyRef)return false;
      const start=from.point,dx=to.point.x-start.x,dz=to.point.z-start.z;
      const len2=dx*dx+dz*dz;
      if(len2<1e-6)return false;
      let previous=from,used=false;
      for(let i=1;i<refs.length-1;i++){
        const {tile,poly}=mesh.getTileAndPolyByRef(refs[i]);
        if(poly.getType()!==1)continue;
        if((poly.areaAndType()&63)!==62)return false;
        const points=[0,1].map(k=>{
          const v=poly.verts(k)*3;
          return {x:tile.verts(v),y:tile.verts(v+1),z:tile.verts(v+2)};
        });
        for(const p of points){
          const x=p.x-start.x,z=p.z-start.z,t=Math.max(0,Math.min(1,(x*dx+z*dz)/len2));
          if(Math.hypot(x-t*dx,z-t*dz)>.15)return false;
        }
        const a=query.closestPointOnPoly(refs[i-1],points[0]);
        const b=query.closestPointOnPoly(refs[i+1],points[0]);
        if(!a.success || !b.success)return false;
        const hit=query.raycast(previous.polyRef,previous.point,a.closestPoint);
        if(!hit.success || hit.t<.99999)return false;
        previous={polyRef:refs[i+1],point:b.closestPoint};
        used=true;
      }
      if(!used)return false;
      const last=query.raycast(previous.polyRef,previous.point,to.point);
      return last.success && last.t>=.99999;
    }finally{result.polys.destroy();}
  }

  function lineError(a,b,path){
    const dx=b.p.x-a.p.x,dz=b.p.z-a.p.z;
    const length2=dx*dx+dz*dz;
    let error=0;
    for(let i=a.index;i<b.index;i++){
      const x=path[i].x-a.p.x,z=-path[i].y-a.p.z;
      const t=length2?Math.min(1,Math.max(0,(x*dx+z*dz)/length2)):0;
      error=Math.max(error,Math.hypot(x-t*dx,z-t*dz));
    }
    return error;
  }

  // Find a chain of real photos in walking order between consecutive
  // mandatory visits. Only consider nearby predecessors on dense routes.
  function chooseLeg(start,end,choices,ground,router){
    const visits=[start,...choices,end];
    start.cost=0;

    for(let i=1;i<visits.length;i++){
      const b=visits[i];
      b.cost=Infinity;

      for(let j=i-1;j>=0;j--){
        const a=visits[j],walk=b.at-a.at;
        if(walk>spacing+1e-6 && j<i-1)break;
        if(walk<.01 && j!==i-1)continue;
        const span=Math.hypot(b.p.x-a.p.x,b.p.z-a.p.z);
        const error=lineError(a,b,ground);
        const excess=Math.max(0,error-maxDeviation);
        // Prefer the centerline. Extra stops have to improve the curve,
        // protect a turning point or make an otherwise blocked leg possible.
        const short=b===end?0:Math.max(0,minSpacing-Math.min(span,walk));
        const cost=a.cost+1+b.offset*b.offset+4*short*short+
          (span>spacing+1e-6?20:0)+
          (excess>1e-6?3+6*excess*excess:0)+
          (b===end?0:.01*(spacing-walk)) - (b.turn?1.6:0);
        if(cost>=b.cost)continue;
        const gap=!!router.canWalkDirect && !router.canWalkDirect(a.p,b.p);
        // Prefer connected visits and keep unavoidable gaps local.
        const total=cost+(gap?120+4*walk*walk:0);
        if(total>=b.cost)continue;
        b.gap=gap;
        b.cost=total;
        b.prev=a;
      }
    }

    const chain=[];
    for(let v=end;v!==start;v=v.prev)chain.push(v);
    return chain.reverse();
  }

  // Run after choosing the actual POI photographs so the first and last
  // camera segments get the same visibility checks as interior segments.
  function addDistanceStops(nodes,ground,sweeps,excluded,stepFree,router){
    if(nodes.length<2)return;
    const distances=pathDistances(ground);
    const byId=new Map(sweeps.map(s=>[String(s.sid),s]));
    const turnIds=new Set(nodes.filter(n=>n.turn).map(n=>String(n.id)));
    const fixed=nodes.filter((n,i)=>!i || i===nodes.length-1 || !n.turn || excluded?.size);
    const reserved=new Set(fixed.map(n=>String(n.id)));
    const projected=projectScans(ground,distances,sweeps).filter(c=>
      !reserved.has(String(c.sw.sid)) && !excluded?.has(String(c.sw.sid)));
    function anchor(node){
      const sw=byId.get(String(node.id));
      return {node,at:distances[node.routeIndex],index:node.routeIndex,offset:0,
        p:node.support?.sid===node.id?node.support:sw?.landing||sw?.position||rtToMp(node)};
    }
    const result=[anchor(fixed[0])];
    for(const node of fixed.slice(1)){
      const start=result.at(-1),end=anchor(node);
      if(start.node.landing && node.landing && Math.abs(start.p.y-end.p.y)>1){
        result.push(end);continue;
      }
      const nearby=projected.filter(c=>c.at>start.at+.01 && c.at<end.at-.01 &&
        reachable(c,router,stepFree)).map(c=>({...c,p:c.support||c.sw.landing||c.sw.position,turn:turnIds.has(String(c.sw.sid))}));
      result.push(...chooseLeg(start,end,nearby,ground,router));
    }
    const rebuilt=[],selected=[];
    let cursor=0;
    for(const visit of result){
      const {index,sw,foot,turn}=visit;
      while(cursor<index){
        const p=ground[cursor++];
        if(p.scanId!=null){
          delete p.scanId;delete p.photoId;p.pause=false;
        }
        rebuilt.push(p);
      }
      if(visit.node){
        visit.node.routeIndex=rebuilt.length;
        visit.node.gap=!!visit.gap;
        selected.push(visit.node);
        rebuilt.push(ground[cursor++]);
      }else{
        const {x,y,z}=sw.position;
        selected.push({id:sw.sid,x,y:-z,z:y,routeIndex:rebuilt.length,instruction:turn,turn,support:visit.support,gap:visit.gap});
        rebuilt.push({...foot,scanId:sw.sid,photoId:sw.sid,pause:true,holdMs:turn?1400:350});
        if(cursor===index && Math.abs(visit.at-distances[index])<1e-6)cursor++;
      }
    }
    ground.splice(0,ground.length,...rebuilt,...ground.slice(cursor));
    nodes.splice(0,nodes.length,...selected);
  }

  function checkScanGaps(nodes,sweeps,router){
    if(!router.canWalkDirect)return;
    const byId=new Map(sweeps.map(s=>[String(s.sid),s]));
    const pose=n=>{
      const sw=byId.get(String(n.id));
      return n.support?.sid===n.id?n.support:sw?.landing||sw?.position||rtToMp(n);
    };
    for(let i=1;i<nodes.length;i++){
      const a=nodes[i-1],b=nodes[i];
      b.gap=!b.liftRide && !(a.landing && b.landing && Math.abs(a.z-b.z)>1)
        && !router.canWalkDirect(pose(a),pose(b));
    }
  }

  function removeOpeningBacktrack(nodes,ground,router){
    while(nodes.length>2){
      const [start,near,next]=nodes;
      const ax=near.x-start.x,ay=near.y-start.y;
      const bx=next.x-near.x,by=next.y-near.y;
      const first=Math.hypot(ax,ay),second=Math.hypot(bx,by);
      if(near.gap || next.gap || near.landing || first>8 || second<.1 || Math.abs(near.z-start.z)>.75 ||
         Math.abs(next.z-start.z)>Math.max(.75,second*.12) ||
         (first>.05 && (ax*bx+ay*by)/(first*second)>-.7))break;
      const direct=Math.hypot(next.x-start.x,next.y-start.y,next.z-start.z);
      const walk=pathDistances(ground.slice(start.routeIndex,next.routeIndex+1)).at(-1);
      if(walk>spacing || direct>spacing || (router.canWalkDirect && !router.canWalkDirect(rtToMp(start),rtToMp(next))))break;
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

  function routeSweeps(allSweeps,route){
    // These captures are on the library entrance spur. Their distance from
    // the through sidewalk is within the normal intermediate-scan radius.
    const library='triple-atkins-library-entrance';
    const visitsLibrary=[route._fromPoi,route._toPoi].some(p=>String(p?.id)===library);
    const entranceIds=new Set(['83','111','333','345','804','883','1011','1036','1474','1624','1655','1859','1976','2389','2636','3251','3277','3339','3410']);
    return visitsLibrary?allSweeps:allSweeps.filter(s=>!entranceIds.has(String(s.sid)));
  }
  function planScanRoute(pts,rtSweeps,router,stepFree,_origin,instructions){
    // POI framing photos are for viewing a place. They must never reroute
    // the opening leg or replace an on-route endpoint during navigation.
    return navmeRouteStops(pts,rtSweeps,c=>reachable(c,router,stepFree),instructions,stepFree,
      stepFree?(router?.getElevatorLinks?.()||[]):[]);
  }
  globalThis.NavmeScanPlanner={routeScanPositions,matchesScanRoute,clearSegment,checkScanGaps,rtToMp,rtNearestSweep,rtFramedSweep,routeSweeps,planScanRoute,addDistanceStops,removeOpeningBacktrack,savedScanRouteKey};
})();
