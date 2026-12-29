# Render static site

For the existing `navme-2.1` service linked to repository branch `main`:

- Root Directory: leave blank (repository root).
- Build Command: `cd dashboard && npm ci && npm run build`
- Publish Directory: `dashboard/dist`
- Node version: 20 or newer.

The build includes the dashboard, 2D and 3D sub-apps, public viewer, and
checked-in campus model assets. Use `/unc-charlotte` or `/uncc` for the
public viewer and `/access` for Spatial Studio. The explicit viewer URL
is `/wayfinding/index.html?mp=1&b=uncc-main-campus&tourProvider=navme`.
The viewer uses the existing public API at `https://wayfinding.navme.space/api/v1/public/`.
Local Vite development defaults to the same hosted API through its
`/api/v1/public/` proxy. Set `WAYFINDING_API_ORIGIN=http://127.0.0.1:8780`
to target the local platform.
Do not upload Matterport token secrets or service-role keys to static assets.

Configure rewrites, if needed, with `/wayfinding` -> `/wayfinding/index.html`
before a catch-all `/*` -> `/index.html`. Use the explicit index.html URL above
when testing without rewrite rules. `/access/index.html` is emitted by the build.

The NavMe player uses Esri World Imagery and registered campus geometry for
its public 3D overview. Panorama and cloud assets use their configured
hosts. Confirm availability of both static model assets and hosted imagery
when checking a deployment.
Matterport preparation requires a functioning connection to its service and
a client SDK key permitted on the deployed hostname.

The dashboard can use separate Supabase projects for application data and
media. Set both `VITE_STORAGE_SUPABASE_URL` and
`VITE_STORAGE_SUPABASE_ANON_KEY` for explicit media storage. In dev, Vite
can derive the pair from `.env.production` when the local application database
origin matches the published database origin. Other tenants require their
own explicit storage pair when using separate media storage.

See the [campus asset build commands](scripts/architecture.md) and
[change review](../docs/uncc-change-review.md).
