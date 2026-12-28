import path from 'node:path';
import {localMeshSave} from './scripts/local-mesh-save.mjs';
import {configureDashboardStorage} from './scripts/dashboard-storage.mjs';
import {campusImagery} from './server/campus-imagery.js';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const bodyStr = Buffer.concat(chunks).toString();
  return JSON.parse(bodyStr);
}

function proxyRemoteFilePlugin(routePath, pluginName) {
  return {
    name: pluginName,
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = req.url?.split('?')[0] ?? '';
        if (urlPath !== routePath || req.method !== 'POST') {
          return next();
        }
        let parsed;
        try {
          parsed = await readJsonBody(req);
        } catch {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Invalid JSON');
          return;
        }
        const targetUrl = parsed?.url;
        if (typeof targetUrl !== 'string' || !/^https?:\/\//i.test(targetUrl)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Expected { "url": "https://..." }');
          return;
        }
        try {
          const r = await fetch(targetUrl, { headers: { 'User-Agent': 'vite-media-fetch/1.0' } });
          const buf = Buffer.from(await r.arrayBuffer());
          const ct = r.headers.get('content-type') || 'application/octet-stream';
          res.statusCode = r.status;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', ct);
          res.setHeader('Content-Length', String(buf.length));
          res.end(buf);
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(e instanceof Error ? e.message : String(e));
        }
      });
    },
  };
}

/** POST /api/mp-floorplan { "url": "https://..." } — fetch floorplan image server-side (CORS bypass). */
function mpFloorplanProxyPlugin() {
  return proxyRemoteFilePlugin('/api/mp-floorplan', 'mp-floorplan-proxy');
}

/** POST /api/media-fetch { "url": "https://..." } — fetch media bytes for PNG download (CORS bypass). */
function mediaFetchProxyPlugin() {
  return proxyRemoteFilePlugin('/api/media-fetch', 'media-fetch-proxy');
}

/** GET /api/translate-google?... — proxy Google gtx to reduce browser IP rate-limits. */
function googleTranslateProxyPlugin() {
  return {
    name: 'google-translate-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const urlPath = rawUrl.split('?')[0] ?? '';
        if (urlPath !== '/api/translate-google' || req.method !== 'GET') {
          return next();
        }
        const qs = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1) : '';
        const params = new URLSearchParams(qs);
        const q = params.get('q');
        const sl = params.get('sl') || 'en';
        const tl = params.get('tl');
        if (!q || !tl) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Expected q and tl query params');
          return;
        }
        try {
          const target = new URL('https://translate.googleapis.com/translate_a/single');
          target.searchParams.set('client', 'gtx');
          target.searchParams.set('sl', sl);
          target.searchParams.set('tl', tl);
          target.searchParams.set('dt', 't');
          target.searchParams.set('q', q);
          const r = await fetch(target.toString(), {
            headers: { 'User-Agent': 'navme-vite-translate/1.0' },
          });
          const body = await r.text();
          res.statusCode = r.status;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', r.headers.get('content-type') || 'application/json');
          res.end(body);
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(e instanceof Error ? e.message : String(e));
        }
      });
    },
  };
}

/** GET /api/matterport/tags?modelId=… — list Matterport Mattertags (Model API; server secrets). */
/**
 * Mints short-lived signed mesh URLs for a Matterport model.
 * The token pair stays here; the browser only ever sees the signed CDN link.
 */
function matterportMeshesProxyPlugin() {
  return {
    name: 'matterport-meshes-proxy',
    async configureServer(server) {
      try {
        const { loadEnv } = await import('vite');
        const env = loadEnv(server.config.mode, __dirname, '');
        for (const key of ['MATTERPORT_TOKEN_ID', 'MATTERPORT_TOKEN_SECRET']) {
          if (env[key] && !process.env[key]) process.env[key] = env[key];
        }
      } catch {
        /* */
      }

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const urlPath = rawUrl.split('?')[0] ?? '';
        const isList = urlPath === '/api/matterport/matterpak-models';
        const isMeshes = urlPath === '/api/matterport/meshes';
        if ((!isList && !isMeshes) || req.method !== 'GET') {
          return next();
        }
        const qs = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1) : '';
        const modelId = new URLSearchParams(qs).get('modelId') || '';
        try {
          const api = await import(
            pathToFileURL(path.join(__dirname, 'server/matterport-model-api.js')).href
          );
          const body = isList
            ? { models: await api.fetchMatterpakModels() }
            : await api.fetchModelMeshAssets(modelId);
          res.statusCode = 200;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', 'application/json');
          // Signed links expire — never let a proxy hand back a stale one.
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(body));
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
        }
      });
    },
  };
}

