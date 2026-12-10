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

## Shared hosting after pushing

Deploy **one free Python web service** from the GCU repository using `deployment.json`. Its `maps.json` registry includes GCU and UNCC, with separate index manifests from the existing NavMe 2.0 storage bucket. The build verifies the downloads and prepares disk-backed arrays plus a compact lookup index. At runtime it retains only one active campus matcher; requests specify the `building` slug. No app database settings change.

1. Push the shared-service commit manually. Render auto-deploys the linked `main` branch.
2. Verify `/health` returns both campus slugs in `maps`.
3. Set **both static sites'** `VITE_PHOTO_LOCATE_URL` to the actual shared service's `https://.../localize` URL and rebuild them.
4. Add any custom frontend origins to `PHOTO_ALLOWED_ORIGINS`; wildcard origins are rejected.
5. For a new map, generate and upload its index, add its slug/manifest URL to `maps.json` (or the `PHOTO_MAPS` JSON environment variable), and redeploy the matching service. Unknown slugs are rejected; the browser cannot supply arbitrary index URLs.

No index downloads or feature matching run in the phone's browser. Photos are processed in memory, request size/rate are bounded, and one job is admitted at a time. This free deployment is a trial: it can sleep after inactivity, first requests can time out during wake-up, and resource/concurrent-user performance must be measured on Render. Local timing is not a production guarantee.

The generated matching data is ignored by Git. A static-site-only push cannot provision the Python service. If no HTTPS endpoint is configured, manual starting-point selection remains available.

## Validation

Cropped, brightness-adjusted and recompressed panorama samples matched their source scan IDs. Blank photos were rejected. Hosted dependency tests cover health, CORS preflight, wrong-origin rejection, wrong-campus rejection and matching. Viewer regression tests cover scan selection, floor-safe fallback, retaining the destination and discarding stale results. These are reference-image checks, not a field-accuracy guarantee.
