# UNC Charlotte wayfinding update

This review covers `c27460b661365cd7f0bbbe6377c95ec0a2ffb668` through `3d2d298047aea2a6892e91de3e2e25ab5da18f74`. The base is an ancestor of the target. The range contains five commits and changes 340 paths, with 303 additions and 37 modifications. The 326 dashboard changes include 124 GLBs across the range. The other changes are design and build-guide artifacts and the root ignore rule for private campus build inputs.

## Commit-by-commit

| Commit | Change | What to look for |
| --- | --- | --- |
| `b9a2413` | Open UNCC in 3D, add responsive route controls and a curved preview progress track | Campus opens in the 3D overview. The visitor sheet arranges route actions by available space. The progress arrow follows the curved track. Arrival uses a new Starbucks photo where applicable. |
| `3091cf0` | Keep origin labels and route card styling consistent on arrival | Completing a route preserves the selected starting-point label and carries the route-card treatment into the arrival state. |
| `b5977cb` | Update loading states, mobile sheets and campus rendering | The viewer distinguishes startup from route preparation, adds map/panorama controls for the local player, preserves playback state when switching layers and improves the Esri map treatment. This also adds the concept boards and mobile interaction studies. |
| `2769291` | Use American English, scope floor filtering to Student Union and hide Locate me | UNCC shows labels such as “Elevator” and visitor-facing floor numbers for Student Union. The directory hides unverified or out-of-scope floor labels and the Locate me control. The Vite dev fallback handles the canonical UNCC path. |
| `3d2d298` | Build campus models and refine the map, walkthrough and navmesh editor | Adds campus geometry and model build tooling, endpoint selection and clusters, directional walkthrough arrows, a tested navmesh bridge, a dashboard storage configuration rule and the engineering build guide. |

## What changed in the visitor experience

- **Entry and campus map.** Dashboard `/unc-charlotte` and `/uncc` use the NavMe player in 3D dollhouse mode with Esri imagery. Registered map anchors align lightweight building exteriors to the tour coordinate system. The default view opens around Student Union through Friday Hall. The overview groups nearby numbered places and separates them as the visitor zooms. Building selection opens the corresponding directory. [Entry page](../dashboard/public/wayfinding/index.html), [overview implementation](../dashboard/public/wayfinding/navme-campus/esri-overview.js), [building layer](../dashboard/public/wayfinding/navme-campus/campus-buildings.js)
- **Directions.** Focusing either endpoint can take the visitor back to the map once for selection. A building narrows the active field while preserving the opposite endpoint. A selected place anchors the panorama when appropriate. Numbering stays consistent between the map and Directions even when a picker excludes the other endpoint. Panels and marker fitting account for the usable mobile viewport. [Visitor UI](../dashboard/public/wayfinding/ui.js), [endpoint tests](../dashboard/tests/campus-endpoint-picker.test.mjs)
- **Preview and walkthrough.** The local player toggles between map and panorama. Leaving an active panorama preview pauses playback and its countdown. Returning resumes a preview that was playing and preserves a manually paused state. Manual walkthroughs keep their current step. Ahead-of-camera arrows follow the next reachable same-level scan and stop near a level change or destination. Preview progress and arrival share the route-sheet presentation. External providers retain provider-specific controls. [Preview controller](../dashboard/public/wayfinding/mp_preview.js), [NavMe player](../dashboard/public/wayfinding/navme-campus/player.js), [arrow tests](../dashboard/tests/walkthrough-arrows.test.mjs)
- **Directory and language.** Public Student Union labels use American floor numbers while retaining source floor IDs for routing. The public directory limits floor selectors to Student Union. Other campus building and department records remain useful for reference. American aliases and original authored search terms are supported. The range also updates preview strings across the shipped locale files. [Directory normalization](../dashboard/public/wayfinding/campus-directory.js), [floor evidence](unc-charlotte-place-floor-review.md)

## Models and editing

| Area | Current behavior |
| --- | --- |
| Campus overview | Compressed exteriors and model metadata load with the Esri overview. The map can show available scanned sections along a preview route and restore the exterior view when the route clears. The standalone floor stack assets are separate from the standard public wayfinding entry. |
| Architectural studies | `/campus-model/architecture.html` opens the original illustrated study. `?v=2` or `?v=scan` selects photo cutaways. `?v=survey` shows the neutral scan comparison. `?v=objects` adds browser-local erase and undo and allows a GLB download. |
| Point-cloud floor study | `/campus-model/union-first.html` lists 15 levels across Student Union, UREC and Mebane. Ten have registered plan overlays and five use the V2 photo cutaway alone. The UREC pool drawing belongs to Floor 1. Trims are stored per floor in the browser. |
| Floor Studio and surface study | `/campus-model/floor-editor.html` provides interactive floor outline and height editing with browser-local saves. `/campus-model/surface.html` opens the separate registered surface study. |
| Navmesh bridge | In the dashboard navmesh editor, pick two walkable surfaces, set the width and preview the patch. The editor temporarily adds the patch and asks the routing worker to verify a direct crossing under the active profile. Failure restores the original triangles. A passing bridge remains editable and undoable. **Save mesh** uses the existing persistence flow. |

