// Validate existing published travel assets without updating them.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const json=name=>JSON.parse(fs.readFileSync('public/campus-model/'+name+'.json'));
const manifest=json('travel/manifest'),overview=json('overview/manifest'),poses=json('travel/poses');
assert.deepEqual(manifest.firstScan,overview.firstScan);
let faces=0;
for(const {tiles,file} of manifest.packages){
  const buf=gunzipSync(fs.readFileSync('public/campus-model/travel/'+file));
  let cursor=0;
  for(const t of tiles){
    cursor+=t.lod*6;
    assert.equal(t.indices%3,0);
    for(let i=0;i<t.indices;i++,cursor+=2)assert(buf.readUInt16LE(cursor)<t.lod);
    faces+=t.indices/3;
  }
  assert.equal(cursor,buf.length);
}
assert.equal(faces,manifest.faces+manifest.repairs.triangles);
for(const record of Object.values(poses)){
  assert(record.length===6&&record.every(Number.isFinite));
  assert(Math.abs(Math.hypot(...record.slice(2))-1)<=.001);
}
const overviewTriangles=overview.packages.flatMap(p=>p.tiles).reduce((acc,t)=>acc+t.indices/3,0);
console.log({overviewTriangles,sourceFaces:manifest.faces,vertices:manifest.vertices,repairs:manifest.repairs,faces,
  packages:manifest.packages.length,poses:Object.keys(poses).length,overviewPoses:Object.keys(overview.capturePoses).length});
if(!process.argv[2]){
  console.log('Pass the glslangValidator executable path to compile the four fragment shaders.');
}else{
  const source=fs.readFileSync('public/wayfinding/navme-campus/surface-travel.js','utf8');
  const snippets=Object.fromEntries([...source.matchAll(/const (\w+GLSL)=`([^`]+)`/g)].map(([,k,v])=>[k,v]));
  const header=['#version 300 es','precision highp float;','uniform vec3 cameraPosition;','out vec4 result;',
    '#define gl_FragColor result','#define varying in','#define texture2D texture','#define textureCube texture',''].join('\n');
  const fragments=[...source.matchAll(/fragmentShader:\s*`([^`]+)`/g)];
  assert.equal(fragments.length,4);
  fs.mkdirSync('campus.local/shaders',{recursive:true});
  for(const [i,[,src]] of fragments.entries()){
    const file=path.resolve('campus.local/shaders/'+i+'.frag');
    fs.writeFileSync(file,header+src.replace(/\$\{(\w+)\}/g,(_,k)=>snippets[k]));
    execFileSync(process.argv[2],['-S','frag',file],{stdio:'inherit'});
    console.log('Fragment shader',i+1,'passed');
  }
}

