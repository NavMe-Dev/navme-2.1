import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const base = new URL('../public/wayfinding/locales/', import.meta.url);
const codes = ['en', 'ar', 'fr', 'es', 'pt', 'zh', 'ja'];
const dictionaries = Object.fromEntries(await Promise.all(codes.map(async code => [code, JSON.parse(await fs.readFile(new URL(code + '.json', base), 'utf8'))])));
const script = await fs.readFile(new URL('i18n.js', base), 'utf8');
function createI18n(fetcher) {
  const attributes = {}, storage = new Map();
  const document = {
    documentElement: {setAttribute:(key,value)=>attributes[key]=value},
    querySelectorAll:()=>[],
    body:null
  };
  const context = vm.createContext({document,console,location:{pathname:'/uncc'},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    fetch:fetcher || (async url=>({ok:true,json:async()=>dictionaries[url.match(/([a-z]+)\.json$/)[1]]}))});
  vm.runInContext(script, context);
  return {api:context.WFi18n,document,storage};
}

test('all requested languages have complete visitor dictionaries and matching interpolation fields',()=>{
  const tokens = text => (text.match(/\{\{\w+\}\}/g)||[]).sort();
  for (const code of codes) for (const [key, english] of Object.entries(dictionaries.en.viewer)) {
    const value = dictionaries[code].viewer[key];
    assert.equal(typeof value,'string',`${code}: ${key}`);
    assert.deepEqual(tokens(value),tokens(english),`${code}: ${key}`);
  }
});

test('language changes persist, update document direction, and translate live route text',async()=>{
  const {api,document,storage}=createI18n();
  await api.init({enabled:codes,base:'/locales'});
  for (const code of codes) {
    await api.setLocale(code);
    assert.equal(document.documentElement.lang,code);
    assert.equal(document.documentElement.dir,code==='ar'?'rtl':'ltr');
    assert.equal(storage.get('wf_lang'),code);
    assert.equal(api.text('Go straight for 154 ft'),dictionaries[code].viewer.goStraightDistance.replace('{{distance}}','154 ft'));
    assert.equal(api.text('Starbucks'),'Starbucks');
    assert.equal(api.text('Saved places'),dictionaries[code].viewer.savedPlaces);
  }
  await api.setLocale('en');
  assert.equal(api.text(dictionaries.fr.viewer.savedPlaces),'Saved places');
  assert.equal(api.text(dictionaries.fr.viewer.fromPlace.replace('{{name}}','Starbucks')),'From Starbucks');
});

test('only the most recent language request applies when requests finish out of order',async()=>{
  let resolveFrench;
  const {api}=createI18n(async url=>{
    const code=url.match(/([a-z]+)\.json$/)[1];
    if(code==='fr')await new Promise(resolve=>resolveFrench=resolve);
    return {ok:true,json:async()=>dictionaries[code]};
  });
  await api.init({enabled:codes,base:'/locales'});
  const french=api.setLocale('fr');
  await api.setLocale('ja');
  resolveFrench(); await french;
  assert.equal(api.getLocale(),'ja');
});

test('loading titles use the saved language before app boot', async () => {
  const html = await fs.readFile(new URL('../public/wayfinding/index.html', import.meta.url), 'utf8');
  const startup = html.match(/<script>\s*\/\/ Translate the first frame[\s\S]*?<\/script>/)[0].replace(/^<script>|<\/script>$/g, '');
  for (const code of codes) {
    const title = {}, university = {}, attributes = {};
    const brand = {querySelector:tag=>tag==='strong'?title:university,setAttribute:(k,v)=>attributes[k]=v};
    vm.runInNewContext(startup, {localStorage:{getItem:()=>code},document:{querySelector:()=>brand}});
    assert.equal(title.textContent, dictionaries[code].viewer.walkthroughWayfinding);
    assert.equal(university.textContent, dictionaries[code].viewer.loadingUniversity);
    assert.equal(attributes.dir,code==='ar'?'rtl':'ltr');
  }
});
