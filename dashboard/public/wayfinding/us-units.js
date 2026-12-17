/* Convert metric source values at the point of display or input. */
(function (root) {
  "use strict";
  const M_PER_FOOT = 0.3048;
  const wholeNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const feet = meters => meters / M_PER_FOOT;
  const meters = feet => feet * M_PER_FOOT;
  const squareFeet = squareMeters => squareMeters / (M_PER_FOOT * M_PER_FOOT);

  function distanceValue(meters) {
    if (!Number.isFinite(meters)) return "—";
    if (meters <= 0) return "0";
    const distance = feet(meters);
    return distance < 1 ? "<1" : wholeNumber.format(distance);
  }

  function distance(meters) {
    return Number.isFinite(meters) ? distanceValue(meters) + " ft" : "—";
  }

  const api = {feet, meters, squareFeet, distance, distanceValue};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WFUnits = api;
})(typeof window !== "undefined" ? window : globalThis);
