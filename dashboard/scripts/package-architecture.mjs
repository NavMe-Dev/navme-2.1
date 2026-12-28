// Check every GLB and bundle the static viewer so it can run from a local file.
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const survey=process.argv.includes('--survey');
const objects=process.argv.includes('--objects');
const scan=process.argv.includes('--v2')||process.argv.includes('--scan');
const root='public/campus-model/',dir=root+(objects?'architecture-objects/':scan?'architecture-v2/':survey?'survey/':'architecture/');
const packed={};
for(const name of fs.readdirSync(dir)){
  const bytes=fs.readFileSync(dir+name);
  if(!process.argv.includes('--check'))packed[name]=gzipSync(bytes).toString('base64');
  if(!name.endsWith('.glb'))continue;
  assert.equal(bytes.toString('ascii',0,4),'glTF');
  assert.equal(bytes.readUInt32LE(8),bytes.length);
  const n=bytes.readUInt32LE(12),doc=JSON.parse(bytes.toString('utf8',20,n+20));
  if(objects||scan){
    const surfaces=doc.meshes.filter(m=>objects?['Paving','Panels'].includes(m.name):m.name==='Photo surface');
    assert(surfaces.length>0,name+' lacks a photo mesh');
    if(scan)assert.equal(surfaces.length,doc.images.length);
    for(const {primitives:[p]} of surfaces){
      const tex=doc.materials[p.material].pbrMetallicRoughness.baseColorTexture;
      const img=doc.images[doc.textures[tex.index].source];
      const start=n+28+doc.bufferViews[img.bufferView].byteOffset;
      assert.equal(bytes.readUInt16BE(start),0xffd8);
      const uv=doc.accessors[p.attributes.TEXCOORD_0],v=doc.bufferViews[uv.bufferView];
      for(let i=0;i<v.byteLength;i+=4){
        const coord=bytes.readFloatLE(n+28+v.byteOffset+i);
        assert(coord>=0&&coord<=1,'UV outside photo in '+name);
      }
    }
  }
  assert.equal(doc.buffers[0].byteLength,bytes.length-n-28);
  for(const v of doc.bufferViews)assert(v.byteOffset+v.byteLength<=doc.buffers[0].byteLength);
  for(const a of doc.accessors){
    const v=doc.bufferViews[a.bufferView],size=({VEC2:2,VEC3:3,VEC4:4,SCALAR:1})[a.type];
    assert.equal(v.byteLength,a.count*size*(a.componentType===5121?1:4));
    if(a.componentType===5126)for(let i=0;i<v.byteLength;i+=4)assert(Number.isFinite(bytes.readFloatLE(n+28+v.byteOffset+i)));
  }
  for(const mesh of doc.meshes)for(const p of mesh.primitives){
    const idx=doc.accessors[p.indices],v=doc.bufferViews[idx.bufferView],pos=doc.accessors[p.attributes.POSITION];
    if(objects){
      const {floor,parts}=mesh.extras;
      assert(floor&&parts[0]===0&&parts.length%2===0);
      for(let k=0;k<parts.length;k+=2){
        assert(parts[k]<idx.count&&parts[k]%3===0&&parts[k+1]>0);
        if(k)assert(parts[k]>parts[k-2]);
      }
    }
    for(const a of Object.values(p.attributes))assert.equal(doc.accessors[a].count,pos.count);
    for(let j=0;j<idx.count;j++)assert(bytes.readUInt32LE(n+28+v.byteOffset+4*j)<pos.count);
    const tex=doc.materials[p.material].pbrMetallicRoughness.baseColorTexture;
    if(tex)assert(doc.images[doc.textures[tex.index].source]);
  }
  console.log(name,doc.meshes.length,'batches checked');
}
if(process.argv.includes('--check'))process.exit(0);
const offline='const archive='+JSON.stringify(packed)+';\n'+
  'async function readAsset(name){const bytes=Uint8Array.from(atob(archive[name]),c=>c.charCodeAt(0));return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));}\n';
const entry=fs.readFileSync(root+'architecture.js','utf8')
  .replace(/^const version=.*;$/m,"const version='"+(objects?'objects':scan?'2':survey?'survey':'1')+"';")
  .replaceAll("fetch(base+id+'.glb')","readAsset(id+'.glb')")
  .replace("fetch(base+'catalog.json')","readAsset('catalog.json')")
  .replace("$('save').href=base+(id==='stack'?active:id)+'.glb';","$('save').href='#';")
  + '\n'+String.raw`
$('save').onclick=async e=>{
  const name=(mode==='stack'?active:mode)+'.glb';
  if(editor&&!$('undo').disabled)return editor.download(e,async()=>await (await readAsset(name)).arrayBuffer(),name.slice(0,-4));
  e.preventDefault();
  const objectURL=URL.createObjectURL(await (await readAsset(name)).blob());
  const link=document.createElement('a');link.download=name;link.href=objectURL;link.click();
  setTimeout(()=>URL.revokeObjectURL(objectURL),60000);
};`;
const js=(await build({stdin:{contents:entry,resolveDir:root},bundle:true,format:'esm',minify:true,write:false})).outputFiles[0].text;
const license=fs.readFileSync('node_modules/three/LICENSE','utf8');
const html=fs.readFileSync(root+'architecture.html','utf8').replace('<script type="module" src="./architecture.js"></script>',()=>'<script type="module">/*'+license+'*/\n'+offline+js.replaceAll('</script','<\\/script')+'</script>');
fs.mkdirSync('../outputs',{recursive:true});
fs.writeFileSync('../outputs/'+(objects?'NavMe-Architecture-Objects':scan?'NavMe-Architecture-V2':survey?'NavMe-Scan-Architecture':'NavMe-Architecture')+'.html',html);
console.log('Standalone viewer:',Math.round(html.length/1e6),'MB');
