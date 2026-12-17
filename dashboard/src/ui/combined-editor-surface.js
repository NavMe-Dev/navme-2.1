import * as THREE from 'three';

// Published A+B+C tiles are already aligned in campus Z-up coordinates.
export async function loadCombinedEditorSurface(anchor) {
  const response = await fetch('/triple/travel/manifest.json', {cache:'no-store'});
  if (!response.ok) throw Error('Combined building manifest could not load ('+response.status+').');
  const tiles = await response.json();
  if (!Array.isArray(tiles) || !tiles.length) throw Error('Combined building manifest is empty.');
  const group = new THREE.Group();group.name='MapMesh';group.rotation.x=-Math.PI/2;
  const material = new THREE.MeshLambertMaterial({color:0xaeb4bc,side:THREE.DoubleSide});
  anchor.add(group);
  let next=0, failure=null;
  async function worker() {
    while(next<tiles.length && !failure) {
      const tile=tiles[next++];
      try {
        const url='/triple/travel/'+encodeURIComponent(tile.id)+'.bin.gz';
        let response=await fetch(url);
        if(!response.ok)response=await fetch(url,{cache:'reload'});
        if(!response.ok)throw Error('Combined building tile could not load ('+response.status+'). Retry opening the editor.');
        let buffer=await response.arrayBuffer();
        const signature=new Uint8Array(buffer,0,Math.min(2,buffer.byteLength));
        if(signature[0]===31 && signature[1]===139)buffer=await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        if(buffer.byteLength!==tile.n*6)throw Error('Invalid combined building tile: '+tile.id);
        const packed=new Uint16Array(buffer),positions=new Float32Array(tile.n*3);
        for(let axis=0;axis<3;axis++)for(let i=axis;i<positions.length;i+=3)positions[i]=tile.min[axis]+(tile.max[axis]-tile.min[axis])*packed[i]/65535;
        const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));geometry.computeVertexNormals();
        group.add(new THREE.Mesh(geometry,material));
        await new Promise(resolve=>setTimeout(resolve,0));
      }catch(error){failure=error;}
    }
  }
  await Promise.all(Array.from({length:4},worker));
  if(failure){group.removeFromParent();group.traverse(o=>o.geometry?.dispose());material.dispose();throw failure;}
  group.updateMatrixWorld(true);
  return group;
}
