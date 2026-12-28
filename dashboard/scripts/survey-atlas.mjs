import sharp from 'sharp';
import {output} from './campus-paks.mjs';
sharp.cache(false);sharp.concurrency(1);
const pad=2;
export function pack(groups){
  groups.sort((a,b)=>(b.bottom-b.top)-(a.bottom-a.top));
  for(let scale=56;scale>=5;scale--){
    let x=0,y=0,row=0,used=0;
    for(const g of groups){
      const w=Math.ceil((g.hi-g.lo)*scale)+2*pad+1,h=Math.ceil((g.bottom-g.top)*scale)+2*pad+1;
      if(x+w>4096){x=0;y+=row;row=0;}
      g.left=x;g.start=y;g.width=w;g.height=h;
      g.x=x+pad+.5;g.y=y+pad+.5;
      x+=w;row=Math.max(row,h);used=Math.max(used,x);
    }
    if(used<=4096&&y+row<=4096)return {width:Math.ceil(used/4)*4,height:Math.ceil((y+row)/4)*4,scale};
  }
  throw Error('Cannot pack photo charts');
}
export function paint(pixels,mask,width,data,size,tri){
  const [ax,ay,bx,by,cx,cy,tex]=tri;
  const e=bx-ax,f=by-ay,h=cx-ax,k=cy-ay,det=e*k-f*h;
  if(Math.abs(det)<1e-10)return;
  const x0=Math.ceil(Math.min(ax,bx,cx)),x1=Math.floor(Math.max(ax,bx,cx));
  const y0=Math.ceil(Math.min(ay,by,cy)),y1=Math.floor(Math.max(ay,by,cy));
  function sample(dst,a,b,c){
    const x=Math.max(0,Math.min(size-1.001,(a*tex[0]+b*tex[2]+c*tex[4])*size-.5));
    const y=Math.max(0,Math.min(size-1.001,(a*tex[1]+b*tex[3]+c*tex[5])*size-.5));
    const ix=x|0,iy=y|0,u=x-ix,v=y-iy,i=3*(iy*size+ix),j=i+3*size;
    for(let l=0;l<3;l++)pixels[dst*3+l]=Math.round(
      (1-v)*((1-u)*data[i+l]+u*data[i+l+3])+v*((1-u)*data[j+l]+u*data[j+l+3]));
    mask[dst]=1;
  }
  let count=0;
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const b=((x-ax)*k-(y-ay)*h)/det,c=(e*(y-ay)-f*(x-ax))/det,a=1-b-c;
    if(Math.min(a,b,c)<-1e-6)continue;
    sample(y*width+x,a,b,c);count++;
  }
  if(!count){
    const at=Math.round((ay+by+cy)/3)*width+Math.round((ax+bx+cx)/3);
    if(!mask[at])sample(at,1/3,1/3,1/3);
  }
}

// Extend texels inside each rectangle only. Padding cannot leak into other
// charts. Tiny repaired gaps use the nearest captured colors on that patch.
function bleed(g,pixels,mask,stride){
  const x0=g.left,y0=g.start,x1=x0+g.width,y1=y0+g.height;
  for(let pass=1;pass<=8;pass++){
    let changed=false;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const i=y*stride+x;
      if(mask[i])continue;
      let j=-1;
      if(x>x0&&mask[i-1]&&mask[i-1]<=pass)j=i-1;
      else if(x+1<x1&&mask[i+1]&&mask[i+1]<=pass)j=i+1;
      else if(y>y0&&mask[i-stride]&&mask[i-stride]<=pass)j=i-stride;
      else if(y+1<y1&&mask[i+stride]&&mask[i+stride]<=pass)j=i+stride;
      if(j<0)continue;
      mask[i]=pass+1;changed=true;
      for(let k=0;k<3;k++)pixels[i*3+k]=pixels[j*3+k];
    }
    if(!changed)break;
  }
}
export async function bake(v,groups,{width,height,scale}){
  const photos=new Map(),pixels=Buffer.alloc(width*height*3,128),mask=new Uint8Array(width*height);
  for(const g of groups)for(const t of g.faces){
    if(!t.photo)continue;
    if(!photos.has(t.photo))photos.set(t.photo,[]);
    const tri=[];
    for(const id of t)tri.push(g.x-.5+(v[id][g.u]-g.lo)*scale,g.y-.5+(v[id][g.w]-g.top)*scale);
    tri.push(t.tex);
    photos.get(t.photo).push(tri);
  }
  const entries=photos.entries();
  async function render(){
    for(const [key,list] of entries){
      const {data,info}=await sharp(output+'photo-cache/'+key+'.jpg').removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
      if(info.channels!==3||info.width!==info.height)throw Error('Invalid photo '+key);
      for(const tri of list)paint(pixels,mask,width,data,info.width,tri);
    }
  }
  await Promise.all([render(),render(),render()]);
  for(const g of groups)bleed(g,pixels,mask,width);
  const jpeg=await sharp(pixels,{raw:{width,height,channels:3}}).jpeg({quality:94,chromaSubsampling:'4:4:4'}).toBuffer();
  return {jpeg,photos:photos.size};
}
