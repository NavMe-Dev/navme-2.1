// Reference coordinates for the envelopes traced on the 1070 px drawing contact sheet.
// The source bounds normalize each trace to the same frame as its original EMF lines.
export const footprints={
 S00:[[64,0,283,246],[121,178,158,140,121,98,136,82,121,67,145,44,158,55,198,18,233,18,233,0,237,0,237,29,261,38,261,133,283,157,197,246],[64,121,68,119,124,175,121,178]],
 S01:[[369,0,692,246],[378,57,405,31,413,38,447,4,503,0,608,0,628,9,628,74,657,103,646,116,692,168,616,246,581,214,493,214,459,246,369,167,413,123,378,87,393,72]],
 S02:[[724,0,1050,246],[734,57,757,29,771,39,808,0,973,0,986,13,986,77,1015,103,1004,114,1050,173,975,246,940,214,850,214,814,246,724,166,770,121,734,87,749,72]],
 U1:[[0,311,346,444],[80,366,92,366,92,321,125,321,125,311,145,311,145,330,298,330,346,343,338,404,327,444,297,436,92,436,92,416,80,416],[0,332,67,332,67,349,0,349]],
 U3:[[357,318,703,437],[357,331,372,331,372,318,563,318,608,325,608,320,665,330,664,345,678,346,678,360,703,366,698,416,661,410,656,437,589,427,590,417,563,414,563,423,357,423]],
 E0:[[775,255,998,499],[775,416,799,416,799,297,855,297,855,275,878,275,878,255,938,255,938,275,959,275,959,296,975,296,975,459,959,459,959,479,998,479,998,492,938,492,938,499,878,499,878,480,855,480,855,457,775,457]],
 E1:[[83,509,264,754],[89,551,145,551,145,529,168,529,168,509,228,509,228,529,248,529,248,550,264,550,264,712,248,712,248,734,228,734,228,754,168,754,168,734,145,734,145,712,83,712,89,702]],
 E2:[[442,509,618,754],[442,551,499,551,499,529,522,529,522,509,581,509,581,529,604,529,604,551,618,551,618,712,604,712,604,734,581,734,581,754,522,754,522,734,499,734,499,712,442,712,442,665,454,665,454,598,442,598]],
 E3:[[799,509,975,754],[799,551,855,551,855,529,878,529,878,509,938,509,938,529,960,529,960,551,975,551,975,712,960,712,960,734,938,734,938,754,878,754,878,734,855,734,855,712,799,712,799,665,811,665,811,598,799,598]],
 E4:[[91,763,256,1008],[91,803,149,803,149,781,172,781,172,763,232,763,232,781,256,781,256,991,232,991,232,1008,172,1008,172,991,149,991,149,968,91,968,91,921,103,921,103,850,91,850]],
 D0:[[358,765,703,1006],[358,774,425,774,425,765,555,765,555,774,703,774,703,922,687,922,687,1006,555,1006,555,864,457,864,457,917,358,917]],
 D1:[[812,768,962,1002],[812,768,962,768,962,919,930,919,930,939,948,939,948,1002,812,1002]],
 D4:[[78,1017,269,1262],[110,1017,269,1017,235,1262,112,1243,78,1237]],
 D7:[[437,1017,627,1257],[470,1017,627,1017,627,1237,470,1237]],
 D10:[[790,1017,984,1262],[823,1017,981,1017,951,1241,948,1262,790,1239]]
};

