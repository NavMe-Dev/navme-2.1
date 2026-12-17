import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('../public/wayfinding/', import.meta.url);
const script = await fs.readFile(new URL('content-translations.js',root),'utf8');
const snapshot = JSON.parse(await fs.readFile(new URL('locales/uncc-content.json',root),'utf8'));
function setup(fetcher) {
  const context = vm.createContext({URL,document:{baseURI:'https://example.com/wayfinding/'},fetch:fetcher});
  context.window=context;
  vm.runInContext(script,context);
  return context.WFContentTranslations;
}
test('the public snapshot covers every requested language for all places and building categories',()=>{
  assert.equal(Object.keys(snapshot.poi_names).length,76);
  assert.equal(Object.keys(snapshot.category_names).length,6);
  for (const [id,map] of Object.entries({...snapshot.poi_names,...snapshot.category_names}))
    for (const lang of ['en','ar','fr','es','pt','zh','ja']) assert.ok(map[lang]?.trim(),`${id}: ${lang}`);
});
test('live authored translations win; missing values retain the published fallback',()=>{
  const api=setup();
  const result=api.merge({en:'Meeting Room',fr:'Salle de réunion',ja:'会議室'},
    {fr:'Salle de conférence',ja:' '},'Meeting Room');
  assert.equal(result.fr,'Salle de conférence');
  assert.equal(result.ja,'会議室');
  assert.equal(api.merge({en:'Old room',fr:'Ancienne salle'},null,'New room').fr,undefined);
});
test('snapshot is loaded once, scoped to UNCC, and failures do not block another campus',async()=>{
  let calls=0;
  const api=setup(async()=>{calls++;return {ok:true,json:async()=>snapshot};});
  await api.load('gcu');assert.equal(calls,0);
  const results=await Promise.all([api.load('uncc-main-campus'),api.load('uncc-main-campus')]);
  assert.equal(calls,1);assert.equal(results[0].building,'uncc-main-campus');
  const failed=setup(async()=>{throw Error('offline');});
  assert.equal(Object.keys(await failed.load('uncc-main-campus')).length,0);
});
