import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import config from '../vite.config.js';

function withOrigin(origin, run) {
  const previous = process.env.WAYFINDING_API_ORIGIN;
  process.env.WAYFINDING_API_ORIGIN = origin;
  try { return run(config({ mode: 'test' })); }
  finally {
    if (previous === undefined) delete process.env.WAYFINDING_API_ORIGIN;
    else process.env.WAYFINDING_API_ORIGIN = previous;
  }
}

test('frontend-only development uses the published API; backend development can opt into localhost', () => {
  withOrigin('', cfg => {
    assert.equal(cfg.server.proxy['/api/v1/public/'].target, 'https://wayfinding.navme.space');
    assert.equal(cfg.server.proxy['/api/v1/public/'].changeOrigin, true);
  });
  withOrigin('http://127.0.0.1:8780', cfg => {
    assert.equal(cfg.server.proxy['/api/v1/public/'].target, 'http://127.0.0.1:8780');
  });
  for (const origin of ['file:///tmp/api', 'https://example.com/api', 'https://user:pass@example.com']) {
    assert.throws(() => withOrigin(origin, () => {}), /WAYFINDING_API_ORIGIN/);
  }
});

test('local entry pages bootstrap against the same-origin API proxy and retain destination links', () => {
  withOrigin('', cfg => {
    const middleware = [];
    cfg.plugins.find(plugin => plugin.name === 'spa-wayfinding-dev-fallback')
      .configureServer({ middlewares: { use: fn => middleware.push(fn) } });
    for (const pathname of ['/', '/wayfinding/', '/unc-charlotte', '/unc-charlotte/union-theatre', '/unc-charlotte/union-theater', '/uncc']) {
      let body;
      const req = { url: pathname + '?to=library#meeting-point', method: 'GET' };
      const res = { setHeader() {}, end(value) { body = value.toString(); } };
      // Each request gets a fresh middleware cursor.
      let index = 0;
      const dispatch = () => { const fn = middleware[index++]; if (fn) fn(req, res, dispatch); };
      dispatch();
      assert.equal(res.statusCode, 200, pathname);
      const scripts = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
      const bootstrap = scripts.find(script => script.includes('window.WF_CONFIG='));
      assert.ok(bootstrap, pathname);
      let location = new URL('http://localhost:3001' + req.url);
      const context = { window: {}, URL, location,
        history: { replaceState(_state, _title, url) { location = new URL(url, location); } } };
      vm.runInNewContext(bootstrap, context);
      assert.equal(context.window.WF_CONFIG.apiBase, '/api/v1/public/');
      assert.equal(location.searchParams.get('to'), 'library');
      assert.equal(location.hash, '#meeting-point');
    }
  });
});
