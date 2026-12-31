// Local drawing coordinates in meters. Stops are corridor-side approaches.
// These schematic paths are separate from the published campus navmeshes.
export const floors={
  LL:{name:'Lower level',label:'LL'}, L1:{name:'First floor',label:'1'},
  M:{name:'Mezzanine',label:'M',approx:true}, L2:{name:'Second floor',label:'2'},
  L3:{name:'Third floor',label:'3',approx:true}
};
export const points={}, places=[], links=[];
function plan(level,nodes,paths,labels){
  for(const [name,[x,z]] of Object.entries(nodes)){
    const id=level+'-'+name;
    points[id]={id,x,z,level,edges:[]};
  }
  for(const line of paths){
    const ids=line.split(' ').map(key=>level+'-'+key);
    for(let i=1;i<ids.length;i++)join(ids[i-1],ids[i]);
  }
  for(const [key,name,icon,room,rank=3] of labels){
    const node=points[level+'-'+key];
    places.push(Object.assign(node,{name,icon,room,rank}));
  }
}
function join(a,b,lift=false){
  const p=points[a],q=points[b];
  const length=lift?0:Math.hypot(p.x-q.x,p.z-q.z);
  p.edges.push({node:q,length,lift});q.edges.push({node:p,length,lift});
  if(!lift)links.push([p,q]);
}
plan('L1',{
  bookstore:[-17.3,12.4],west:[-17.1,11.5],hall:[-14,8],w1:[-10,4],lift:[-8.7,2.7],
  w2:[-3.6,-2.4],north:[-1.5,-3],food:[3,-3],gate:[8,-3],norm:[13,2],
  east:[18.4,7.4],junction:[18.4,10.3],theater:[34.3,10.3],east2:[18.4,14.3],
  se:[9.4,23.3],south:[6,25.2],main:[2.4,25.2],entry:[2.4,29],coffee:[-3.6,24.4],
  sw:[-6.2,20.4],west2:[-14,12.6],stairs:[4.5,21.8],center:[2.4,11.2],
  wc:[-14.6,8.9],wh:[-22.9,5.7],corner:[-28.8,-1.9],tech:[-36.9,-9.9],
  hall2:[-31.2,-4.3],wh2:[-20,8.6],dine:[3,-11.5],wendys:[-3.2,-11.9],
  court:[3,-20.6],market:[-11.7,-26.7],shake:[16.7,-21.5],a:[-5,-20.6],b:[-11.7,-20.6],
  c2:[2.4,4.1],w3:[-14,10.3],info:[12.7,20]
},['bookstore west w3 hall w1 lift w2 north food gate norm east junction east2 info se south main coffee sw west2 w3',
   'main entry','main stairs','center c2 food dine court','dine wendys','court a b market','court shake',
   'west wh2 wh corner hall2 tech','hall wc'],[
  ['bookstore','Barnes & Noble','BookOpen','112',1],['theater','Union Theater','Film','163',1],
  ['coffee','Starbucks','Coffee','110',1],['norm','Norm’s','Utensils','150',1],
  ['tech','NinerTech','Computer','124',1],['market','Market','ShoppingBag','140B',2],
  ['wendys','Wendy’s','Utensils','143',2],['shake','Shake Smart','Coffee','142A',2],
  ['court','Union Square','Utensils','140',1],['entry','Main entrance','DoorOpen','100',2],
  ['lift','West elevator','ArrowUpDown','',2],['center','Rotunda','Building2','101',2],
  ['info','Information desk','Info','',3],['wc','Restrooms','UsersRound','132',3],
  ['stairs','Atrium stairs','Footprints','',3]
]);
join('L1-junction','L1-theater');
plan('L2',{
  lift:[-7.8,3.5],west:[-13.6,10],nw:[-2.3,-2.2],dining:[2.3,-2.3],ne:[8.3,-2.3],
  east:[18.5,7.8],junction:[18.5,10],east2:[18.5,12.4],se:[11.4,19.5],nest:[12.2,20.5],
  conf:[10.2,20.3],involve:[-14.5,20.8],sw1:[-10.8,12.6],
  wc:[-14.3,8.7] ,room250:[10.9,-.2],
  services:[15.2,4.3],lead:[18.2,7.1],room260:[14,16.7],room269:[24.6,10],
  bend:[30.6,9.8],bend2:[35.8,14.9],e1:[38.7,16],e2:[40.2,18.6],e3:[34.2,25.1],
  e4:[30.1,29.2],room262:[27.8,31.5],room263:[32.5,26.8],room264:[36.5,22.8],
  room265:[39.6,19.7],room266:[41.3,18.1],room267:[34.7,13.8],stairs:[10.2,18.3]
},['west lift nw dining ne room250 services lead east junction east2 room260 se conf',
  'west wc','se nest','se stairs','west sw1 involve',
  'junction room269 bend room267 bend2 e1 e2 room265 room266','e2 room264 e3 room263 e4 room262'],[
  ['lift','West elevator','ArrowUpDown','',1],['dining','Social 704','Utensils','240',1],
  ['involve','Student Involvement','UsersRound','210',1],['nest','The Niner Nest','Store','280',2],
  ['services','Reservations & Event Services','Info','251'],['lead','Leadership & Community Engagement','UsersRound','252'],
  ['wc','Restrooms','UsersRound','232'],['stairs','Atrium stairs','Footprints',''],
  ...[200,250,260,262,263,264,265,266,267,269].map(n=>[n===200?'conf':'room'+n,'Meeting Room '+n,'Presentation',String(n),[262,200,250,266].includes(n)?1:3])
]);
plan('LL',{
  lift:[20.8,-.9],turn:[17,-4.7],corridor:[9.5,-12.2],hall:[5,-6.3],junction:[-.8,-.5],
  w:[-5.5,4.2],west:[-10.9,9.6],lower:[12.1,8.2],store:[10.7,9.6],central:[16.5,3.6],
  exit:[12.6,7.5],side:[17.4,-4.3],wc:[16.1,2.8],office:[12,-10],north:[15.5,-7.1]
},['lift side turn office corridor hall junction w west','lower store','lower exit central lift','central wc','turn north'],[
  ['lift','West elevator','ArrowUpDown','',1],['store','Barnes & Noble · Lower level','BookOpen','012',1],
  ['west','Room 015','DoorOpen','015',1],['hall','Room 023','DoorOpen','023'],
  ['wc','Restrooms','UsersRound','032',2],['corridor','Room 026','DoorOpen','026',1],
  ['north','Room 040','DoorOpen','040',2],['lower','West stairs','Footprints','']
]);
plan('M',{
  lift:[-10,-6.8],a:[-8.4,-8],b:[-5.3,-8.4],c:[-1,-8.7],d:[2.8,-8.1],
  east:[5.2,-7.1],arena:[5.5,-7.4],
  g1:[-9.3,-5.5],g2:[-10.2,-3.1],west:[-11.5,-4.2],w0:[-13.9,-5],w1:[-18.4,.2],lounge:[-23,-4]
},['lift a b c d east arena','lift g1 g2 west w0 w1 lounge'],[
  ['lift','West elevator','ArrowUpDown','',1],['arena','Esports & Gaming','Gamepad2','',1],
  ['c','Rotunda overlook','Building2','',1],['lounge','West mezzanine','UsersRound','',2]
]);
plan('L3',{
  lift:[-9.5,-7.4],wc:[-14,-2.2],a:[-7,-9.6],b:[-5.3,-12.6],room:[-1,-12.8],
  c:[3.2,-12.7],d:[5,-8.7],e:[13.6,.1],side:[20,-.2],east:[24,1.2],
  w1:[-17,.1],west:[-18.1,1.2],terrace:[-.8,12.4],t1:[-8.8,10],t2:[-12,6.9],
  t3:[-13,3],t4:[-14,1],t5:[11,6],t6:[8,10],r:[14,.3]
},['west w1 wc lift a b room c d e side east','w1 t4 t3 t2 t1 terrace t6 t5 r e'],[
  ['lift','West elevator','ArrowUpDown','',1],['room','Meeting Room 340','Presentation','340',1],
  ['terrace','Terrace','Building2','',1],['wc','Restrooms','UsersRound','',2],
  ['east','East lobby','UsersRound','',2],['west','West lobby','UsersRound','',2]
]);
for(const a of Object.keys(floors))for(const b of Object.keys(floors)){
  if(a<b)join(a+'-lift',b+'-lift',true);
}
export function distance(a,b){return Math.hypot(a.x-b.x,a.z-b.z)}
export function route(start,end){
  const open=new Set([start]),prev=new Map(),cost=new Map([[start,0]]);
  while(open.size){
    let a;
    for(const n of open)if(!a||cost.get(n)<cost.get(a))a=n;
    if(a===end)break;
    open.delete(a);
    for(const {node:b,length,lift} of a.edges){
      const total=cost.get(a)+(lift?32:length);
      if(total>=(cost.get(b)??Infinity))continue;
      cost.set(b,total);prev.set(b,a);open.add(b);
    }
  }
  if(!cost.has(end))return [];
  const path=[];
  for(let p=end;p;p=prev.get(p))path.unshift(p);
  const legs=[];
  for(const p of path){
    if(legs.at(-1)?.level!==p.level)legs.push({level:p.level,path:[],length:0});
    const leg=legs.at(-1);
    if(leg.path.length)leg.length+=distance(leg.path.at(-1),p);
    leg.path.push(p);
  }
  return legs;
}
