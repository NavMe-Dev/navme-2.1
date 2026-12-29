// The three photographed Student Union landings, in campus Z-up coordinates.
// Each group is the lobby, threshold, and cabin scan in the lift/ramp map.
const floors = [
  {height:0.5, lobby:50, door:3, cabin:73, approachYaw:0},
  {height:7.2, lobby:0, door:86, cabin:94, approachYaw:90},
  {height:12.7, lobby:43, door:7, cabin:9, approachYaw:40}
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
async function liftStops(ride,origin,destination){
  if(!liftIds){
    const response=await fetch('/triple/catalog.json');
    if(!response.ok)throw Error('Lift scans unavailable');
    const catalog=await response.json();
    scans=new Map(catalog.scans.map(s=>[String(s.id),s]));
    liftIds=new Map(catalog.scans.filter(s=>s.source==='uncc-lift-ramp').map(s=>[s.tile,s.id]));
  }
  const {from,to}=ride;
  const stops=[[from.lobby,from.approachYaw],[from.door,0]];
  const cabins=floors.filter(f=>f.height>=Math.min(from.height,to.height) &&
    f.height<=Math.max(from.height,to.height));
  if(to.height<from.height)cabins.reverse();
  for(const floor of cabins){
    stops.push([floor.cabin,180,true]);
  }
  stops.push([to.door,180],[to.lobby,to.approachYaw+180]);
  const sequence=stops.map(([tile,yaw,cabin])=>({id:liftIds.get(tile),yaw,cabin}));
  // An authored endpoint can itself be the threshold or a cabin capture.
  // Compare positions too, since the overlapping maps have distinct IDs.
  function stage(id,indices,landing){
    const anchor=landing.anchor;
    const scan=scans.get(String(id)) || (anchor && String(anchor.id)===String(id) && {...anchor,floor:landing.height});
    if(!scan)return -1;
    let best=-1,nearest=.72;
    for(const i of indices){
      const ref=scans.get(String(sequence[i].id));
      if(!ref)continue;
      if(String(id)===String(ref.id))return i;
      const gap=Math.hypot(scan.x-ref.x,scan.y-ref.y,scan.floor-ref.floor);
      if(gap<nearest){nearest=gap;best=i;}
    }
    return best;
  }
  const n=sequence.length;
  const start=stage(origin,[0,1,2],from),end=stage(destination,[n-3,n-2,n-1],to);
  const exactStart=sequence.findIndex(stop=>stop.id!=null && String(stop.id)===String(origin));
  const first=Math.max(0,exactStart,start),last=end<0?n-1:end;
  const visits=sequence.slice(first,last+1);
  if(start>=0 && visits.length)visits[0]={...visits[0],id:origin};
  if(end>=0 && visits.length)visits[visits.length-1]={...visits.at(-1),id:destination};
  else visits.push({id:destination});
  return visits;
}

export async function measureLift(sdk,ride,origin,destination){
  const stops=await liftStops(ride,origin,destination);
  const ids=[origin,...stops.map(stop=>stop.id)];
  const legs=[];
  for(let i=1;i<ids.length;i++)if(String(ids[i-1])!==String(ids[i]))legs.push({path:[ids[i-1],ids[i]]});
  const flights=await sdk.Sweep.measureRoute(legs);
  return flights.reduce((sum,f)=>sum+f.durationMs+450,0)
    +stops.reduce((sum,stop)=>sum+(stop.yaw!=null?350:0)+(stop.cabin?500:0),0);
}
export async function flyLift(raw,ride,destination,current,rate=1,move=raw.Sweep.moveTo){
  const assertCurrent=()=>{if(!current())throw new Error("Panorama movement cancelled");};
  assertCurrent();
  const initial=await raw.Camera.getPose();
  const stops=await liftStops(ride,initial.sweep,destination);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let wasInCabin=false;
  for(const {id,yaw,cabin} of stops){
    assertCurrent();
    const pose=await raw.Camera.getPose();
    assertCurrent();
    // These headings are local to each photographed panorama. Turn during
    // the glide so the first settled cabin frame already faces the doors.
    if(String(pose.sweep)!==String(id)){
      await move(id,{transition:'fly',path:[pose.sweep,id],transitionTime:650/rate,
        previewTurnMs:450/rate,playbackRate:rate,levelLift:true,lockHeading:!!(cabin && wasInCabin),
        rotation:yaw==null ? undefined : {x:0,y:yaw}});
    }else if(yaw!=null){
      await raw.Camera.rotateTo(yaw,0,{speed:350/rate});
    }
    assertCurrent();
    wasInCabin=cabin;
    if(cabin)await wait(500/rate);
  }
  assertCurrent();
}
