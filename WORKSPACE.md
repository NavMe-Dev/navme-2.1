# `navme-2.1` Workspace Handoff & Architecture Summary

The current dashboard-hosted UNCC viewer at revision `3d2d298` runs on port
3001. Open `/unc-charlotte` for the 3D campus experience and `/access` for
Spatial Studio. The FastAPI viewer and API run on port 8780. The
[change review](docs/uncc-change-review.md) covers the latest viewer, model
pipeline and editor changes. Use the [root README](README.md) for current
setup, including Windows.

The sections below record the earlier macOS handoff and database setup. The
connection details, access observations and code excerpts describe that
workspace at the time of the handoff.

---

## 1. Environment & Supabase Project (`navme-2.0-dev`)

- **Strategy:** Dedicated **single-client Supabase project** per tenant (maximum data isolation; all tables in `public`).
- **Active Supabase Project:** `navme-2.0-dev`
  - **Project Ref:** `somapziltsuylyaudxex`
  - **URL:** `https://somapziltsuylyaudxex.supabase.co`
  - **Wired In:**
    - `/Users/mediauser/Documents/GitHub/navme-2.1/.env`
    - `/Users/mediauser/Documents/GitHub/navme-2.1/dashboard/.env.local`
    - `~/.gemini/antigravity/mcp_config.json` (`supabase` MCP server points to `project_ref=somapziltsuylyaudxex`)
- **Active Tenant:** `Uncc_Navme` (`uncc@navme`, `map_code: MAP_1E4TTQF6BEOB`, `navme_map_slug: unc-charlotte`, Matterport ID: `kQBN52JqFE9`).

### Database Tables & RPCs Created in `navme-2.0-dev`
- **Core Single-Client Tables:** `site_settings`, `users`, `languages`, `buildings` (with `navme_map_slug`), `blocks`, `floors`, `sweeps`, `nav_nodes`, `nav_edges`, `vertical_connections`, `categories`, `pois`, `media`, `guided_tours`, `guided_tour_stops`, `user_preferences`, `saved_places`, `recent_destinations`, `shared_locations`, `ar_sessions`, `ar_events`, `offline_packages`, `feedback`.
- **Dashboard / Spatial Studio Tables:** `navme_logins` (with `navme_map_slug`), `navme_project_features` (with top-level boolean/text columns + `features` JSONB), `navme_pois` (with `pos_x/y/z`, `expected_pos_x/y/z`, `category_type`, `show_in_ar/2d/3d`, `organization_id`), `navme_categories` (with `category_names`, `icon_key`, and all `name_<lang>` columns), `navme_poi_categories`, `navme_facilities` (with `facility_category`, `facility_group`, `pos_x/y/z`, `expected_pos_x/y/z`, `expected_normal_x/y/z`, and `facility_*_<lang>` translation columns), `navme_blocks`, `navme_floors`, `navme_media` (with `media_url`, `is_active`), `navme_stair_chains`, `treasure_items`.
- **RPCs:**
  - `public.authenticate_login_navme(p_email, p_password)` (`SECURITY DEFINER`, granted to `anon, authenticated`)
  - `public.admin_upsert_project_features(...)` (24-parameter `SECURITY DEFINER` RPC writing both top-level columns and `features` JSONB)
- **RLS:** Enabled on dashboard tables with `"Allow dashboard access"` (`FOR ALL USING (true) WITH CHECK (true)`).
- **Seeded Data:** 6 UNCC categories, 22 POIs + `navme_poi_categories` links, `Information Centre` facility (`pos_x: 201.2421, pos_y: 0.3704, pos_z: -4.1314`), and Matterport `kQBN52JqFE9` in `navme_media`.

---

## 2. Running Localhost Servers

1. **Spatial Studio Dashboard (`navme-2.1/dashboard`):**
   - `cd /Users/mediauser/Documents/GitHub/navme-2.1/dashboard && npm run dev`
   - **Dashboard URL:** `http://localhost:3001/`
   - **Wayfinding URL:** `http://localhost:3001/wayfinding` (embeds `http://127.0.0.1:8780/unc-charlotte` via `dashboard/wayfinding.html`)
   - *(Note: `2d` sub-app uses `:5173`, `3d-view` uses `:5174`, `dashboard` uses `:3001`.)*
2. **Platform Viewer / API (`navme-2.1/platform`):**
   - `cd /Users/mediauser/Documents/GitHub/navme-2.1/platform && VIEWER_DIR=viewer ADMIN_DIR=admin FLOORPLAN_DIR=floorplans/student-union WORKER_INLINE=true /Users/mediauser/Documents/GitHub/navme-2.1/platform/.venv/bin/python -m uvicorn wayfinding_api.main:app --app-dir api --host 127.0.0.1 --port 8780 --reload`
   - **URL:** `http://127.0.0.1:8780/`

---

## 3. Key Code Changes Made

