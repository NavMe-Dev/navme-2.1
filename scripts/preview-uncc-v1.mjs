import http from 'node:http';
import { readFileSync } from 'node:fs';

// The existing campus server supplies assets and APIs. Serve the committed
// playback files directly so local preview uses the same code as the site.
const files = new Map(['ui.js','mp_preview.js','navme-campus/player.js',
  'navme-campus/surface-travel.js','navme-campus/travel-motion.js'].map(name => [
  '/wayfinding/' + name, readFileSync(new URL('../dashboard/public/wayfinding/' + name, import.meta.url))
]));
http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === '/navme-maps') {
    response.writeHead(302, { location: '/uncc' }).end();
    return;
  }
  const script = files.get(url.pathname);
  if (script) {
    response.writeHead(200, { 'Content-Type':'text/javascript', 'Cache-Control':'no-cache' }).end(script);
    return;
  }
  const upstream = http.request({ hostname:'127.0.0.1', port:3004, path:request.url,
    method:request.method, headers:{ ...request.headers, host:'127.0.0.1:3004' } }, incoming => {
    response.writeHead(incoming.statusCode, incoming.headers);
    incoming.pipe(response);
  });
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502);
    response.end('Campus server unavailable');
  });
  request.pipe(upstream);
}).listen(3010, '127.0.0.1');
