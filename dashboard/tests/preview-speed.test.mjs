import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('preview selector halves every rate and keeps route time continuous',()=>{
  const src=readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
  let now=0;
  const controls={mpSpeed:{},mpSpeedDock:{}};
  const ctx=vm.createContext({performance:{now:()=>now},$:id=>controls[id],
    previewBudget:{rate:1},controlFlight(){},updateTravelTime(){}});
  vm.runInContext(src.slice(src.indexOf('  const PREVIEW_BASE_RATE'),src.indexOf('  let previewBudget'))+
    src.slice(src.indexOf('  function setPreviewSpeed('),src.indexOf('  function toast(')),ctx);
  let expected=0;
  for(const choice of [1,2,.5,.75,1.25,1.5]){
    ctx.setPreviewSpeed(choice);
    const rate=vm.runInContext('previewSpeed',ctx);
    assert.equal(rate,choice*1.5/2);
    assert.equal(controls.mpSpeed.value,String(choice));
    assert.equal(controls.mpSpeedDock.value,String(choice));
    assert.equal(ctx.routeTime(),expected);
    now+=1000;
    expected+=1000*rate;
    assert.equal(ctx.routeTime(),expected);
  }
});