### A. Spatial Studio (`dashboard/`)
- **`dashboard/wayfinding.html`**: Replaced with full-screen `<iframe>` pointing to `http://127.0.0.1:8780/unc-charlotte`.
- **`dashboard/src/services/supabase.js`**: `insertPoiRow` and `insertFacilityRow` automatically populate `expected_pos_x/y/z` (defaulting to `pos_x/y/z`) and `expected_normal_x/y/z`.
- **`dashboard/src/ar/facilities.js`**: `saveFacilityToDb()` now persists `expected_pos_x`, `expected_pos_y`, and `expected_pos_z`.
- **`dashboard/src/ui/facility-panel.js`**:
  - Converted `editDialog` from a full-screen blocking modal (`.poi-add-dialog` with backdrop) to an inline right-side panel (`.scene-float-panel--edit`), matching `poi-panel.js` so the 3D viewport isn't grayed out and **Move POI** is clickable.
  - Added **Expected Position (XYZ)** inputs (`#facility-expected-x/y/z`).
  - Added **`NAV`** / **`EXP`** buttons for superadmin and pencil edit button (`iconEdit`) for standard users, plus `getXyzEditTarget()`.
- **`dashboard/src/main.js` & `dashboard/src/ar/matterport-map.js`**:
  - Added `kind === 'facility'` support to `syncMatterportMoveSelection()`, `setMatterportMoveHandler()`, `setMatterportMoveTarget()`, and `seedMoveGizmoFromEntity()` so **Move POI** works for Amenities (`pos` and `expected_pos`).

### B. Platform Wayfinding Viewer (`platform/viewer/`)
- **`platform/viewer/wf-boot.js`**:
  - Fetches `navme_categories`, `navme_pois`, `navme_poi_categories`, and `navme_facilities` directly from `navme-2.0-dev` (`https://somapziltsuylyaudxex.supabase.co/rest/v1`).
  - Maps coordinates for both **Matterport SDK / Dollhouse markers** (`pos_x, pos_y, pos_z`, `sdk: { x: px, y: py, z: pz }`) and **model/navmesh space** (`x: px, y: -pz, z: py`, `expected_x/y/z`), fixing the `modelToSdk` axis swap.
- **`platform/viewer/app.js`**:
  - Populates `.sdk` on `pois.pois` and indexes `cfg.facilities` into `poiById` so `WFNav.routeNavmesh(fromPoi.sdk, to.sdk)` routes to both POIs and Amenities.
- **`platform/viewer/wf-boot.js` & `mp_app.js` & `app.js`**:
  - Kept `window.WF.viewerData` items in Matterport SDK coordinates `(pos_x, pos_y, pos_z)` so `mp_app.js` does not double-swap `(y, z)` into off-navmesh coordinates (fixing `"Route unavailable"` across all POIs).
  - Merged `viewerData.facilities` into `mp_app.js` `pois` / `byId` and preserved `categories`, `category_name`, `is_facility`, and `sdk` coordinates so Facilities (`Information Centre`) support routing, Live Preview, and Walkthrough.
  - Populated `app.js` `navmePois`/`navmeCategories` fallback from `WF.cfg.pois` + `WF.cfg.facilities` + `WF.cfg.categories`, copied `uncc-main-campus-v2-nav_graph.json` to `platform/var/data/published/uncc-main-campus/v2/nav_graph.json`, and guarded `F.nav_graph` fetch against 404.
- **`platform/viewer/category_markers.js`**:
  - Falls back to `WF.cfg.categories` / `WF.cfg.pois` if `/category-marker-data` fails; reads `pos_x/y/z`; removes `distant-clusters` and overlap hiding so all categories render; highlights the active category marker (`scale: 1.28`, others `0.78`).
- **`platform/viewer/ui.js` & `ui.css` & `index.html`**:
  - Unified `matchesCategory`/`normCat` across category chips, direction filters, and recent items; added `" · "` suffix fallback in `search()` so `"120 C Electrical · Room"` / `"Information Centre · Room"` resolve cleanly.
  - Clicking a category chip (or `All`) in Directions mode now opens the category bottom popup drawer (`showCategoryList` / `showCategoryDirectory`) and populates `S.from` / `S.to` on item tap.
  - Added `sdk` and `is_facility` on `goFacility` `poiLike` objects, bumped script cache-busting tags (`?v=20261203navfix1`) in `index.html`.
  - Normalized category pill filtering (`matchesCat`) and cleared `S.filter` + marker highlights on `×` (`sheetClose` / `btnClearQ`).
  - Added `renderAc` listing **Recent** + **All** POIs when clicking the main search bar.
  - Added `#btnAmenities` (`signpost` icon) above `#btnMe` (`my_location`) in `index.html`, with `.ctrls` positioned at `bottom: calc(var(--sheetH, 0px) + 14px); z-index: 35` so both buttons stay above the bottom sheet.
  - Upgraded the **Facilities** tab to a 2-step **Explore Nearby** UI (search + 3-column category grid → distance-sorted results with `m · min`).
  - Hid `.zoomg` controls and added `mp-sheet-shift` (`translateY(-14vh)`) when category sheets open.

---

## 4. Notes for Next Steps
- **Matterport Dollhouse Zoom:** Matterport Showcase SDK does not expose `Camera.zoomTo/zoomBy` in `mode.dollhouse` (Panorama mode only).
- **POI Photos:** `navme_media` in `navme-2.0-dev` currently only has the Matterport space URL (`kQBN52JqFE9`); import or upload POI photos to `navme_media` to display them under POI addresses.
