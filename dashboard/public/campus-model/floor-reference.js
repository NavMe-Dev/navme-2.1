import * as THREE from '../wayfinding/navme-campus/vendor/three.module.min.js';
import {loadTriple} from '../wayfinding/navme-campus/triple-overview.js';

const localBase = '/campus.local/surface/';

async function localSource(source) {
  const response = await fetch(localBase + 'overview-' + source.side + '.gz');
  if (!response.ok) throw Error('Missing local MatterPak surface for ' + source.name);
  let bytes = await response.arrayBuffer();
  const header = new Uint8Array(bytes, 0, 2);
  if (header[0] === 31 && header[1] === 139) {
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const view = new DataView(bytes);
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  const linear = Uint8Array.from({length:256}, (_, i) => Math.round(255 * new THREE.Color(i/255,0,0).convertSRGBToLinear().r));
  let cursor = 0;
  for (const tile of source.tiles) {
    const positions = new Float32Array(tile.vertices * 3);
    const colors = new Uint8Array(positions.length);
    for (let i = 0; i < positions.length; i += 3, cursor += 9) {
      for (let axis = 0; axis < 3; axis++) {
        positions[i+axis] = (tile.center[axis] + view.getInt16(cursor + axis*2, true)) / 1000;
        colors[i+axis] = linear[view.getUint8(cursor + 6 + axis)];
      }
    }
    const indices = new Uint16Array(tile.indices);
    for (let i = 0; i < indices.length; i++, cursor += 2) indices[i] = view.getUint16(cursor,true);
    if (!indices.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    group.add(new THREE.Mesh(geometry,material));
  }
  if (cursor !== bytes.byteLength || !group.children.length) throw Error('Invalid MatterPak overview for ' + source.name);
  return group;
}

export async function loadFloorReference(parent, planes) {
  let surface;
  // Stage the published map offscreen until all three registered sources are ready.
  try {
    const kit = await loadTriple(new THREE.Group());
    await kit.ready;
    surface = kit.group;
    if (surface.children.length !== 3 || surface.children.some(group => !group.children.length)) {
      throw Error('Incomplete combined map');
    }
  } catch (error) {
    console.warn('Using the locally registered MatterPak sources', error);
    const response = await fetch(localBase + 'scene.json');
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      throw Error('Could not load the combined map or the local three-source MatterPak cache. Reload to retry.');
    }
    const sources = await response.json();
    if (sources.length !== 3 || sources.some((source,i)=>source.side!==i)) throw Error('Incomplete local MatterPak cache');
    surface = new THREE.Group();
    surface.add(...await Promise.all(sources.map(localSource)));
  }
  // Same world transform as loadCombinedEditorSurface. Source matrices stay intact.
  surface.rotation.x = -Math.PI / 2;
  surface.name = 'MapMesh';
  const materials = new Map();
  surface.traverse(object => {
    if (!object.isMesh) return;
    const original = object.material;
    if (!materials.has(original)) {
      // The overview's custom RGB shader does not implement Three's clipping chunks.
      const material = original.isShaderMaterial
        ? new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide})
        : original;
      material.clippingPlanes = planes;
      materials.set(original,material);
    }
    object.material = materials.get(original);
  });
  parent.add(surface);
  surface.updateMatrixWorld(true);
  return surface;
}
