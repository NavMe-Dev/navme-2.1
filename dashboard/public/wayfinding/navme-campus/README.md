# UNC Charlotte campus overview

The dashboard's /unc-charlotte page opens this embedded viewer with mode=dollhouse and basemap=esri. Esri World Imagery and the V1 exteriors share the tour camera. The saved map alignment projects three geographic anchors into the existing scan coordinates. The raw scan surface stays hidden. Panorama assets remain on their configured host.

Use dashboard port 3001 for this viewer. `/uncc` is a shorter alias.
Numbered places keep the same identities on the map and in Directions.
Selecting a building while choosing an endpoint filters that field. The
opposite endpoint remains selected. Student Union has visitor floor filters
and American floor labels. Other buildings have building directories.

Drag to pan, right-drag to orbit, and scroll or pinch to zoom. The blue route stays over the Esri campus and the building exteriors remain visible. Tap Student Union to open its place directory. Existing links such as /unc-charlotte?stack=UREC open that building's directory. The wayfinding player does not load the floor-stack renderer or its scan assets.

The map and panorama icons switch the local player's existing layers. During a running route preview, the player pauses the camera and countdown on map entry and resumes on return. A manually paused preview stays paused. Walkthroughs retain their current step. External providers keep their SDK-specific controls.

During route previews the overview can expose available scanned sections
along the route and restore the exteriors when the route is cleared.
Walkthrough arrows follow the next eligible same-level scan and stop
near the destination or a level change.

Run `npm run build:campus-map` from dashboard after updating V1 measurements or the V2 scan cuts. This requires the local architecture inputs and generated architecture-v2 GLBs. The command produces campus-buildings.bin, campus-buildings.json and campus-sections.json. The compressed building layer excludes V1's illustrative ground, streets and trees. Interior wall runs are approximate samples at two heights. Missing walls can indicate incomplete coverage. The route graph remains authoritative.

The non-Esri dollhouse can still load the colored campus surface from /campus-model/overview/. The separate platform viewer has its own entry point and assets.

Use the [hosted point-cloud dollhouse](https://navme-maps.onrender.com/maps/uncc-main-campus/?mode=dollhouse&dh=dh5) to demo the captured scans and the [Version 1 study](http://localhost:3001/campus-model/architecture.html#rotunda) to demo the modeled cutaway and illustrative path. The [architecture guide](../../../scripts/architecture.md#scan-architectural-and-routing-views) explains how these relate to live wayfinding.

The map build also writes floors/catalog.json, compressed colored geometry per level, and reduced plan images. Rebuild the floor assets alone with `node scripts/build-map-floors.mjs` after updating plan-floors or the V2 catalog. The detailed floor view streams its point chunks and sheet textures from the same assets as the standalone point-cloud viewer. Lower-detail stacked models are clipped to the exterior footprints. The floor drawings and model alignment are approximate.
