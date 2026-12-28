// Reduce V2 scan walls to short runs of vertical surfaces for the map.
// Two horizontal cuts must both be supported by the photo mesh.
import fs from 'node:fs';
import {sections} from './survey-surfaces.mjs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const site=JSON.parse(fs.readFileSync('campus.local/measurements.json'));
const result={};
const buildingIndex=[4,1,5,8,6,7,0];
for(const [index,[building,,[l,t,r,b],,levels]] of sections.entries()){
  const name=site.buildings[buildingIndex[index]].name;
  const ox=188+(building==='Student-Union'?0:(l+r)/2);
  const oy=13-(building==='Student-Union'?0:(t+b)/2);
  result[name]=levels.map(([id,z,label])=>{
    const bytes=fs.readFileSync('public/campus-model/architecture-v2/'+id+'.glb');
    const len=bytes.readUInt32LE(12),doc=JSON.parse(bytes.toString('utf8',20,20+len));
    const mesh=doc.meshes.find(m=>m.name==='Photo surface').primitives[0];
    const attr=(k,Type)=>{
      const v=doc.bufferViews[doc.accessors[k].bufferView];
      return new Type(bytes.buffer,bytes.byteOffset+28+len+v.byteOffset,v.byteLength/4);
    };
    const p=attr(mesh.attributes.POSITION,Float32Array),faces=attr(mesh.indices,Uint32Array);
    const bins=new Map();
    for(let i=0;i<faces.length;i+=3){
      const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2];
      for(const height of [.56,1.68]){
        let line=[];
        for(const [j,k] of [[a,b],[b,c],[c,a]]){
          const h=p[j+1],end=p[k+1];
          if((h<height)===(end<height))continue;
          const ratio=(height-h)/(end-h);
          line.push(p[j]+ratio*(p[k]-p[j]),p[j+2]+ratio*(p[k+2]-p[j+2]));
        }
        if(line.length!==4)continue;
        const [x,y,u,v]=line;
        const n=Math.ceil(Math.hypot(x-u,y-v)*12);
        for(let j=0;j<n;j++){
          const key=Math.round(4*(x+(u-x)*j/n))+4096*Math.round(4*(y+(v-y)*j/n));
          bins.set(key,(bins.get(key)||0)|(height<1?1:2));
        }
      }
    }
    const runs=[];
    for(const [key,bits] of bins){
      if(bits!==3)continue;
      for(const step of [1,4096,4097,4095]){
        if(bins.get(key-step)===3)continue;
        let n=1;while(bins.get(key+step*n)===3)n++;
        if(n<5)continue;
        const y=Math.round(key/4096),x=key-y*4096;
        const dy=step===1?0:1,dx=step-dy*4096;
        runs.push(ox+x/4,oy-y/4,dx*(n-1)/4,-dy*(n-1)/4);
      }
    }
    console.log(id,runs.length/4);
    return {id,z,label:label||'Floor '+id.slice(1),runs};
  });
}
fs.writeFileSync('public/wayfinding/navme-campus/campus-sections.json',JSON.stringify(result));
