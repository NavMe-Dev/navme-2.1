// One physical acceleration profile for all preview legs (model units are metres).
export const ACCELERATION = 2.6; // metres / second squared
export const CRUISE_SPEED = 2.5; // brisk walking pace in metres / second

// One continuous world-space gaze from the visible pose, through the
// direction of travel, to the following path or the authored destination.
export function panoramaGaze({yaw,pitch,routeHeading,arrival},duration){
  const wrap=d=>d-360*Math.round(d/360);
  const smooth=t=>t*t*(3-2*t);
  const approach=routeHeading||{yaw,pitch};
  const align=wrap(approach.yaw-yaw);
  const turn=wrap(arrival.yaw-yaw-align);
  const slope=approach.pitch-pitch;
  const stairs=routeHeading && (approach.pitch>6 || approach.pitch< -12);
  const angle=Math.abs(turn);
  // Let the eyes lead a change of direction. On steps, keep the flight in
  // view until the new landing dominates the panorama blend.
  const begin=!routeHeading ? 0 : stairs ? .28 : .08+.26*Math.min(1,angle/90);
  const ms=routeHeading
    ? Math.max(duration,stairs?1350:850,650+angle*9,500+Math.abs(align)*10,
        (Math.abs(align)+angle)*9)
    : Math.max(750,duration,angle*10);
  function sample(t,pathYaw,metres=Infinity){
    const enter=smooth(Math.min(1,t/.46));
    const exit=smooth(Math.max(0,(t-begin)/(1-begin)));
    // Look into the bend before leveling out. The feet are still on steps
    // as the landing becomes visible, especially on the way down.
    const level=stairs ? smooth(Math.max(0,(t-.48)/.52)) : exit;
    // Keep both handoffs exact. Between them follow the local tangent
    // instead of staring along the chord between distant photographs.
    const bend=routeHeading && Number.isFinite(pathYaw) ? wrap(pathYaw-approach.yaw) : 0;
    // A short landing already looks into the exit. Do not swing back
    // towards the incoming foot line or chase small capture offsets.
    const away=bend*turn<0 && angle>=20;
    const strength=smooth(Math.max(0,Math.min(1,(metres-(away?7:3))/4)));
    const follow=strength*smooth(Math.min(1,t/.28))*(1-exit);
    return {
      yaw:yaw+align*enter+turn*exit+Math.max(-35,Math.min(35,bend))*follow,
      pitch:pitch+slope*enter+(arrival.pitch-approach.pitch)*level
    };
  }
  return {ms,sample};
}

// Ground vertices describe the walkable line. Each panorama can be offset
// from it, so interpolate the corrections between successive camera centres.
export function walkingTrack(ground,photos){
  if(!ground || ground.length<2)return null;
  const distances=[0];
  for(let i=1;i<ground.length;i++){
    const a=ground[i-1],b=ground[i];
    distances.push(distances[i-1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));
  }
  const total=distances.at(-1);
  if(!Number.isFinite(total)||total<.25)return null;
  function position(points,index,t){
    const a=points[index],b=points[index+1];
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};
  }
  function foot(u){
    const d=u*total;
    let i=0;
    while(i<ground.length-2 && distances[i+1]<=d)i++;
    return position(ground,i,(d-distances[i])/(distances[i+1]-distances[i]||1));
  }
  const offsets=photos.map(p=>{
    const q=foot(p.at);
    return {x:p.x-q.x,y:p.y-q.y,z:p.z-q.z};
  });
  function at(u){
    let pair=0;
    while(pair<photos.length-2 && u>=photos[pair+1].at)pair++;
    const blend=(u-photos[pair].at)/(photos[pair+1].at-photos[pair].at);
    const p=foot(u),o=position(offsets,pair,blend);
    return {x:p.x+o.x,y:p.y+o.y,z:p.z+o.z,pair,blend};
  }
  return u=>{
    const p=at(u);
    // A moving sight line softens corners and ignores tiny mesh triangles.
    p.metres=total;
    const a=foot(Math.max(0,u-2/total)),b=foot(Math.min(1,u+2/total));
    const dx=b.x-a.x,dy=b.y-a.y;
    p.yaw=Math.hypot(dx,dy)>.15 ? Math.atan2(-dy,dx)*180/Math.PI || 0 : null;
    return p;
  };
}

export function motionProfile(distance) {
  distance = Math.max(0, Number(distance) || 0);
  const peakSpeed = Math.min(CRUISE_SPEED, Math.sqrt(distance * ACCELERATION));
  const rampSeconds = peakSpeed / ACCELERATION;
  const rampDistance = .5 * ACCELERATION * rampSeconds ** 2;
  const cruiseSeconds = peakSpeed ? Math.max(0, distance - 2 * rampDistance) / peakSpeed : 0;
  return {distance, peakSpeed, rampSeconds, rampDistance, cruiseSeconds,
    durationMs: (2 * rampSeconds + cruiseSeconds) * 1000};
}

export function distanceAt(profile, milliseconds) {
  const t = Math.max(0, Math.min(profile.durationMs, milliseconds)) / 1000;
  if (t <= profile.rampSeconds) return .5 * ACCELERATION * t * t;
  if (t <= profile.rampSeconds + profile.cruiseSeconds)
    return profile.rampDistance + profile.peakSpeed * (t - profile.rampSeconds);
  const remaining = profile.durationMs / 1000 - t;
  return Math.max(0, profile.distance - .5 * ACCELERATION * remaining * remaining);
}

export function planMotion(points) {
  const lengths = [0];
  for(let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i];
    lengths.push(lengths.at(-1)+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z));
  }
  const stops=points.length>1?[0,...points.flatMap((p,i)=>p.pause&&i>0&&i<points.length-1?[i]:[]),points.length-1]:[];
  const legs=[];let durationMs=0;
  for(let i=1;i<stops.length;i++) {
    const from=lengths[stops[i-1]],to=lengths[stops[i]],stop=points[stops[i]];
    const profile=motionProfile(to-from),moveMs=Math.max(1,profile.durationMs);
    const holdMs=i<stops.length-1?(stop.holdMs||300):0;
    legs.push({start:durationMs,from,to,profile,moveMs,holdMs,photoId:stop.photoId==null?null:Number(stop.photoId)});
    durationMs+=moveMs+holdMs;
  }
  return {legs,lengths,durationMs,metres:lengths.at(-1)||0};
}