// Keep shared links (including meeting-point fragments) intact at the public root.
function publicHome(html) {
  const defaults = '<script>(function(){var u=new URL(location.href);for(var [key,value] of Object.entries({mp:"1",b:"uncc-main-campus",tourProvider:"navme"})){if(!u.searchParams.has(key))u.searchParams.set(key,value)}history.replaceState(history.state,"",u)})();</script>';
  return html.replace('<head>', '<head>' + defaults);
}

function spaWayfindingDevFallbackPlugin() {
  return {
    name: 'spa-wayfinding-dev-fallback',
    configureServer(server) {
      server.middlewares.use(campusImagery);
      // Vite's public middleware serves files, not directory indexes. Resolve
      // this standalone page before the dashboard SPA fallback handles it.
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url || '/', 'http://localhost');
        if ((req.method === 'GET' || req.method === 'HEAD') &&
            (url.pathname === '/navmesh-editor' || url.pathname === '/navmesh-editor/')) {
          req.url = '/navmesh-editor/index.html' + url.search;
        }
        next();
      });
      // Local panorama replacements activate only after the importer validates them.
      const replacementFile=path.resolve(__dirname,'../platform/var/data/panorama-replacement.json');
      const replacement=()=>{try{const data=JSON.parse(fs.readFileSync(replacementFile,'utf8'));return data.complete === true && data.modelId === '4Lo8wcNHtxM' && data.geometryModelId === 'kQBN52JqFE9' && data.scans === 3668 && data.faces === 22008 ? data : null;}catch{return null;}};
      server.middlewares.use((req,res,next)=>{
        const pathname=(req.url||'').split('?')[0];
        if(!pathname.startsWith('/__navme-panoramas/'))return next();
        const data=replacement(),suffix=pathname.slice('/__navme-panoramas/'.length);
        if(!data||!/^tiles\/\d+\/1\/[frblud]0_0\.webp$/.test(suffix)){res.statusCode=404;res.end();return;}
        const file=path.resolve(data.assetRoot,suffix);
        if(!file.startsWith(path.resolve(data.assetRoot)+path.sep)||!fs.existsSync(file)){res.statusCode=404;res.end();return;}
        res.setHeader('Content-Type','image/webp');res.setHeader('Cache-Control','public, max-age=3600');
        fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
      });
      const viewerDir = path.resolve(__dirname, 'public', 'wayfinding');
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.navmesh': 'application/octet-stream' };
      server.middlewares.use((req, res, next) => {
        const raw = req.url || '';
        const pathOnly = raw.split('?')[0];
        const home = pathOnly === '/' || pathOnly === '/index.html';
        const shortUncc = pathOnly === '/uncc' || pathOnly === '/uncc/';
        // A direct visit to a shared POI link must load the same viewer as the campus home.
        const shortUncCharlotte = /^\/unc-charlotte(?:\/[^/.]+)?\/?$/.test(pathOnly);
        if (!['GET','HEAD'].includes(req.method) || !(home || shortUncc || shortUncCharlotte || pathOnly === '/wayfinding' || pathOnly.startsWith('/wayfinding/'))) return next();
        const suffix = home || shortUncc || shortUncCharlotte || pathOnly === '/wayfinding' || pathOnly === '/wayfinding/' ? 'index.html' : pathOnly.slice('/wayfinding/'.length);
        const file = path.resolve(viewerDir, suffix);
        if (!file.startsWith(viewerDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.statusCode = 404; res.end('Wayfinding asset not found'); return; }
        res.statusCode = 200; res.setHeader('Content-Type', mime[path.extname(file).toLowerCase()] || 'application/octet-stream');
        let body = fs.readFileSync(file);
        if (suffix === 'index.html') {
          // Keep all viewer requests on the same origin. The public API proxy
          // below selects the hosted publication or an explicitly configured API.
          const bootstrap = '<script>window.WF_CONFIG={apiBase:"/api/v1/public/",venue:"all",building:"uncc-main-campus"};(function(){var u=new URL(location.href);if(u.pathname!=="/uncc"&&u.pathname!=="/uncc/"&&u.pathname!=="/unc-charlotte"&&u.pathname!=="/unc-charlotte/"&&!u.searchParams.has("mp")){u.searchParams.set("mp","1");u.searchParams.set("b","uncc-main-campus");history.replaceState(null,"",u.toString());}})();</script>';
          body = Buffer.from(body.toString()
            .replace('<base href="/">', '<base href="/wayfinding/">')
            .replace('<head>', '<head>' + bootstrap));
        }
        if(suffix==='navme-campus/index.html'){
          const data=replacement();
          if(!data && process.env.MATTERPORT_TOKEN_ID && process.env.MATTERPORT_TOKEN_SECRET &&
              ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){
            body=Buffer.from(body.toString().replace('<script src="./player.js',
              '<script>window.NAVME_HD_BASE="/__campus-hd/";</script><script src="./player.js'));
          }
          if(data){
            const config=JSON.stringify({panoramaBase:'/__navme-panoramas/',panoramaSourceModelId:data.modelId}).replace(/</g,'\\u003c');
            body=Buffer.from(body.toString().replace('<script src="./player.js', '<script>Object.assign(window.NAVME_TOUR_CONFIG,'+config+');</script><script src="./player.js'));
          }
        }
        res.end(home ? publicHome(body.toString()) : body);
      });
    },
  };
}

