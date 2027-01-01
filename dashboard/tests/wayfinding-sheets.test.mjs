import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/wayfinding/ui.js',import.meta.url),'utf8');
function searchSheet(width,height,keyboard=0) {
  const context = vm.createContext({
    innerWidth:width, innerHeight:height,
    window:{visualViewport:{height:height-keyboard}},
    getComputedStyle:()=>({bottom:keyboard+'px'}),
    $:id=>id==='acSheet' ? {offsetWidth:Math.min(width,400)}
      : {getBoundingClientRect:()=>({bottom:92})}
  });
  for (const [start,end] of [['const middleSheetFraction','function drawerMaxHeight('],
    ['function searchHeights(','function bindSearchSheet(']]) {
    vm.runInContext(source.slice(source.indexOf(start),source.indexOf(end)),context);
  }
  return {levels:Array.from(context.searchHeights()),step:context.sheetStep,keyboardLayout:context.keyboardLayout};
}

test('the keyboard inset follows the visible bottom even when Safari pans the page',()=>{
  const {keyboardLayout}=searchSheet(375,667);
  for(const offsetTop of [0,18,87]){
    const layout=keyboardLayout({height:320,offsetTop,scale:1},667);
    assert.equal(layout.open,true);
    assert.equal(667-layout.bottom,320+offsetTop);
  }
  assert.equal(keyboardLayout({height:610,offsetTop:0,scale:1},667).open,false);
  assert.equal(keyboardLayout({height:335,offsetTop:12,scale:2},667).open,false);
  assert.equal(keyboardLayout({height:667,offsetTop:3,scale:1},667).bottom,0);
});

test('long swipes stop at the middle in both directions, including while dragging',()=>{
  const {levels,step}=searchSheet(375,667);
  assert.deepEqual(levels,[213,307,447]);
  for (const [index,delta] of [[0,500],[2,-500]]) {
    const result=step(levels,index,delta);
    assert.equal(result.index,1);
    assert.equal(result.height,307);
  }
  assert.equal(step(levels,1,180).index,2);
  assert.equal(step(levels,1,-180).index,0);
  assert.equal(step(levels,1,7).index,1);
});

test('the middle stop adjusts to screen and keyboard space',()=>{
  for (const [width,height,keyboard] of [[320,568,0],[390,844,0],[390,844,420],[1280,800,0]]) {
    const {levels:[low,mid,high]}=searchSheet(width,height,keyboard);
    assert.ok(low<mid && mid<high);
    assert.ok(high<=height-keyboard-100);
    if (!keyboard) assert.equal(mid,Math.round(height*.46));
  }
});
