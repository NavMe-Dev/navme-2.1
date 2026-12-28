// Parametric architectural solids. World units are meters, Y-up, north toward -Z.
import * as T from 'three';
import fs from 'node:fs';
import sharp from 'sharp';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const source=JSON.parse(fs.readFileSync('campus.local/measurements.json'));
const editable=process.argv.includes('--objects');
const mapOnly=process.argv.includes('--map-buildings');
const out=editable?'campus.local/objects/':'public/campus-model/architecture/';
let sequence=0,current=0;
function object(fn){
  return (...args)=>{
    const parent=current;
    current=++sequence;
    try{return fn(...args);}finally{current=parent;}
  };
}
fs.mkdirSync(out,{recursive:true});
const PI=Math.PI,tau=PI*2,cos=Math.cos,sin=Math.sin;
let seed=735;
const random=()=> (seed=seed*16807%2147483647)/2147483647;
const cube=new T.BoxGeometry(),leaf=new T.IcosahedronGeometry(1),orb=new T.IcosahedronGeometry(1,1);
const tube=(n=12,taper=1)=>new T.CylinderGeometry(.5,taper*.5,1,n);
const drum=tube(),pot=tube(12,.72);
let groups,shadows,lights,paint,markers,site;
const white=0xf4eee2,plaster=0xc4b9aa,black=0x243343,trim=0x465464,oak=0xba7641,gold=0xeab36c;
const colorCache=new Map();
function batch(key){
  if(!groups.has(key))groups.set(key,{p:[],n:[],c:[],uv:[],i:[]});
  return groups.get(key);
}
function add(g,col,x,y,z,w=1,h=1,d=1,angle=0,key='Solid',tilt=0){
  if(!colorCache.has(col))colorCache.set(col,new T.Color(col));
  const c=colorCache.get(col),b=batch(key),offset=b.p.length/3;
  if(editable){
    const id=current||++sequence;
    b.parts??=[];
    if(b.parts.at(-1)!==id)b.parts.push(b.i.length,id);
  }
  const p=g.attributes.position.array,n=g.attributes.normal.array;
  const C=cos(angle),S=sin(angle),U=cos(tilt),V=sin(tilt);
  for(let j=0;j<p.length;j+=3){
    const u=p[j]*w*U-p[j+1]*h*V,v=p[j+2]*d,Y=p[j]*w*V+p[j+1]*h*U+y;
    const X=x+C*u-S*v,Z=z+S*u+C*v;
    b.p.push(X,Y,Z);
    if(key==='Paving')b.uv.push(.5+X/128,.5+Z/128);
    const a=n[j]/w*U-n[j+1]/h*V,f=n[j+2]/d,m=n[j]/w*V+n[j+1]/h*U,r=Math.hypot(a,f,m)||1;
    b.n.push((C*a-S*f)/r,m/r,(S*a+C*f)/r);
    const shade=key==='Solid' ? (site?.78+.22*Math.min(1,Y/10):.58+.42*Math.min(1,Math.max(0,Y)/1.9)) : 1;
    b.c.push(Math.round(c.r*shade*255),Math.round(c.g*shade*255),Math.round(c.b*shade*255));
  }
  if(g.index)for(const i of g.index.array)b.i.push(i+offset);
  else for(let j=0;j<p.length/3;j++)b.i.push(j+offset);
}
const box=(x,z,w,d,y,h,col,a=0,key)=>add(cube,col,x,y+h/2,z,w,h,d,a,key);
function move(x,z,u,v,a=0){return [x+u*cos(a)-v*sin(a),z+u*sin(a)+v*cos(a)]}
function line(p,q,width,y,h,col,key){
  const [x,z]=p,[u,v]=q;
  box((x+u)/2,(z+v)/2,Math.hypot(u-x,v-z)+.012,width,y,h,col,Math.atan2(v-z,u-x),key);
}
function ring(x,z,r,n=80){
  return Array.from({length:n},(_,i)=>move(x,z,r,0,tau*i/n));
}
function edges(poly,fn){poly.forEach((p,i)=>{const q=poly[(i+1)%poly.length];fn(p,q,Math.hypot(q[0]-p[0],q[1]-p[1]),Math.atan2(q[1]-p[1],q[0]-p[0]),i)})}
function inside(poly,x,z){
  let ok=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [a,b]=poly[i],[c,d]=poly[j];
    if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)ok=!ok;
  }
  return ok;
}
function plate(poly,y,h,col,holes=[],key){
  const path=p=>p.map(([x,z])=>new T.Vector2(x,-z));
  const shape=new T.Shape(path(poly));
  shape.holes=holes.map(p=>new T.Path(path(p)));
  const geo=h?new T.ExtrudeGeometry(shape,{depth:h,bevelEnabled:false}):new T.ShapeGeometry(shape);
  add(geo.rotateX(-PI/2),col,0,y,0,1,1,1,0,key);
}
const polygon=(poly,c)=>'<polygon points="'+poly.join(' ')+'" fill="'+c+'"/>';
const shadow=(x,z,w,d,a=0)=>shadows.push('<rect x="'+(-w/2)+'" y="'+(-d/2)+'" width="'+w+'" height="'+d+'" transform="translate('+x+' '+z+') rotate('+a*180/PI+')" fill="white"/>');
const lamp=(x,z,r=2,strength=.66)=>lights.push([x,z,r,strength]);
function begin(isSite=false){
  sequence=current=0;
  site=isSite;groups=new Map();shadows=[];lights=[];paint=[];markers=[];
}
async function floorMap(){
  const width=2048;
  const raster=body=>sharp(Buffer.from('<svg width="2048" height="2048" viewBox="-64 -64 128 128">'+body.join('')+'</svg>')).flatten({background:'#000'}).removeAlpha();
  const tiles=await raster(paint).raw().toBuffer();
  const shade=raster(shadows);
  const [near,far]=await Promise.all([2.6,13].map(r=>shade.clone().blur(r).greyscale().raw().toBuffer()));
  const light=new Float32Array(width*width);
  for(const [x,z,r,s] of lights){
    const X=1024+x*16,Z=1024+z*16,R=r*16;
    for(let j=Math.max(0,Math.floor(Z-R));j<=Math.min(width-1,Z+R);j++)
      for(let i=Math.max(0,Math.floor(X-R));i<=Math.min(width-1,X+R);i++){
        const k=Math.max(0,1-((i-X)**2+(j-Z)**2)/(R*R));
        light[i+j*width]+=k*k*s;
      }
  }
  for(let y=0,i=0;y<width;y++)for(let x=0;x<width;x++,i++){
    const wood=tiles[i*3]-tiles[i*3+2]>47;
    const tx=wood?92:20,ty=wood?5:20;
    const u=x+(wood?Math.floor(y/ty)*31:0);
    const noise=sin(Math.floor(u/tx)*46+Math.floor(y/ty)*161);
    const edge=(u%tx===0||y%ty===0);
    const factor=(.79+(noise*.034)+(random()-.5)*.055-(edge?(wood?.07:.12):0))*(1-.48*near[i]/255-.32*far[i]/255);
    for(let j=0;j<3;j++)tiles[i*3+j]=Math.max(0,Math.min(255,tiles[i*3+j]*factor+Math.min(1.2,light[i])*[126,97,56][j]));
  }
  return sharp(tiles,{raw:{width,height:width,channels:3}}).jpeg({quality:94}).toBuffer();
}
// Mesh batches keep the draw count independent of the number of chairs / windows.
import {writeGlb,assembleBuilding} from './architecture-glb.mjs';
function glb(id,map){writeGlb(out,groups,id,map,site);}
function plant(x,z,r=.53){
  shadow(x,z,r*1.85,r*1.85);
  add(pot,black,x,r*.73,z,r*1.55,r*1.46,r*1.55);
  add(drum,0x433728,x,r*1.46,z,r*1.4,.04,r*1.4);
  for(let i=0;i<23;i++){
    const a=i*2.4,t=.25+random()*.96,[X,Z]=move(x,z,sin(t)*r*.79,0,a);
    add(leaf,[0x285643,0x779e3e,0x9cb84d,0x246642][i%4],X,r*(1.6+cos(t)*1.3),Z,r*.098,r*(1.04+random()*.94),r*.22,a,'Solid',-t);
  }
}
function chair(x,z,a,c){
  const p=(u,v)=>move(x,z,u,v,a);
  shadow(x,z,.66,.63,a);
  box(x,z,.43,.39,.02,.36,black,a);
  box(x,z,.58,.59,.38,.13,c,a);
  box(...p(0,.267),.58,.105,.49,.43,c,a);
}
function table(x,z,a,office=false){
  const w=office?3.34:1.46;
  shadow(x,z,w,1,a);
  for(const dir of [-1,1]){
    box(...move(x,z,w*.31*dir,0,a),.15,.66,.05,.71,black,a);
    for(let j=0;j<(office?4:2);j++){
      const loc=move(x,z,(j-(office?1.5:.5))*.77,dir*.88,a);
      chair(...loc,dir===1?a:a+PI,office?0x305763:0xcf782b);
    }
  }
  box(x,z,w,1.07,.75,.09,office?0xc99462:0xdeb483,a);
  if(office){
    box(x,z,.44,.16,.84,.025,black,a);
    for(const d of [-1,1])box(...move(x,z,d*.85,.23,a),.38,.28,.84,.02,white,a+.1);
  }else{
    add(drum,white,x,.95,z,.17,.22,.17);
    add(orb,0x61904e,x,1.12,z,.17,.14,.17);
  }
  lamp(x,z,2.46,.64);
}
function shelf(x,z,a,w=3){
  shadow(x,z,w,.84,a);
  box(x,z,w,.6,0,1.68,oak,a);
  for(let i=0;i<4;i++){
    box(x,z,w+.05,.87,.1+i*.39,.07,gold,a);
    for(let j=0;j<6;j++)box(...move(x,z,(j-2.5)*w/6,0,a),w/6-.02,.77,.17+i*.39,.24+random()*.10,[0x884531,0x27475a,0x668781,0xe4c99b][Math.floor(random()*4)],a);
  }
  lamp(x,z,2.4,.55);
}
function counter(x,z,a,w=4){
  shadow(x,z,w,1,a);
  box(x,z,w,.87,0,1.06,oak,a);
  for(let j=-w/2;j<w/2;j+=.19)box(...move(x,z,j,0,a),.052,.91,.1,.9,0x805038,a);
  box(x,z,w+.09,1.02,1.04,.106,0xffedd8,a);
  box(x,z,w,.92,.08,.05,white,a,'Lamps');
  for(const j of [-1,1]){
    box(...move(x,z,j*w*.29,0,a),.38,.3,1.14,.12,black,a);
    box(...move(x,z,j*w*.29,0,a),.46,.075,1.23,.32,black,a);
    box(...move(x,z,j*w*.29,.04,a),.405,.01,1.25,.265,0x6eabb4,a);
    lamp(...move(x,z,j*w*.29,.83,a),2.8,.94);
  }
}
function wall(p,q,style,h=3.15){
  const [x,z]=p,a=Math.atan2(q[1]-z,q[0]-x),w=Math.hypot(q[0]-x,q[1]-z);
  if(w<.06)return;
  const along=(u,v=0)=>move(x,z,u,v,a);
  const mid=along(w/2);
  shadow(...mid,w,.56,a);
  if(style==='rail'){
    box(...mid,w,.062,.04,1,0x789dad,a,'Glass');
    box(...mid,w,.08,1.04,.09,oak,a);
    for(let i=0;i<w;i+=1.8)box(...along(i),.062,.062,0,1.07,black,a);
    return;
  }
  const shop=style==='shop',door=shop&&w>3.3,glazed=(shop||style==='window')&&w>1.5;
  const opening=door?Math.min(2.35,w*.45):0;
  if(glazed){
    const n=Math.ceil((w-opening)/(door?3.3:1.68));
    for(const dir of [-1,1]){
      const m=along(w/2+dir*(w+opening)/4);
      box(...m,(w-opening)/2,.055,.09,h-.36,0x6ba3b3,a,'Glass');
      box(...m,(w-opening)/2,.14,0,.12,black,a);
      box(...m,(w-opening)/2,.084,h-.68,.065,black,a);
      for(let i=0;i<=n;i++)box(...along(w/2+dir*(opening/2+i*(w-opening)/2/n)),.085,.14,0,h-.15,black,a);
    }
    box(...mid,w,.22,h-.27,.26,black,a);
    if(door){
      box(...mid,opening+.28,.28,h-.56,.39,oak,a);
      box(...mid,opening,.32,h-.57,.049,white,a,'Lamps');
      lamp(...mid,2.9,.97);
    }
  }else{
    box(...mid,w+.1,.21,0,h,style==='wood'?oak:plaster,a);
    box(...mid,w+.09,.24,0,.14,trim,a);
    if(w>4&&style==='wood'){
      for(let j=.2;j<w;j+=.26)box(...along(j),.06,.24,.07,h-.12,0x966039,a);
    }
  }
  box(...mid,w+.12,.265,h,.088,glazed?trim:white,a);
  if(glazed){
    box(...mid,w,.18,h-.31,.038,white,a,'Lamps');
  }else if(w>4){
    const n=Math.ceil(w/4.3);
    for(let j=0;j<n;j++){
      const point=along(w*(j+.5)/n);
      box(...point,.26,.37,2.25,.14,black,a);
      box(...point,.22,.35,2.19,.065,white,a,'Lamps');
      lamp(...point,2.8,.96);
    }
  }
}
function furnish(poly,kind,a){
  const points=poly.map(([x,z])=>move(0,0,x,z,-a));
  const min=k=>Math.min(...points.map(v=>v[k])),max=k=>Math.max(...points.map(v=>v[k]));
  const step=({book:[4,2.2],meeting:[5.4,4.3],movie:[1.18,1.29],shop:[4,3.25],lounge:[4,3.6],wc:[1.5,3.8],office:[5,4.6],arena:[3.6,2.8]})[kind]||[3.7,3.7];
  const w=step[0],d=step[1];
  const rows=Math.max(1,Math.floor((max(1)-min(1))/d)),cols=Math.max(1,Math.floor((max(0)-min(0))/w));
  let k=0;
  for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){
    const u=(max(0)+min(0))/2+(i-(cols-1)/2)*w,v=(max(1)+min(1))/2+(j-(rows-1)/2)*d;
    if(![[-1,-1],[1,1],[-1,1],[1,-1],[0,0]].every(([r,s])=>inside(points,u+w*.4*r,v+d*.4*s)))continue;
    const [x,z]=move(0,0,u,v,a);
    k++;
    if(kind==='movie'){
      if(i%9!==0&&j!==1)chair(x,z,a,0x992c3b);
    }else if(kind==='book'||kind==='shop'){
      if(j%6===5)continue;
      shelf(x,z,a);
    }else if(kind==='lounge'){
      shadow(x,z,2.65,1.4,a);
      box(x,z,2.6,1,.05,.52,i%2?0xd98439:0x307378,a);
      box(...move(x,z,0,.44,a),2.6,.25,.56,.46,i%2?0xc7732f:0x256366,a);
      box(...move(x,z,0,-.95,a),1.5,.64,0,.36,oak,a);lamp(x,z);
    }else if(kind==='wc'){
      box(x,z,.63,.85,.05,.45,white,a);
      box(...move(x,z,.67,0,a),.06,1.7,0,1.9,trim,a);
    }else if(kind==='arena'){
      box(x,z,2.8,.85,0,.82,black,a);
      for(const s of [-.7,.7]){
        box(...move(x,z,s,-.1,a),1,.13,.84,.65,0x695dae,a);
        chair(...move(x,z,s,.8,a),a,0x353a61);
      }
    }else if(k%9===0)plant(x,z,.78);
    else table(x,z,a,kind==='office'||kind==='meeting');
  }
}
const uses={
  L1:{5:'book',6:'movie',7:'dining',8:'dining',10:'dining',11:'cafe',12:'elevator',13:'lounge',14:'wc',15:'wc',18:'stair',19:'stair',20:'hall',26:'shop',27:'desk'},
  L2:{13:'dining',14:'dining',15:'office',16:'office',17:'office',18:'wc',19:'wc',20:'stair',21:'stair',23:'hall'},
  L3:{1:'meeting',2:'lounge',3:'wc',4:'wc',7:'hall'},
  M:{1:'arena'},LL:{1:'book',2:'office',3:'wc',4:'office'}
};
function union(level){
  begin();
  const {id,center:[cx,cy],fit:[dx,dz,s]}=level;
  const pt=([u,v])=>[(u-cx)*s+dx,(v-cy)*s+dz];
  // LL's diagram traces the inner corridor, not the slab perimeter.
  const lower=[[862,97],[956,97],[956,145],[1100,145],[1100,203],[1158,203],[1158,656],[1275,781],[832,1224],[518,896],[495,891],[200,595],[211,584],[475,849],[538,785],[513,759],[654,619],[492,455],[801,145],[862,145]];
  const hull=(id==='LL'?lower:level.hull).map(pt);
  const atrium=id==='L2'||id==='L3',holes=atrium?[ring(dx,dz,8.48)]:[];
  plate(hull,-.52,.51,0x384757,holes);
  plate(hull,0,0,0xffffff,holes,'Paving');
  paint.push('<rect x="-64" y="-64" width="128" height="128" fill="#aba399"/>');
  const parts=level.rooms.map(r=>({id:r.id,poly:r.poly.map(pt),kind:r.id.includes('elevator')?'elevator':uses[id][r.id]||(id==='L2'?'meeting':'office')}));
  const h=id==='M'?2.3:3.24;
  if(id==='M'){
    for(const deck of [...level.annexes.map(p=>p.map(pt)),parts[0].poly]){
      plate(deck,-.52,.51,trim);
      plate(deck,.002,0,white,[],'Paving');
      if(deck!==parts[0].poly)edges(deck,(p,q)=>wall(p,q,'rail'));
    }
  }
  edges(hull,(p,q,w,a,i)=>{
    if(id==='M')return wall(p,q,'rail');
    const [x,z]=move(...p,w/2,0,a);
    const entry=id==='L1'&&Math.abs(x)<7.4&&z>18;
    if(id==='L3'&&z>3.5&&Math.abs(x)<14.3)return;
    if(entry&&w>1.2){
      box(x,z,w,.35,h-.2,.24,trim,a);
      lamp(x,z,2.7);
    }else wall(p,q,(w>4&&i%4!==0)?'window':'solid',h);
  });
  if(atrium)edges(holes[0],(p,q)=>wall(p,q,'rail'));
  for(const r of parts){
    const {poly,kind}=r;
    if(kind==='hall')continue;
    if(id==='L3'&&r.id==='2'){
      edges(poly,(p,q)=>wall(p,q,'rail'));furnish(poly,kind,0);continue;
    }
    const finish=({dining:'#bb895c',lounge:'#c28f61',meeting:'#6f8185',office:'#8a9291',book:'#af875d',movie:'#534655',arena:'#494759',wc:'#b9baba',shop:'#ac8b69',cafe:'#c99f7c'})[kind]||'#8a8782';
    paint.push(polygon(poly,finish));
    const faces=[];
    edges(poly,(p,q,w,a)=>{
      const [x,z]=move(...p,w/2,0,a);
      const clear=[-1,1].some(dir=>{
        const point=move(x,z,0,dir*.87,a);
        return inside(hull,...point)&&!parts.some(other=>inside(other.poly,...point));
      });
      faces.push({p,q,w,a,clear,rank:w/(1+Math.hypot(x,z)*.045)});
    });
    const front=faces.filter(f=>f.clear&&f.w>2.1).sort((a,b)=>b.rank-a.rank)[0]||faces.sort((a,b)=>b.rank-a.rank)[0];
    let a=faces.slice().sort((a,b)=>b.w-a.w)[0].a;
    a=Math.round(a*4/PI)*PI/4;
    if(a>=PI/2)a-=PI;
    if(a< -PI/2)a+=PI;
    for(const f of faces){
      const shop=f===front||(f.clear&&f.w>3.4&&['dining','book','cafe','lounge','office','shop'].includes(kind));
      if(kind==='desk'&&f.clear)continue;
      const style=shop?'shop':f.w>4&&f.w<12&&kind!=='wc'?'wood':'solid';
      wall(f.p,f.q,style,h);
      if(shop&&f.w>4.4){
        const sign=move(...f.p,f.w/2,0,f.a);
        box(...sign,2.8,.38,h-.08,.15,0xffc866,f.a,'Lamps');
        if(f.w>6&&kind!=='elevator')plant(...move(...f.p,1.25,.66,f.a),.48);
      }
    }
    if(kind==='stair'){
      const [x,z]=[0,1].map(i=>poly.reduce((s,p)=>s+p[i],0)/poly.length);
      for(let j=0;j<13;j++)box(...move(x,z,0,j*.32-2,0),2,.335,0,.16+j*.165,0xb3b7ae);
    }else if(kind==='elevator'){
      const [x,z]=move(...front.p,front.w/2,0,front.a);
      for(let j of [-1,1])box(...move(x,z,j*.46,0,front.a),.89,.12,0,2.46,0x8b99a3,front.a);
    }else if(kind==='cafe'||kind==='desk'){
      const p=pt(kind==='cafe'?[789,1003]:[1149,970]);
      if(kind==='cafe'){
        shelf(...pt([793,1041]),0,2.13);
        for(let i=0;i<3;i++)box(...pt([816+i*20,1052]),1.28,.14,1.64,.97,0x123b32);
      }
      counter(...p,kind==='cafe'?PI/4:-.34,4.4);
      if(kind==='cafe'){table(...pt([845,1027]),0);plant(...pt([795,1037]));}
    }else furnish(poly,kind,a);
  }
  if(id==='L1'){
    const R=8.55;
    for(const r of [3.6,6.96,7.14,8.96,9.15]){
      const geo=new T.RingGeometry(r,r+.082,120).rotateX(-PI/2);
      add(geo,r>8?0x735c47:0xc3a478,dx,.016,dz);
    }
    add(tube(72),0x857569,dx,.007,dz,7,.012,7);
    for(let i=0;i<16;i++)line(move(dx,dz,1.45,0,tau*i/16),move(dx,dz,3.4,0,tau*i/16),.045,.014,.006,gold);
    for(let i=0;i<12;i++){
      const a=tau*i/12+PI/12,[x,z]=move(dx,dz,R,0,a);
      shadow(x,z,1.53,1.53);
      if(editable)current=++sequence;
      add(drum,0xd7c3a5,x,1.7,z,.86,3.4,.86);
      add(drum,black,x,.25,z,1,.5,1);
      add(drum,white,x,3.33,z,1.025,.11,1.025,0,'Lamps');
      current=0;
      lamp(x,z,2.8,.85);
      if(i%2===0)plant(...move(dx,dz,R+1.33,0,a),.61);
    }
    const stairIds=new Map();
    for(const x of [-5.3,5.3]){
      if(editable)stairIds.set(x,current=++sequence);
      for(let j=0;j<18;j++){
        const a=0;
        if(j===0)shadow(dx+x,dz,2.4,6.3);
        for(const side of [-1,1]){
          const along=move(dx+x,dz,1.04*side,2.7-j*.31,a);
          box(...along,.09,.315,.14*(j+1),.82,0x7494a4,a,"Glass");
          if(j%4===0)box(...along,.07,.07,.14*(j+1),.8,trim,a);
        }
        box(...move(dx+x,dz,0,2.7-j*.31,a),1.99,.324,0,.14*(j+1),0xa8957b);
        box(dx+x,dz+2.84-j*.31,1.99,.045,.14*(j+1),.026,white,0,'Lamps');
      }
      current=0;
    }
    for(const side of [-1,1])for(const x of [-5.3,5.3]){
      if(editable)current=stairIds.get(x);
      add(cube,trim,dx+x+side*1.04,2.14,dz+.095,6.14,.11,.134,-PI/2,'Solid',.424);
      current=0;
    }
    for(const [u,v] of [[1075,835],[1087,895],[868,864],[886,770],[1045,707],[920,710],[1110,760]]){
      const pos=pt([u,v]);lamp(...pos,3,.61);
    }
    for(const [u,v,a] of [[809,572,.77],[976,565,0],[1101,578,-.67],[1237,732,-.77]]){
      counter(...pt([u,v]),a,3.7);
    }
    for(const [u,v] of [[872,985],[1050,989],[741,829],[1290,783],[576,674],[1120,907],[1131,696],[1220,807]])plant(...pt([u,v]),.68);
  }
  const pins={
    L1:[['Starbucks',810,994,'coffee'],['Union Theater',1470,911,'film'],['Barnes & Noble',522,956,'book'],['Union Square',974,495,'food'],['Information',1156,989,'info'],['Norm’s',1255,520,'food'],['NinerTech',466,674,'tech'],['Art Gallery',1320,1075,'art'],['Elevator',842,642,'lift'],['Wendy’s',877,536,'food']],
    L2:[['Meeting Room 262',1250,1146,'room'],['Social 704',900,470,'food'],['Room 250',1048,612,'room'],['Bistro',445,390,'food'],['Student Involvement',490,864,'info'],['Room 267',1403,795,'room']],
    L3:[['Room 340',923,390,'room'],['Terrace',923,1159,'art'],['Restrooms',616,741,'info']],
    LL:[['Barnes & Noble',850,953,'book'],['Student Media',1064,293,'tech']],
    M:[['Esports & Gaming',1505,480,'tech'],['Elevator',691,550,'lift']]
  };
  markers=pins[id].map(([name,u,v,icon])=>({name,icon,pos:pt([u,v]),height:2.8}));
}


