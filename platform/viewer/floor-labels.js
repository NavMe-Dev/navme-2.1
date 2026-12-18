/* Display English floor labels without changing the IDs used by maps and routes. */
(function (root) {
  "use strict";
  const ordinals = ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh",
    "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth", "Thirteenth", "Fourteenth",
    "Fifteenth", "Sixteenth", "Seventeenth", "Eighteenth", "Nineteenth", "Twentieth"];
  const ground = /^(?:ground(?:\s+(?:floor|level))?|g|(?:floor|level)\s*0|[fl]0)$/i;

  function number(label, offset = 0) {
    const value = String(label ?? "").trim();
    if (ground.test(value)) return 1;
    const match = /^(?:(?:floor|level)\s*|[fl])(\d+)$|^(\d+)(?:st|nd|rd|th)\s+floor$/i.exec(value);
    if (match) return Number(match[1] || match[2]) + offset;
    const index = ordinals.findIndex(word => word && value.toLowerCase() === word.toLowerCase() + " floor");
    return index > 0 ? index + offset : index;
  }

  function name(index) {
    const suffix = index % 100 >= 11 && index % 100 <= 13 ? "th" : ({1: "st", 2: "nd", 3: "rd"}[index % 10] || "th");
    return (ordinals[index] || index + suffix) + " floor";
  }

  function format(label, offset = 0) {
    const index = number(label, offset);
    return index > 0 ? name(index) : label;
  }

  // A venue with a separate ground level and first level uses zero-based names.
  function offsetFor(floors) {
    const groundIndex = floors.findIndex(floor => ground.test(String(floor.label ?? "").trim()));
    return groundIndex >= 0 && floors.slice(groundIndex + 1).some(floor => number(floor.label) === 1 &&
      !ground.test(String(floor.label ?? "").trim())) ? 1 : 0;
  }

  const api = {format, number, offsetFor};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WFFloorLabels = api;
})(typeof window !== "undefined" ? window : globalThis);
