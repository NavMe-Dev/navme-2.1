/* Viewer deployment config. Overwritten by `wayfinding export-static` for static hosting.
   apiBase : base URL of the public API (or of a static export with the same layout)
   venue   : venue slug whose buildings are shown ("all" = every published building)
   dataBase: optional – load ONE building straight from a folder (legacy prototype layout), bypassing the API */
/* Optional: vpsUrl: "https://host:8770" or full ".../localize" — else uses /api/v1/public/vps/localize when vps_enabled, or same-origin /localize */
window.WF_CONFIG = window.WF_CONFIG || {
  apiBase: "https://wayfinding.navme.space/api/v1/public/",
  venue: "all",
  building: "uncc-main-campus"
};
// The dashboard static site serves the embedded viewer; its API is hosted separately.
if (!(window.WFQuery ? WFQuery() : new URLSearchParams(location.search)).has("mp")) {
  const url = new URL(location.href);
  url.searchParams.set("mp", "1");
  if (!url.searchParams.has("b")) url.searchParams.set("b", "uncc-main-campus");
  history.replaceState(null, "", url);
}

// Client SDK key for this deployment; retained when localhost injects its API base.
window.WF_CONFIG.matterportSdkKey = "fmr32iuwx1at7aua4tq0gk9ad";
