import { matterportAuthHeader } from './matterport-model-api.js';

const models = new Map([
  ['uncc-main-campus', 'kQBN52JqFE9'],
  ['8844-craver-rd', 'kqzB666qJuL'],
  ['uncc-lift-ramp', 'aiYgdHWfRVo'],
]);
const roots = 'https://kzpvhzyefdtrtidrbuxb.supabase.co/storage/v1/object/public/navme-maps-assets/';
const indexes = new Map();
const faces = new Map();
const inflight = new Map();
let bytes = 0;

async function indexFor(model) {
  const cached = indexes.get(model);
  if (cached?.expires > Date.now()) return cached.promise;
  const promise = (async () => {
    const response = await fetch('https://api.matterport.com/api/models/graph', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: matterportAuthHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'query Campus($id: ID!) { model(id:$id) { locations { id panos { rotation { x y z w } skybox(resolution:"2k") { status children } } } } }',
        variables: { id: model },
      }),
    });
    if (!response.ok) throw Error('Model API unavailable');
    const {data} = await response.json();
    const index = new Map();
    for (const location of data.model.locations) {
      const box = location.panos[0]?.skybox;
      if (box?.status === 'available' && box.children?.length === 6)
        index.set(location.id, {urls:box.children,rotation:location.panos[0].rotation});
    }
    return index;
  })();
  indexes.set(model, {promise, expires: Date.now() + 5 * 60000});
  try { return await promise; }
  catch (error) { indexes.delete(model); throw error; }
}

async function loadFace(model, scan, face) {
  const key = [model, scan, face].join('/');
  if (faces.has(key)) {
    const hit = faces.get(key);
    faces.delete(key);
    faces.set(key, hit);
    return hit;
  }
  if (inflight.has(key)) return inflight.get(key);
  const pending = (async () => {
    const urls = (await indexFor(model)).get(scan)?.urls;
    const number = 'ufrbld'.indexOf(face);
    const link = urls?.find(value => new URL(value).pathname.endsWith('_skybox' + number + '.jpg'));
    if (!link) throw Error('Unknown scan');
    const url = new URL(link);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.matterport.com')) throw Error('Invalid image host');
    const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(15000)});
    if (response.status === 403) indexes.delete(model);
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error('Missing face');
    const image = Buffer.from(await response.arrayBuffer());
    faces.set(key, image);
    bytes += image.length;
    while (bytes > 96 * 1024 * 1024) {
      const oldest = faces.keys().next().value;
      bytes -= faces.get(oldest).length;
      faces.delete(oldest);
    }
    return image;
  })();
  inflight.set(key, pending);
  try { return await pending; } finally { inflight.delete(key); }
}

export function parseTile(path) {
  const match = /^\/__campus-hd\/([a-z0-9-]+)\/([a-zA-Z0-9]{25})\/(\d{1,4})\/(full|[123])\/([frblud])([0-3])_([0-3])\.webp$/.exec(path);
  if (!match) return null;
  const [,source,scan,tile,level,face,row,col] = match;
  const model = models.get(source);
  const side = level === 'full' ? 1 : 2 ** (Number(level)-1);
  if (!model || +row >= side || +col >= side) return null;
  const folder = source === 'uncc-main-campus' ? source + '/v1' : 'mapsets/uncc-kit/v1/' + source;
  const base = roots + folder + '/tiles/' + tile.padStart(3,'0') + '/1/' + face + '0_0.webp';
  return {model,scan,face,level,side,row:+row,col:+col,base};
}

export async function campusImagery(req,res,next) {
  if (!req.url.startsWith('/__campus-hd/')) return next();
  const path=req.url.split('?')[0];
  const tile = parseTile(path);
  const model = models.get(/^\/__campus-hd\/([a-z0-9-]+)\/rotations.json$/.exec(path)?.[1]);
  if ((!tile && !model) || req.method !== 'GET' || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      || req.headers['sec-fetch-site'] === 'cross-site') {
    res.writeHead(404).end(); return;
  }
  if (model) {
    try {
      const index=await indexFor(model);
      const rotations=Object.fromEntries(Array.from(index,([id,item])=>[id,item.rotation]));
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, max-age=3600'})
        .end(JSON.stringify(rotations));
    } catch { res.writeHead(503).end(); }
    return;
  }
  const {scan,face,level,side,row,col,base} = tile;
  if (level === '1') {
    res.writeHead(302,{Location:base,'Cache-Control':'private, max-age=3600'}).end();
    return;
  }
  try {
    const image = await loadFace(tile.model,scan,face);
    let body = image;
    if (level !== 'full') {
      const {default:sharp} = await import('sharp');
      const size = 2048 / side;
      body = await sharp(image).extract({left:col*size,top:row*size,width:size,height:size})
        .resize(512,512).webp({quality:90,effort:1}).toBuffer();
    }
    res.writeHead(200,{'Content-Type':level === 'full'?'image/jpeg':'image/webp',
      'Cache-Control':'private, max-age=86400'}).end(body);
  } catch {
    // The player retains its loaded parent tile on a failed refinement.
    res.writeHead(503,{'Cache-Control':'no-store'}).end();
  }
}
