import {dollyOverhead} from './preview-schedule.mjs?v=dolly5';

// The three photographed Student Union landings, in campus Z-up coordinates.
// Each group is the lobby, threshold, and cabin scan in the lift/ramp map.
const floors = [
  {height:0.5, lobby:50, door:3, cabin:73},
  {height:7.2, lobby:0, door:86, cabin:94},
  {height:12.7, lobby:43, door:7, cabin:9}
];
const nearShaft = p => Math.hypot(p.x-176.5,p.y-22.9)<6;
const floorOf = p => floors.find(f=>Math.abs(p.z-f.height)<1.35);

export function markLiftRides(nodes,route,{preserveStops=false}={}) {
  if(!route._stepFree && route.routing_profile!=='step_free')return;
  const lift=(route.steps||[]).some(s=>s.type==='elevator' && s.point &&
    nearShaft({x:s.point.x,y:-s.point.z}));
  if(!lift)return;
  for(const node of nodes)delete node.liftRide;
  for(let i=0;i<nodes.length-1;i++){
    const entry=nodes[i],from=floorOf(entry);
    if(!from || !nearShaft(entry))continue;
    let j=i+1;
    while(j<nodes.length && nearShaft(nodes[j]) && !floorOf(nodes[j]))j++;
    let exit=nodes[j],to=exit && floorOf(exit);
    if(!to || to===from || !nearShaft(exit))continue;
    // Adjacent landing links in the same shaft can describe one continuous ride.
    // Leave same-floor approach/departure nodes outside the ride intact.
    const direction=Math.sign(to.height-from.height);
    for(let k=j+1;k<nodes.length && nearShaft(nodes[k]);k++){
      const next=floorOf(nodes[k]);
      if(!next || next===to)continue;
      if(Math.sign(next.height-to.height)!==direction)break;
      j=k;
      exit=nodes[k];
      to=next;
    }
    // Let a single lift leg own the doorway on both landings. Ordinary
    // preview stops in this zone can already be inside the cabin.
    while(!preserveStops && i>0 && nearShaft(nodes[i-1]) && floorOf(nodes[i-1])===from)i--;
    while(!preserveStops && j+1<nodes.length && nearShaft(nodes[j+1]) && floorOf(nodes[j+1])===to)j++;
    exit=nodes[j];
    nodes.splice(i+1,j-i-1);
    exit.liftRide={from:{...from,anchor:{id:nodes[i].id,x:nodes[i].x,y:nodes[i].y}},to:{...to,anchor:{id:exit.id,x:exit.x,y:exit.y}}};
  }
}

let scans, liftIds;
async function liftPath(ride,origin,destination){
  if(!liftIds){
    const response=await fetch('/triple/catalog.json');
    if(!response.ok)throw Error('Lift scans unavailable');
    const catalog=await response.json();
    scans=new Map(catalog.scans.map(s=>[String(s.id),s]));
    liftIds=new Map(catalog.scans.filter(s=>s.source==='uncc-lift-ramp').map(s=>[s.tile,s.id]));
  }
  const {from,to}=ride;
  const stops=[from.lobby,from.door];
  const cabins=floors.filter(f=>f.height>=Math.min(from.height,to.height) &&
    f.height<=Math.max(from.height,to.height));
  if(to.height<from.height)cabins.reverse();
  stops.push(...cabins.map(floor=>floor.cabin),to.door,to.lobby);
  const sequence=stops.map(tile=>liftIds.get(tile));
  if(sequence.some(id=>id==null))throw Error('Lift scans unavailable');
  // An authored endpoint can itself be the threshold or a cabin capture.
  // Compare positions too, since the overlapping maps have distinct IDs.
  function stage(id,indices,landing){
    const anchor=landing.anchor;
    const scan=scans.get(String(id)) || (anchor && String(anchor.id)===String(id) && {...anchor,floor:landing.height});
    if(!scan)return -1;
    let best=-1,nearest=.72;
    for(const i of indices){
      const ref=scans.get(String(sequence[i]));
      if(!ref)continue;
      if(String(id)===String(ref.id))return i;
      const gap=Math.hypot(scan.x-ref.x,scan.y-ref.y,scan.floor-ref.floor);
      if(gap<nearest){nearest=gap;best=i;}
    }
    return best;
  }
  const n=sequence.length;
  const start=stage(origin,[0,1,2],from),end=stage(destination,[n-3,n-2,n-1],to);
  const first=Math.max(0,start),last=end<0?n-1:end;
  const path=sequence.slice(first,last+1);
  if(start>=0)path[0]=origin;
  else path.unshift(origin);
  if(end>=0)path[path.length-1]=destination;
  else path.push(destination);
  // Keep the doorway reference even when an authored route starts inside.
  const offset=(start<0?1:0)-first;
  const cabin={board:2+offset,land:n-3+offset,door:liftIds.get(from.door),turnMs:750};
  return {path,cabin};
}

// Use the walking planner for each adjacent pair, including vertical captures.
// The entire ride is submitted to the renderer in a single fly transition.
export async function planLiftDolly(sdk,ride,origin,destination,final=false){
  const {path,cabin}=await liftPath(ride,origin,destination);
  const pairs=path.slice(1).map((id,i)=>({path:[path[i],id]}));
  const measurements=await sdk.Sweep.measureRoute(pairs);
  const scanTiming=measurements.map(({durationMs},i)=>
    durationMs+dollyOverhead(final && i===pairs.length-1));
  return {path,cabin,scanTiming,glideMs:scanTiming.reduce((sum,ms)=>sum+ms,cabin.turnMs)};
}
