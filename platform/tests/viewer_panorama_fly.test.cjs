const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/player.js'),'utf8');
function fixture(){
  const frames=[];let time=0;
  const outgoing={clientWidth:400,clientHeight:300,style:{}},incoming={style:{transform:'original',transformOrigin:'center'}};
  const ctx={xfToken:1,performance:{now:()=>time},requestAnimationFrame(fn){frames.push(fn)}};
  vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('async function flyPanoramaTransition'),source.indexOf('async function goTo1')),ctx);
  return{ctx,frames,outgoing,incoming,tick(ms){time=ms;frames.shift()(time)}};
}
test('flight glides toward the selected point and restores canvas transforms',async()=>{
  const f=fixture(),p=f.ctx.flyPanoramaTransition(f.outgoing,f.incoming,[300,100],550,1,true);
  f.tick(275);assert.equal(f.outgoing.style.transformOrigin,'75% 33.33333333333333%');
  assert.equal(f.outgoing.style.transform,'scale(1.09)');assert.equal(+f.outgoing.style.opacity,1);
  f.tick(484);assert.equal(+f.outgoing.style.opacity,1);
  f.tick(517);assert(Math.abs(+f.outgoing.style.opacity-.5)<1e-6);
  f.tick(550);await p;assert.equal(f.outgoing.style.opacity,'0');assert.equal(f.incoming.style.transform,'original');
  assert.equal(f.incoming.style.transformOrigin,'center');
});
test('instant handoff skips animation entirely',async()=>{
  const f=fixture();await f.ctx.flyPanoramaTransition(f.outgoing,f.incoming,null,0,1,true);
  assert.equal(f.frames.length,0);assert.equal(f.outgoing.style.opacity,'0');assert.equal(f.incoming.style.transform,'original');
});
test('cancelling a flight cleans up its temporary image transforms',async()=>{
  const f=fixture(),p=f.ctx.flyPanoramaTransition(f.outgoing,f.incoming,null,550,1,true);
  f.tick(200);f.ctx.xfToken=2;f.tick(220);await p;
  assert.equal(f.outgoing.style.opacity,'0');assert.equal(f.incoming.style.transform,'original');assert.equal(f.frames.length,0);
});
