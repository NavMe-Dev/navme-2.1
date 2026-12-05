# Render static site

For the existing `navme-2.1` service linked to repository branch `main`:

- Root Directory: leave blank (repository root).
- Build Command: `cd dashboard && npm ci && npm run build`
- Publish Directory: `dashboard/dist`
- Node version: 20 or newer.

The production build includes the dashboard plus 2D/3D editors and the public
viewer at `/wayfinding/index.html?mp=1&b=uncc-main-campus&tourProvider=navme`.
The viewer uses the existing public API at `https://wayfinding.navme.space/api/v1/public/`.
Local Vite development overrides that API with localhost:8780.
Do not upload Matterport token secrets or service-role keys to static assets.

Configure rewrites, if needed, with `/wayfinding` -> `/wayfinding/index.html`
before a catch-all `/*` -> `/index.html`. Use the explicit index.html URL above
when testing without rewrite rules. `/access/index.html` is emitted by the build.

NavMe browsing uses hosted panorama/cloud assets. The local `navme-campus`
wrapper supplies the initial overview labels and on-demand cloud detail.
Matterport preparation requires a functioning connection to its service and
a client SDK key permitted on the deployed hostname.
