const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../viewer');
const player=fs.readFileSync(path.join(root,'navme-campus/player.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'ui.js'),'utf8');
test('POI snapshot uses current yaw, pitch and field of view without a new renderer',async()=>{
 let rendered,drawn,canvas;
 const source={width:1200,height:800};
 const c={OB:{'camera.pose':{get:()=>({sweep:3})}},mode:'inside',MODES:{INSIDE:'inside'},transitioning:false,heldScan:null,surfacePose:null,D2R:Math.PI/180,
 viewer:{isLoaded:()=>true,getPitch:()=>15,getYaw:()=>40,getHfov:()=>100,getRenderer:()=>({getCanvas:()=>source,render:(...a)=>rendered=a})},
 document:{createElement:()=>canvas={getContext:()=>({drawImage:(...a)=>drawn=a}),toDataURL:()=> 'data:image/jpeg;base64,photo'}}};
 vm.createContext(c);const start=player.indexOf('Camera:{getPose:')+'Camera:{getPose:'.length,end=player.indexOf('    rotateTo:',start);
 vm.runInContext('getPose='+player.slice(start,end).trim().replace(/,$/,'')+';',c);
 assert.equal((await c.getPose()).image,undefined);assert.equal(rendered,undefined);
 assert.equal((await c.getPose({capture:true})).image,'data:image/jpeg;base64,photo');
 assert.deepEqual(rendered,[15,40,100].map(n=>n*Math.PI/180));assert.equal(drawn[0],source);assert.equal(canvas.width,480);assert.equal(canvas.height,320);
 c.transitioning=true;assert.equal((await c.getPose({capture:true})).image,undefined);
 c.transitioning=false;c.heldScan=3;assert.equal((await c.getPose({capture:true})).image,undefined);
 c.heldScan=null;c.mode='dollhouse';assert.equal((await c.getPose({capture:true})).image,undefined);
});
test('NavMe POI gallery waits for the oriented image instead of showing nearby scan thumbnails',()=>{
 const c={window:{MpPreview:{poiCameraImage:()=>({enabled:true,url:null})}}};vm.createContext(c);
 const start=ui.indexOf('  function poiGalleryUrls('),end=ui.indexOf('  /** 09:00',start);vm.runInContext(ui.slice(start,end),c);
 assert.equal(c.poiGalleryUrls({id:'atm',photo_url:'https://example.com/wrong.jpg'},null,8).length,0);
 c.window.MpPreview.poiCameraImage=()=>({enabled:true,url:'data:image/jpeg;base64,view'});
 assert.equal(c.poiGalleryUrls({id:'atm'},null,8)[0],'data:image/jpeg;base64,view');
});
