// Keep compressed campus packages off the render thread. Only route tile
// positions and triangle indices cross back to WebGL, as transferable buffers.
const packages = new Map();
async function readPackage(url) {
  if (!packages.has(url)) {
    const read = fetch(url, {signal: AbortSignal.timeout(30000)}).then(async response => {
      if (!response.ok) throw Error('Campus geometry unavailable');
      const bytes = await response.arrayBuffer();
      const header = new Uint8Array(bytes, 0, 2);
      if (header[0] !== 31 || header[1] !== 139) return bytes;
      return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }).catch(error => { packages.delete(url); throw error; });
    packages.set(url, read);
  }
  return packages.get(url);
}
self.onmessage = async ({data: {tile, url, request}}) => {
  try {
    const buffer = await readPackage(url);
    const start = tile.offset, count = tile.lod;
    const end = start + 9 * count + 4 * tile.indices;
    if (end > buffer.byteLength) throw Error('Incomplete geometry package');
    const packed = new Uint16Array(buffer.slice(start, start + 6 * count));
    const positions = new Float32Array(packed.length);
    for (let axis = 0; axis < 3; axis++) {
      const scale = (tile.max[axis] - tile.min[axis]) / 65535;
      for (let i = axis; i < positions.length; i += 3) positions[i] = tile.min[axis] + scale * packed[i];
    }
    const indices = buffer.slice(start + 9 * count, end);
    self.postMessage({request, positions: positions.buffer, indices}, [positions.buffer, indices]);
  } catch (error) {
    self.postMessage({request, error: String(error.message || error)});
  }
};