function distance(x,z,[a,b,c,d]){
  const u=c-a,v=d-b,t=Math.min(1,Math.max(0,((x-a)*u+(z-b)*v)/(u*u+v*v||1)));
  return Math.hypot(x-a-t*u,z-b-t*v);
}
function partitions(lines){
  // Prefer long continuous runs. Suppress nearby parallel duplicates (double-line wall drafting).
  const runs=[];
  for(const s of lines){
    const [x,z,u,v]=s,len=Math.hypot(x-u,z-v);
    if(len<.7)continue;
    runs.push({s,len,dx:(u-x)/len,dz:(v-z)/len});
  }
  const keep=[];
  for(const r of runs.sort((a,b)=>b.len-a.len)){
    const [x,z,u,v]=r.s;
    if(keep.some(q=>Math.abs(q.dx*r.dz-q.dz*r.dx)<.035&&distance((x+u)/2,(z+v)/2,q.s)<.29))continue;
    if(r.len<2.15&&!runs.some(q=> {
      if(q===r||Math.abs(q.dx*r.dz-q.dz*r.dx)>.025)return false;
      const gap=distance((x+u)/2,(z+v)/2,q.s);
      return gap>.08&&gap<.245&&distance(x,z,q.s)<.36&&distance(u,v,q.s)<.36;
    }))continue;
    keep.push(r);
  }
  return keep.map(r=>r.s);
}

