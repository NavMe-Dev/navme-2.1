const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('shipped SDK forwards measurement to renderer and returns its durations',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/navme-tour-sdk.js'),'utf8');
 let listener,request;const win={postMessage:m=>queueMicrotask(()=>{
  if(m.type==='connect')listener({source:win,data:{__navme:1,type:'connected',version:'test',modes:{},namespaces:{Sweep:['measureRoute','cancelMove']}}});
  if(m.type==='call'){request=m;listener({source:win,data:{__navme:1,type:'result',id:m.id,ok:true,result:[{metres:20,durationMs:3250}]}});}
 })};
 const window={addEventListener:(name,fn)=>listener=fn,removeEventListener:()=>{}};
 const c={window,URL,location:{href:'http://localhost:3001/'},setInterval:()=>1,clearInterval:()=>{},setTimeout:()=>1,console};vm.createContext(c);vm.runInContext(source,c);
 const sdk=await window.NavmeTour.connect({src:'http://localhost:3001/wayfinding/navme-campus/',contentWindow:win});
 const legs=[{path:[1,2],scanStops:[]}],result=await sdk.Sweep.measureRoute(legs);
 assert.equal(request.ns,'Sweep');assert.equal(request.method,'measureRoute');assert.equal(request.args[0],legs);assert.equal(result[0].durationMs,3250);
 await sdk.Sweep.cancelMove();assert.equal(request.ns,'Sweep');assert.equal(request.method,'cancelMove');sdk.disconnect();
});

for(const root of ['../../dashboard/public/wayfinding','../viewer']){
  const source=fs.readFileSync(path.join(__dirname,root,'navme-campus/navme-tour-sdk.js'),'utf8');
  const label=root.endsWith('wayfinding')?'dashboard':'platform';
  test(label+' cold NavMe handshake accepts late readiness and cancels stale connections',async()=>{
    let listener,tick,now=0,pings=0,current=true;
    const win={postMessage(){pings++;}};
    const iframe={src:'http://localhost:3001/wayfinding/navme-campus/',contentWindow:win};
    const window={
      addEventListener(_name,fn){listener=fn;},
      removeEventListener(_name,fn){assert.equal(listener,fn);listener=null;}
    };
    vm.runInNewContext(source,{
      window,URL,location:{href:iframe.src},Date:{now:()=>now},
      setInterval(fn){tick=fn;return 1;},clearInterval(){tick=null;}
    });

    const connecting=window.NavmeTour.connect(iframe,{timeout:60000,isCurrent:()=>current});
    now=25000;tick();
    assert.equal(pings,2);
    listener({source:win,data:{__navme:1,type:'connected',version:'test'}});
    const sdk=await connecting;
    sdk.disconnect();
    assert.equal(listener,null);

    const cancelled=window.NavmeTour.connect(iframe,{timeout:60000,isCurrent:()=>current});
    const failure=assert.rejects(cancelled,/connect cancelled/);
    current=false;tick();
    await failure;
    assert.equal(tick,null);
    assert.equal(listener,null);
    assert.equal(pings,3,'stale connection sends no further messages');
  });
}