Architectural cutaways and floor overlays are visualization studies. The viewer uses the route graph and navmesh for route calculation. Scan coverage, registration and missing drawings constrain the model studies. Source MatterPaks, plan exports and intermediate build files stay in ignored local directories. [Campus asset workflow](../dashboard/scripts/architecture.md), [point-cloud workflow](../dashboard/scripts/plan-floors.md), [navmesh editor](../dashboard/src/ui/navmesh-editor.js), [build guide](../output/pdf/NavMe-UNCC-Build-Guide.pdf)

## Where the 340 changes land

The counts are for the final tree diff, so a file changed in several commits appears once.

| Paths | Count | Contents |
| --- | ---: | --- |
| `dashboard/public/campus-model/` | 198 | Four GLB catalogs, model viewers and controls, textured scan and drawing overlays, point chunks, surface study and Floor Studio. |
| `dashboard/public/wayfinding/navme-campus/` | 52 | Embedded player and Esri camera integration, selectable buildings, route overlay, panorama surface transitions, and compact building/section/floor assets. |
| Other `dashboard/public/wayfinding/` paths | 22 | Visitor shell, arrival and route cards, search and endpoint handling, preview controls, 14 locale files and Starbucks photo. |
| `dashboard/scripts/` | 37 | Read archives, transform and sample registered geometry, align floor drawings, build architectural scans and photo objects, package/validate models, generate campus and floor assets, and configure dev media storage. |
| `dashboard/src/` | 2 | Navmesh editor bridge interaction and the geometry builder for overlapping landings and slope/profile checks. |
| `dashboard/tests/` | 12 | New and extended tests for the visitor routes, model tooling, preview state, bridge and storage behavior. |
| Other paths | 17 | Vite setup, package manifest/lock, ignored private inputs, 11 design review files and the two-format engineering guide. |

The model scripts add `meshoptimizer` for meshes and `yauzl` for archives.
The normal Vite build packages existing public files. Asset rebuild commands
such as `build:campus-map`, `build:survey`, `build:architecture-v2` and
`build:photo-objects` run separately from the standard build.
[Dashboard package scripts](../dashboard/package.json)

## Configuration and deployment

- The dashboard API proxy defaults to the hosted public API in dev. Set `WAYFINDING_API_ORIGIN=http://127.0.0.1:8780` in the dashboard environment to target a running local platform. The dashboard and FastAPI each have a viewer entry point. Use dashboard port 3001 for this release's visitor flow.
- Dashboard dev startup can inherit the checked-in public media storage pair only when its Supabase database origin matches the configured production database origin. Explicit media settings require both `VITE_STORAGE_SUPABASE_URL` and `VITE_STORAGE_SUPABASE_ANON_KEY`. A different tenant needs its own storage settings.
- The range contains no changes under `platform/`, no SQL migrations, and no changes to the dashboard Render blueprint. The static build includes the checked-in campus assets. Rebuilding the campus assets is a separate operation with local source dependencies. The requested commit range alone does not establish what has been deployed. [Deployment guide](../dashboard/DEPLOYMENT.md), [storage configuration](../dashboard/scripts/dashboard-storage.mjs)

## Verification

The 12 dashboard test files added or modified in the range ran locally with **49 passing tests**. Coverage includes endpoints, numbered places, floor display, packaged geometry, chart and texture handling, walkthrough arrows, preview state, storage configuration and navmesh bridge export/reload/undo under both routing profiles. This review did not run a complete physical-device route, regenerate private-source models or verify a deployment. The build guide contains separate historical test results.

From `dashboard/`:

```powershell
node --test tests/architecture-editor.test.mjs tests/architecture-v2.test.mjs tests/campus-buildings.test.mjs tests/campus-endpoint-picker.test.mjs tests/campus-floor-stack.test.mjs tests/continuous-preview.test.mjs tests/dashboard-storage.test.mjs tests/navmesh-bridge.test.mjs tests/plan-floor-catalog.test.mjs tests/walkthrough-arrows.test.mjs tests/wayfinding-campus-directory.test.mjs tests/wayfinding-dev-config.test.mjs
```

[Meeting brief](uncc-meeting-brief.md) · [Documentation inventory](uncc-documentation-inventory.md)
