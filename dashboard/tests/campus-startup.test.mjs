import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const boot=readFileSync(new URL('../public/wayfinding/wf-boot.js',import.meta.url),'utf8');
const slug='uncc-main-campus';
const standard='buildings/'+slug+'/data/';
function start(){
  const requests=[];
  const manifest=Promise.withResolvers();
  const directory=Promise.withResolvers();
  const location=new URL('https://example.test/wayfinding/?mp=1&b='+slug);
  const window={WF_CONFIG:{apiBase:'/api/'}};
  const response=data=>({ok:true,json:async()=>data});
  vm.runInNewContext(boot,{
    window,location,URL,URLSearchParams,
    // Keep the unrelated branding work pending.
    document:{readyState:'loading',addEventListener(){}},
    fetch:async url=>{
      requests.push(url);
      if(url.endsWith('manifest.json'))return response(await manifest.promise);
      if(url.endsWith('config.json'))return response({slug,source:url,access:{twin:'pin'}});
      if(url.endsWith('navme-pois'))return response(await directory.promise);
      if(url.endsWith('viewer-data'))return response({building_slug:slug,pois:[]});
      return response([]);
    }
  });
  return {wf:window.WF,requests,manifest,directory};
}

test('campus startup overlaps public requests but validates the manifest before releasing model config',async()=>{
  const {wf,requests,manifest,directory}=start();
  for(const path of ['manifest.json','viewer-data','config.json','navme-pois','navme-floors']){
    assert.equal(requests.filter(url=>url.endsWith(path)).length,1);
  }
  assert.equal(wf.cfg,null);
  manifest.resolve({buildings:[{slug,data:standard}]});
  const cfg=await wf.modelConfigReady;
  assert.equal(cfg.access.twin,'pin');
  assert.equal(cfg.source,'/api/'+standard+'config.json');
  assert.equal(requests.filter(url=>url.endsWith('config.json')).length,1);
  directory.resolve([]);
  assert.equal(await wf.configReady,cfg);
});

test('a changed publication path overrides the speculative campus config',async()=>{
  const {wf,manifest,directory}=start();
  manifest.resolve({buildings:[{slug,data:'published/new/'}]});
  directory.resolve([]);
  assert.equal((await wf.modelConfigReady).source,'/api/published/new/config.json');
});

test('a missing campus rejects early readiness even when public data is available',async()=>{
  const {wf,manifest,directory}=start();
  directory.resolve([]);
  manifest.resolve({buildings:[{slug:'another-campus',data:standard}]});
  await assert.rejects(wf.modelConfigReady,/not published/);
  assert.equal(wf.cfg,null);
});
