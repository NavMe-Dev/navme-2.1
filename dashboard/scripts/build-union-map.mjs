import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as icons from 'lucide';

const dashboard=fileURLToPath(new URL('../',import.meta.url));
const input=process.argv[2]||path.join(dashboard,'campus.local');
const out=path.join(dashboard,'public/campus-model/union-map');
fs.mkdirSync(out,{recursive:true});
const read=name=>JSON.parse(fs.readFileSync(path.join(input,name+'.json')));
const drawings=read('drawings'), {levels}=read('measurements');
const round=n=>Math.round(n*100)/100;
for(const [floor,key] of Object.entries({LL:'S00',L1:'S01',L2:'S02',M:null,L3:null})){
  const data={walls:[],detail:[],fixtures:[],rooms:[]};
  if(key){
    const plan=drawings[key];
    // Retain the CAD wall, step and furniture layers. Omit annotations,
    // property lines and drafting symbols from the raised geometry.
    for(const [i,line] of plan.lines.entries()){
      const [x,y,u,v]=line,pen=plan.pens[i];
      if(Math.hypot(x-u,y-v)<.11)continue;
      if(floor==='LL' && Math.min(y,v)<-35)continue;
      if(pen===255)data.walls.push(...line.map(round));
      if(pen===0)data.detail.push(...line.map(round));
      if(pen===65280)data.fixtures.push(...line.map(round));
    }
    data.rooms=plan.rooms.filter(([n])=>/^\d{3}$/.test(n)).map(([name,x,z])=>[name,round(x),round(z)]);
  }else{
    const l=levels.find(v=>v.id===floor);
    const pt=([x,z])=>[round((x-l.center[0])*l.fit[2]+l.fit[0]),round((z-l.center[1])*l.fit[2]+l.fit[1])];
    data.plates=[l.hull,...l.annexes].map(p=>p.map(pt));
    if(floor==='M')data.plates.push(l.rooms[0].poly.map(pt));
    const edges=(poly,target)=>poly.forEach((p,i)=>target.push(...p,...poly[(i+1)%poly.length]));
    edges(data.plates[0],floor==='M'?data.detail:data.walls);
    for(const room of l.rooms){
      if(floor==='L3' && ['7','10'].includes(room.id))continue;
      edges(room.poly.map(pt),room.id==='2'?data.detail:data.walls);
    }
  }
  fs.writeFileSync(path.join(out,floor+'.json'),JSON.stringify(data)+'\n');
}
const names='ArrowUpDown ArrowRight ArrowUp ArrowUpRight ArrowDownRight ArrowLeft ChevronRight ChevronDown ChevronUp CornerUpRight CornerUpLeft CircleDot MapPin MapPinned Map Route Footprints Clock3 Search BookOpen Coffee Film Utensils Computer Building2 GraduationCap DoorOpen ShoppingBag Presentation Gamepad2 UsersRound Waypoints MoveVertical Layers3 Compass Minus Plus Maximize2 X Play Pause RotateCcw LocateFixed PersonStanding Info Navigation SquareArrowUp SquareArrowDown Check Store PanelLeft DashedLine'.split(' ');
const sprite=names.filter(n=>icons[n]).map(n=>'<symbol id="'+n+'" viewBox="0 0 24 24">'+icons[n].map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</symbol>').join('\n');
const license=fs.readFileSync(path.join(dashboard,'node_modules/lucide/LICENSE'),'utf8').replace(/-{2,}/g,'-');
fs.writeFileSync(path.join(out,'icons.svg'),'<svg xmlns="http://www.w3.org/2000/svg">\n<!-- '+license+' -->\n'+sprite+'\n</svg>\n');
