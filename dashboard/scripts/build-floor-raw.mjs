// Pack the triangles from each original OBJ for direct display in the floor editor.
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
import {openPak,output,sources} from './campus-paks.mjs';

const directory=output+'floor-raw/';
fs.mkdirSync(directory,{recursive:true});
const manifest=[];
for(const [side,source] of sources.entries()){
  const {obj,zip}=await openPak(source);
  const chunks=[],packs=[];
  const chunkVertices=65536;
  let vertexCount=0,faceCount=0;
  let local=new Map(),positions=[],indices=[];
  function flush(){
    if(!indices.length)return;
    const coords=new Float32Array(positions),elements=new Uint16Array(indices);
    const file=side+'-'+packs.length+'.gz';
    fs.writeFileSync(directory+file,gzipSync(Buffer.concat([Buffer.from(coords.buffer),Buffer.from(elements.buffer)]),{level:2}));
    packs.push({file,vertices:local.size,indices:indices.length});
    local=new Map();positions=[];indices=[];
  }
  function parse(line){
    if(line.startsWith('v ')){
      const coords=line.trim().split(/\s+/).slice(1,4).map(Number);
      if(coords.length!==3||!coords.every(Number.isFinite))throw Error('Invalid OBJ vertex');
      const chunk=Math.floor(vertexCount/chunkVertices);
      if(!chunks[chunk])chunks.push(new Float32Array(chunkVertices*3));
      chunks[chunk].set(coords,vertexCount%chunkVertices*3);
      vertexCount++;
    }else if(line.startsWith('f ')){
      const fields=line.trim().split(/\s+/);
      if(fields.length!==4)throw Error('Expected a triangular MatterPak face');
      if(local.size>65532||indices.length>=240000)flush();
      for(let i=1;i<=3;i++){
        const id=parseInt(fields[i],10)-1;
        if(!(id>=0&&id<vertexCount))throw Error('Invalid OBJ vertex index');
        if(!local.has(id)){
          const block=chunks[Math.floor(id/chunkVertices)],offset=(id%chunkVertices)*3;
          local.set(id,local.size);
          positions.push(block[offset],block[offset+1],block[offset+2]);
        }
        indices.push(local.get(id));
      }
      faceCount++;
    }
  }
  let tail='';
  try{
    for await(const chunk of await zip.openReadStreamPromise(obj)){
      const lines=(tail+chunk.toString('ascii')).split('\n');
      tail=lines.pop();
      for(const line of lines)parse(line);
    }
    if(tail)parse(tail);
    flush();
  }finally{zip.close();}
  if(!faceCount||packs.reduce((n,p)=>n+p.indices,0)!==faceCount*3)throw Error('Incomplete raw surface');
  manifest.push({name:source.name,matrix:source.matrix,packs,faces:faceCount});
  console.log(source.name,faceCount,'original triangles');
}
fs.writeFileSync(directory+'manifest.json',JSON.stringify(manifest));
