// One physical acceleration profile for all preview legs (model units are metres).
export const ACCELERATION = 32 * .85 ** 2; // metres / second squared
export const CRUISE_SPEED = 20 * .85; // metres / second; short legs never reach this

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
