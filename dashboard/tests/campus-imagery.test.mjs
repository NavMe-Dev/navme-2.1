import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sharp from 'sharp';
import {campusImagery} from '../server/campus-imagery.js';

const scan='aaaw0qwxu7hkm2ua6mymufrad';
const root='/__campus-hd/uncc-main-campus/'+scan+'/0/';
test('local HD selects aligned campus tiles even with the hosted VR config and preserves the old fallback',()=>{
  const src=fs.readFileSync(new URL('../public/wayfinding/navme-campus/player.js',import.meta.url),'utf8');
  const scans=[{id:0,matterport_id:scan},...JSON.parse(fs.readFileSync(new URL('../public/triple/catalog.json',import.meta.url))).scans.filter(s=>s.tile===0)];
  const init=src.slice(src.indexOf('const Q='),src.indexOf('function syncModeClass'))+
    src.slice(src.indexOf('const CFG='),src.indexOf('/* ---------- observables'));
  const scene=src.slice(src.indexOf('  const scenes={};'),src.indexOf('  const requested=Number(Q.get'));
  for(const hd of [true,false]){
    const c={window:{NAVME_HD_BASE:'/__campus-hd/',NAVME_TOUR_CONFIG:{
      panoramaBase:'https://map.test/vr/',assetBase:'https://map.test/assets/',panoramaSourceModelId:'4Lo8wcNHtxM'}},
      navigator:{userAgent:''},URL,URLSearchParams,location:{origin:'https://map.test',href:'https://map.test/',search:hd?'':'?hd=0'},
      activeScans:scans,S:Object.fromEntries(scans.map(s=>[s.id,s])),NB:Object.fromEntries(scans.map(s=>[s.id,[]]))};
    const scenes=vm.runInNewContext(init+'\nvrTiles.set(0,0);\n'+scene+'\nscenes',c);
    for(const s of scans){
      const view=scenes['s'+s.id];
      assert.equal(view.type,hd?'multires':'cubemap');
      assert.equal(view.hfov,100);
      if(hd){
        assert.equal(view.multiRes.cubeResolution,2048);
        assert.equal(view.multiRes.basePath,'/__campus-hd/'+(s.source||'uncc-main-campus')+'/'+s.matterport_id+'/0');
      }
    }
  }
});
async function request(url,remoteAddress='::1'){
  const res={
    writeHead(status,headers){Object.assign(this,{status,headers});return this;},
    end(body){this.body=body;}
  };
  await campusImagery({url,method:'GET',socket:{remoteAddress},headers:{}},res,()=>assert.fail('unexpected fallthrough'));
  return res;
}

test('preview works without Model API access and invalid or remote tile requests are rejected',async()=>{
  const preview=await request(root+'1/f0_0.webp');
  assert.equal(preview.status,302);
  assert.ok(preview.headers.Location.endsWith('/uncc-main-campus/v1/tiles/000/1/f0_0.webp'));
  assert.equal((await request(root+'2/f2_0.webp')).status,404);
  assert.equal((await request(root+'3/f0_0.webp','192.168.0.1')).status,404);
});

test('HD maps the front face by filename, shares concurrent downloads and crops the correct row and column',async t=>{
  process.env.MATTERPORT_TOKEN_ID='fixture';
  process.env.MATTERPORT_TOKEN_SECRET='fixture';
  const image=await sharp({create:{width:2048,height:2048,channels:3,background:'black'}})
    .composite([{input:{create:{width:512,height:512,channels:3,background:'red'}},top:1024,left:512}])
    .jpeg().toBuffer();
  let downloads=0;
  const children=[5,4,3,2,1,0].map(i=>'https://cdn-2.matterport.com/test_skybox'+i+'.jpg?t=private');
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(opts.method==='POST'){
      assert.match(JSON.parse(opts.body).query,/^query Campus/);
      return Response.json({data:{model:{locations:[{id:scan,panos:[{
        rotation:{x:0,y:0,z:0,w:1},skybox:{status:'available',children}
      }]}]}}});
    }
    assert.equal(String(url),children[4]);
    assert.equal(opts.headers,undefined);
    downloads++;
    return new Response(image,{headers:{'Content-Type':'image/jpeg'}});
  });
  const [tile,full]=await Promise.all([request(root+'3/f2_1.webp'),request(root+'full/f0_0.webp')]);
  assert.equal(downloads,1);
  assert.equal(full.status,200);
  assert.equal(tile.status,200);
  const pixel=await sharp(tile.body).resize(1,1).raw().toBuffer();
  assert.ok(pixel[0]>240 && pixel[1]<10 && pixel[2]<10);
  const rotations=await request('/__campus-hd/uncc-main-campus/rotations.json');
  assert.deepEqual(JSON.parse(rotations.body),{[scan]:{x:0,y:0,z:0,w:1}});
});
