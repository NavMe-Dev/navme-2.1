// Flight measurements come from the same motion planner that renders each scan leg.
export function dollyOverhead(final) {
  return final ? 350 : 700;
}

export function planPreview(legs, fixedMs, baseRate, boostLongRoutes = true) {
  let motionMs = 0;
  for (const leg of legs) {
    // A measured lift path already includes each scan's turn budget.
    leg.turnMs = leg.liftPlan ? 0 : 350;
    leg.overheadMs = leg.liftPlan ? 0 : dollyOverhead(leg.final);
    motionMs += leg.moveMs + leg.dwellMs + leg.overheadMs;
  }
  const rate = boostLongRoutes && fixedMs + motionMs / baseRate > 90000 ? baseRate + 0.25 : baseRate;
  for (const leg of legs) {
    leg.moveMs /= rate;
    leg.turnMs /= rate;
    leg.dwellMs /= rate;
    leg.overheadMs /= rate;
    leg.arrivalTurnMs = leg.final || leg.liftPlan ? 0 : 350 / rate;
  }
  return {legs: [null, ...legs], rate, scale: 1 / rate, totalMs: fixedMs + motionMs / rate};
}

// Reforecast at completed stops. Between them the display uses real seconds.
export function previewCountdown(total, now = () => performance.now()) {
  let started = now(), active = 0, deadline = total, last = total;
  function elapsed() { return active + (started === null ? 0 : now() - started); }
  return {
    freeze() { active = elapsed(); started = null; },
    resume() { if (started === null) started = now(); },
    checkpoint(future) {
      const planned = total - future;
      if (planned <= 0 || future <= 0) return;
      const time = elapsed();
      // The initial five seconds of prior data limit noise from a single short hop.
      const pace = (5000 + time) / (5000 + planned);
      const next = time + future * pace;
      deadline += Math.max(-1000, Math.min(1000, next - deadline));
    },
    remaining(phaseRemaining) {
      // Reserve time for unvisited stops if an unexpectedly slow leg overruns.
      last = Math.min(last, Math.max(deadline - elapsed(), phaseRemaining * 0.5, 0));
      return last;
    }
  };
}

// Keep lifts, repeated scans and large routes separate. The time bound leaves
// room for loading and slower playback within the viewer RPC timeout.
export function walkEnd(legs, ids, first) {
  const seen = new Set([String(ids[first - 1])]);
  let last = first, duration = 0;
  for (let i = first; i < ids.length; i++) {
    const leg = legs[i], id = String(ids[i]);
    if (!leg || leg.liftRide || leg.elevator || seen.has(id) || duration + leg.moveMs > 90000) break;
    seen.add(id);
    duration += leg.moveMs;
    last = i;
  }
  return last;
}
