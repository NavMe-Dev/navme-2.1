// The map consumes the same packed local samples as the standalone viewer.
// Keep the coordinates quantized through upload. The GPU applies scale and origin.
export function unpackCloud(buffer,n,tileSize=0){
  if(buffer.byteLength!==n*10)throw Error('Incomplete point cloud');
  const words=new Uint16Array(buffer),bytes=new Uint8Array(buffer);
  const xyz=new Uint16Array(3*n),rgba=new Uint8Array(4*n);
  // Group samples while unpacking, so a rotating inset can cull whole
  // tiles without rebuilding a visibility mask or copying the floor again.
  const side=tileSize?Math.ceil(65536/tileSize):1;
  const cell=i=>Math.floor(words[5*i]/tileSize)+side*Math.floor(words[5*i+2]/tileSize);
  const ends=new Uint32Array(side*side);
  if(tileSize){
    for(let i=0;i<n;i++)ends[cell(i)]++;
    let start=0;
    for(let k=0;k<ends.length;k++){
      const count=ends[k];ends[k]=start;start+=count;
    }
  }
  for(let i=0;i<n;i++){
    const j=tileSize?ends[cell(i)]++:i;
    xyz[3*j]=words[5*i];xyz[3*j+1]=words[5*i+1];xyz[3*j+2]=words[5*i+2];
    rgba[4*j]=bytes[10*i+6];rgba[4*j+1]=bytes[10*i+7];
    rgba[4*j+2]=bytes[10*i+8];rgba[4*j+3]=bytes[10*i+9];
  }
  return tileSize?{xyz,rgba,ends}:{xyz,rgba};
}
export function unpackMesh(buffer){
  const [n,len]=new Uint32Array(buffer,0,2),start=8+4*len;
  if(!n||len%3||buffer.byteLength!==start+n*9)throw Error('Incomplete floor mesh');
  return {index:new Uint32Array(buffer,8,len),xyz:new Int16Array(buffer,start,3*n),rgb:new Uint8Array(buffer,start+6*n)};
}
// For a stationary inset with opaque round splats, run a
// depth pass over every original sample at the actual framebuffer resolution.
// Return source indices so color, size and shading still use the real samples.
export function visiblePoints({xyz,m,width,height,scalePx}){
  const depth=new Float64Array(width*height).fill(Infinity);
  const front=new Int32Array(depth.length).fill(-1);
  for(let i=0;i<xyz.length;i+=3){
    const x=xyz[i],y=xyz[i+1],z=xyz[i+2];
    const w=m[3]*x+m[7]*y+m[11]*z+m[15];
    if(w<=0)continue;
    const u=(1+(m[0]*x+m[4]*y+m[8]*z+m[12])/w)*width*.5;
    const v=(1+(m[1]*x+m[5]*y+m[9]*z+m[13])/w)*height*.5;
    if(u<0||v<0||u>width||v>height)continue;
    const r=Math.min(16,Math.max(.725,scalePx*.5/w));
    const left=Math.max(0,Math.ceil(u-r-.5)),right=Math.min(width-1,u+r-.5);
    const top=Math.min(height-1,v+r-.5);
    for(let row=Math.max(0,Math.ceil(v-r-.5));row<=top;row++){
      const dx2=r*r-(row+.5-v)**2;
      for(let col=left;col<=right;col++){
        const j=row*width+col;
        if(w<=depth[j]&&(col+.5-u)**2<=dx2){front[j]=i/3;depth[j]=w}
      }
    }
  }
  const used=new Uint8Array(xyz.length/3);
  let count=0;
  for(const i of front)if(i>=0&&!used[i]){used[i]=1;count++}
  const index=new Uint32Array(count);
  for(let i=0,j=0;i<used.length;i++)if(used[i])index[j++]=i;
  return {index};
}

function compactView(job){
  const {index}=visiblePoints(job);
  const xyz=new Uint16Array(index.length*3),rgba=new Uint8Array(index.length*4);
  for(let i=0;i<index.length;i++){
    const j=index[i];
    for(let k=0;k<3;k++)xyz[i*3+k]=job.xyz[j*3+k];
    for(let k=0;k<4;k++)rgba[i*4+k]=job.rgba[j*4+k];
  }
  return {xyz,rgba};
}
export async function decode(job,signal){
  if(job.m)return compactView(job);
  const {url,n}=job;
  const response=await fetch(url,{signal,priority:'low'});
  if(!response.ok)throw Error('Missing scan '+url);
  const data=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return n?unpackCloud(data,n,job.tileSize):unpackMesh(data);
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data})=>{
    try{
      const result=await decode(data);
      self.postMessage(result,[...new Set(Object.values(result).map(a=>a.buffer))]);
    }catch(e){self.postMessage({error:e.message})}
  };
}
