const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../viewer/mp_preview.js'),'utf8');
function setup({fail=false, pending=false}={}) {
  const elements=[], timers=new Map(), classes=new Set(['navme-tour-bg']); let timer=0,connects=0,disconnected=0,resolveReady;
  const ready=pending?new Promise(r=>resolveReady=r):Promise.resolve(!fail);
  function node(){const n={style:{},attributes:{},listeners:{},setAttribute(k,v){this.attributes[k]=v},removeAttribute(k){delete this.attributes[k]},addEventListener(k,cb){this.listeners[k]=cb},remove(){elements.splice(elements.indexOf(this),1)},appendChild(child){child.parentElement=this;elements.push(child);queueMicrotask(()=>child.listeners.load?.())}};return n;}
  const body=node();body.classList={add(...c){c.forEach(x=>classes.add(x))},remove(...c){c.forEach(x=>classes.delete(x))}};
  const frame=node();frame.id='mpFrame';body.appendChild(frame);
  const native={disconnect(){disconnected++}},navme={name:'navme'};
  const ctx={URL,console:{warn(){}},document:{body,createElement:node},window:{MP_SDK:{connect:async()=>{connects++;return native}}},
    viewerIdentity:()=> 'building',navmeTourUrl:'https://navme-maps.onrender.com/maps/uncc-main-campus/',mpSdk:navme,focusGen:0,
    $:id=>elements.find(x=>x.id===id),cancelWalkTo(){},cancelPlayback(){},toast(){},resolveConfig:async()=>({applicationKey:'public-key',modelId:'resolved-model'}),
    showcaseUrl:(_,s)=>'https://my.matterport.com/show/?m=model'+(s?'&ss='+s:''),loadSdkScript:async()=>{},waitPlaying:()=>ready,
    getLiveConnection:()=>({sdk:ctx.mpSdk,iframe:ctx.$('mpFrame')}),setTimeout(fn){timers.set(++timer,fn);return timer},clearTimeout(id){timers.delete(id)}};
  vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('  // Hybrid lifecycle:'),source.indexOf('  async function open(route)')),ctx);
  return {ctx,frame,navme,native,elements,classes,timers,counts:()=>({connects,disconnected}),resolveReady};
}
test('no eager Matterport load; repeated selection uses one session; route exit restores NavMe and reuses the prepared viewer',async()=>{
  const x=setup(),c=x.ctx;assert.equal(x.counts().connects,0);
  await Promise.all([c.warmMatterport('original-sweep'),c.warmMatterport('next-sweep')]);
  assert.equal(x.counts().connects,1);assert.equal(c.mpSdk,x.navme);
  const warm=x.elements.find(n=>n.id==='mpWarmFrame');assert.equal(new URL(warm.src).searchParams.get('ss'),'original-sweep');assert.equal(new URL(warm.src).searchParams.get('dh'),'0');
  const live=await c.enterMatterportRoute();assert.equal(live.sdk,x.native);assert.equal(c.mpSdk,x.native);assert.equal(x.frame.hidden,true);assert.equal(c.navmeTourUrl,'');
  c.returnToNavme();assert.equal(c.mpSdk,x.navme);assert.equal(x.frame.id,'mpFrame');assert.equal(x.frame.hidden,false);assert.equal(x.counts().disconnected,0);
  assert.equal((await c.enterMatterportRoute()).sdk,x.native);assert.equal(x.counts().connects,1);c.returnToNavme();c.disposeHybrid();
});
test('failed preparation leaves NavMe usable and releases failed iframe',async()=>{const x=setup({fail:true});assert.equal(await x.ctx.enterMatterportRoute(),null);assert.equal(x.ctx.mpSdk,x.navme);assert.equal(x.frame.id,'mpFrame');assert.equal(x.counts().disconnected,1)});
test('cancel during loading cannot activate a late Matterport result',async()=>{const x=setup({pending:true});const work=x.ctx.enterMatterportRoute();await new Promise(setImmediate);x.ctx.returnToNavme();x.resolveReady(true);assert.equal(await work,null);assert.equal(x.ctx.mpSdk,x.navme);x.ctx.disposeHybrid()});
test('idle expiry releases prepared renderer',async()=>{const x=setup();await x.ctx.warmMatterport();for(const fn of [...x.timers.values()])fn();assert.equal(x.counts().disconnected,1);assert.equal(x.ctx.mpSdk,x.navme)});
test('requested walkthrough exposes pending Showcase and cancellation restores browsing',async()=>{
  const x=setup({pending:true});const task=x.ctx.enterMatterportRoute();await new Promise(setImmediate);
  const warm=x.elements.find(n=>n.id==='mpWarmFrame');
  assert.equal(new URL(warm.src).searchParams.get('m'),'resolved-model');
  assert.equal(warm.style.opacity,'1');assert.equal(warm.style.pointerEvents,'auto');
  assert.equal(warm.attributes['aria-hidden'],undefined);
  const cancel=x.elements.find(n=>typeof n.onclick==='function');cancel.onclick();
  assert.equal(warm.style.opacity,'0');assert.equal(warm.style.pointerEvents,'none');
  x.resolveReady(true);assert.equal(await task,null);assert.equal(x.ctx.mpSdk,x.navme);x.ctx.disposeHybrid();
});
