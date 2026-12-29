# NavMe 2.1

Monorepo containing the NavMe wayfinding platform and dashboard.

```
navme-2.1/
├── platform/   FastAPI API + viewer + admin + pipeline (port 8780)
└── dashboard/  Vite dashboard + UNC Charlotte viewer (port 3001)
```

## Quick start

```bash
cp .env.example .env   # fill in your secrets once
make setup             # Python venv + npm install
```

Then in two terminals:

```bash
make dev-platform      # API on http://127.0.0.1:8780
make dev-dashboard     # dashboard on http://localhost:3001, 2D on :5173, 3D on :5174
```

For the dashboard and both sub-apps, run `npm run ensure:subdeps` from
`dashboard/` once before starting them. On Windows, install the platform
dependencies from `platform/` and run the API there:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e pipeline -e api pytest
$env:VIEWER_DIR = 'viewer'
$env:ADMIN_DIR = 'admin'
$env:FLOORPLAN_DIR = 'floorplans/student-union'
.venv\Scripts\python.exe -m uvicorn wayfinding_api.main:app --app-dir api --host 127.0.0.1 --port 8780
```

Open the [dashboard UNC Charlotte viewer](http://localhost:3001/unc-charlotte)
for the 3D campus experience and [Spatial Studio](http://localhost:3001/access)
for the dashboard. The [FastAPI viewer](http://localhost:8780/unc-charlotte)
has a separate entry point and serves `platform/viewer/`.

## Shared config

For frontend-only development, run `npm ci` and `npm run dev:dashboard`
from `dashboard/`, then open **http://localhost:3001/**. The campus viewer
uses the hosted public map API through Vite; an internet connection is required.
To use your own running platform API, set
`WAYFINDING_API_ORIGIN=http://127.0.0.1:8780` in `dashboard/.env` and restart Vite.

Keep the local settings in the ignored root `.env`. Both app directories
read their own `.env` path, which can link to the root file:

- `platform/.env → ../.env` — read by the FastAPI settings loader
- `dashboard/.env → ../.env` — read by Vite (uses `VITE_`-prefixed vars)

On Windows, if the checkout omitted the symlinks, create links to the root
file before starting the apps. With hard links, update the file in place or
recreate the links if an editor replaces the file. Keep credentials with
private access out of `VITE_` variables.

## Platform

See `platform/README.md` for pipeline, Docker, and deployment docs.

## Dashboard

See the [dashboard deployment guide](dashboard/DEPLOYMENT.md) and
[UNC Charlotte campus overview](dashboard/public/wayfinding/navme-campus/README.md).
For the five-commit handoff through `3d2d298`, use the
[meeting brief](docs/uncc-meeting-brief.md), [code change review](docs/uncc-change-review.md)
and [documentation inventory](docs/uncc-documentation-inventory.md).
