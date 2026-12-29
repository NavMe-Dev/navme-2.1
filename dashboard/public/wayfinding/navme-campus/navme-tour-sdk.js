/*! navme-tour-sdk.js v1.1.0 — postMessage client for the NavMe 360 tour player.
 *  Usage:  const sdk = await NavmeTour.connect(document.getElementById('tour'));
 *          sdk.Sweep.current.subscribe(s => console.log(s.id));
 *          await sdk.Sweep.moveTo(12, {rotation:{x:-5, y:90}, transition:'fade'});
 */
(function(root){
  'use strict';
  function connect(iframe, opts){
    opts=opts||{};
    const win=iframe.contentWindow||iframe, timeout=opts.timeout||20000;
    let target='*';try{target=new URL(iframe.src,location.href).origin;}catch(e){}
    if(target==='null')target='*';
    let seq=0;const pending=new Map(),obsCbs=new Map(),obsVal=new Map(),evCbs=new Map();
    const send=m=>win.postMessage(Object.assign({__navme:1},m),target);
    function onMsg(e){const m=e.data;if(!m||m.__navme!==1||e.source!==win)return;
      if(m.type==='result'){const p=pending.get(m.id);if(p){pending.delete(m.id);m.ok?p.res(m.result):p.rej(new Error(m.error));}}
      else if(m.type==='observe'){obsVal.set(m.key,m.value);(obsCbs.get(m.key)||[]).forEach(f=>{try{f(m.value)}catch(err){console.error(err)}});}
      else if(m.type==='event'){[...(evCbs.get(m.name)||[]),...(evCbs.get('*')||[])].forEach(f=>{try{f(m.data,m.name)}catch(err){console.error(err)}});}
      else if(m.type==='connected'&&hello){const h=hello;hello=null;h(m);}}
    window.addEventListener('message',onMsg);
    let hello=null;
    const call=(ns,method,args)=>new Promise((res,rej)=>{const id=++seq;pending.set(id,{res,rej});send({type:'call',id,ns,method,args:args||[]});
      setTimeout(()=>{if(pending.has(id)){pending.delete(id);rej(new Error(`timeout ${ns}.${method}`));}},opts.callTimeout||(ns==='Sweep'&&method==='moveTo'?300000:30000));});
    function observable(key){return{
      subscribe(cb){let l=obsCbs.get(key);if(!l){l=new Set();obsCbs.set(key,l);send({type:'subscribe',key});}l.add(cb);if(obsVal.has(key))cb(obsVal.get(key));
        return{cancel(){l.delete(cb);if(!l.size){obsCbs.delete(key);send({type:'unsubscribe',key});}}};},
      get(){return obsVal.get(key);},
      waitUntil(pred){return new Promise(res=>{const s=this.subscribe(v=>{if(pred(v)){setTimeout(()=>s.cancel());res(v);}});});}};}
    return new Promise((resolve,reject)=>{
      const t0=Date.now();let timer;
      hello=info=>{clearInterval(timer);
        const m=(ns,name)=>(...a)=>call(ns,name,a);
        const sdk={version:info.version,info,
          Model:{getData:m('Model','getData')},
          Sweep:{measureRoute:m('Sweep','measureRoute'),moveTo:m('Sweep','moveTo'),cancelMove:info.namespaces?.Sweep?.includes('cancelMove')?m('Sweep','cancelMove'):undefined,
            setPlaybackRate:info.namespaces?.Sweep?.includes('setPlaybackRate')?m('Sweep','setPlaybackRate'):undefined,
            getData:m('Sweep','getData'),current:observable('sweep.current'),data:observable('sweep.data'),
            Transition:{FLY:'fly',FADE:'fade',INSTANT:'instant'}},
          Camera:{TransitionType:{FLY:'transition.fly',FADEOUT:'transition.fade',INSTANT:'transition.instant'},pose:observable('camera.pose'),getPose:m('Camera','getPose'),rotateTo:m('Camera','rotateTo'),rotateToWorld:m('Camera','rotateToWorld'),rotate:m('Camera','rotate'),
            zoomTo:m('Camera','zoomTo'),zoomBy:m('Camera','zoomBy'),lookAt:m('Camera','lookAt')},
          Mode:{Mode:info.modes,current:observable('mode.current'),moveTo:m('Mode','moveTo')},
          Floor:{getData:m('Floor','getData'),current:observable('floor.current'),data:observable('floor.data')},
          Room:{getData:m('Room','getData'),current:observable('room.current'),data:observable('room.data')},
          Tag:{data:observable('tag.data'),getData:m('Tag','getData'),add:m('Tag','add'),edit:m('Tag','edit'),remove:m('Tag','remove'),
            navigate:m('Tag','navigate'),open:m('Tag','open'),setVisible:m('Tag','setVisible'),exportJSON:m('Tag','exportJSON'),importJSON:m('Tag','importJSON'),reset:m('Tag','reset')},
          Measurement:{data:observable('measurement.data'),mode:observable('measurement.mode'),toggleMode:m('Measurement','toggleMode'),
            add:m('Measurement','add'),distance:m('Measurement','distance'),clear:m('Measurement','clear'),getData:m('Measurement','getData')},
          Pointer:{intersection:observable('pointer.intersection'),intersectAt:m('Pointer','intersectAt'),intersectCenter:m('Pointer','intersectCenter')},
          Label:{data:observable('label.data'),getData:m('Label','getData'),setVisible:m('Label','setVisible')},
          Tour:{data:observable('tour.data'),current:observable('tour.current'),getData:m('Tour','getData'),start:m('Tour','start'),stop:m('Tour','stop'),
            next:m('Tour','next'),prev:m('Tour','prev'),step:m('Tour','step')},
          Trim:{data:observable('trim.data'),list:m('Trim','list'),getData:m('Trim','getData'),add:m('Trim','add'),remove:m('Trim','remove'),
            setEnabled:m('Trim','setEnabled'),clear:m('Trim','clear'),exportJSON:m('Trim','exportJSON'),importJSON:m('Trim','importJSON'),setToolVisible:m('Trim','setToolVisible')},
          Dollhouse:{pickAt:m('Dollhouse','pickAt'),clickToWalkthrough:m('Dollhouse','clickToWalkthrough'),moveTo:m('Dollhouse','moveTo'),
            setMarkerSize:m('Dollhouse','setMarkerSize'),getMarkerSize:m('Dollhouse','getMarkerSize'),setHitOptions:m('Dollhouse','setHitOptions'),getHitOptions:m('Dollhouse','getHitOptions')},
          Voice:{state:observable('voice.state'),setEnabled:m('Voice','setEnabled'),isEnabled:m('Voice','isEnabled'),setLanguage:m('Voice','setLanguage'),getLanguage:m('Voice','getLanguage'),
            getLanguages:m('Voice','getLanguages'),speak:m('Voice','speak'),stop:m('Voice','stop'),getState:m('Voice','getState'),getStrings:m('Voice','getStrings')},
          on(name,cb){let l=evCbs.get(name);if(!l){l=new Set();evCbs.set(name,l);}l.add(cb);return{cancel:()=>l.delete(cb)};},
          off(name,cb){const l=evCbs.get(name);if(l)l.delete(cb);},
          disconnect(){window.removeEventListener('message',onMsg);pending.forEach(p=>p.rej(new Error('disconnected')));pending.clear();}};
        resolve(sdk);};
      const ping=()=>{
        const stale=opts.isCurrent && !opts.isCurrent();
        if(stale || Date.now()-t0>timeout){
          clearInterval(timer);hello=null;window.removeEventListener('message',onMsg);
          reject(new Error(stale?'NavmeTour.connect cancelled':'NavmeTour.connect timeout'));
          return;
        }
        send({type:'connect',id:0});
      };
      timer=setInterval(ping,300);ping();});
  }
  const api={connect,Event:{SWEEP_ENTER:'sweep.enter',SWEEP_EXIT:'sweep.exit',CAMERA_MOVE:'camera.move',MODE_CHANGE:'mode.change',TAG_CLICK:'tag.click',ROOM_ENTER:'room.enter',
    TOUR_STEP:'tour.step',TOUR_STARTED:'tour.started',TOUR_STOPPED:'tour.stopped',TOUR_ENDED:'tour.ended',MEASUREMENT_ADD:'measurement.add',TRIM_CHANGE:'trim.change',TRIM_ADD:'trim.add',TRIM_REMOVE:'trim.remove',
    TRANSITION_END:'transition.end',VOICE_START:'voice.start',VOICE_END:'voice.end',VOICE_LANGUAGE:'voice.language',VOICE_ENABLED:'voice.enabled',DOLLHOUSE_PICK:'dollhouse.pick'}};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.NavmeTour=api;
})(typeof window!=='undefined'?window:this);
