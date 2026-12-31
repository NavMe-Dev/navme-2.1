import {floors,points,places as allPlaces,route,distance} from './routes.mjs';
import {viewer} from './model.mjs';

const $=id=>document.getElementById(id);
const icon=name=>'<svg aria-hidden="true" class="icon"><use href="union-map/icons.svg#'+name+'"></use></svg>';
for(const e of document.querySelectorAll('[data-icon]'))e.outerHTML=icon(e.dataset.icon);
const btn=(html,fn,cls='')=>{
  const b=document.createElement('button');b.className=cls;b.innerHTML=html;b.onclick=fn;return b;
};
const keys=Object.keys(floors).filter(key=>key!=='M');
const places=allPlaces.filter(p=>keys.includes(p.level));
const params=new URLSearchParams(location.search);
let level=keys.includes(params.get('floor'))?params.get('floor'):'L1';
const valid=id=>places.find(p=>p.id===id);
let from=valid(params.get('from'))||(level==='L1'?points['L1-bookstore']:places.find(p=>p.level===level));
let to=valid(params.get('to'))||places.find(p=>p!==from&&p.level===level&&p.rank===1);
if(from===to)to=null;
let legs=[],active=null,selected=null,filter='',field,rendered,timer,progress=0,playing=false,frame,lastTime;
const lineLayer=document.createElementNS('http://www.w3.org/2000/svg','svg');
lineLayer.setAttribute('width','100%');lineLayer.setAttribute('height','100%');
lineLayer.style.cssText='position:absolute;inset:0;overflow:visible';
lineLayer.innerHTML='<path fill="none" stroke="white" stroke-opacity=".95" stroke-width="9" stroke-linejoin="round"/><path fill="none" stroke="#5146ff" stroke-width="5" stroke-linejoin="round"/><path fill="none" stroke="#2821bd" stroke-width="5" stroke-linejoin="round"/><path fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
const [halo,line,done,arrows]=lineLayer.children;
const placePins=new Map(),startDot=document.createElement('div'),endDot=document.createElement('div'),cursor=document.createElement('div');
startDot.className='dot';endDot.className='dot end';cursor.className='dot moving';cursor.hidden=true;
$('markers').append(lineLayer,startDot,endDot,cursor);
for(const p of places){
  const b=btn(icon(p.icon)+p.name,()=>showPlace(p),'pin');
  b.setAttribute('aria-label',p.name+', '+floors[p.level].name);
  $('markers').append(b);placePins.set(p,b);b.hidden=true;
}
function placeAt(el,[x,y]){el.style.left=x+'px';el.style.top=y+'px'}
const isMobile=()=>matchMedia('(max-width:850px)').matches;
const feet=n=>Math.round(n/.3048)+' ft';
function plot(project,w,h,zoom,model){
  const path=rendered===level?active?.path:null;
  const xy=p=>project(p.x,p.z);
  const coords=path?.map(xy)||[];
  const d=coords.length>1?'M'+coords.join('L'):'';
  for(const shape of [halo,line,done])shape.setAttribute('d',d);
  let tips='',advance=32;
  for(let i=1;i<coords.length;i++){
    const [x,y]=coords[i-1],[u,v]=coords[i],length=Math.hypot(x-u,y-v);
    for(;advance<length;advance+=44){
      if(advance<7||length-advance<8)continue;
      const a=(u-x)/length,b=(v-y)/length,px=x+a*advance,py=y+b*advance;
      tips+='M'+(px-2*a-3*b)+','+(py-2*b+3*a)+'L'+(px+1.5*a)+','+(py+1.5*b)+'L'+(px-2*a+3*b)+','+(py-2*b-3*a);
    }
    advance-=length;
  }
  arrows.setAttribute('d',tips);
  startDot.hidden=!coords.length;endDot.hidden=coords.length<2;
  if(coords.length){placeAt(startDot,coords[0]);placeAt(endDot,coords.at(-1))}
  const used=[],compact=isMobile();
  const pins=[...places].sort((a,b)=>priority(a)-priority(b));
  function priority(p){return p===selected?-3:p===path?.at(-1)?-2:p===path?.[0]?-1:p.rank}
  for(const p of pins){
    const marker=placePins.get(p);
    if(p.level!==rendered||p.level!==level){marker.hidden=true;continue}
    const endpoint=p===path?.[0]||p===path?.at(-1),hot=endpoint||p===selected,end=endpoint&&p===path.at(-1);
    const [x,y]=xy(p);
    if(!hot&&p.rank===3&&zoom<1.15){marker.hidden=true;continue}
    const cls='pin'+(hot?' stop':'')+(end?' end':'')+(['Coffee','Utensils'].includes(p.icon)?' food':['ShoppingBag','BookOpen','Computer'].includes(p.icon)?' store':'');
    const width=(compact?30:38)+p.name.length*(compact?5.6:6.9),height=compact?27:34;
    const left=hot?Math.max(width/2+4,Math.min(w-width/2-4,x)):x;
    const top=hot?22:7;
    const r={l:left-width/2,r:left+width/2,t:y-height-top,b:y-top};
    const clash=()=>used.some(k=>r.l<k.r+6&&r.r>k.l-6&&r.t<k.b+7&&r.b>k.t-7);
    const margin=compact?4:8;
    const nearLine=()=>coords.some(([u,v],i)=>{
      if(i===0)return false;
      const [a,b]=coords[i-1],dx=u-a,dy=v-b;
      const cy=(r.b+r.t)/2;
      const t=Math.max(0,Math.min(1,((left-a)*dx+(cy-b)*dy)/(dx*dx+dy*dy||1)));
      return Math.abs(a+dx*t-left)<width/2+6&&Math.abs(b+dy*t-cy)<height/2+6;
    });
    const below=hot && y+height+20<h-(compact?52:2) && (clash()||nearLine()||r.t<(compact?46:4));
    if(below){r.t=y+18;r.b=r.t+height}
    marker.hidden=x<0||x>w||y<1||y>h||(!hot&&(clash()||nearLine()||r.l<margin||r.r>w-margin||r.t<(compact?55:4)||r.b>h-22));
    if(marker.hidden)continue;
    marker.className=cls+(below?' below':'');
    placeAt(marker,[left,y]);
    used.push(r);
  }
  if(active&&rendered===level)moveCursor();
}
let map;
try{map=viewer($('scene'),plot)}
catch(e){$('loading').textContent='3D rendering is unavailable. Enable WebGL to open the floor plan.';throw e}
function announce(s){
  clearTimeout(timer);$('notice').textContent=s;$('notice').hidden=false;
  timer=setTimeout(()=>$('notice').hidden=true,2500);
}
const floorButtons={};
for(const key of [...keys].reverse()){
  const b=btn(floors[key].label,()=>{stop();setLevel(key)});
  b.setAttribute('aria-label',floors[key].name);b.title=floors[key].name;
  floorButtons[key]=b;$('floors').append(b);
}
function refreshFloor(){
  active=legs.find(l=>l.level===level);
  for(const [key,b] of Object.entries(floorButtons)){
    b.className=key===level?'on':legs.some(l=>l.level===key)?'visited':'';
    b.setAttribute('aria-pressed',key===level);
  }
  $('floorName').querySelector('span').textContent=floors[level].name+(floors[level].approx?' · Approximate':'')+' · Preview';
  const url=new URL(location.href);url.searchParams.set('floor',level);
  for(const [name,p] of [['from',from],['to',to]]){
    if(p)url.searchParams.set(name,p.id);else url.searchParams.delete(name);
  }
  history.replaceState(null,'',url);
  map.draw();
}
let loadSeq=0;
async function setLevel(id){
  const token=++loadSeq;
  closePlace();level=id;refreshFloor();
  if(rendered===id&&$('loading').hidden){map.fit();return true}
  $('markers').hidden=true;$('loading').hidden=false;$('loading').textContent='Opening '+floors[id].name.toLowerCase()+'…';
  try{
    if(!await map.load(id)||token!==loadSeq)return false;
    rendered=id;$('loading').hidden=true;$('markers').hidden=false;map.draw();return true;
  }catch(error){
    if(token!==loadSeq)return false;
    $('loading').textContent='Floor unavailable. Select the floor to retry.';console.error(error);return false;
  }
}
function showPlace(p){
  stop();selected=p;map.draw();
  const card=$('place');card.hidden=false;expand(false);
  card.innerHTML='<div class="title"><h2>'+p.name+'</h2><button aria-label="Close">'+icon('X')+'</button></div><p>'+description(p)+'</p><div></div>';
  card.querySelector('button').onclick=closePlace;
  card.lastChild.append(btn('Start here',()=>choose(p,'from')),btn(icon('Route')+'Directions',()=>choose(p,'to'),'primary'));
}
function closePlace(){selected=null;$('place').hidden=true;map.draw()}
$('scene').addEventListener('pointerdown',closePlace);
function description(p){return floors[p.level].name+(p.room?' · Room '+p.room:'')}
function pick(which){
  field=which;filter='';$('query').value='';
  $('picktitle').textContent=which==='from'?'Starting point':which==='to'?'Destination':'Search Student Union';
  refreshList();$('picker').showModal();$('query').focus();
}
function refreshList(){
  $('filters').replaceChildren(...['',...keys].map(key=>btn(key?floors[key].label:'All',()=>{filter=key;refreshList()},key===filter?'on':'')));
  const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const q=$('query').value.trim().split(/\s+/).map(norm);
  const hits=places.filter(p=>(!filter||filter===p.level)&&q.every(t=>norm(p.name+' '+description(p)).includes(t)))
    .sort((a,b)=>Number(b.level===level)-Number(a.level===level)||a.rank-b.rank||a.name.localeCompare(b.name));
  $('results').replaceChildren(...hits.map(p=>btn('<i>'+icon(p.icon)+'</i><span>'+p.name+'<small>'+description(p)+'</small></span>'+icon('ChevronRight'),()=>choose(p,field),'item')));
  if(!hits.length)$('results').textContent='No matches. Try another room number or floor.';
  $('results').scrollTop=0;
}
$('query').oninput=refreshList;
$('query').onkeydown=e=>{if(e.key==='Enter')$('results').querySelector('button')?.click()};
for(const d of document.querySelectorAll('dialog')){
  d.querySelector('.close').onclick=()=>d.close();
  d.onclick=e=>{
    const r=d.getBoundingClientRect();
    if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close();
  };
}
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return;
  if(e.key==='/'){e.preventDefault();pick('search')}
  if(e.key==='Escape'){closePlace();stop();expand(false)}
});
async function choose(p,which){
  $('picker').close();stop();closePlace();expand(false);
  if(which==='search'){
    if(await setLevel(p.level)){map.focus(p);showPlace(p)}
    return;
  }
  if(which==='from'){if(to===p)to=from;from=p}
  else {if(from===p)from=to;to=p}
  if(from===to){if(which==='from')to=null;else from=null}
  plan();
  await setLevel((from||to).level);
}
function step(title,note,glyph,p){
  const b=btn('<i>'+icon(glyph)+'</i><span>'+title+'<small>'+note+'</small></span>',async()=>{
    stop();expand(false);if(await setLevel(p.level)){map.focus(p);b.classList.add('active')}
  },'step');
  $('steps').append(b);
}
function instructions(leg){
  let meters=0,heading=0,last=leg.path[0],next='Go straight',glyph='ArrowUp';
  const flush=()=>{if(meters>.5)step(next,feet(meters)+' · '+floors[leg.level].name,glyph,last)};
  for(let i=1;i<leg.path.length;i++){
    const a=leg.path[i-1],b=leg.path[i],dir=Math.atan2(b.z-a.z,b.x-a.x);
    const turn=Math.atan2(Math.sin(dir-heading),Math.cos(dir-heading));
    if(i===1)heading=dir;
    else if(Math.abs(turn)>.65&&meters>=3){
      flush();last=a;meters=0;heading=dir;
      next=(Math.abs(turn)<1.1?'Bear ':'Turn ')+(turn>0?'right':'left');
      glyph=turn>0?'CornerUpRight':'CornerUpLeft';
    }
    meters+=distance(a,b);
  }
  flush();
}
function plan(){
  stop();
  $('steps').replaceChildren();
  for(const [key,p] of [['from',from],['to',to]]){
    $(key).innerHTML=p?'<span>'+p.name+'</span><small>'+floors[p.level].label+'</small>':'<span>Choose '+(key==='from'?'a start':'destination')+'</span>';
    $(key).title=p?p.name+' · '+description(p):'';
  }
  legs=from&&to?route(from,to):[];
  if(!legs.length){
    $('summary').textContent=from&&to?'No preview path available.':'Select two places to get directions.';
  }else{
    const len=legs.reduce((s,l)=>s+l.length,0);
    const time=Math.max(1,Math.ceil((len/1.3+(legs.length>1?35:0))/60));
    $('summary').innerHTML=icon('Footprints')+'<strong>'+time+' min</strong><span>·</span>'+feet(len)+'<small>'+(legs.length===1?floors[from.level].name:'Via elevator')+'</small>';
    step(from.name,'Start · '+description(from),'CircleDot',from);
    legs.forEach((leg,i)=>{
      if(i)step('Take the west elevator','To '+floors[leg.level].name.toLowerCase(),'ArrowUpDown',leg.path[0]);
      instructions(leg);
    });
    step(to.name,'Arrive · '+description(to),'MapPin',to);
  }
  refreshFloor();showPlay();
}
function expand(on){
  $('panel').classList.toggle('open',on);$('handle').setAttribute('aria-expanded',on);
}
let touchY,swiped=false;
$('handle').onpointerdown=e=>{touchY=e.clientY;swiped=false;$('handle').setPointerCapture(e.pointerId)};
$('handle').onpointerup=e=>{
  swiped=Math.abs(e.clientY-touchY)>10;
  if(swiped)expand(e.clientY<touchY);
};
$('handle').onclick=e=>{
  if(!swiped||!e?.detail)expand(!$('panel').classList.contains('open'));
  swiped=false;
};
$('summary').onclick=()=>{if(isMobile())$('handle').click()};
$('from').onclick=()=>pick('from');$('to').onclick=()=>pick('to');$('search').onclick=()=>pick('search');
$('clear').onclick=()=>{from=to=null;closePlace();plan();expand(false)};
$('swap').onclick=()=>{[from,to]=[to,from];plan();setLevel((from||to)?.level||level)};
$('floorName').onclick=()=>$('details').showModal();
$('plus').onclick=()=>map.zoom(1.27);$('minus').onclick=()=>map.zoom(1/1.27);
$('angle').onclick=()=>{$('angle').textContent=map.angle()?'3D':'2D'};
$('fit').onclick=()=>{closePlace();map.fit()};
let part=-1;
function showPlay(){
  $('preview').innerHTML=icon(playing?'Pause':legs.length?'Play':'Search')+(playing?'Pause preview':part>=0?'Resume preview':legs.length?'Preview route':from?'Choose destination':'Choose starting point');
  $('restart').hidden=part<0;
}
function stop(){
  playing=false;part=-1;progress=0;cancelAnimationFrame(frame);cursor.hidden=true;done.style.display='none';showPlay();
  for(const b of document.querySelectorAll('.step.active'))b.classList.remove('active');
}
function moveCursor(){
  const show=legs[part]===active&&part>=0;
  cursor.hidden=!show;done.style.display=show?'':'none';
  if(!show)return;
  let rest=progress;
  const path=active.path;
  let pos=path[0];
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],len=distance(a,b);
    const t=Math.min(1,rest/(len||1));
    pos={x:a.x+t*(b.x-a.x),z:a.z+t*(b.z-a.z)};
    if(rest<=len)break;
    rest-=len;
  }
  placeAt(cursor,map.project(pos.x,pos.z));
  done.style.strokeDasharray=(line.getTotalLength()*progress/(active.length||1))+' 100000';
}
async function playLeg(i){
  part=i;progress=0;showPlay();
  if(i>0)announce('West elevator · '+floors[legs[i].level].name);
  if(!await setLevel(legs[i].level)){if(part===i)stop();return}
  if(!playing||part!==i)return;
  lastTime=performance.now()+(i?950:200);
  frame=requestAnimationFrame(tick);
}
function tick(t){
  if(!playing||!active)return;
  if(t>lastTime){progress+=Math.min(80,t-lastTime)*.007;lastTime=t}
  moveCursor();
  if(progress>=active.length){
    if(part+1<legs.length){playLeg(part+1);return}
    announce('Arrived at '+to.name);stop();return;
  }
  frame=requestAnimationFrame(tick);
}
$('preview').onclick=()=>{
  if(!legs.length){pick(from?'to':'from');return}
  expand(false);closePlace();playing=!playing;
  if(!playing)cancelAnimationFrame(frame);
  else if(part<0)playLeg(0);
  else{lastTime=performance.now();frame=requestAnimationFrame(tick)}
  showPlay();
};
$('restart').onclick=()=>{stop();$('preview').click()};
const adjust=()=>{if(!$('panel').classList.contains('open'))document.documentElement.style.setProperty('--sheet',$('panel').offsetHeight+'px')};
new ResizeObserver(adjust).observe($('panel'));
plan();setLevel(level);
