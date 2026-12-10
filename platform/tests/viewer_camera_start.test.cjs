const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){
 const source=fs.readFileSync(path.join(__dirname,'../viewer/ui.js'),'utf8');
 const S={mode:'dir',from:null,to:{id:'destination'}};
 const nodes=[{id:'upper',x:2,y:3,z:4,floor:'F1'},{id:'lower',x:2,y:3,z:0,floor:'F0'}];
 const calls=[];
 const ctx={S,window:{MpPreview:{thumbnailSweepNodes:async()=>nodes,focusAt:async p=>calls.push(['focus',p])}},syncDirFields(){},computeRoute(){calls.push(['route'])},toast(){}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('  async function applyCameraStart('),source.indexOf('  function applyVpsResult(')),ctx);
 return {ctx,S,calls};
}
test('Camera match selects its scan and preserves destination',async()=>{
 const {ctx,S,calls}=fixture(),destination=S.to;
 await ctx.applyCameraStart({scan_id:'upper',display_id:'12'});
 assert.equal(S.from.scanId,'upper');assert.equal(S.from.z,4);assert.equal(S.to,destination);
 assert.equal(S.from.name,'Your location · Scan 12');assert.equal(calls[1][0],'route');
});
test('Coordinate fallback stays on the correct level; distant results do not change origin',async()=>{
 const {ctx,S,calls}=fixture();await ctx.applyCameraStart({x:2,y:3,z:0});assert.equal(S.from.scanId,'lower');
 const origin=S.from;await ctx.applyCameraStart({x:200,y:300,z:0});assert.equal(S.from,origin);assert.equal(calls.length,2);
});
test('A changed destination discards a stale location request',async()=>{
 const {ctx,S,calls}=fixture();await ctx.applyCameraStart({scan_id:'upper'},{destination:{id:'old'}});
 assert.equal(S.from,null);assert.equal(calls.length,0);
});
