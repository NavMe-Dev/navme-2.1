const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/travel-motion.js'),'utf8');
const moduleReady=import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
test('short and long legs use identical acceleration and braking',async()=>{
 const {motionProfile,distanceAt,ACCELERATION,CRUISE_SPEED}=await moduleReady;
 for(const distance of [0.1,2,10,40,150]){
  const p=motionProfile(distance),dt=Math.min(50,p.rampSeconds*250);
  assert(Math.abs(2*distanceAt(p,dt)/(dt/1000)**2-ACCELERATION)<1e-7);
  assert(Math.abs(distance-distanceAt(p,p.durationMs-dt)-distanceAt(p,dt))<1e-7);
  assert.equal(distanceAt(p,p.durationMs),distance);
  assert(p.peakSpeed<=CRUISE_SPEED);
  let previous=0;for(let i=0;i<=100;i++){const d=distanceAt(p,p.durationMs*i/100);assert(d>=previous-1e-8&&d<=distance+1e-8);previous=d;}
 }
});
test('route timing shares flight profiles and only pauses at authored stops',async()=>{
 const {planMotion,motionProfile}=await moduleReady;
 const points=[{x:0,y:0,z:0},{x:3,y:0,z:0},{x:3,y:4,z:0,pause:true,holdMs:700,photoId:2},{x:20,y:4,z:0}];
 const p=planMotion(points);assert.equal(p.legs.length,2);assert.equal(p.legs[0].to,7);assert.equal(p.legs[0].holdMs,700);assert.equal(p.legs[0].photoId,2);
 assert.equal(p.durationMs,motionProfile(7).durationMs+700+motionProfile(17).durationMs);
 assert.equal(planMotion([]).durationMs,0);assert.equal(planMotion([{x:0,y:0,z:0}]).durationMs,0);
});
test('cruise entry and braking have continuous velocity',async()=>{
 const {motionProfile,distanceAt}=await moduleReady,p=motionProfile(100),epsilon=.1;
 for(const t of [p.rampSeconds*1000,(p.rampSeconds+p.cruiseSeconds)*1000]){
  const left=(distanceAt(p,t)-distanceAt(p,t-epsilon))/(epsilon/1000);
  const right=(distanceAt(p,t+epsilon)-distanceAt(p,t))/(epsilon/1000);
  assert(Math.abs(left-right)<.002);
 }
});
