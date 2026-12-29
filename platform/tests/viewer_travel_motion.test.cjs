const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../viewer/navme-campus/travel-motion.js'),'utf8');
test('POV follows the stairs through the climb and descent before turning onto a landing',async()=>{
 const {panoramaGaze}=await moduleReady;
 for(const pitch of [15,-26]){
  for(const yaw of [90,-90]){
   const gaze=panoramaGaze({yaw:0,pitch:0,routeHeading:{yaw:0,pitch},arrival:{yaw,pitch:-4}},800);
   assert(gaze.ms>=1250);
   assert(Math.abs(gaze.sample(.35).yaw)<4);
   assert(gaze.sample(.5).yaw/yaw>.15 && gaze.sample(.5).yaw/yaw<.25);
   assert(Math.abs(gaze.sample(.5).pitch-pitch)<1);
   assert.deepEqual(gaze.sample(1),{yaw,pitch:-4});
  }
 }
});
test('POV wraps across north without reversing on a slight turn and leaves manual moves alone',async()=>{
 const {panoramaGaze}=await moduleReady;
 const gaze=panoramaGaze({yaw:175,pitch:-4,routeHeading:{yaw:176,pitch:-4},arrival:{yaw:-166,pitch:-4}},800);
 let previous=175;
 for(let i=0;i<=100;i++){
  const {yaw}=gaze.sample(i/100);
  assert(yaw>=previous && yaw<=194);previous=yaw;
 }
 assert.equal(previous,194);
 assert.deepEqual(panoramaGaze({yaw:0,pitch:0,arrival:{yaw:90,pitch:10}},800).sample(.5),{yaw:45,pitch:5});
});
test('walking gaze and position follow a routed corner through a continuous photograph handoff',async()=>{
 const {walkingTrack}=await moduleReady;
 const ground=[{x:0,y:0,z:0},{x:6,y:0,z:0},{x:6,y:6,z:0}];
 const photos=ground.map((p,i)=>({...p,z:1.6,at:i/2}));
 const track=walkingTrack(ground,photos);
 const bend=track(.5);
 assert(Math.abs(bend.x-6)<.01 && Math.abs(bend.y)<.01);
 assert(Math.abs(bend.yaw+45)<1);
 assert.equal(track(.2).yaw,0);
 assert.equal(track(.8).yaw,-90);
 assert.equal(track(.49).pair,0);
 assert.equal(track(.51).pair,1);
 assert(Math.abs(track(.4999).z-track(.5001).z)<.01);
 assert.equal(track(1).blend,1);
});
test('a short approach does not turn away from the upcoming stairs',async()=>{
 const {panoramaGaze}=await moduleReady;
 const track=panoramaGaze({yaw:97,pitch:-4,routeHeading:{yaw:97,pitch:-4},arrival:{yaw:45,pitch:8}},1644);
 for(let i=0;i<=30;i++)assert(track.sample(i/30,155,6).yaw<=97);
});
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
