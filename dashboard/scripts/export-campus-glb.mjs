import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {output} from './campus-paks.mjs';

const folder=output+'surface/';
const target=fileURLToPath(new URL('../../outputs/',import.meta.url));
fs.mkdirSync(target,{recursive:true});
const file=target+'UNC-Charlotte.glb';
const sources=JSON.parse(fs.readFileSync(folder+'scene.json'));
const gltf={
  asset:{version:'2.0',generator:'NavMe MatterPak surface builder'},
  scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],
  materials:[{doubleSided:true,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:1}}],
  buffers:[{byteLength:0}],bufferViews:[],accessors:[]
};
const chunks=[];
const linear=Uint8Array.from({length:256},(_,i)=>{
  const c=i/255;
  return Math.round(255*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4));
});
function view(buffer,target,stride){
  const byteOffset=gltf.buffers[0].byteLength;
  gltf.buffers[0].byteLength+=buffer.length;
  chunks.push(buffer);
  return gltf.bufferViews.push({buffer:0,byteOffset,byteLength:buffer.length,target,byteStride:stride})-1;
}
function accessor(info){return gltf.accessors.push(info)-1;}
for(const source of sources){
  const primitives=[];
  for(const tile of source.tiles){
    const prefix=folder+tile.id;
    const inputs=[];
    if(tile.count)inputs.push(gunzipSync(fs.readFileSync(prefix+'.gz')));
    if(tile.fill)inputs.push(gunzipSync(fs.readFileSync(prefix+'.fill.gz')));
    const count=(tile.count+(tile.fill||0))*3;
    const vertices=Buffer.allocUnsafe(count*16),indices=Buffer.allocUnsafe(count*4);
    const seen=new Map();
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let cursor=0;
    for(const data of inputs){
      for(let start=0;start<data.length;start+=42)for(let k=0;k<3;k++){
        const p=start+k*13;
        const key=data.readUIntLE(p,6);
        if(!seen.has(key)){
          const id=seen.size;
          seen.set(key,id);
          const point=[
            (tile.center[0]+data.readInt16LE(p))/1000,
            (tile.center[2]+data.readInt16LE(p+4))/1000,
            -(tile.center[1]+data.readInt16LE(p+2))/1000
          ];
          for(let j=0;j<3;j++){
            const v=Math.fround(point[j]);
            vertices.writeFloatLE(v,16*id+4*j);
            min[j]=Math.min(min[j],v);
            max[j]=Math.max(max[j],v);
            vertices[16*id+12+j]=linear[data[p+6+j]];
          }
          vertices[16*id+15]=255;
        }
        cursor=indices.writeUInt32LE(seen.get(key),cursor);
      }
    }
    if(cursor!==indices.length)throw Error('Incomplete tile '+tile.id);
    const bufferView=view(vertices.subarray(0,16*seen.size),34962,16);
    primitives.push({material:0,attributes:{
      POSITION:accessor({bufferView,componentType:5126,type:'VEC3',count:seen.size,min,max}),
      COLOR_0:accessor({bufferView,byteOffset:12,componentType:5121,normalized:true,type:'VEC4',count:seen.size})
    },indices:accessor({bufferView:view(indices,34963),componentType:5125,type:'SCALAR',count})});
  }
  const mesh=gltf.meshes.push({name:source.name,primitives})-1;
  gltf.scenes[0].nodes.push(gltf.nodes.push({name:source.name,mesh})-1);
}
const json=Buffer.from(JSON.stringify(gltf));
const padded=Math.ceil(json.length/4)*4;
const header=Buffer.alloc(20+padded+8,32);
header.write('glTF');
header.writeUInt32LE(2,4);
header.writeUInt32LE(header.length+gltf.buffers[0].byteLength,8);
header.writeUInt32LE(padded,12);
header.write('JSON',16);
json.copy(header,20);
header.writeUInt32LE(gltf.buffers[0].byteLength,20+padded);
header.writeUInt32LE(0x004e4942,24+padded);
const fd=fs.openSync(file+'.partial','w');
for(const chunk of [header,...chunks])fs.writeFileSync(fd,chunk);
fs.closeSync(fd);
fs.renameSync(file+'.partial',file);
console.log(file,fs.statSync(file).size);