function campus(){
  begin(true);
  const ground=0x385448, walk=0xb4a68a;
  const bounds=[[-279,-267],[127,-267],[127,8],[406,8],[406,397],[-279,397]];
  plate(bounds,-2,2,ground);
  const street=(pts,w,c=walk,h=.05)=>pts.slice(1).forEach((q,i)=>{
    line(pts[i],q,w,h,.04,c);add(drum,c,...[q[0],h+.02,q[1]],w,.04,w);
  });
  street([[-257,61],[-91,61],[2,47],[73,47],[183,92],[373,92]],15,0x49555a);
  street([[-257,61],[-91,61],[2,47],[73,47],[183,92],[373,92]],.4,0xb6a781,.11);
  const paths=[[[0,-184],[0,-42]],[[0,18],[0,61],[-3,127],[34,219],[82,245],[264,245],[339,245]],
    [[-208,68],[-130,68],[-60,55],[0,54],[51,54],[78,41]],[[6,66],[16,70],[16,135],[-40,135],[-120,135],[-153,166]],
    [[-141,70],[-76,74],[-45,84],[0,82],[36,74]],[[38,16],[58,28],[76,26],[86,80],[86,201],[180,218],[328,218]],
    [[-15,197],[32,193],[146,232],[202,244],[323,218]],[[33,119],[102,119],[144,165],[152,222]],[[45,-11],[67,-38],[100,-38],[120,2],[80,26]],
    [[-176,212],[-61,214],[-2,177],[-2,97]],[[-113,-12],[-68,-12],[-36,13],[0,35]],[[4,259],[55,245],[82,231]]];
  for(const p of paths)street(p,4.2,walk,.13);
  for(const [x,z,r] of [[0,38,14],[16,134,10],[85,120,8],[152,222,12],[-112,136,11],[0,-70,7]]){
    add(tube(36),walk,x,.14,z,r*2,.1,r*2);
    add(tube(36),0x546e58,x,.21,z,r,.1,r);
  }
  function tree(x,z){
    if(paths.some(path=>path.slice(1).some(([u,v],i)=>{
      const [a,b]=path[i],dx=u-a,dz=v-b;
      const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)));
      return Math.hypot(x-a-t*dx,z-b-t*dz)<3;
    })))return;
    if(!inside(bounds,x,z)||source.buildings.some(b=>inside(b.outline,x,z)))return;
    const h=3+random()*4,r=h*.47;
    add(leaf,0x263d39,x+.6,.17,z+.65,r*1.27,.07,r);
    box(x,z,.23,.23,.16,h,0x70483a);
    add(orb,[0x69854a,0x48836c,0x779454,0x396445][Math.floor(random()*4)],x,h,z,r,r*1.33,r);
  }
  for(const [x,z] of source.trees)if(random()>.39)tree(x,z);
  for(let i=0;i<1060;i++)tree(random()*665-270,random()*643-254);
  // Keep the generator's random sequence, but let Esri provide the ground.
  if(mapOnly)groups.clear();
  const parts=[];
  const names=['Lynch Hall','UREC','','','Student Union','Mebane Hall','Woodward Hall','Friday Building','CHHS Center','Atkins Library'];
  for(const [i,b] of source.buildings.entries()){
    const first=batch('Solid').i.length;
    const p=b.outline,[l,t,r,d]=b.bounds;
    const floors=[4,5,5,4,3,5,4,3,5,5][i];
    const rise=b.planes.length>2?Math.min(5.2,Math.max(3.5,(b.planes.at(-1)-b.planes[0])/(b.planes.length-1))):3.92;
    const h=i===4?18.72:floors*rise;
    const brick=i===1||i===2?0x975138:0x914e38;
    const step=h/floors;
    plate(p,.18,h,brick);
    plate(p,h+.18,.4,0x9f9c93);
    edges(p,(a,b,w,angle)=>{
      if(w<.22)return;
      const m=move(...a,w/2,0,angle);
      box(...m,w+.2,.48,h+.56,.51,0xe1d5bc,angle);
      if(w<2)return;
      for(let j=0;j<floors;j++){
        const height=j*step;
        box(...m,w,.37,height+step-.24,.34,0xd7c1a6,angle);
        const n=Math.ceil(w/(i===1?4.8:3.54));
        for(let k=0;k<n;k++){
          const xy=move(...a,w*(k+.5)/n,0,angle);
          box(...xy,w/n*(i<3?.88:.63),.28,height+step*.27,step*.54,random()<.18?0xeabd76:0x344e5a,angle);
          box(...xy,w/n*.76,.38,height+step*.22,.22,white,angle);
        }
      }
    });
    for(let x=l+8;x<r-6;x+=12)for(let z=t+8;z<d-6;z+=15){
      if(!inside(p,x,z)||random()>.54)continue;
      box(x,z,5,3,h+.59,1.3,0xbcb8ad);
      for(const dir of [-1,1])add(drum,trim,x+dir*1.2,h+1.93,z,1.7,.2,1.7);
    }
    if(i===4){
      add(tube(40),trim,0,h+1,0,18,2,18);
      add(orb,0x8db2bd,0,h+1.9,0,8.9,2.5,8.9);
    }
    if(names[i])markers.push({name:names[i],icon:i===4?'union':'building',pos:i===6?[-184,147]:i===8?[55,168]:[(l+r)/2,(t+d)/2],height:h+2});
    parts.push({name:b.name,first,count:batch('Solid').i.length-first});
  }
  if(mapOnly)writeMapBuildings(batch('Solid'),parts);
}

