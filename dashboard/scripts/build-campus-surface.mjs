// Run after sample-campus.mjs. All three models share a Z-up millimetre grid.
import {openPak,output,sources} from './campus-paks.mjs';
import {repairTravelMesh} from './repair-travel-mesh.mjs';
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';

const folder=output+'surface/';
fs.mkdirSync(folder,{recursive:true});
const tileSize=12000;
const noTexture=65535;

async function build(source,side) {
  const {zip,obj,textures}=await openPak(source);
  const scale=Math.ceil(obj.uncompressedSize/1000000);
  const xyz=new Int32Array(scale*7500*3);
  const uv=new Uint16Array(scale*16500*2);
  const indices=new Uint32Array(scale*13500*3);
  const corners=new Uint32Array(indices.length);
  const materials=new Uint16Array(indices.length/3);
  const canonical=new Uint32Array(xyz.length/3);
  const table=new Uint32Array(2**Math.ceil(Math.log2(canonical.length*2)));
  let vertices=0,coordinates=0,faces=0,welds=0,material=noTexture,degenerate=0;
  const m=source.matrix;
  function vertex(x,y,z) {
    if(vertices>=canonical.length)throw Error('Vertex capacity exceeded');
    const i=vertices*3;
    xyz[i]=Math.round((m[0]*x+m[1]*y+m[3])*1000);
    xyz[i+1]=Math.round((m[4]*x+m[5]*y+m[7])*1000);
    xyz[i+2]=Math.round((z+m[11])*1000);
    // Weld positions across OBJ chunks, preserving each corner's own UV.
    const hash=Math.imul(xyz[i],73856093)^Math.imul(xyz[i+1],19349663)^Math.imul(xyz[i+2],83492791);
    let slot=hash & (table.length-1);
    while(table[slot]){
      const j=table[slot]-1;
      if(xyz[j]===xyz[i] && xyz[j+1]===xyz[i+1] && xyz[j+2]===xyz[i+2]){
        canonical[vertices++]=j;
        welds++;
        return;
      }
      slot=(slot+1)&(table.length-1);
    }
    table[slot]=i+1;
    canonical[vertices++]=i;
  }
  function parse(line) {
    if(line.startsWith('v ')){
      const parts=line.split(' ');
      vertex(+parts[1],+parts[2],+parts[3]);
    }else if(line.startsWith('vt ')){
      const parts=line.split(' ');
      if(coordinates*2>=uv.length)throw Error('UV capacity exceeded');
      uv[coordinates*2]=Math.round(+parts[1]*65535);
      uv[coordinates*2+1]=Math.round(+parts[2]*65535);
      coordinates++;
    }else if(line.startsWith('usemtl ')){
      material=Number(line.match(/_(\d+)\.jpg/)[1]);
      if(!textures.has(material))throw Error('Missing texture '+material);
    }else if(line.startsWith('f ')){
      if(faces>=materials.length || material===noTexture)throw Error('Invalid material or face capacity');
      const tri=line.split(/[ /]/);
      if(tri.length!==7)throw Error('Expected triangular OBJ with texture coordinates');
      const i=faces*3;
      for(let k=0;k<3;k++){
        const v=+tri[1+2*k]-1,t=+tri[2+2*k]-1;
        if(!(v>=0 && v<vertices && t>=0 && t<coordinates))throw Error('Invalid OBJ index');
        indices[i+k]=canonical[v];
        corners[i+k]=t*2;
      }
      if(indices[i]===indices[i+1] || indices[i]===indices[i+2] || indices[i+1]===indices[i+2]){
        degenerate++;
        return;
      }
      materials[faces++]=material;
    }
  }
  let tail='';
  const stream=await zip.openReadStreamPromise(obj);
  for await(const chunk of stream){
    const lines=(tail+chunk.toString('ascii')).split('\n');
    tail=lines.pop();
    for(const line of lines)parse(line);
  }
  if(tail)parse(tail);
  zip.close();
  console.log(source.name,{vertices,coordinates,faces,welds,degenerate});
  const original=faces;
  const repairs=repairTravelMesh(xyz.subarray(0,vertices*3),[{indices:indices.subarray(0,faces*3)}],(a,b,c)=>{
    if(faces>=materials.length)throw Error('Repair capacity exceeded');
    indices.set([a,b,c],faces*3);
    materials[faces++]=noTexture;
  });
  console.log(source.name,repairs);
  const samples=fs.readFileSync(output+source.id+'.rgb');
  const colors=new Uint8Array(vertices*3);
  const links=new Int32Array(faces);
  const cells=new Map();
  for(let i=0;i<faces;i++){
    const a=indices[3*i],b=indices[3*i+1],c=indices[3*i+2];
    const cellAxis=k=>Math.floor((xyz[a+k]+xyz[b+k]+xyz[c+k])/(3*tileSize));
    const x=cellAxis(0),y=cellAxis(1),z=cellAxis(2);
    const key=x+'_'+y+'_'+z;
    let cell=cells.get(key);
    if(!cell){
      cell={center:[x,y,z].map(v=>(v+.5)*tileSize),first:-1,count:0};
      cells.set(key,cell);
    }
    links[i]=cell.first;
    cell.first=i;
    cell.count++;
    if(i>=original)continue;
    for(let j=3*i;j<3*i+3;j++){
      const t=corners[j],v=indices[j];
      const col=Math.round(uv[t]*95/65535),row=Math.round((65535-uv[t+1])*95/65535);
      const offset=3*(materials[i]*96*96+row*96+col);
      for(let k=0;k<3;k++)colors[v+k]=samples[offset+k];
    }
  }
  const tiles=[];
  let overviewFaces=0;
  // Use one clustering grid across every tile so the same boundary
  // collapses identically in the two neighbouring overview meshes.
  const grid=200;
  const representatives=new Map();
  const coarse=new Int32Array(vertices);
  for(let i=0;i<vertices*3;i+=3){
    const key=(Math.round(xyz[i]/grid)*8192+Math.round(xyz[i+1]/grid))*4096+Math.round(xyz[i+2]/grid);
    if(!representatives.has(key))representatives.set(key,i);
    coarse[i/3]=representatives.get(key);
  }
  representatives.clear();
  for(const [key,cell] of cells){
    const id=side+'_'+key;
    const high=Buffer.allocUnsafe(cell.count*42), low=Buffer.allocUnsafe(cell.count*27);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let hp=0,lp=0;
    for(let i=cell.first;i!==-1;i=links[i]){
      const a=coarse[indices[3*i]/3],b=coarse[indices[3*i+1]/3],c=coarse[indices[3*i+2]/3];
      const keep=a!==b && b!==c && a!==c;
      for(let j=3*i;j<3*i+3;j++){
        const v=indices[j],t=corners[j],r=coarse[v/3];
        for(let k=0;k<3;k++){
          const value=xyz[v+k];
          min[k]=Math.min(min[k],value);
          max[k]=Math.max(max[k],value);
          hp=high.writeInt16LE(value-cell.center[k],hp);
          if(keep)lp=low.writeInt16LE(xyz[r+k]-cell.center[k],lp);
        }
        for(let k=0;k<3;k++){
          high[hp++]=colors[v+k];
          if(keep)low[lp++]=colors[r+k];
        }
        hp=high.writeUInt16LE(uv[t],hp);
        hp=high.writeUInt16LE(uv[t+1],hp);
      }
      hp=high.writeUInt16LE(materials[i],hp);
      high[hp++]=0;
    }
    fs.writeFileSync(folder+id+'.gz',gzipSync(high,{level:2}));
    fs.writeFileSync(folder+id+'.low.gz',gzipSync(low.subarray(0,lp),{level:2}));
    overviewFaces+=lp/27;
    tiles.push({id,side,center:cell.center,min,max,count:cell.count,low:lp/27});
  }
  const result={name:source.name,side,original,faces,welds,degenerate,repairs,overviewFaces,tiles};
  fs.writeFileSync(folder+side+'.json',JSON.stringify(result));
  console.log(source.name,{overviewFaces,tiles:tiles.length});
}
for(const [side,source] of sources.entries()){
  if(!fs.existsSync(folder+side+'.json'))await build(source,side);
}
const manifest=sources.map((_,side)=>JSON.parse(fs.readFileSync(folder+side+'.json')));
fs.writeFileSync(folder+'manifest.json',JSON.stringify(manifest));
