const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/surface-travel.js'),'utf8');
test('nearby route revisits reuse tiles and cache stays within mobile GPU budget',async()=>{
 const cache=new Map(),loads=[],disposed=[],sections=Array.from({length:6},(_,id)=>({id,n:1000000,min:[id*100,0,0],max:[id*100+1,1,1]}));
 const c={cache,sections,mobile:true,campus:true,world:{remove(){}},setTimeout:f=>f(),gpu:t=>t.n*12,distance:(t,p)=>Math.abs(t.min[0]-p.x),loadGeometry:async t=>{loads.push(t.id);cache.set(t.id,{visible:true,userData:{gpuBytes:t.n*12},geometry:{dispose:()=>disposed.push(t.id)}});}};
 vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  async function prewarm('),source.indexOf('  let viewportKey')),c);
 const warm=async id=>{const stats={};await c.prewarm([{x:id*100,y:0,z:0}],stats);assert(stats.peakGpuBytes<=48*1024*1024);assert.equal([...cache.values()].filter(m=>m.visible).length,1);};
 await warm(0);await warm(1);await warm(0);assert.deepEqual(loads,[0,1]);
 for(let id=2;id<6;id++)await warm(id);
 assert(cache.size<=4);assert(disposed.length>0);assert(cache.has(5));
});
