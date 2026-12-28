import fs from 'node:fs';import {sections} from './survey-surfaces.mjs';import {output} from './campus-paks.mjs';
const drawings=JSON.parse(fs.readFileSync(output+'drawings.json')),configs=[];
const mapping={LL:'S00',L2:'S02',U1:'U1',U3:'U3',E0:'E0',E1:'E1',E2:'E2',E3:'E3',E4:'E4'};
const pts=new Float32Array(3*([0,2].reduce((s,id)=>s+fs.statSync(output+id+".cloud").size/12,0)));let cursor=0;
for(const side of [0,2]){
 const b=fs.readFileSync(output+side+'.cloud');
 for(let i=0;i<b.length;i+=12){
 const key=b.readUIntLE(i,5),y=(key%1024-512)*.16+b[i+7]*.001;
 const x=(Math.floor(key/8388608)-4096)*.16+b[i+5]*.001-188,z=13-((Math.floor(key/1024)%8192-4096)*.16+b[i+6]*.001);
 pts[cursor++]=x;pts[cursor++]=y;pts[cursor++]=z;
 }
}
for(const [building,title,bounds,,levels] of sections.slice(0,3))for(const [id,y,name] of levels){
 if(!mapping[id])continue;
 const plan=drawings[mapping[id]],center=building==='Student-Union'?[0,0]:[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
 const size=2400,mid=size>>1,grid=new Float32Array(size*size).fill(100);
 for(const [x,z,u,v] of plan.lines){
 const n=Math.ceil(Math.hypot(u-x,v-z)*30);if(n<15)continue;
 for(let j=0;j<=n;j++){
 const k=(mid+Math.round((z+(v-z)*j/n)*16))*size+mid+Math.round((x+(u-x)*j/n)*16);if(k>=0&&k<grid.length)grid[k]=0;
 }}
 for(const d of [1,-1])for(let i=d>0?size+1:grid.length-size-2;i>=size+1&&i<grid.length-size-1;i+=d)grid[i]=Math.min(grid[i],grid[i-d]+1,grid[i-d*size]+1,grid[i-d*size-1]+1.414,grid[i-d*size+1]+1.414);
 const bins=new Map();
 for(let i=0;i<pts.length;i+=3){
 const x=pts[i],h=pts[i+1],z=pts[i+2];
 if(x<bounds[0]+.5||x>bounds[2]-.5||z<bounds[1]+.5||z>bounds[3]-.5||h<y+.6||h>y+2.2)continue;
 const key=Math.round((x-center[0])*5)+1000+(Math.round((z-center[1])*5)+1000)*2000;
 bins.set(key,(bins.get(key)||0)|(1<<Math.floor((h-y-.6)*7)));
 }
 const samples=[];
 for(const [k,b] of bins){
 let n=0;for(let a=b;a;a&=a-1)n++;
 if(n>=4)samples.push((k%2000-1000)/5,((k/2000|0)-1000)/5);
 }
 function score(p,r){
 const [x,z,s,a]=p,c=Math.cos(a),sn=Math.sin(a);let sum=0;
 for(let i=0;i<samples.length;i+=2){
 const X=samples[i]-x,Z=samples[i+1]-z;
 const dist=grid[(mid+Math.round((Z*c-X*sn)*16/s))*size+mid+Math.round((X*c+Z*sn)*16/s)]??100;
 sum+=1/(1+(dist/r)**2);
 }return sum/(samples.length/2||1);
 }
 let best=[0,0,1,0],val=-1;
 const seeds=building==='Student-Union'?[[0,0,1,0],[-2,-10,1,0]]:[[0,0,1,0],[0,0,1,Math.PI]];
 // The detached rooms on sheet 009601 shift its center west of the scan.
 // Seed from the four swimming lanes and the central stair before fitting walls.
 if(id==='U1')seeds.push([-32,-12.35,1.024,-.018]);
 for(let p of seeds){
 let q=p.slice();
 for(const r of [20,10,5,2,1.2]){
 let value=score(q,r);
 for(let round=0;round<3;round++)for(const axis of [0,1,2,3,0,1]){
 const start=q.slice();
 for(let step=-10;step<=10;step++){
 const tmp=start.slice();tmp[axis]+=step*r*(axis<2?.025:axis===2?.0009:.0008);
 if(tmp[2]<.8||tmp[2]>1.2)continue;
 const v=score(tmp,r);if(v>value){q=tmp;value=v;}
 }
 }
 }
 const v=score(q,2);if(v>val){best=q;val=v;}
 }
 const cfg={id,building,title,bounds,center,elevation:y,name:name||'Floor '+id.slice(1),plan:mapping[id],fit:best,score:val,samples:samples.length/2};
 if(id==='U1'){
   // Reject the earlier inverted fit even if it scores well against gym walls.
   const [x,z,scale,angle]=best;
   if(Math.hypot(x+32,z+13)>1 || Math.abs(angle)>.04 || Math.abs(scale-1.018)>.02)
     throw Error('Recheck UREC 009601 pool and stair alignment');
   cfg.registration='pool-and-stair';
 }
 console.log(id,mapping[id],best.map(n=>+n.toFixed(3)),+val.toFixed(3),cfg.samples);configs.push(cfg);
}
// Anchor the Union diagrams to their visible rotunda and west-wing outlines.
// Unconstrained fitting otherwise drifts toward outdoor fragments.
configs.find(c=>c.id==='LL').fit=[-28,-15,1.2,0];
configs.find(c=>c.id==='L2').fit=[-2.6,-10.6,1,0];
fs.writeFileSync(output+'plan-floor-fits.json',JSON.stringify(configs,null,2));

