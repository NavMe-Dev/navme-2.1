// Three corresponding non-collinear landmarks define a rigid alignment in metres.
import * as THREE from '../maps/uncc-main-campus/vendor/three.module.min.js';
export function alignLandmarks(source, target, pivot) {
  function basis(points) {
    const x=points[1].clone().sub(points[0]), other=points[2].clone().sub(points[0]);
    if(x.length()<.15 || other.length()<.15)throw Error('Choose points farther apart.');
    x.normalize();
    const z=new THREE.Vector3().crossVectors(x,other);
    if(z.length()<.15 || z.length()/other.length()<.05)throw Error('Choose three landmarks that form a triangle.');
    z.normalize();
    return new THREE.Matrix4().makeBasis(x,new THREE.Vector3().crossVectors(z,x),z);
  }
  const rotation=basis(target).multiply(basis(source).transpose());
  const q=new THREE.Quaternion().setFromRotationMatrix(rotation);
  const translation=new THREE.Vector3();
  for(let i=0;i<3;i++)translation.add(target[i]).sub(source[i].clone().applyQuaternion(q));
  translation.divideScalar(3);
  const error=Math.sqrt(source.reduce((n,p,i)=>n+p.clone().applyQuaternion(q).add(translation).distanceToSquared(target[i]),0)/3);
  return {offset:translation.clone().add(pivot.clone().applyQuaternion(q)).sub(pivot).toArray(),
    rotation:new THREE.Euler().setFromQuaternion(q).toArray().slice(0,3).map(THREE.MathUtils.radToDeg),error};
}

// Apply the same pivot/rotation/offset used by the Mapset editor to a moving
// map scan point, producing coordinates in the reference map's system.
export function transformMapsetPoint(point, state) {
  const pivot=new THREE.Vector3(...(state.movingPivot||[0,0,0]));
  return new THREE.Vector3(...point)
    .sub(pivot)
    .applyEuler(new THREE.Euler(...(state.rotation||[0,0,0]).map(THREE.MathUtils.degToRad)))
    .add(pivot)
    .add(new THREE.Vector3(...(state.offset||[0,0,0])))
    .toArray();
}
