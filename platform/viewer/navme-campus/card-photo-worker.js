// Small perspective previews from the existing cube faces; no WebGL viewer.
self.onmessage=async({data:m})=>{try{
 const faces=await Promise.all(m.urls.map(async url=>{const r=await fetch(url);if(!r.ok)throw Error('Missing face');const b=await createImageBitmap(await r.blob());const c=new OffscreenCanvas(b.width,b.height),x=c.getContext('2d');x.drawImage(b,0,0);b.close();return {size:c.width,pixels:x.getImageData(0,0,c.width,c.height).data};}));
 const w=360,h=240,c=new OffscreenCanvas(w,h),ctx=c.getContext('2d'),out=ctx.createImageData(w,h);
 const yaw=m.yaw*Math.PI/180,pitch=m.pitch*Math.PI/180,sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch),tan=Math.tan(50*Math.PI/180);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const rx=(2*(x+.5)/w-1)*tan,uy=(1-2*(y+.5)/h)*tan*h/w;
  const dx=cy*cp-sy*rx-cy*sp*uy,dy=-sy*cp-cy*rx+sy*sp*uy,dz=sp+cp*uy;
  const ax=Math.abs(dx),ay=Math.abs(dy),az=Math.abs(dz);let f,u,v,z;
  if(ax>=ay&&ax>=az){if(dx>0){f=0;z=dx;u=-dy;v=dz;}else{f=2;z=-dx;u=dy;v=dz;}}
  else if(ay>=az){if(dy<0){f=1;z=-dy;u=-dx;v=dz;}else{f=3;z=dy;u=dx;v=dz;}}
  else if(dz>0){f=4;z=dz;u=-dy;v=-dx;}else{f=5;z=-dz;u=-dy;v=dx;}
  const face=faces[f],sx=Math.min(face.size-1,Math.max(0,Math.floor((u/z+1)*.5*face.size))),syy=Math.min(face.size-1,Math.max(0,Math.floor((1-v/z)*.5*face.size))),src=(syy*face.size+sx)*4,dst=(y*w+x)*4;
  out.data[dst]=face.pixels[src];out.data[dst+1]=face.pixels[src+1];out.data[dst+2]=face.pixels[src+2];out.data[dst+3]=255;
 }
 ctx.putImageData(out,0,0);const blob=await c.convertToBlob({type:'image/jpeg',quality:.8});
 const reader=new FileReaderSync();self.postMessage({image:reader.readAsDataURL(blob)});
}catch(e){self.postMessage({error:String(e.message||e)});}};
