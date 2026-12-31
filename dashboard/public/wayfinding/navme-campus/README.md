# UNC Charlotte campus overview

The dashboard's /unc-charlotte page opens this embedded viewer with mode=dollhouse and basemap=esri. Esri World Imagery and the V1 exteriors share the tour camera. The saved map alignment projects three geographic anchors into the existing scan coordinates. The raw scan surface stays hidden. Panorama assets remain on their configured host.

Use dashboard port 3001 for this viewer. `/uncc` is a shorter alias.
Numbered places keep the same identities on the map and in Directions.
Selecting a building while choosing an endpoint filters that field. The
opposite endpoint remains selected. Student Union has visitor floor filters
and American floor labels. Other buildings have building directories.

Drag to pan, right-drag to orbit, and scroll or pinch to zoom. Tap a building to open its place directory. Existing links such as /unc-charlotte?stack=UREC open its directory.

During Preview, the map follows the camera below the compact route row. Tap the inset to swap the live map and 360° preview. Both views share the same playback position and pause state. Outdoors the map shows campus exteriors. At an entrance, the active building opens to a single top-down floor in the same Esri scene. The line follows the ordered scan positions, including intermediate captures. Their walking-surface elevations select the visible floor. The standalone floor browser retains its stacked view and floor controls.

## Indoor map data

Run `node scripts/build-indoor-stacks.mjs campus.local` from the dashboard directory when source data changes. The optional argument is the directory containing the previously extracted drawings.json. The build uses the saved plan registration, floors/catalog.json and campus-sections.json. Commit the generated interiors directory with the viewer. No Matterport SDK, account, API key or scan download is needed to rebuild those layers from the saved inputs.

The viewer reads its catalog and per-building JSON from this site. The live app still uses NavMe services, hosted panorama assets and Esri imagery. The standalone /campus-model/floor-stacks.html page uses only same-origin files. Its building list includes the separate Dubois Center drawings for viewing only.

Ten main-campus floors use registered point clouds and plan-based estimates for unscanned areas. UREC levels U2, U4 and U5 use point clouds with estimated slabs and walls from scan sections. Run `node scripts/build-urec-clouds.mjs campus.local` with the local floor samples to rebuild those three levels. Eleven other visible levels use colored scan meshes, including partial entrance coverage at Friday and Lynch. Wayfinding skips the Student Union mezzanine. Footprint and elevation tests are approximate. A pass through a building must travel at least four meters inside and reach two meters from the perimeter unless a route endpoint is inside.

The map warms registration files for the first two route levels. It streams one floor at a time. The floor worker decompresses local chunks and resolves visible samples for the fixed inset at its actual pixel dimensions. Expanding restores the complete point buffers. The route cursor paints on a separate canvas so a stationary map can reuse its WebGL frame.

Walkthrough arrows follow the next eligible same-level scan and stop
near the destination or a level change.

Run `npm run build:campus-map` from dashboard after updating V1 measurements or the V2 scan cuts. This requires the local architecture inputs and generated architecture-v2 GLBs. The command produces campus-buildings.bin, campus-buildings.json and campus-sections.json. The compressed building layer excludes V1's illustrative ground, streets and trees. Interior wall runs are approximate samples at two heights. Missing walls can indicate incomplete coverage. The route graph remains authoritative.

The non-Esri dollhouse can still load the colored campus surface from /campus-model/overview/. The separate platform viewer has its own entry point and assets.

Use the [hosted point-cloud dollhouse](https://navme-maps.onrender.com/maps/uncc-main-campus/?mode=dollhouse&dh=dh5) to demo the captured scans and the [Version 1 study](http://localhost:3001/campus-model/architecture.html#rotunda) to demo the modeled cutaway and illustrative path. The [architecture guide](../../../scripts/architecture.md#scan-architectural-and-routing-views) explains how these relate to live wayfinding.

The map build also writes floors/catalog.json, compressed colored geometry per level, and reduced plan images. Rebuild the floor assets alone with `node scripts/build-map-floors.mjs` after updating plan-floors or the V2 catalog. The detailed floor view streams its point chunks and sheet textures from the same assets as the standalone point-cloud viewer. Lower-detail stacked models are clipped to the exterior footprints. The floor drawings and model alignment are approximate.