export function interiors(api,drawings,source){
  const {begin,wall,box,plate,polygon,inside,edges,line,move,shadow,plant,table,chair,counter,shelf,lamp,draw,pin,save}=api;
  const dark=0x263749,teal=0x16635f,oak=0xc28347,cream=0xf3e9d7,pi=Math.PI;
  const labels=(name,x,z,icon='info')=>pin({name,pos:[x,z],height:2.65,icon});
  function base(poly,color='#d6c8b3'){
    plate(poly,-.52,.51,0x364657);
    plate(poly,0,0,0xffffff,[],'Paving');
    draw(polygon(poly,color));
  }
  function court(x,z,i){
    const col=i%2?'#134c51':'#144e69';
    draw('<g transform="translate('+x+' '+z+')" stroke="#fff5db" stroke-width=".09"><rect x="-8.7" y="-15.4" width="17.4" height="30.8" fill="#ebb979"/><path d="M-8.7 0H8.7"/><circle r="2" fill="'+col+'"/>');
    for(const s of [-1,1]){
      draw('<g transform="scale(1 '+s+')"><path d="M-6.8 15.4V13 A6.8 6.8 0 0 1 6.8 13V15.4" fill="none"/><rect x="-2.55" y="9.6" width="5.1" height="5.8" fill="'+col+'"/><circle cy="9.6" r="1.9" fill="none"/></g>');
      box(x,z+15.3*s,.18,.18,0,3.25,dark);
      box(x,z+14.45*s,.14,1.8,3,.15,dark);
      box(x,z+13.6*s,1.85,.08,2.82,1.06,cream);
      box(x,z+13.26*s,.51,.52,2.85,.068,0xf36929);
      lamp(x,z+10*s,6,.38);
    }
    draw('</g>');
  }
  function pool(){
    draw('<rect x="-29.6" y="-2.5" width="23" height="10.3" fill="#51bad0"/><path d="M-29.6 7H-4V.2H4V19H-28V10H-29.6Z" fill="#70d6db"/>');
    for(let i=0;i<=5;i++){
      const z=-2.5+i*2.05;
      box(-18.1,z,23,.115,.02,.08,i%2?0xecbd49:cream);
      if(i<5)box(-18.1,z+1,22,.13,.01,.01,0x156792);
    }
    for(let i=0;i<3;i++)box(-22+i*7,16,1.25,3,.02,.09,cream);
    labels('Pool',-16,3);
  }
  function archibus(id){
    const {width,depth,lines,rooms,pens}=drawings[id];
    const [[l,t,r,b],...outline]=footprints[id];
    const polys=outline.map(points=>Array.from({length:points.length/2},(_,i)=>[
      ((points[2*i]-l)/(r-l)-.5)*width,((points[2*i+1]-t)/(b-t)-.5)*depth]));
    const border=[];
    for(const p of polys){
      base(p,id[0]==='U'?'#c9d6d5':'#dbd2c4');
      edges(p,(a,b,len,i)=>{
        border.push([...a,...b]);
        wall(a,b,len>4?'window':'solid');
      });
    }
    const open=(x,z)=>id==='U3'&&x<10&&z>-15.8&&z<15.9||id==='U1'&&x>-32&&x<6&&z>-3.7&&z<20;
    const valid=(x,z)=>polys.some(p=>inside(p,x,z));
    const kept=partitions(lines.filter(([x,z,u,v],j)=>{
      if(pens[j]===65280)return false;
      const cx=(x+u)/2,cz=(z+v)/2;
      if(open(cx,cz)||!valid(cx,cz)||!valid(x*.94+u*.06,z*.94+v*.06)||!valid(u*.94+x*.06,v*.94+z*.06)||border.some(s=>distance(cx,cz,s)<.5))return false;
      if(id==='D4'&& (cx>19.6-cz*.137||cz>27.8+cx*.135)||id==='D7'&&(cx< -15.7||cz>25.8))return false;
      return true;
    }));
    // Fine ink underlay keeps unclassified details visible without turning every symbol into a wall.
    draw('<path d="'+lines.map(([x,z,u,v])=>'M'+x+' '+z+'L'+u+' '+v).join('')+'" stroke="#6b5d53" stroke-width=".064" opacity=".48" fill="none"/>');
    // Desks and fixed seating are drawn in green in the Center City sheets.
    if(id[0]==='D'){
      for(const [j,[x,z,u,v]] of lines.entries()){
        if(pens[j]!==65280||Math.hypot(x-u,z-v)<.55||!valid(x,z)||!valid(u,v))continue;
        const len=Math.hypot(x-u,z-v);
        line([x,z],[u,v],len<1.2?.09:.17,.03,.69,teal);
        line([x,z],[u,v],len<1.2?.13:.25,.72,.07,oak);
      }
    }
    if(id==='U3'){
      for(let i=0;i<4;i++)court(-51.3+i*17.55,.1,i);
      labels('Courts',-26,0);
    }
    if(id==='U1')pool();
    for(const [x,z,u,v] of kept){
      const len=Math.hypot(u-x,v-z);
      if(len>3.7)wall([x,z],[u,v],len>6&&Math.floor(Math.abs(x+z))%5===0?'window':'solid',2.85);
      else {
        line([x,z],[u,v],.17,0,2.85,0xcbbeaa);
        line([x,z],[u,v],.21,2.85,.07,cream);
        shadow((x+u)/2,(z+v)/2,len,.36,Math.atan2(v-z,u-x));
      }
    }
    const positions=[],names=new Set();
    for(const [label,left,top] of rooms){
      // EMF text anchors are offset from each label's center. Stay close to the original anchor.
      let x=left,z=top,radius=0;
      for(const dx of [0,.45,.9])for(const dz of [0,.36,.72]){
        const a=left+dx,b=top+dz;
        if(!valid(a,b)||kept.some(s=>distance((a+left)/2,(b+top)/2,s)<.1))continue;
        const gap=Math.min(...border.concat(kept).map(s=>distance(a,b,s)));
        if(gap>radius){radius=gap;x=a;z=b;}
      }
      if(!valid(x,z)||open(x,z)||names.has(label)||positions.some(([a,b])=>Math.hypot(x-a,z-b)<2.9))continue;
      
      if(radius<.8)continue;
      if(id[0]==='D'&&lines.some((s,j)=>pens[j]===65280&&distance(x,z,s)<2.55)){
        // Leave drafted furnishings clear.
      }else if(radius>1.56){
        table(x,z,id[0]==='D'&&id!=='D1'&&id!=='D0'?.135:0,radius>2.8);
        if(radius>3.6){
          plant(x+2.3,z+1.75);
          if(id[0]==='E'||id[0]==='D')shelf(x,z-2.65,0,3.2);
        }
      }else if(radius>1.15){
        box(x,z,1.38,.68,.66,.09,oak);
        for(const side of [-.55,.55])box(x+side,z,.09,.6,0,.66,dark);
        chair(x,z+.68,0,teal);
      }else if(positions.length%5===0)plant(x,z,.38);
      lamp(x,z,Math.min(radius+1.2,4),.61);
      labels('Room '+label,x,z,'building');
      names.add(label);positions.push([x,z]);
    }
    console.log(id,kept.length,'wall runs,',positions.length,'labels');
  }

  function study(id,index){
    const {outline,bounds:[l,t,r,b]}=source.buildings[index];
    const k=Math.min(1,124/(r-l));
    const poly=outline.map(([x,z])=>[(x-(l+r)/2)*k,(z-(b+t)/2)*k]);
    base(poly);
    edges(poly,(a,b,len)=>wall(a,b,len>2.2?'window':'solid'));
    const panel=(x,z,u,v,style='solid')=>{
      // Trim the hand-traced corridors to the mapped building footprint.
      let first;
      const steps=Math.ceil(Math.hypot(u-x,v-z)*6);
      for(let i=0;i<=steps;i++){
        const a=x+(u-x)*i/steps,b=z+(v-z)*i/steps;
        if(inside(poly,a,b)){
          if(!first)first=[a,b];
          if(i===steps)wall(first,[a,b],style);
        }else if(first){
          wall(first,[a-(u-x)/steps,b-(v-z)/steps],style);
          first=null;
        }
      }
    };
    const carpet=(x,z,w,d,c='#779293')=>draw('<rect x="'+(x-w/2)+'" y="'+(z-d/2)+'" width="'+w+'" height="'+d+'" fill="'+c+'"/>');
    const column=(x,z)=>{box(x,z,.55,.55,0,3.1,cream);box(x,z,.69,.69,0,.24,dark);lamp(x,z)};
    const room=(x,z,w,d,sign=1)=>{
      for(const a of [-.5,0,.5])for(const b of [-.5,0,.5])if(!inside(poly,x+a*w,z+b*d))return false;
      for(const s of [-1,1])panel(x+s*w/2,z-d/2,x+s*w/2,z+d/2);
      for(const s of [-1,1])panel(x-w/2,z+s*d/2,x+w/2,z+s*d/2,s===sign?'shop':'solid');
      carpet(x,z,w,d);
      table(x,z,0,w>6);
      plant(x+w/2-.9,z-d/2+.9);return true;
    };
    if(id==='H1'){
      // Section origin at pixel (194,322), five pixels per meter.
      carpet(5,0,4.2,107,'#e5ba80');
      for(const s of [-1,1]){
        for(const [a,b] of [[-52,-30],[-25,6],[14,26],[39,52]])
          panel(5+2.1*s,a,5+2.1*s,b,'shop');
      }
      for(const z of [-28,33])for(const s of [-1,1]){
        panel(-24,z+s*1.6,0,z+s*1.6,'shop');
        if(z===33)panel(10,z+s*1.6,23,z+s*1.6);
      }
      for(let i=0;i<32;i++){
        if(i%8===0||i%8===7)continue;
        const p=j=>move(5,33,5.3,0,j*pi/16);
        wall(p(i),p(i+1),'window');
      }
      draw('<circle cx="5" cy="33" r="5.3" fill="#be894c"/>');
      for(const z of [-43,-18,-6,6,19,44]){
        room(-4,z,11,9);
        for(const x of [-15,-21])if(inside(poly,x-1,z))column(x,z);
      }
      room(15,42,12,10,-1);room(15,25,12,10);
      for(const z of [-40,-30,-19,-9])room(-16,z,9,8);
      labels('Circular lobby',5,33);labels('Hallway',5,-26);
    }else if(id==='W1'){
      // Long east-west hall and return around the west wing, from the section at -2.6 m.
      carpet(-3,-37,77,2.8,'#dbb580');carpet(-40,-28,3,18,'#dbb580');
      for(const s of [-1,1]){
        panel(-38,-37+1.4*s,34,-37+1.4*s,'shop');
        panel(-40+s*1.5,-35,-40+s*1.5,-20,'shop');
        for(const x of [-48,-32])panel(x+1.5*s,-17,x+1.5*s,31,'shop');
        for(const z of [-19,4,13,32])panel(-47,z+s*1.28,-33,z+s*1.28,'shop');
      }
      for(let j=0;j<7;j++){
        room(-25+10*j,-29,9.5,10,-1);
        room(-25+10*j,-42,9.5,6,1);
      }
      for(const z of [-13,-4,21,27])room(-40,z,12,5.4);
      for(let j=0;j<16;j++)if(inside(poly,-34+4*j,-37.95))column(-34+4*j,-37.95);
      labels('Long hallway',0,-37);labels('West wing',-40,8);
    }else if(id==='F1'){
      carpet(1,5,10,37,'#dfb581');counter(2,18,0,5);
      for(let x of [-10,12])for(let z of [-10,5,20]){
        if(z===20&&x<0)continue;
        if(!room(x,z,11,12))continue;
        for(let v of [-3,3])table(x,z+v,0,true);
        box(x,z-5.7,4,.14,1,1.6,dark);
      }
      for(let z=-9;z<20;z+=6)column(-3,z);
      labels('Classroom concept',12,5,'tech');
    }else if(id==='N1'){
      for(const x of [-41,38]){
        const sign=x<0?1:-1;
        for(let z=-22;z<9;z+=8){
          const u=x-sign*2;
          if(!room(u,z,8,7))continue;
          box(u-2.9,z,1.4,2.3,.06,.49,oak);
          box(u-2.9,z,1.4,2.3,.55,.2,cream);
          box(u-2.9,z-.84,1,.47,.75,.15,0x809eb8);
        }
      }
      carpet(0,23,46,12);counter(0,18,0,7);
      for(let x=-18;x<=18;x+=6){table(x,24,0);plant(x,19);}
      labels('Lounge concept',0,23,'coffee');
    }else{
      for(let z=-22;z<=20;z+=14)for(let x=-46;x<3;x+=12)room(x,z,10,11);
      for(let x=10;x<=53;x+=4)for(let z of [6,20])if(inside(poly,x,z-3.3)&&inside(poly,x,z+3.3))shelf(x,z,pi/2,6);
      for(const x of [8,17,26,35,44])table(x,13,0,true);
      counter(19,26,0,8);labels('Reading area concept',-34,-8,'book');
    }
  }
  const groups=[
    ['Union-plans','Student Union · Drawings',['S00','S01','S02'],[-4.54,.37,7.06]],
    ['UREC','University Recreation',['U1','U3'],[-9.8,.2]],
    ['Mebane','Mebane Hall',['E0','E1','E2','E3','E4'],[-7,-1.8,2.8,7.2,11.4]],
    ['Dubois','Dubois Center · Uptown',['D0','D1','D4','D7','D10'],[-4,0,12,24,36]],
    ['CHHS','CHHS Center',['H1'],[-1.8],8],
    ['Woodward','Woodward Hall',['W1'],[-2.6],6],
    ['Friday','Friday Building',['F1'],[0],7],
    ['Lynch','Lynch Hall',['N1'],[0],0],
    ['Atkins','Atkins Library',['A1'],[0],9]
  ];
  return async()=>{
    for(const [building,title,ids,ys,index] of groups){
      const evidence=index===undefined?'Drawing study':index===8||index===6?'Partial scan study':'Concept only';
      for(const [i,id] of ids.entries()){
        begin();
        if(index===undefined)archibus(id);else study(id,index);
        const n=Number(id.slice(1));
        const name=index===undefined?(n?'Floor '+n:'Lower level'):evidence;
        await save(id,{building,title,name,elevation:ys[i],evidence});
      }
    }
  };
}

