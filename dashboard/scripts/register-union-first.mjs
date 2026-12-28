import fs from 'node:fs';
import {output} from './campus-paks.mjs';
const {lines}=JSON.parse(fs.readFileSync(output+'drawings.json')).S01;
const size=3200,mid=size>>1,grid=new Float32Array(size*size).fill(200);
for(const [x,z,u,v] of lines){
  const len=Math.hypot(u-x,v-z);
  if(len<.48)continue;
  const n=Math.ceil(len*35);
  for(let j=0;j<=n;j++)grid[(mid+Math.round((z+(v-z)*j/n)*25))*size+mid+Math.round((x+(u-x)*j/n)*25)]=0;
}
for(const step of [1,-1]){
  for(let i=step>0?size+1:grid.length-size-2;i<grid.length-size-1&&i>=size+1;i+=step){
    const row=i-step*size;
    grid[i]=Math.min(grid[i],1+grid[i-step],1+grid[row],1.414+grid[row+1],1.414+grid[row-1]);
  }
}
const src=fs.readFileSync(output+'union-first.xyzbin');
const bins=new Uint16Array(1120*900);
for(let i=0;i<src.length;i+=10){
  const x=src.readUInt16LE(i)*.002-60,z=39-src.readUInt16LE(i+2)*.002,y=src.readUInt16LE(i+4)*.002-.22;
  if(Math.abs(x)>50||z>25||z< -47||y<.78||y>2.45)continue;
  bins[(Math.round(z*10)+500)*1120+Math.round(x*10)+560]|=1<<Math.floor((y-.78)*9);
}
const samples=[];
for(let i=0;i<bins.length;i++){
  let n=0;
  for(let a=bins[i];a;a&=a-1)n++;
  if(n>=8)samples.push((i%1120-560)*.1,((i/1120|0)-500)*.1);
}
function score([x,z,sx,sz,a],radius){
  let sum=0;
  const ca=Math.cos(a),sa=Math.sin(a),q=25/sx,r=25/sz;
  for(let i=0;i<samples.length;i+=2){
    const X=samples[i]-x,Z=samples[i+1]-z;
    const d=grid[(mid+Math.round((Z*ca-X*sa)*r))*size+mid+Math.round((X*ca+Z*sa)*q)]/radius;
    sum+=1/(1+d*d);
  }
  return sum*2/samples.length;
}
let best=[-2.5,-10.2,1,1,0];
for(const radius of [22,11,5,2.5,1.4]){
  let value=score(best,radius);
  for(let round=0;round<4;round++)for(const axis of [0,1,2,3,4,0,1]){
    const start=best.slice();
    for(let step=-10;step<=10;step++){
      const p=start.slice();
      p[axis]+=step*radius*(axis<2?.014:.00038);
      const s=score(p,radius);
      if(s>value){best=p;value=s;}
    }
  }
  console.log(radius,best.map(x=>+x.toFixed(5)),value);
}
console.log(samples.length/2,'wall samples');
fs.writeFileSync(output+'union-first-fit.json',JSON.stringify(best));
