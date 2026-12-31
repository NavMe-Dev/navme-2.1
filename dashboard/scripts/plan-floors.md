# Campus point-cloud floor viewer

Open `http://localhost:3001/campus-model/union-first.html` on the dashboard.
The selectors show 14 levels across three buildings. The mezzanine stays in the
source catalog and is hidden from visitors. Ten levels have plan overlays. Four load the original V2
photo model directly, with an **Open full V2** button. Use
`?floor=U1&view=plan` for the swimming pool drawing.

- Student Union uses S00, S01 and S02 for the lower, first and second floor.
- UREC uses 009601 for U1 and 009603 for U3. The first-floor pool lanes and central stair anchor the fit because the detached rooms offset the drawing center. U2, U4 and U5 use the V2 scan alone.
- Mebane uses E0 through E4.
- CHHS is excluded at the user's request. Student Union mezzanine and third-floor drawings and the other UREC drawings were unavailable in the supplied set.

The original first-floor point data remains in union-first. Additional plan views are in plan-floors. Each plan view has a university drawing below a transparent scan floor image and XYZ/RGB points, loaded progressively. Trims are stored per floor in the browser and affect the points and floor image, preserving the plan. Scan-only levels use architecture-v2 and have no plan, trim or room-label controls.

The dollhouse adds floors and partitions estimated from the drawings. **Hide unscanned** restores the original drawing and points. Floor plan and Trim automatically suppress the estimates. The overlay has no effect on routing or scan data.

From dashboard, run `node scripts/build-indoor-stacks.mjs campus.local` to register floor outlines and wall coordinates using the local drawings. The viewer places a 34 cm display slab below the scan, preserving the L2 rotunda and UREC pool openings. The existing floor texture's alpha controls where measured color covers the slab.

The Student Union palette follows the supplied reference photograph, with gray tile, cream inlays, a navy wall base and wood panels. For UREC and Mebane, the wall build samples each level's floor photograph and vertically continuous columns of points. It stores three representative colors per floor alongside the wall geometry. The tile, wood, carpet and wall patterns are illustrative. The source photographs and scan points retain their original colors.

Run `node scripts/build-plan-walls.mjs` after updating the saved interiors, floor textures or scan chunks. The build checks registered walls against measured points and floor opacity, then splits and clips them where scan coverage begins. The 2.16 m height and 14 cm thickness are display estimates.

Build from dashboard with the V2 catalog and models, MatterPak archives, existing drawings.json and sampled campus clouds. To refresh only the selector from existing fits and assets, run `node scripts/build-plan-floors.mjs --catalog-only`.

    node scripts/sample-plan-floors.mjs
    node scripts/register-plan-floors.mjs
    node scripts/build-plan-floors.mjs

Sampling reads original XYZ data from the registered main-campus and lift/ramp sources, retaining alternate rows and aggregating in a 4 cm grid. It does not derive the points from a mesh. Geometry beyond the drawing's convex envelope is cropped. The envelope does not identify courtyard holes or exclude all outdoor fragments.

Drawing registration fits walls with a similarity transform. Student Union lower and second floor use visual anchors to prevent outdoor samples from dominating the fit. These alignments are approximate, especially on sparsely scanned floors. Displayed room numbers come from the drawings. The floor image is built only where horizontal scans support it.

The campus wayfinding, architectural versions, and Connect Labs archive are separate from this viewer.

For the published route map's generated floor assets and the scope of its
visitor controls, see the [campus overview README](../public/wayfinding/navme-campus/README.md).

