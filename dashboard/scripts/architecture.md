# UNC Charlotte 3D viewer

Open these paths on the dashboard host, normally `http://localhost:3001`.
The public `/unc-charlotte` experience uses a separate lightweight campus
layer and the routing graph. The [visitor overview README](../public/wayfinding/navme-campus/README.md)
describes that layer and its map asset build.

| Version | Local path | Content |
| --- | --- | --- |
| Version 1 | /campus-model/architecture.html#rotunda | Original architectural study with the illustrative route |
| Version 2 | /campus-model/architecture.html?v=2#rotunda | Original MatterPak photo cutaways, also available with ?v=scan |
| Editable objects | /campus-model/architecture.html?v=objects#rotunda | Editable architectural objects with MatterPak finishes |
| Scan comparison | /campus-model/architecture.html?v=survey#rotunda | Earlier neutral-color cutaways |

The default URL still loads Version 1. Use **Photos** on Version 2 to compare the same surfaces with and without their images. **Download GLB** embeds the texture atlas even when Photos is off. The camera and route engine in wayfinding are independent of this reader.

## Scan, architectural and routing views

| View | Geometry and interaction | Route behavior |
| --- | --- | --- |
| [Hosted point-cloud dollhouse](https://navme-maps.onrender.com/maps/uncc-main-campus/?mode=dollhouse&dh=dh5) | Progressive colored scan points. A scan marker opens a panorama. The hosted `dh5` manifest lists 24 chunks and about 13.5 million points. | Shows captured locations and views. Displayed detail depends on coverage, loaded data, and device budget. |
| [Version 1 rotunda](http://localhost:3001/campus-model/architecture.html#rotunda) | Three.js loads modeled GLBs from `architecture/`. Inspect the rotunda, labels, and separated floor levels. | The blue first-floor path is a fixed curve defined in [architecture.js](../public/campus-model/architecture.js). Room geometry, furniture, and elevations include estimates. |
| [Live UNCC wayfinding](http://localhost:3001/unc-charlotte) | Esri imagery, lightweight building geometry, and the configured panorama player. | Uses the route graph and navmesh for selected endpoints. Preview state is preserved across map and panorama. |

The proposed integration milestone is one calculated Student Union route
through richer indoor geometry that preserves floor, position, and progress
across map, model, and panorama. Verify it on a desktop and a physical phone,
including a floor change and arrival.
[Meeting brief](../../docs/uncc-meeting-brief.md) · [UI/UX demo PDF](../../output/pdf/NavMe-UNCC-UI-UX-Demo-Brief.pdf)

[Floor Studio](../public/campus-model/floor-editor.html) opens at
`/campus-model/floor-editor.html`. **Save floor** stores the outline and
height in the current browser. **Export JSON** keeps a portable copy.
The [point-cloud floor viewer](plan-floors.md) provides registered plan overlays.
Use `/campus-model/surface.html` to inspect the registered surface study.

## Edit architectural objects

Turn on **Eraser**. Hover over an object to see the selection, then click or tap to remove it. Dragging still rotates the camera. Floor paving is protected. Press Escape to leave erase mode. **Undo** or Ctrl/Command + Z restores the last object erased on a currently visible level. The browser stores the list of erased object IDs by floor. The list applies across individual floors, All levels and Campus. Download a GLB to keep the edited geometry outside this browser. Erasing removes 3D objects. It cannot remove shadows or details already photographed into the floor image.

## Rebuild the editable objects

With the photo scan GLBs already available, run the following from dashboard.

    npm run build:photo-objects
    node scripts/package-architecture.mjs --objects --check

The first stage runs the original design generator with object IDs and writes temporary templates to campus.local/objects. The second projects horizontal image samples and nearby vertical photo samples onto those solids and writes public/campus-model/architecture-objects. Matching floor IDs use the illustrated Version 1 model, including inferred rooms and furniture. Missing template levels use rectangular blocks derived from scanned floor and wall coverage. Vertical matches are approximate. Unmatched surfaces retain design materials. Use the photo scan view to check coverage.

## Rebuild Version 2

Run the following from dashboard with the registered high-detail tile cache and all three MatterPak archives available. MATTERPAK_DIR defaults to D:/matterpak. The build runs locally with Node, sharp, meshoptimizer and Three.js. It uses no network service or AI-generated imagery.

    npm run build:architecture-v2
    node scripts/package-architecture.mjs --v2 --check

The local caches under campus.local contain private scan material. The photo cache derives 768-pixel JPEGs from the 2048-pixel MatterPak sheets. Rebuild the cache in a fresh directory if the input registrations or photos change. Only publish the GLBs if distribution of the scan imagery is authorized.

1. Clip the registered triangles at the selected elevations. Interpolate photo coordinates at every cut and keep independent UVs across welded seams. Reject previously generated repair faces.
2. Level measured floor patches, fit supported wall planes and relax small surface ripples. Protect corners and open boundaries during relaxation. Apply the existing planar repair rule to isolated closed holes up to 30 cm across, constrained by surrounding orientation and planarity.
3. Group connected faces by signed projection axis. Rasterize the original photos into per-level atlases up to 4096 pixels wide. UVs on either side of the new mesh seams can refer to different photos. Padding extends nearby colors within each patch.
4. Rebuild chart interiors with the meshoptimizer simplifier using a 16 mm error setting and locked boundaries. Reject inversions. The tolerance applies only to the simplifier. Overall accuracy depends on the scans and level cuts. Irregular patches can retain original triangles.
5. Remove small disconnected components. Cap closed cut profiles up to 2.4 m across and draw narrow returns at open wall and slab cuts. These are display surfaces. The process does not infer entire rooms or create a watertight building. Areas without scan coverage remain open. Fine furniture, reflective surfaces and partial captures may retain defects.
6. Assemble building and site exports with embedded photos. All levels in the viewer spaces levels apart for inspection. Building exports use scan elevations. Campus uses one representative cut per building.

For an interrupted build, after the image cache completes, run the following only when previously built levels and stats match the same inputs and settings.

    node --max-old-space-size=4096 scripts/build-architecture-v2.mjs --resume
    node scripts/finish-architecture-v2.mjs
    node scripts/package-architecture.mjs --v2 --check

## Scan comparison

Open /campus-model/architecture.html?v=survey#rotunda on the dashboard. Use **Fit view** for the entire slice, **All levels** for separated slices and **Campus** for one representative level per building. The building download uses measured spacing.

Run **npm run build:survey** in dashboard with the three registered high-detail MatterPak tile sets from build-campus-surface.mjs in campus.local/surface. Run **node scripts/package-architecture.mjs --survey** to validate the files and package a separate standalone version in outputs/NavMe-Scan-Architecture.html.

The generator clips captured triangles to local height ranges using elevations estimated from the mesh. It discards tagged repairs, synthetic fill tiles and isolated fragments smaller than 0.09 square meters. It levels near-horizontal floor patches, including the depressed rotunda, and aligns supported wall panels by up to 25 mm. Slab returns and highlighted cut edges are display geometry. Colors use scan samples mixed with neutral shading.

Unscanned rooms stay empty. A gap can also be caused by the cut height, crop or noise filter. Floor labels and boundaries are approximate. Friday and Lynch have entrance coverage only. Drawings and reference images supply no geometry to this version.

## Earlier architectural studies

Open the local standalone file `outputs/NavMe-Architecture.html` in a current WebGL browser or use `/campus-model/architecture.html?study=1` on the dashboard server. The web version loads the selected view on demand. Use drag to orbit, right-drag to pan and pinch or scroll to zoom. **All levels** separates the available levels for inspection. The corresponding combined GLB uses estimated floor elevations. The blue path is an illustration. The cutaways are independent of the route engine and unsuitable for surveying, construction, egress or accessibility decisions.

## Model index

| Building | Files | Source |
| --- | --- | --- |
| Student Union | Student-Union.glb and LL, L1, M, L2, L3 | Five [campus diagrams](https://studentunion.charlotte.edu/about/floor-plans/) with scan-assisted fitting. Lower level, mezzanine and third floor have limited coverage. |
| Student Union, alternate | Union-plans.glb and S00, S01, S02 | Supplied drawings of the lower, first and second floors |
| University Recreation | UREC.glb and U1, U3 | Two supplied drawings |
| Mebane Hall | Mebane.glb and E0 to E4 | Five College of Education drawings |
| Dubois Center | Dubois.glb and D0, D1, D4, D7, D10 | Five Center City drawings, off the main campus |
| CHHS, Woodward | H1, W1 | One partial study each, with scan-traced hallways and inferred side rooms |
| Friday, Lynch, Atkins | F1, N1, A1 | Concept interiors on mapped outlines. Atkins is scaled to fit the texture area. |
| Main campus | site.glb | Exterior study. Eight building targets in catalog.json |

The two Student Union groups are independent interpretations and overlap in coverage. Level code 00 means lower level. Numeric labels belong to the model only. The glTF files are Y-up. Each interior uses local coordinates. The site is a separate scene. Model geometry, room anchors, finishes and openings are approximate.

## Rebuild

Run these commands in `dashboard` with the locked dependencies installed. The first command needs three registered MatterPak ZIP files in `D:/matterpak` or the directory set by MATTERPAK_DIR. Skip it if the corresponding `campus.local/surface/scene.json` and original face samples in `*.low.gz` are already available.

Place the four authorized DOCX exports with embedded EMF drawings in `campus.local/plans/` in the order in the table below. Keep them out of public assets. The importer reads room numbers and linework without copying staff or occupancy information. Only these exact sheet orders and coordinate conventions have been checked.

| File | Sheets | Estimated widths in meters | SHA-256 of supplied export |
| --- | --- | --- | --- |
| plan0.docx | S00, S01, S02 | 71, 111, 107 | d5bdd2bd92a965c406740e9b6f60906ff3a9bc3fe28a0ac7ff72ae0ea9b8343c |
| plan1.docx | U1, U3 | 125, 125 | 7fce7159effc0ee8ccf9bc35d206e37669215b8cf8e10bcc35628b90a617bfac |
| plan2.docx | E0, E1, E2, E3, E4 | 56, 47, 46, 48, 44 | 7141919a91251ce0ee1a1522f554c2f152f38ce58c10f059bb65e7c295844223 |
| plan3.docx | D0, D1, D4, D7, D10 | 88, 43, 49, 48, 50 | 9d622db1837f2ffda862ee49829f945a4a0c7d0cffa9fb0e1dce407d1b435e61 |

```sh
npm run build:campus
node scripts/architecture-survey.mjs
node scripts/read-archibus.mjs
node scripts/build-architecture.mjs
node scripts/package-architecture.mjs
```

The survey estimates horizontal planes and wall support from original samples. The drawing importer reads 115,130 line segments from the provided files. The generator in `architectural-interiors.mjs` uses per-sheet envelope traces and pen filters, estimates furniture clearance and adds illustrative details. Its outline arrays are normalized by their respective reference rectangles, so no contact sheet is required to build. Revised plans require a fresh visual comparison and may require new traces. The package step checks buffers, finite coordinates, index ranges and mesh attributes before embedding the files in the standalone viewer.

## Audit the separate photographic route assets

```sh
node scripts/check-travel-assets.mjs
node scripts/check-travel-assets.mjs /path/to/glslangValidator
node --test tests/*.test.mjs ../platform/tests/viewer_travel_motion.test.cjs ../platform/tests/viewer_travel_time.test.cjs
```

See the accompanying engineering guide for model provenance, the exact access used, camera calibration rules, limitations and test results. Preserve the registered poses and photo assets when rebuilding geometry.

Building footprints © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0, from `public/wayfinding/navme-campus/building-footprints.json`. This is a local study. Confirm source rights and campus approval before distributing the floor models.