function matterportTagsProxyPlugin() {
  return {
    name: 'matterport-tags-proxy',
    async configureServer(server) {
      // Load MATTERPORT_* from app .env into process.env for the helper.
      try {
        const { loadEnv } = await import('vite');
        const env = loadEnv(server.config.mode, __dirname, '');
        for (const key of ['MATTERPORT_TOKEN_ID', 'MATTERPORT_TOKEN_SECRET']) {
          if (env[key] && !process.env[key]) process.env[key] = env[key];
        }
      } catch {
        /* */
      }

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const urlPath = rawUrl.split('?')[0] ?? '';
        if (urlPath !== '/api/matterport/tags' || req.method !== 'GET') {
          return next();
        }
        const qs = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1) : '';
        const modelId = new URLSearchParams(qs).get('modelId') || '';
        try {
          const { fetchModelWithMattertags, normalizeMattertag } = await import(
            pathToFileURL(path.join(__dirname, 'server/matterport-model-api.js')).href
          );
          const model = await fetchModelWithMattertags(modelId);
          const tags = model.mattertags.map(normalizeMattertag).filter((t) => t.id);
          res.statusCode = 200;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              modelId: model.id,
              modelName: model.name,
              tags,
            }),
          );
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
        }
      });
    },
  };
}

export default defineConfig(({ mode,command }) => {
  if(command==='serve')configureDashboardStorage(__dirname,mode);
  const env = loadEnv(mode, __dirname, '');
  // Frontend-only development uses the same public publication as the hosted
  // viewer. Backend developers can opt into their own API without mixed sources.
  const publicApiOrigin = env.WAYFINDING_API_ORIGIN || 'https://wayfinding.navme.space';
  const target = new URL(publicApiOrigin);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password ||
      target.pathname !== '/' || target.search || target.hash) {
    throw new Error('WAYFINDING_API_ORIGIN must be an HTTP(S) origin, e.g. http://127.0.0.1:8780');
  }
  return {
  worker: { format: 'es' },
  plugins: [
    localMeshSave(),
    {name:'local-campus-textures',async configureServer(server){
      const {serveCampusTextures}=await import('./scripts/campus-paks.mjs');
      serveCampusTextures(server);
    }},
    {name:'photo-locator-hosted-config',writeBundle(){
      const endpoint = process.env.VITE_PHOTO_LOCATE_URL || '';
      if(endpoint && new URL(endpoint).protocol !== 'https:') throw new Error('Hosted photo locator must use HTTPS');
      fs.writeFileSync(path.resolve(__dirname,'dist/wayfinding/photo-locator-config.js'),
        'window.WF_PHOTO_LOCATE_URL='+JSON.stringify(endpoint)+';\n');
    }},
    {name:'scanpoint-save-entry',configureServer(server){
      server.middlewares.use((req,res,next)=>{
        if(req.url?.split('?')[0]==='/scanpoint-save.js')req.url='/src/scanpoint-save.js';
        next();
      });
    }},
    mpFloorplanProxyPlugin(),
    mediaFetchProxyPlugin(),
    googleTranslateProxyPlugin(),
    matterportTagsProxyPlugin(),
    matterportMeshesProxyPlugin(),
    spaWayfindingDevFallbackPlugin(),
    {
      name: 'spa-production-fallbacks',
      closeBundle() {
        const distDir = path.join(__dirname, 'dist');
        const indexHtml = path.join(distDir, 'index.html');
        if (!fs.existsSync(indexHtml)) return;
        // Render/Cloudflare: missing SPA paths should still serve the app shell.
        fs.copyFileSync(indexHtml, path.join(distDir, '404.html'));
        // Explicit copies help hosts that do not apply render.yaml rewrites for /access.
        for (const dir of ['access', 'access/studio', 'media', 'analytics']) {
          const targetDir = path.join(distDir, dir);
          fs.mkdirSync(targetDir, { recursive: true });
          fs.copyFileSync(indexHtml, path.join(targetDir, 'index.html'));
        }
        const viewer = fs.readFileSync(path.join(distDir,'wayfinding','index.html'),'utf8');
        fs.writeFileSync(indexHtml,publicHome(viewer));
        // Keep the short public UNCC URL independent of dashboard fallback
        // rules. The viewer keeps /uncc in the address bar and resolves its
        // own route parameters through WF_ROUTE_ALIASES.
        const unccDir = path.join(distDir, 'uncc');
        fs.mkdirSync(unccDir, { recursive: true });
        fs.copyFileSync(path.join(distDir, 'wayfinding', 'index.html'), path.join(unccDir, 'index.html'));
        const canonicalDir = path.join(distDir, 'unc-charlotte');
        fs.mkdirSync(canonicalDir, { recursive: true });
        fs.copyFileSync(path.join(distDir, 'wayfinding', 'index.html'), path.join(canonicalDir, 'index.html'));
        const logo = path.join(__dirname, 'public', 'NavMe_wb.png');
        if (fs.existsSync(logo)) {
          fs.copyFileSync(logo, path.join(distDir, 'favicon.ico'));
        }
      },
    },
  ],
  resolve: {
    dedupe: ['three'],
  },
  optimizeDeps: {
    exclude: ['recast-navigation', '@recast-navigation/core', '@recast-navigation/generators', '@recast-navigation/three'],
    include: ['@mkkellogg/gaussian-splats-3d'],
  },
  /** Always load `.env` from this app folder, even if the shell cwd is elsewhere. */
  envDir: __dirname,
  server: {
    // Keep raw architectural source documents and intermediate exports local.
    watch: {ignored: ['**/campus.local/**']},
    fs: {deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/campus.local/plans/**', '**/campus.local/drawings.json']},
    port: 3001,
    /** If 3001 is taken, exit instead of hopping ports — avoids "failed to fetch" when the app/proxy origin doesn't match. */
    strictPort: true,
    https: false,
    proxy: {
      '/api/v1/public/': {
        target: target.origin,
        changeOrigin: true,
      },
      '/api/photo-localize': {target:'http://127.0.0.1:8793',rewrite:()=>'/localize'},
      '/2d': {
        target: 'http://127.0.0.1:5173',
        changeOrigin: true,
      },
      '/3d-view': {
        target: 'http://127.0.0.1:5174',
        changeOrigin: true,
      },
      '/api/multiset': {
        target: 'https://api.multiset.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/multiset/, ''),
        secure: true,
      },
      // Proxy to bypass S3 CORS for mesh downloads
      '/s3-proxy': {
        target: 'https://prod-multiset.s3-accelerate.amazonaws.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/s3-proxy/, ''),
        secure: true,
      },
    },
  },
  build: {
    target: 'esnext',
    rollupOptions:{
      preserveEntrySignatures:'exports-only',
      input:{index:path.resolve(__dirname,'index.html'),scanpointSave:path.resolve(__dirname,'src/scanpoint-save.js')},
      output:{entryFileNames:chunk=>chunk.name==='scanpointSave'?'scanpoint-save.js':'assets/[name]-[hash].js'}
    },
  },
  };
});
