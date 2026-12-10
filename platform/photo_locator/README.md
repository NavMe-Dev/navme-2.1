# Camera-based route starting point

The target inside the From field opens the rear-camera capture picker on supported phones (an image picker on desktop). A compressed photo is matched against this campus's panorama faces. A successful match becomes `Your location · Scan N`; the viewer moves there and uses that scan as the route origin, preserving the destination and accessibility choice.

This estimates a nearby **scan position**, not a precise physical device pose. It is not continuous tracking or calibrated 6DoF VPS. Real on-site photos under changing lighting need field validation. Low-detail, geometrically inconsistent, and competing distant/floor matches are rejected. Photos remain in memory and are not stored.

## Local setup

Python needs OpenCV, NumPy and Pillow. The hosted requirements additionally include Flask and Gunicorn. The prepared development index is under `platform/var/data/` and is intentionally ignored by Git.

Run these in separate terminals:

```sh
npm run dev:photo-locator --prefix dashboard
npm run dev --prefix dashboard
```

GCU uses locator port 8792 and dashboard 3002. UNCC uses locator port 8793 and dashboard 3001. Each dashboard proxies `/api/photo-localize` to its own service. The existing read-only application API is unchanged.

To rebuild an index from local source assets:

```sh
python3 platform/photo_locator/server.py --build \
  --building CAMPUS --assets /path/to/assets --index /path/to/index.npz
```

`CAMPUS` is `gcu` or `uncc-main-campus`. The builder accepts `scans.json` or `meta.json`. When replacement panoramas include `registration.json`, it uses original mesh coordinates by scan ID. GCU has 990 scans; UNCC has 3,668.

## Hosting after pushing

A Render static site cannot run the matcher. Create a **separate Python web service** for each campus using the exact build command, start command, environment values and health path in `deployment.json`. Select a compute plan with enough memory for that campus index; no service or paid plan is created by this file.

The matching indexes have been uploaded to the existing NavMe 2.0 bucket (`kzpvhzyefdtrtidrbuxb`, `navme-maps-assets`). The build downloads the appropriate campus manifest and verifies every chunk's size and SHA-256 hash. No storage credential is required by the hosted app. No app database settings change.

Once the service is live:

1. Verify `/health` reports `ready: true` and the correct campus.
2. Set the **static site's** `VITE_PHOTO_LOCATE_URL` to that service's actual `https://.../localize` URL.
3. Rebuild the static site. Its generated `wayfinding/photo-locator-config.js` contains that HTTPS URL.
4. If using a custom domain, include its exact origin in the matcher's `PHOTO_ALLOWED_ORIGINS`. The service allows only the configured origins, limits request size and request rate, and admits one matching job at a time.
5. Test a real on-site phone photo and verify the starting scan/floor before relying on it for navigation.

Do not configure a hosted browser to use localhost. Without a deployed service and the static site's endpoint setting, hosted camera positioning remains unavailable; manual starting-point selection still works. A Git push alone does not provision this service.

## Validation

Cropped, brightness-adjusted and recompressed panorama samples matched their source scan IDs. Blank photos were rejected. Hosted dependency tests cover health, CORS preflight, wrong-origin rejection, wrong-campus rejection and matching. Viewer regression tests cover scan selection, floor-safe fallback, retaining the destination and discarding stale results. These are reference-image checks, not a field-accuracy guarantee.
