import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const context={window:{}};
vm.runInNewContext(await fs.readFile(new URL('../public/wayfinding/journey-preview.js',import.meta.url),'utf8'),context);
const {remaining}=context.window.WFJourneyPreview;
const journey=()=>({names:['A','B','C','D'],distances:[100,200,100],durations:[60000]});
test('total includes the active leg and every future leg, not walking ETA',()=>{
 assert.equal(remaining(journey(),0,30000,1),210000);
});
test('2x divides future times and accepts actual current remaining time',()=>{
 assert.equal(remaining(journey(),0,15000,2),105000);
});
test('completed legs are excluded and measured schedules replace estimates',()=>{
 const state=journey();state.durations[1]=90000;state.durations[2]=30000;
 assert.equal(remaining(state,1,40000,1),70000);
 assert.equal(remaining(state,2,0,1),0);
});
test('missing route estimates do not produce a misleading partial total',()=>{
 const state=journey();state.distances[2]=undefined;
 assert.equal(remaining(state,0,30000,1),null);
});
