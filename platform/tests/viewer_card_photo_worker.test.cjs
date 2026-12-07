const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/card-photo-worker.js'),'utf8');
test('background card camera faces forward, right and up at the requested angles',async()=>{
 for(const [yaw,pitch,expected] of [[0,0,1],[90,0,2],[180,0,3],[0,89,5]]){
  let rendered,message;
  class Canvas{constructor(w,h){this.width=w;this.height=h;}getContext(){let face;return {drawImage:b=>face=b.face,getImageData:()=>({data:new Uint8ClampedArray([face,0,0,255])}),createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:i=>rendered=i};}async convertToBlob(){return {};}}
  const self={postMessage:m=>message=m};const context={self,OffscreenCanvas:Canvas,Uint8ClampedArray,fetch:async face=>({ok:true,blob:async()=>({face})}),createImageBitmap:async b=>({width:1,height:1,face:b.face,close(){}}),FileReaderSync:class{readAsDataURL(){return 'data:image/jpeg;base64,test';}}};
  vm.createContext(context);vm.runInContext(source,context);await self.onmessage({data:{urls:[1,2,3,4,5,6],yaw,pitch}});
  assert.equal(message.error,undefined);assert.equal(rendered.data[(120*360+180)*4],expected);
 }
});
