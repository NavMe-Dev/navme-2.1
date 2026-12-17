// Group by projected screen distance so zooming in reveals individual places.
export function groupMapPoints(points, radius, maxGroups = Infinity) {
  let groups = groupAtDistance(points, radius);
  for (let pass=0; pass<6 && groups.length>maxGroups; pass++) {
    radius *= 1.45;
    groups = groupAtDistance(points, radius);
  }
  return groups.length>maxGroups ? [points] : groups;
}

function groupAtDistance(points, radius) {
  const groups = [];
  for (const point of points) {
    let closest, distance = radius ** 2;
    for (const group of groups) {
      const squared = (point.x - group[0].x) ** 2 + (point.y - group[0].y) ** 2;
      if (squared >= distance) continue;
      closest = group;
      distance = squared;
    }
    if (closest) closest.push(point);
    else groups.push([point]);
  }
  return groups;
}
