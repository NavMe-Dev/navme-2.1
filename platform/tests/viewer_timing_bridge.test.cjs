const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('shipped SDK forwards measurement to renderer and returns its durations',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/navme-tour-sdk.js'),'utf8');
 let listener,request;const win={postMessage:m=>queueMicrotask(()=>{
  if(m.type==='connect')listener({source:win,data:{__navme:1,type:'connected',version:'test',modes:{}}});
  if(m.type==='call'){request=m;listener({source:win,data:{__navme:1,type:'result',id:m.id,ok:true,result:[{metres:20,durationMs:3250}]}});}
 })};
 const window={addEventListener:(name,fn)=>listener=fn,removeEventListener:()=>{}};
 const c={window,URL,location:{href:'http://localhost:3001/'},setInterval:()=>1,clearInterval:()=>{},setTimeout:()=>1,console};vm.createContext(c);vm.runInContext(source,c);
 const sdk=await window.NavmeTour.connect({src:'http://localhost:3001/wayfinding/navme-campus/',contentWindow:win});
 const legs=[{path:[1,2],scanStops:[]}],result=await sdk.Sweep.measureRoute(legs);
 assert.equal(request.ns,'Sweep');assert.equal(request.method,'measureRoute');assert.equal(request.args[0],legs);assert.equal(result[0].durationMs,3250);sdk.disconnect();
});
