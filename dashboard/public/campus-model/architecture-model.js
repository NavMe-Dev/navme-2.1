import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

// Read the packed, single-primitive glTF batches emitted by build-architecture.mjs.
export async function readModel(data,{id,overview=false,scan=false,editable=false,measured=scan||editable}){
  const len=new DataView(data).getUint32(12,true);
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,len)));
  const root=new T.Group();
  const part=i=>{const v=doc.bufferViews[i];return [data,28+len+v.byteOffset,v.byteLength]};
  function attr(i){
    const a=doc.accessors[i];
    const ctor={5121:Uint8Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
    const [buffer,start,bytes]=part(a.bufferView);
    return new T.BufferAttribute(new ctor(buffer,start,bytes/ctor.BYTES_PER_ELEMENT),bytes/ctor.BYTES_PER_ELEMENT/a.count,!!a.normalized);
  }
  const translations=new Map(),maps=new Map();
  for(const node of doc.nodes)if(node.translation){
    for(const child of node.children)translations.set(doc.nodes[child].mesh,node.translation);
  }
  for(const [index,{name,primitives:[p]}] of doc.meshes.entries()){
    const g=new T.BufferGeometry();
    for(const [key,i] of Object.entries(p.attributes)){
      g.setAttribute(({POSITION:'position',NORMAL:'normal',COLOR_0:'color',TEXCOORD_0:'uv'})[key],attr(i));
    }
    g.setIndex(attr(p.indices));
    let m=new T.MeshStandardMaterial({vertexColors:true,roughness:.69,metalness:.04,side:measured?T.DoubleSide:T.FrontSide});
    if(name==='Glass')m=new T.MeshPhongMaterial({vertexColors:true,transparent:true,opacity:.33,depthWrite:false,shininess:90});
    if(name==='Lamps')m=new T.MeshBasicMaterial({color:0xffe1a4});
    const photo=name==='Photo surface'||(editable&&(name==='Paving'||name==='Panels'));
    if(name==='Paving'||photo){
      const texture=doc.materials[p.material].pbrMetallicRoughness.baseColorTexture.index;
      const view=doc.images[doc.textures[texture].source].bufferView;
      if(!maps.has(view)){
        const bytes=new Uint8Array(...part(view));
        const opts=photo&&overview?{resizeWidth:id==='site'?768:1024,resizeQuality:'high'}:{};
        const img=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}),opts);
        const map=new T.Texture(img);
        map.colorSpace=T.SRGBColorSpace;
        map.flipY=false;map.anisotropy=4;map.needsUpdate=true;
        maps.set(view,map);
      }
      const map=maps.get(view);
      m=scan?new T.MeshBasicMaterial({map,side:T.DoubleSide}):new T.MeshStandardMaterial({map,roughness:.66,side:editable?T.DoubleSide:T.FrontSide});
    }
    const mesh=new T.Mesh(g,m);mesh.name=name;mesh.castShadow=name==='Solid';mesh.receiveShadow=name==='Solid'||name==='Paving';
    if(editable)mesh.userData.edit={...doc.meshes[index].extras,source:g.index.array.slice()};
    if(photo){
      mesh.userData.imageMaterial=m;
      mesh.userData.plainMaterial=new T.MeshStandardMaterial({color:0xc4ced2,side:T.DoubleSide,roughness:.93});
    }
    if(translations.has(index))mesh.position.fromArray(translations.get(index));
    root.add(mesh);
  }
  return root;
}
