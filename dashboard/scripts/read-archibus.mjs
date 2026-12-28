// Parse the line and numeric room-label subset of the supplied ARCHIBUS EMF printouts.
// All other text (including occupant data) stays out of the generated files.
import fs from 'node:fs';
import {openPromise} from 'yauzl';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const dir='campus.local/plans/';
function drawing(bytes,width){
  const raw=[],labels=[],pens=[];let pen=0;
  let p,base=1,matrix,first=true;
  for(let i=0;i<bytes.length;){
    const k=bytes.readUInt32LE(i),size=bytes.readUInt32LE(i+4);
    if(size<8||size>bytes.length-i)throw Error('Invalid EMF record');
    const int=o=>bytes.readInt32LE(i+o);
    if(k===35)first=true;
    if(k===95)pen=int(40);
    if(k===36){
      matrix=Array.from({length:6},(_,j)=>bytes.readFloatLE(i+8+4*j));
      if(first){base=matrix[0];first=false;}
    }
    if(k===27||k===54){
      const next=[int(8),int(12)];
      if(k===54&&p&&matrix){
        const s=matrix[0]*base;
        if(s>0&&Math.hypot(next[0]-p[0],next[1]-p[1])*s>22)
          {raw.push([...p,...next].map(v=>v*s));pens.push(pen);}
      }
      p=next;
    }
    if(k===84&&matrix&&int(44)>0&&int(44)<=6&&int(48)>=0&&int(48)+2*int(44)<=size){
      const label=bytes.toString('utf16le',i+int(48),i+int(48)+int(44)*2);
      if(/^\d{3,4}[A-Z]?$/.test(label))labels.push([label,matrix[4],matrix[5]]);
    }
    i+=size;
  }
  const xs=raw.flatMap(p=>[p[0],p[2]]),ys=raw.flatMap(p=>[p[1],p[3]]);
  const [l,r,t,b]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
  const scale=width/(r-l),depth=(b-t)*scale;
  const x=v=>+((v-(l+r)*.5)*scale).toFixed(3),z=v=>+((v-(t+b)*.5)*scale).toFixed(3);
  const lines=raw.map(([a,c,d,e])=>[x(a),z(c),x(d),z(e)]);
  const rooms=labels.map(([s,u,v])=>[s,x(u),z(v)]).filter(([,u,v])=>Math.abs(u)<width*.5&&Math.abs(v)<depth*.5);
  return {width,depth,lines,rooms,pens};
}
const result={};
const maps=[
 [['S00',71],['S01',111],['S02',107]],
 [['U1',125],['U3',125]],
 [['E0',56],['E1',47],['E2',46],['E3',48],['E4',44]],
 [['D0',88],['D1',43],['D4',49],['D7',48],['D10',50]]
];
for(const [f,list] of maps.entries()){
  const doc=await openPromise(dir+'plan'+f+'.docx');
  const contents=new Map();
  for await(const entry of doc.eachEntry()){
    if(!/^word\/(media\/image\d+\.emf|document\.xml|_rels\/document.xml.rels)$/.test(entry.fileName))continue;
    const parts=[];
    for await(const chunk of await doc.openReadStreamPromise(entry))parts.push(chunk);
    contents.set(entry.fileName,Buffer.concat(parts));
  }
  const rels=Object.fromEntries([...contents.get('word/_rels/document.xml.rels').toString().matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="(media\/[^"]+)"/g)].map(m=>[m[1],m[2]]));
  const images=[...contents.get('word/document.xml').toString().matchAll(/r:embed="([^"]+)"/g)].map(m=>rels[m[1]]);
  if(images.length!==list.length||!images.every(Boolean))throw Error('Check plan order in source '+f);
  list.forEach(([id,width],i)=>{
    const data=result[id]=drawing(contents.get('word/'+images[i]),width);
    console.log(id,images[i],data.width,Math.round(data.depth),data.lines.length,data.rooms.length);
  });
}
fs.writeFileSync('campus.local/drawings.json',JSON.stringify(result));

