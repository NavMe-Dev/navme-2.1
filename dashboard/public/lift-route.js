// The three photographed Student Union landings, in campus Z-up coordinates.
// Each group is the lobby, threshold, and cabin scan in the lift/ramp map.
const floors = [
  {height:0.5, lobby:50, door:3, cabin:73, approachYaw:0},
  {height:7.2, lobby:0, door:86, cabin:94, approachYaw:90},
  {height:12.7, lobby:43, door:7, cabin:9, approachYaw:40}
];
const nearShaft = p => Math.hypot(p.x-176.5,p.y-22.9)<6;
const floorOf = p => floors.find(f=>Math.abs(p.z-f.height)<1.35);

export function markLiftRides(nodes,route) {
  if(!route._stepFree && route.routing_profile!=='step_free')return;
  const lift=(route.steps||[]).some(s=>s.type==='elevator' && s.point &&
    nearShaft({x:s.point.x,y:-s.point.z}));
  if(!lift)return;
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
    nodes.splice(i+1,j-i-1);
    exit.liftRide={from,to};
  }
}

let liftIds;
export async function flyLift(raw,ride,destination,current,paused){
  if(!liftIds){
    const response=await fetch('/triple/catalog.json');
    if(!response.ok)throw Error('Lift scans unavailable');
    const catalog=await response.json();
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
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function ready(){while(paused()&&current())await wait(50);return current();}
  let wasInCabin=false;
  for(const [tile,yaw,cabin] of stops){
    if(!await ready())return;
    const id=liftIds.get(tile);
    const pose=await raw.Camera.getPose();
    await raw.Sweep.moveTo(id,{transition:'fly',path:[pose.sweep,id],transitionTime:650,levelLift:true,lockHeading:!!(cabin && wasInCabin)});
    if(!await ready())return;
    await raw.Camera.rotateTo(yaw,0,{speed:350});
    wasInCabin=cabin;
    if(cabin)await wait(500);
  }
  if(await ready())return raw.Sweep.moveTo(destination,{transition:'fly',path:[liftIds.get(to.lobby),destination],levelLift:true});
}
