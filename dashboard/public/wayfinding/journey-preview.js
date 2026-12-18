/* Journey timing is independent of walking ETA and uses preview milliseconds. */
(function (global) {
  global.WFJourneyPreview = {
    remaining(state, index, currentMs, speed) {
      const currentDistance = state.distances[index];
      const currentPlan = state.durations[index];
      const msPerMetre = currentDistance > 0 && currentPlan > 0 ? currentPlan / currentDistance : null;
      let future = 0;
      for (let i = index + 1; i < state.names.length - 1; i++) {
        const duration = state.durations[i];
        if (Number.isFinite(duration)) future += duration;
        else if (msPerMetre != null && Number.isFinite(state.distances[i])) future += state.distances[i] * msPerMetre;
        else return null;
      }
      return Math.max(0, currentMs) + future / speed;
    }
  };
})(window);
