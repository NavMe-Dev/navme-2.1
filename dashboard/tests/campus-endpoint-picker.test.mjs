import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/wayfinding/ui.js', import.meta.url),'utf8');
test('both endpoint fields switch to the map once and leave active tours alone',async()=>{
  const requests=[];
  let active=false,playing=false;
  const player={navmeOverviewMode:()=>active,async navmeSwitchView(map){requests.push(map);return map;}};
  const context=vm.createContext({isCampus:()=>true,isMpMode:()=>true,Event,
    $:()=>({contentWindow:player}),document:{body:{matches:()=>playing}},
    window:{dispatchEvent(){active=true;}}});
  vm.runInContext(source.slice(source.indexOf('  function onCampusMap()'),source.indexOf('  // ---------------- boot')),context);
  for(const field of ['from','to']){
    active=false;
    context.mpFocusSelection(field);
    context.mpFocusSelection(field);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(active,true);
    context.mpFocusSelection(field);
  }
  active=false;playing=true;
  context.mpFocusSelection('to');
  assert.deepEqual(requests,[true,true]);
});
function picker(S,playing=false){
  const begin=source.indexOf('  const choosingEndpoint =');
  const end=source.indexOf('  const recent =',begin);
  const context=vm.createContext({S,isCampus:()=>true,document:{body:{matches:()=>playing}}});
  vm.runInContext(source.slice(begin,end),context);
  return context;
}

test('panorama follows the chosen endpoint, including while the opposite field is empty',()=>{
  const gym={id:'gym'}, room={id:'262'};
  const S={mode:'dir',from:null,to:room,dirFocus:'from'};
  const {panoramaTarget}=picker(S);
  assert.equal(panoramaTarget(),room);
  S.from=gym;
  assert.equal(panoramaTarget(),gym);
  S.dirFocus='to';
  assert.equal(panoramaTarget(),room);
  S.to=null;
  assert.equal(panoramaTarget(),gym);
  S.from='me';
  assert.equal(panoramaTarget(),null);
});

test('an active preview or walkthrough keeps its camera when switching from the map',()=>{
  const S={mode:'dir',to:{id:'262'},dirFocus:'to'};
  assert.equal(picker(S,true).panoramaTarget(),null);
  S.mode='nav';
  assert.equal(picker(S).panoramaTarget(),null);
});

test('choosing a building filters the focused field without replacing the other endpoint',()=>{
  const to={id:'262'},S={mode:'dir',dirFocus:'from',to};
  const ctx=picker(S);
  const input={id:'fromQ',value:'UREC'};
  let shown;
  Object.assign(ctx,{$:id=>id===input.id?input:null,isDesk:()=>true,closeSheet(){},
    ALL_CAT:'__all__',directionCategories:{toQ:'__all__'},renderAc:field=>shown=field});
  ctx.browseDirectionBuilding('university recreation center');
  assert.equal(ctx.searchSnap,2);
  assert.equal(ctx.directionCategories.fromQ,'university recreation center');
  assert.equal(ctx.directionCategories.toQ,'__all__');
  assert.equal(shown,input);
  assert.equal(input.value,'');
  vm.runInContext("directionPicker={role:'from',query:'UREC'}",ctx);
  ctx.browseDirectionBuilding(ctx.ALL_CAT);
  assert.equal(ctx.searchSnap,0);
  assert.equal(input.value,'UREC');
  assert.equal(ctx.directionCategories.fromQ,ctx.ALL_CAT);
  assert.equal(S.to,to);
  assert.equal(S.from,undefined);
});

test('mobile building and category picks dismiss the keyboard and show the middle stop',()=>{
  const ctx=picker({mode:'dir',dirFocus:'to'});
  let blurred=0;
  const input={id:'toQ',value:'union',blur(){blurred++;}};
  Object.assign(ctx,{$:()=>input,isDesk:()=>false,closeSheet(){},
    ALL_CAT:'__all__',directionCategories:{},renderAc(){}});
  ctx.browseDirectionBuilding('student union');
  assert.equal(ctx.searchSnap,1);
  ctx.searchSnap=2;
  ctx.browseDirectionBuilding('student union',new Set(['food']));
  assert.equal(ctx.searchSnap,1);
  assert.equal(blurred,2);
});