// One small, indexed layer for the mobile viewer. Bake facade lighting into
// linear vertex colors so the map needs neither shadow maps nor dynamic lights.
function writeMapBuildings({p,n,c,i},parts){
  const dir='public/wayfinding/navme-campus/';
  const footprints=JSON.parse(fs.readFileSync(dir+'building-footprints.json')).buildings;
  const anchors=[0,6,7].map(index=>{
    const b=source.buildings[index],f=footprints[index];
    if(f.name!==b.name)throw Error('Campus footprint order changed');
    return [...b.outline[0],...f.ring[0]];
  });
  const vertices=p.length/3;
  const xyz=new Int16Array(p.length),rgb=new Uint8Array(p.length);
  for(let j=0;j<p.length;j+=3){
    const light=.74+.68*Math.max(0,-.36*n[j]+.8*n[j+1]+.48*n[j+2]);
    for(let k=j;k<j+3;k++){
      if(Math.abs(p[k])>650)throw Error('Building position out of range');
      xyz[k]=Math.round(50*p[k]);
      rgb[k]=Math.min(255,Math.round(c[k]*light));
    }
  }
  const bytes=Buffer.concat([Buffer.from(new Uint32Array(i).buffer),Buffer.from(xyz.buffer),Buffer.from(rgb)]);
  fs.writeFileSync(dir+'campus-buildings.bin',gzipSync(bytes,{level:9}));
  fs.writeFileSync(dir+'campus-buildings.json',JSON.stringify({vertices,indices:i.length,anchors,parts},null,2));
}


