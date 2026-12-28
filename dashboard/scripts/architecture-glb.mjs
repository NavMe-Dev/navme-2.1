import fs from 'node:fs';
export function writeGlb(out,groups,id,map,site=false,measured=false){
  const json={asset:{version:'2.0',generator:'NavMe architectural study',copyright:site?'Building footprints © OpenStreetMap contributors, ODbL 1.0':''},scene:0,scenes:[{nodes:[]}],meshes:[],nodes:[],materials:[],buffers:[{byteLength:0}],bufferViews:[],accessors:[]};
  const binary=[],buffer=json.buffers[0];
  function view(bytes){
    const id=json.bufferViews.push({buffer:0,byteOffset:buffer.byteLength,byteLength:bytes.length})-1;
    const pad=(4-bytes.length%4)%4;
    binary.push(bytes,Buffer.alloc(pad));buffer.byteLength+=bytes.length+pad;
    return id;
  }
  function field(values,type,size=3,bounds=false){
    const data=new ({5126:Float32Array,5125:Uint32Array,5121:Uint8Array}[type])(values);
    const def={bufferView:view(Buffer.from(data.buffer)),componentType:type,count:data.length/size,type:size===1?'SCALAR':'VEC'+size};
    if(type===5121)def.normalized=true;
    if(bounds){
      def.min=[Infinity,Infinity,Infinity];def.max=def.min.map(v=>-v);
      for(let i=0;i<data.length;i++){
        if(!Number.isFinite(data[i]))throw Error('Invalid coordinate');
        def.min[i%3]=Math.min(def.min[i%3],data[i]);def.max[i%3]=Math.max(def.max[i%3],data[i]);
      }
    }
    return json.accessors.push(def)-1;
  }
  if(map){json.images=[{bufferView:view(map),mimeType:'image/jpeg'}];json.textures=[{source:0}];}
  let count=0;
  for(const [name,b] of groups){
    const glass=name==='Glass';
    const pbr={metallicFactor:glass?.32:.04,roughnessFactor:glass?.15:.68};
    const mat={name,pbrMetallicRoughness:pbr};
    if(measured)mat.doubleSided=true;
    if(glass){mat.alphaMode='BLEND';pbr.baseColorFactor=[1,1,1,.31];}
    if(name==='Lamps')mat.emissiveFactor=[1,.71,.35];
    if(name==='Paving'||name==='Photo surface'||name==='Panels')pbr.baseColorTexture={index:0};
    const attrs={POSITION:field(b.p,5126,3,true),NORMAL:field(b.n,5126)};
    // VEC4 colors keep each vertex aligned to a 4-byte boundary.
    const rgba=new Uint8Array(b.c.length/3*4);
    for(let j=0,k=0;j<b.c.length;j+=3,k+=4){rgba[k]=b.c[j];rgba[k+1]=b.c[j+1];rgba[k+2]=b.c[j+2];rgba[k+3]=255;}
    attrs.COLOR_0=field(rgba,5121,4);
    if(b.uv.length)attrs.TEXCOORD_0=field(b.uv,5126,2);
    const primitive={material:json.materials.push(mat)-1,indices:field(b.i,5125,1),attributes:attrs};
    count+=b.i.length/3;
    const mesh=json.meshes.push({name,primitives:[primitive]})-1;
    if(b.parts)json.meshes[mesh].extras={floor:id,parts:b.parts};
    json.scenes[0].nodes.push(json.nodes.push({name,mesh})-1);
  }
  const desc=Buffer.from(JSON.stringify(json)),pad=Math.ceil(desc.length/4)*4;
  const header=Buffer.alloc(pad+28,32);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(header.length+buffer.byteLength,8);
  header.writeUInt32LE(pad,12);header.write('JSON',16);desc.copy(header,20);
  header.writeUInt32LE(buffer.byteLength,20+pad);header.write('BIN\0',24+pad);
  fs.writeFileSync(out+id+'.glb',Buffer.concat([header,...binary]));
  console.log(id,count,'triangles',Math.round(buffer.byteLength/1e3),'KB');
}


export function assembleBuilding(out,key,levels){
  const doc={asset:{version:'2.0',generator:'NavMe / '+key},scene:0,scenes:[{nodes:[]}],
    meshes:[],materials:[],textures:[],images:[],buffers:[{byteLength:0}],nodes:[],bufferViews:[],accessors:[]};
  const chunks=[];
  for(const {id,name,y,x=0,z=0} of levels){
    const data=fs.readFileSync(out+id+'.glb');
    const len=data.readUInt32LE(12),src=JSON.parse(data.toString('utf8',20,20+len));
    const v=doc.bufferViews.length,a=doc.accessors.length,m=doc.materials.length;
    const level={name,translation:[x,y,z],children:[]};
    doc.scenes[0].nodes.push(doc.nodes.push(level)-1);
    for(const item of src.bufferViews)doc.bufferViews.push({...item,byteOffset:item.byteOffset+doc.buffers[0].byteLength});
    for(const item of src.accessors)doc.accessors.push({...item,bufferView:item.bufferView+v});
    for(const mat of src.materials){
      const map=mat.pbrMetallicRoughness.baseColorTexture;
      if(map){
        const img=src.images[src.textures[map.index].source];
        const source=doc.images.push({...img,bufferView:img.bufferView+v})-1;
        map.index=doc.textures.push({source})-1;
      }
      doc.materials.push(mat);
    }
    for(const mesh of src.meshes){
      for(const p of mesh.primitives){
        p.indices+=a;p.material+=m;
        for(const key in p.attributes)p.attributes[key]+=a;
      }
      level.children.push(doc.nodes.push({name:id+' · '+mesh.name,mesh:doc.meshes.push(mesh)-1})-1);
    }
    const body=data.subarray(28+len);
    doc.buffers[0].byteLength+=body.length;chunks.push(body);
  }
  const desc=Buffer.from(JSON.stringify(doc)),pad=Math.ceil(desc.length/4)*4;
  const header=Buffer.alloc(pad+28,32);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(header.length+doc.buffers[0].byteLength,8);
  header.writeUInt32LE(pad,12);header.write('JSON',16);desc.copy(header,20);
  header.writeUInt32LE(doc.buffers[0].byteLength,20+pad);header.write('BIN\0',24+pad);
  fs.writeFileSync(out+key+'.glb',Buffer.concat([header,...chunks]));
}
