// Blobs can be shared with a worker without detaching the fallback input.
// Decoded pixels and ranges transfer ownership back to the viewer.
export async function unpackDepth(blob,width,height){
  const stream=blob.stream().pipeThrough(new DecompressionStream('deflate'));
  const buffer=await new Response(stream).arrayBuffer();
  if(buffer.byteLength!==width*height*2)throw Error('Unexpected depth dimensions');
  const d=new Uint16Array(buffer);
  let occupied=0,hasHoles=false;
  for(let start=0;start<d.length;start+=width){
    let value=0;
    for(let i=start;i<start+width;i++){
      value=(value+d[i])&65535;
      d[i]=value;
      occupied|=value;
      if(value===0)hasHoles=true;
    }
  }
  return {d,hasDepth:occupied!==0,hasHoles};
}

if(typeof WorkerGlobalScope!=='undefined' && self instanceof WorkerGlobalScope){
  self.onmessage=async ({data:{kind,blob,width,height}})=>{
    try{
      if(kind==='depth'){
        const result=await unpackDepth(blob,width,height);
        self.postMessage(result,[result.d.buffer]);
      }else{
        const bitmap=await createImageBitmap(blob,{resizeWidth:width,resizeHeight:height});
        if(bitmap.width!==width || bitmap.height!==height){
          bitmap.close();
          throw Error('Bitmap resizing unavailable');
        }
        self.postMessage({bitmap},[bitmap]);
      }
    }catch{self.postMessage({unsupported:true});}
  };
}

const workers=[],queue=[],unsupported=new Set();
const limit=(globalThis.navigator?.hardwareConcurrency||2)>=6 ? 2 : 1;
let disabled=typeof Worker==='undefined';
function disable(){
  disabled=true;
  for(const slot of workers){
    slot.worker.terminate();
    slot.job?.resolve(null);
    slot.job=null;
  }
  workers.length=0;
  for(const job of queue.splice(0))job.resolve(null);
}
function pump(){
  while(queue.length){
    let slot=workers.find(item=>!item.job);
    if(!slot){
      if(workers.length>=limit)return;
      try{
        slot={worker:new Worker(import.meta.url,{type:'module'}),job:null};
      }catch{return disable();}
      workers.push(slot);
      slot.worker.onerror=disable;
      slot.worker.onmessageerror=disable;
      slot.worker.onmessage=({data})=>{
        if(!slot.job){data.bitmap?.close();return;}
        const {resolve,input}=slot.job;
        slot.job=null;
        if(data.unsupported)unsupported.add(input.kind);
        resolve(data.unsupported?null:data);
        pump();
      };
    }
    const job=queue.shift();
    if(unsupported.has(job.input.kind)){job.resolve(null);continue;}
    slot.job=job;
    try{slot.worker.postMessage(job.input);}catch{return disable();}
  }
}
function run(input){
  if(disabled || unsupported.has(input.kind))return Promise.resolve(null);
  return new Promise(resolve=>{queue.push({input,resolve});pump();});
}
export async function decodeDepth(blob,width,height){
  return await run({kind:'depth',blob,width,height}) || unpackDepth(blob,width,height);
}
export async function decodeFaces(blobs,size){
  const results=await Promise.all(blobs.map(blob=>run({kind:'face',blob,width:size,height:size})));
  if(results.every(item=>item?.bitmap))return results.map(item=>item.bitmap);
  for(const item of results)item?.bitmap?.close();
  return null;
}
