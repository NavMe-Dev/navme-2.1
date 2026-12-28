// Build UV-mapped editing overviews from the registered MatterPak tile cache.
import fs from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import sharp from 'sharp';
import {output,sources} from './campus-paks.mjs';
const directory=output+'floor-textures/';
fs.mkdirSync(directory,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(output+'surface/scene.json'));
const result=[];
for(const source of manifest){
  const rgb=fs.readFileSync(output+sources[source.side].id+'.rgb');
  const pages=new Map(),grid=new Map();
  function pageFor(id){
    if(!pages.has(id))pages.set(id,{parts:[],block:Buffer.alloc(65536*16),n:0,faces:0});
    return pages.get(id);
  }
  for(const tile of source.tiles){
    for(const [count,suffix] of [[tile.count,'.gz'],[tile.fill,'.fill.gz']]){
      if(!count)continue;
      const bytes=gunzipSync(fs.readFileSync(output+'surface/'+tile.id+suffix));
      for(let i=0;i<bytes.length;i+=42){
        const id=bytes.readUInt16LE(i+39);
        const corners=[];
        for(let k=0;k<3;k++){
          const j=i+k*13;
          const p=tile.center.map((v,a)=>v+bytes.readInt16LE(j+a*2));
          const key=(Math.round(p[0]/480)*8192+Math.round(p[1]/480))*4096+Math.round(p[2]/480);
          if(!grid.has(key))grid.set(key,p);
          corners.push(grid.get(key));
        }
        if(new Set(corners).size!==3)continue;
        const page=pageFor(id===65535?-1:id>>8);
        for(const [k,p] of corners.entries()){
          if(page.n===65536){page.parts.push(page.block);page.block=Buffer.allocUnsafe(65536*16);page.n=0;}
          const n=page.n++*16,j=i+k*13;
          for(let axis=0;axis<3;axis++)page.block.writeFloatLE(p[axis]/1000,n+4*axis);
          // A one-pixel gutter prevents adjacent photographs bleeding into a seam.
          const u=bytes.readUInt16LE(j+9)/65535,v=bytes.readUInt16LE(j+11)/65535;
          page.block.writeUInt16LE(Math.round(((id%16)*98+1.5+95*u)/1568*65535),n+12);
          page.block.writeUInt16LE(Math.round((1-(((id>>4)%16)*98+1.5+95*(1-v))/1568)*65535),n+14);
        }
        page.faces++;
      }
    }
  }
  const packs=[];
  for(const [id,page] of pages){
    const stem=source.side+'-'+id;
    page.parts.push(page.block.subarray(0,page.n*16));
    fs.writeFileSync(directory+stem+'.gz',gzipSync(Buffer.concat(page.parts),{level:2}));page.parts=[];page.block=null;
    if(id>=0){
      const pixels=Buffer.alloc(1568*1568*3);
      for(let slot=0;slot<256;slot++){
        const offset=(id*256+slot)*96*96*3;if(offset>=rgb.length)break;
        for(let row=0;row<98;row++){
          const from=offset+Math.max(0,Math.min(95,row-1))*96*3;
          const dest=((Math.floor(slot/16)*98+row)*1568+slot%16*98)*3;
          rgb.copy(pixels,dest,from,from+3);rgb.copy(pixels,dest+3,from,from+288);rgb.copy(pixels,dest+291,from+285,from+288);
        }
      }
      await sharp(pixels,{raw:{width:1568,height:1568,channels:3}}).webp({quality:91}).toFile(directory+stem+'.webp');
    }
    packs.push({stem,textured:id>=0,vertices:page.faces*3});
  }
  result.push({side:source.side,packs});
  console.log(source.name,packs.length,'packs');
}
fs.writeFileSync(directory+'manifest.json',JSON.stringify(result));
