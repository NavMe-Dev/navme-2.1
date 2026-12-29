const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');

for(const root of ['../../dashboard/public/wayfinding','../viewer']){
  const label=root.endsWith('wayfinding')?'dashboard':'platform';
  const source=fs.readFileSync(path.join(__dirname,root,'navme-campus/player.js'),'utf8');
  const vendor=fs.readFileSync(path.join(__dirname,root,'navme-campus/vendor/pannellum.navme.js'),'utf8');

  function fixture({reduce=false,query=''}={}){
    let scene='s1',loaded=true,time=0,view={pitch:0,yaw:0,hfov:100};
    const draws=[],timers=[],scenes=[],events=[],snapshots=[],animations=[];
    const status={s1:'tiles',s2:'pending',s3:'pending'};
    function layer(){
      return {style:{},setAttribute(){},addEventListener(){},removeEventListener(){},after(){},
      remove(){this.removed=true;},
      animate(frames,opts){
        let finish,reject;
        const finished=new Promise((resolve,fail)=>{finish=resolve;reject=fail;});
        const animation={layer:this,frames,opts,finished,finish,
          updatePlaybackRate(rate){this.playbackRate=rate;},
          cancel(){this.cancelled=true;reject(new DOMException('Cancelled','AbortError'));}};
        animations.push(animation);return animation;
      }};
    }
    const pane=layer(),xf={...layer(),getContext:()=>({drawImage(){snapshots.push(scene);}})};
    const renderer={
      getCanvas:()=>({width:1200,height:800}),
      baseFrameStatus:()=>status[scene],
      render:(...args)=>draws.push({scene,args})
    };
    const viewer={
      getRenderer:()=>renderer,isLoaded:()=>loaded,getScene:()=>scene,stopMovement(){},
      getPitch:()=>view.pitch,getYaw:()=>view.yaw,getHfov:()=>view.hfov,
      lookAt(pitch,yaw,hfov,_ms,done){view={pitch,yaw,hfov:hfov??view.hfov};done?.();},
      loadSceneForHandoff(name,pitch,yaw,hfov){
        scenes.push(name);scene=name;loaded=name==='s1';view={pitch,yaw,hfov};
      }
    };
    const tags={style:{}};
    const context={
      S:[null,{id:1,x:0,y:0,z:0},{id:2,x:1,y:0,z:0},{id:3,x:2,y:0,z:0}],
      NB:{1:[2,3]},viewer,cur:1,mode:'inside',MODES:{INSIDE:'inside',DOLLHOUSE:'dollhouse'},
      window:{matchMedia:true,addEventListener(){}},matchMedia:()=>({matches:reduce}),
      Q:new URLSearchParams(query),
      document:{createElement:tag=>tag==='canvas'?xf:layer()},$:(id)=>id==='#pano'?pane:tags,
      AbortController,DOMException,performance:{now:()=>time},
      setTimeout(fn,delay){
        const timer={fn,time:time+delay};
        timers.push(timer);timers.sort((a,b)=>a.time-b.time);
        return timer;
      },
      clearTimeout(timer){const index=timers.indexOf(timer);if(index>=0)timers.splice(index,1);},
      IS_MOBILE:false,IS_TOUCH:false,LOW_MEM:false,D2R:Math.PI/180,useVrPoses:false,
      dirty:false,hover:null,measureStart:null,lastPose:'',
      closeTag(){},emit:(name,data)=>events.push({name,data}),
      worldYaw:x=>x,panoYaw:x=>x,prefetchView:()=>0,
      commitScene(id){context.cur=id;events.push({name:'commit',id});},
      visibleFromCur:()=>true,ensureSurfaceTravel:async()=>{throw new Error('no geometry');},
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('let goChain='),source.indexOf('/* tiles Pannellum')),context);
    vm.runInContext(source.slice(source.indexOf('let transitioning='),source.indexOf('function commitScene(')),context);
    const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve();};
    return {context,draws,scenes,events,snapshots,animations,status,xf,flush,
      confirmScene(id){scene='s'+id;loaded=true;},
      async advance(ms){
        const until=time+ms;
        await flush();
        while(timers[0]?.time<=until){const next=timers.shift();time=next.time;next.fn();await flush();}
        time=until;await flush();
      }
    };
  }

  test(label+' embedded overview opens while its hidden initial panorama is pending',async()=>{
    let resolve,committed,mode='inside';
    const hiddenPanorama=new Promise(done=>{resolve=done;});
    const context={EMBED:true,Q:new URLSearchParams('mode=dollhouse&basemap=esri'),
      first:1,cur:-1,transitioning:false,ready:false,readyQ:[],window:{__xfStats:[]},
      MODES:{INSIDE:'inside',DOLLHOUSE:'dollhouse'},setMode:async value=>{mode=value;},
      waitDrawn:()=>hiddenPanorama,commitScene:id=>{committed=id;}};
    const start=source.indexOf("  const startMode=Q.get('mode');");
    const end=source.indexOf('}).catch(error=>{',start);
    await vm.runInNewContext('(async()=>{'+source.slice(start,end)+'})()',context);
    assert.equal(mode,'dollhouse');
    assert.equal(context.window.navmeReady,true);
    assert.equal(committed,undefined);
    resolve('cubemap');
    await hiddenPanorama;
    assert.equal(committed,1);
  });

  test(label+' zero destination tiles time out and do not advance the confirmed scan',async()=>{
    const f=fixture();
    const move=f.context.goTo(2,{transition:'instant'});
    const failure=assert.rejects(move,{code:'PANORAMA_UNAVAILABLE',reason:'readiness-timeout'});
    await f.flush();f.confirmScene(2);await f.advance(100);
    assert.equal(f.xf.style.opacity,'1');
    assert.deepEqual(f.snapshots,['s1']);
    assert.equal(f.context.cur,1);
    await f.advance(12100);await failure;
    assert.deepEqual(f.scenes,['s2','s1']);
    assert.equal(f.context.cur,1);
    assert.ok(f.events.every(e=>e.name==='transition.error'));
  });

  for(const kind of ['tiles','cubemap']){
    test(label+' commits '+kind+' only after drawing the requested arrival view and fading',async()=>{
      const f=fixture();
      const move=f.context.goTo(2,{transition:'fade',rotation:{x:12,y:75},zoom:88,playbackRate:.5});
      await f.flush();
      f.confirmScene(3);f.status.s3=kind;
      await f.advance(40);
      assert.equal(f.animations.length,0,'another scene cannot satisfy the move');
      f.confirmScene(2);f.status.s2=kind;
      await f.advance(40);
      assert.equal(f.context.cur,1);
      assert.deepEqual(f.draws.at(-1),{scene:'s2',args:[12*f.context.D2R,75*f.context.D2R,88*f.context.D2R]});
      assert.equal(f.animations[0].opts.duration,220,'explicit fades keep their duration');
      f.animations[0].finish();
      assert.equal(await move,2);
      assert.deepEqual(f.events.map(e=>e.name),['sweep.exit','commit','transition.end']);
      assert.equal(f.xf.style.opacity,'0');
    });
  }

  test(label+' cancellation invalidates active and queued moves and recovers the source',async()=>{
    const f=fixture();
    const first=assert.rejects(f.context.goTo(2,{transition:'instant'}),{name:'AbortError'});
    const second=assert.rejects(f.context.goTo(3,{transition:'instant'}),{name:'AbortError'});
    await f.flush();f.context.cancelMove();await f.advance(40);
    await Promise.all([first,second]);
    assert.deepEqual(f.scenes,['s2','s1']);
    assert.equal(f.context.cur,1);
    assert.deepEqual(f.events,[]);
  });

  test(label+' cancelling during reveal prevents a late arrival',async()=>{
    const f=fixture();
    const failed=assert.rejects(f.context.goTo(2,{transition:'fade'}),{name:'AbortError'});
    await f.flush();f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(f.animations.length,1);
    f.context.cancelMove();await failed;
    assert.deepEqual(f.scenes,['s2','s1']);
    assert.deepEqual(f.events,[]);
    assert.equal(f.context.cur,1);
  });

  test(label+' destination context loss retains confirmed guidance',async()=>{
    const f=fixture();
    const failure=assert.rejects(f.context.goTo(2,{transition:'instant'}),{reason:'context-lost'});
    await f.flush();f.confirmScene(2);f.status.s2='context-lost';await f.advance(40);
    await failure;
    assert.deepEqual(f.scenes,['s2','s1']);
    assert.equal(f.context.cur,1);
  });

  test(label+' unsafe surface uses the bounded fallback and reduced motion shortens it',async()=>{
    const f=fixture({reduce:true});
    const move=f.context.goTo(2,{transition:'fly'});
    await f.flush();f.confirmScene(2);f.status.s2='tiles';await f.advance(40);
    assert.equal(f.animations[0].opts.duration,120);
    f.animations[0].finish();await move;
    assert.equal(f.context.window.__xfStats[0].mode,'panorama-fade');
    const full=fixture();
    const ordinary=full.context.goTo(2,{transition:'fly'});
    await full.flush();full.confirmScene(2);full.status.s2='tiles';await full.advance(40);
    assert.equal(full.animations[0].opts.duration,650);
    full.animations.forEach(animation=>animation.finish());await ordinary;
    assert.equal(full.context.window.__xfStats[0].fallbackReason,'surface-renderer');
    assert.equal(full.context.window.__xfStats[0].mode,'panorama-glide');
  });

  test(label+' unverified travel glides and lands facing the authored turn',async()=>{
    const f=fixture();
    f.status.s1='cubemap';
    f.context.viewer.lookAt(0,20,100);
    f.context.setPlaybackRate(.75);
    const move=f.context.goTo(2,{transition:'fly',preview:true,playbackRate:.75,transitionTime:800,
      guidanceIndex:1,nextPhoto:3,routeBearing:{x:0,y:-2,z:0}});
    await f.flush();
    assert.equal(f.context.viewer.getYaw(),90,'the route heading is applied behind the cover');
    assert.equal(f.animations.length,0,'an incomplete destination cannot begin a reveal');
    f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(f.context.cur,1);
    const [source,arrival,blur]=f.animations;
    assert.equal(source.opts.duration,650,'the 1× duration has a minimum glide time');
    assert.equal(source.frames.at(-1).transform,'scale(1.26)');
    assert.ok(parseFloat(source.frames[0].transformOrigin)<50,'the clear path follows the travel bearing');
    assert.equal(arrival.frames[0].transform,'scale(1)');
    assert.ok(f.context.viewer.getHfov()>100,'arrival has room to move forward');
    assert.match(blur.layer.style.cssText,/radial-gradient/);
    assert.deepEqual(f.animations.map(animation=>animation.playbackRate),[.75,.75,.75]);
    f.context.setPlaybackRate(1.5);
    assert.deepEqual(f.animations.map(animation=>animation.playbackRate),[1.5,1.5,1.5]);
    f.animations.forEach(animation=>animation.finish());
    assert.equal(await move,2);
    assert.equal(f.context.viewer.getYaw(),90,'look along the route rather than toward the next capture');
    assert.equal(f.context.viewer.getHfov(),120,'guided fallback lands at the wide route framing');
    assert.ok(blur.layer.removed);
    assert.equal(f.context.window.__xfStats[0].mode,'panorama-glide');
  });

  test(label+' panorama-only retry skips surface preparation and cleans up on cancel',async()=>{
    const f=fixture({query:'travelBlur=0'});
    let prepared=false;
    f.context.ensureSurfaceTravel=async()=>{prepared=true;throw new Error('no geometry');};
    const failed=assert.rejects(f.context.goTo(2,{transition:'fly',panoramaOnly:true}),{name:'AbortError'});
    await f.flush();f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(prepared,false);
    assert.equal(f.animations.length,2);
    f.context.cancelMove();await failed;
    assert.ok(f.animations.every(animation=>animation.cancelled));
    assert.equal(f.context.cur,1);
    assert.equal(f.context.viewer.getHfov(),100);
    assert.deepEqual(f.scenes,['s2','s1']);
  });

  test(label+' a single preview hop uses panoramic rotation and waits for a complete arrival',async()=>{
    const f=fixture();
    f.context.viewer.lookAt(0,170,100);
    let moving=false;
    f.context.ensureSurfaceTravel=async()=>({
      capturePose:scan=>scan,
      async flyPanoramas(from,to,pose,duration,stats,prepare){
        assert.deepEqual([from,to,pose.yaw,pose.arrival.yaw],[1,2,170,-170]);
        await prepare(pose.arrival);
        moving=true;
        return Object.assign(()=>{},{assertReady(){},canvas:f.xf});
      }
    });
    const move=f.context.goTo(2,{preview:true,path:[1,2],worldRotation:{x:0,y:-170}});
    await f.flush();
    assert.equal(moving,false);
    f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(moving,true);
    assert.equal(f.context.cur,1);
    f.animations[0].finish();
    await move;
    assert.equal(f.context.window.__xfStats[0].mode,'panorama-flight');
    assert.equal(f.context.viewer.getYaw(),-170);
  });

  test(label+' verified destination is ready before the surface starts moving',async()=>{
    const f=fixture();
    let released=false,started=false,finishFlight;
    f.context.ensureSurfaceTravel=async()=>({
      capturePose:scan=>scan,
      async flyRoute(_path,pose,_duration,_stats,onStart){
        await onStart({pitch:4,yaw:18,hfov:pose.hfov});
        started=true;
        await new Promise(resolve=>{finishFlight=resolve;});
        return Object.assign(()=>{released=true;},{assertReady(){},canvas:{animate:f.xf.animate}});
      },
    });
    const move=f.context.goTo(2,{transition:'fly'});
    await f.flush();
    assert.equal(f.xf.style.opacity,'1');
    assert.equal(released,false);
    assert.deepEqual(f.scenes,['s2']);
    assert.equal(started,false);
    f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(f.animations.length,0);
    assert.equal(started,true);
    finishFlight();await f.flush();
    assert.equal(f.context.cur,1);
    assert.equal(released,false);
    assert.deepEqual(f.draws.at(-1).args,[4*f.context.D2R,18*f.context.D2R,100*f.context.D2R]);
    f.animations[0].finish();
    await move;
    assert.equal(released,true);
    assert.equal(f.context.cur,2);
  });

  test(label+' depth glide waits for the destination even with softening disabled',async()=>{
    const f=fixture();
    let moving=false;
    f.context.ensureSurfaceTravel=async()=>({
      capturePose:scan=>scan,
      async flyRoute(){throw new Error('missing geometry');},
      async flyDepthHop(_from,_to,view,arrival,_signal,_stats,onReady){
        assert.equal(arrival.softening,false);
        await onReady({...arrival,hfov:view.hfov});
        moving=true;
        return Object.assign(()=>{}, {assertReady(){},canvas:{animate:f.xf.animate}});
      },
    });
    const move=f.context.goTo(2,{transition:'fly',guidanceIndex:1,peripheralSoftening:false});
    await f.flush();f.confirmScene(2);await f.advance(80);
    assert.equal(moving,false);
    assert.equal(f.context.cur,1);
    f.status.s2='cubemap';await f.advance(40);
    assert.equal(moving,true);
    f.animations[0].finish();
    assert.equal(await move,2);
    assert.equal(f.context.window.__xfStats[0].mode,'depth-flight');
  });

  test(label+' a short depth approach reveals during motion and commits once',async()=>{
    const f=fixture();
    let finish,releaseCount=0;
    f.context.ensureSurfaceTravel=async()=>({
      capturePose:scan=>scan,
      async flyRoute(){throw new Error('missing geometry');},
      async flyDepthHop(_from,_to,view,arrival,_signal,_stats,onReady,onReveal){
        await onReady({...arrival,hfov:view.hfov});
        onReveal();
        await new Promise(resolve=>{finish=resolve;});
        return Object.assign(()=>{releaseCount++;},{revealed:true,assertReady(){},canvas:f.xf});
      }
    });
    const move=f.context.goTo(2,{transition:'fly',guidanceIndex:1});
    await f.flush();f.confirmScene(2);f.status.s2='cubemap';await f.advance(40);
    assert.equal(f.xf.style.opacity,'0');
    assert.equal(f.context.cur,1);
    finish();
    assert.equal(await move,2);
    assert.equal(releaseCount,1);
    assert.equal(f.animations.length,0);
  });

  test(label+' renderer checks successful base tiles independently of optional sharper tiles',()=>{
    const start=vendor.indexOf('this.baseFrameStatus =');
    const end=vendor.indexOf('this.getCanvas=',start);
    const context={z:'multires',a:{isContextLost:()=>false},c:{currentNodes:[]}};
    vm.runInNewContext(vendor.slice(start,end),context);
    assert.equal(context.baseFrameStatus(),'pending');
    context.c.currentNodes.push({level:1,textureLoaded:1});
    assert.equal(context.baseFrameStatus(),'tile-error');
    context.c.currentNodes[0].textureLoaded=2;
    context.c.currentNodes.push({level:2,textureLoaded:1});
    assert.equal(context.baseFrameStatus(),'tiles');
  });
}
