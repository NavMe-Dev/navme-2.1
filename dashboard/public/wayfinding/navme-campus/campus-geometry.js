import * as THREE from './vendor/three.module.min.js';

export function campusGeometry(t,box,buffer,low){
    const n=low?t.lod:t.n,indices=low?t.indices:0;
    if(buffer.byteLength!==9*n+4*indices)throw new Error('Invalid tile '+t.id);
    const packed=new Uint16Array(buffer,0,n*3),xyz=new Float32Array(n*3);
    for(let j=0;j<3;j++){
      const scale=(t.max[j]-t.min[j])/65535;
      for(let i=j;i<xyz.length;i+=3)xyz[i]=t.min[j]+scale*packed[i];
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(xyz,3));
    g.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(buffer,6*n,3*n),3,true));
    if(low)g.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer.slice(9*n)),1));
    else{let offset=0;t.groups.forEach(([,count],i)=>{g.addGroup(offset,count,i);offset+=count;});}
    g.boundingBox=box;g.computeBoundingSphere();
    return g;
}

export function frameCampusOverview(camera,orbit,bounds,boxes){
    const target=bounds.getCenter(new THREE.Vector3());
    const diagonal=bounds.getSize(new THREE.Vector3()).length();
    orbit.target.copy(target);
    camera.position.copy(target).addScaledVector(new THREE.Vector3(.55,-.83,.7).normalize(),diagonal*.94/Math.min(1,camera.aspect));
    for(let pass=0;pass<4;pass++){
      orbit.update();camera.updateMatrixWorld();
      const rect=new THREE.Box2();
      for(const box of boxes)for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
        const p=new THREE.Vector3(x,y,z).project(camera);rect.expandByPoint(new THREE.Vector2(p.x,p.y));
      }
      const offset=camera.position.clone().sub(orbit.target),halfHeight=offset.length()*Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
      const center=rect.getCenter(new THREE.Vector2()),size=rect.getSize(new THREE.Vector2());
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0),center.x*halfHeight*camera.aspect);
      orbit.target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1),center.y*halfHeight);
      camera.position.copy(orbit.target).addScaledVector(offset,THREE.MathUtils.clamp(Math.max(size.x/1.78,size.y/1.48),.78,1.35));
    }
    orbit.update();
}
