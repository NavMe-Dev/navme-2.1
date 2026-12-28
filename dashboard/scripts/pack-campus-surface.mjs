import fs from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
import {output,sources} from './campus-paks.mjs';

const folder=output+'surface/';
const manifest=sources.map((_,i)=>JSON.parse(fs.readFileSync(folder+i+'.filled.json')));
// One representative per grid cell across tile boundaries. Store overview
// vertices once per tile and use the finer triangle data at close range.
for(const source of manifest){
  const grid=new Map();
  const chunks=[];
  let faces=0;
  for(const tile of source.tiles){
    let data=tile.count?gunzipSync(fs.readFileSync(folder+tile.id+'.low.gz')):Buffer.alloc(0);
    if(tile.fill){
      const fill=gunzipSync(fs.readFileSync(folder+tile.id+'.fill.gz'));
      const extra=Buffer.allocUnsafe(tile.fill*27);
      for(let i=0;i<tile.fill;i++)for(let j=0;j<3;j++){
        const pos=i*42+j*13;
        fill.copy(extra,i*27+j*9,pos,pos+9);
      }
      data=Buffer.concat([data,extra]);
    }
    const vertices=[],indices=[],seen=new Map();
    for(let i=0;i<data.length;i+=27){
      const face=[];
      for(let j=i;j<i+27;j+=9){
        const x=tile.center[0]+data.readInt16LE(j);
        const y=tile.center[1]+data.readInt16LE(j+2);
        const z=tile.center[2]+data.readInt16LE(j+4);
        const key=(Math.round(x/480)*8192+Math.round(y/480))*4096+Math.round(z/480);
        if(!grid.has(key))grid.set(key,[x,y,z]);
        if(!seen.has(key)){
          seen.set(key,vertices.length/6);
          vertices.push(...grid.get(key),data[j+6],data[j+7],data[j+8]);
        }
        face.push(seen.get(key));
      }
      const [a,b,c]=face;
      if(a!==b && a!==c && b!==c)indices.push(a,b,c);
    }
    tile.vertices=vertices.length/6;
    tile.indices=indices.length;
    if(tile.vertices>65535)throw Error('Tile index overflow');
    const bytes=Buffer.alloc(tile.vertices*9+indices.length*2);
    let pos=0;
    for(let j=0;j<vertices.length;j+=6){
      for(let k=0;k<3;k++)pos=bytes.writeInt16LE(vertices[j+k]-tile.center[k],pos);
      for(let k=3;k<6;k++)bytes[pos++]=vertices[j+k];
    }
    for(const index of indices)pos=bytes.writeUInt16LE(index,pos);
    chunks.push(bytes);
    faces+=indices.length/3;
  }
  source.overviewFaces=faces;
  const pack=gzipSync(Buffer.concat(chunks),{level:3});
  fs.writeFileSync(folder+'overview-'+source.side+'.gz',pack);
  console.log(source.name,faces,pack.length);
}
fs.writeFileSync(folder+'scene.json',JSON.stringify(manifest));