import {interiors} from './architectural-interiors.mjs';
if(editable){
  plant=object(plant);chair=object(chair);table=object(table);
  shelf=object(shelf);counter=object(counter);wall=object(wall);
}
const catalog={};
const drawings=JSON.parse(fs.readFileSync('campus.local/drawings.json'));
const targets={'Lynch Hall':'N1',UREC:'U3','Student Union':'L1','Mebane Hall':'E1','Woodward Hall':'W1','Friday Building':'F1','CHHS Center':'H1','Atkins Library':'A1'};
for(const l of source.levels){
  union(l);
  if(mapOnly)continue;
  glb(l.id,await floorMap());
  catalog[l.id]={building:'Student-Union',title:'Popp Martin Student Union',evidence:'Diagram and scan study',name:l.name,elevation:l.y,markers};
}
campus();
if(mapOnly)process.exit(0);
glb('site');
const campusPins=markers;
for(const m of markers)m.target=targets[m.name];
await interiors({begin,wall,box,plate,polygon,inside,edges,line,move,shadow,plant,table,chair,counter,shelf,lamp,
  draw:svg=>paint.push(svg),pin:m=>markers.push(m),
  save:async(id,meta)=>{
    glb(id,await floorMap());
    catalog[id]={...meta,markers};
  }
},drawings,source)();
catalog.site={name:'UNC Charlotte',markers:campusPins};
fs.writeFileSync(out+'catalog.json',JSON.stringify(catalog));
// Combine level GLBs without flattening their transforms or texture indices.
for(const key of new Set(Object.values(catalog).map(m=>m.building).filter(Boolean))){
  const levels=Object.entries(catalog).filter(([,m])=>m.building===key)
    .map(([id,m])=>({id,name:m.name,y:m.elevation}));
  if(!editable&&levels.length>1)assembleBuilding(out,key,levels);
}
