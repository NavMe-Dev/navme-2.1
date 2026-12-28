// V2 owns floor identity and order. A registered plan is an optional layer.
export function planFloorCatalog(scans, fits) {
  const buildings = new Set(['Student-Union', 'UREC', 'Mebane']);
  const plans = new Map(fits.map(fit => [fit.id, fit]));
  return Object.entries(scans)
    .filter(([, floor]) => buildings.has(floor.building))
    .map(([id, { building, title, name }]) => {
      const floor = { id, building, title, name };
      if (id === 'L1') return { ...floor, dir: './union-first/' };
      const fit = plans.get(id);
      // Older fit caches placed sheet 009601 backwards or on Floor 2.
      const urecReady = fit?.plan === id &&
        (id === 'U3' || (id === 'U1' && fit.registration === 'pool-and-stair'));
      if (!fit || fit.building !== building ||
          (building === 'UREC' && !urecReady)) {
        return { ...floor, model: './architecture-v2/' + id + '.glb' };
      }
      return { ...fit, ...floor, dir: './plan-floors/' + id + '/' };
    });
}
