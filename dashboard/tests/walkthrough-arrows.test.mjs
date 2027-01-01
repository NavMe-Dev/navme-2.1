import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/wayfinding/navme-campus/player.js',import.meta.url),'utf8');
const context=vm.createContext({window:{}});
vm.runInContext(source.slice(source.indexOf('const sub='),source.indexOf('const dirYP=')),context);
vm.runInContext(source.slice(source.indexOf('function breadcrumbPath('),source.indexOf('const breadcrumbIcons=')),context);
const scan=(x,y=0,z=1.5)=>({x,y,z});
const phone={F:[1,0,0],R:[0,-1,0],U:[0,0,1],W:390,H:844,f:220};
const size=vm.runInContext('logoSize',context);
function pixel(m,u,v){
  const x=u*size,y=v*size,w=m[3]*x+m[7]*y+m[15];
  return [(m[0]*x+m[4]*y+m[12])/w,(m[1]*x+m[5]*y+m[13])/w];
}
test('blue floor logos foreshorten and grow as the camera advances',()=>{
  const [marker]=arrows([scan(0),scan(3),scan(6)]);
  const initial=context.floorProjection(marker,phone,[0,0,1.5]);
  const closer=context.floorProjection(marker,phone,[.25,0,1.5]);
  const width=(matrix,v)=>pixel(matrix,1,v)[0]-pixel(matrix,0,v)[0];
  assert.ok(width(initial,0)<width(initial,1));
  assert.ok(width(initial,.5)<width(closer,.5));
  assert.ok(pixel(initial,.5,0)[1]<pixel(initial,.5,1)[1]);
  assert.ok(Math.abs(pixel(initial,.5,.5)[1]-(phone.H/2+phone.f*1.5/marker.point[0]))<1e-5);
  assert.match(source,/navme-blue-arrow\.png/);
  assert.doesNotMatch(source,/hue-rotate/);
});

test('a diagonal leg points along its projected segment and offscreen markers stay offscreen',()=>{
  const [turn]=arrows([scan(0),scan(4,2)]);
  const plane=context.floorProjection(turn,phone,[0,0,1.5]);
  assert.ok(pixel(plane,.5,0)[0]<phone.W/2);
  assert.ok(pixel(plane,.5,0)[1]<pixel(plane,.5,1)[1]);
  assert.equal(context.floorProjection(turn,phone,[3,0,1.5]),null);
  assert.equal(context.floorProjection(turn,phone,[0,5,1.5]),null);
});
function arrows(scans,view=phone,inset=0,from=0){
  const path=context.breadcrumbPath(scans,{from:String(from),to:String(from+1),inset});
  return path ? context.breadcrumbFootprints(path,0,view) : [];
}

test('the current scan owns the first two marks, even on long hops',()=>{
  const scans=[scan(0),scan(8),scan(16)];
  const pair=arrows(scans,{...phone,W:1280,H:720,f:550});
  assert.equal(pair.length,2);
  assert.ok(pair[0].point[0]-pair[0].half>=1.5*550/(720/2-12));
  assert.ok(pair[1].point[0]+pair[1].half<5);
  const portrait=arrows(scans,phone);
  assert.equal(portrait.length,2);
  assert.ok(Math.abs(portrait[0].point[0]-1.9)<1e-6);
  assert.ok(Math.abs(portrait[1].point[0]-3.6)<1e-6);
  assert.ok(portrait[0].half>pair[0].half);
  assert.ok(portrait[1].point[0]-portrait[0].point[0]>2*portrait[0].half);
});

test('visible scan hops leave room for both arrows above the controls',()=>{
  for(const [W,H,f,inset] of [[320,568,192,118],[390,844,220,124],[1366,768,735,0],[1440,720,810,0]]){
    const pair=arrows([scan(0),scan(5)],{F:[1,0,0],W,H,f},inset);
    assert.equal(pair.length,2);
    for(const {point,half} of pair){
      const bottom=H/2+f*1.5/(point[0]-half);
      assert.ok(bottom<=H-inset-10);
    }
    assert.ok(pair[1].point[0]-pair[0].point[0]>2*pair[0].half);
  }
});

test('arrows wait until the current scan changes before rounding a corner',()=>{
  const scans=[scan(0),scan(2),scan(2,3)];
  const before=arrows(scans);
  assert.equal(before.length,2);
  assert.ok(before.every(({point,forward,half})=>point[0]+half<=2&&point[1]===0&&forward[0]===1));
  const turn=arrows(scans,phone,0,1);
  assert.equal(turn.length,2);
  for(const {point,forward} of turn){
    assert.equal(point[0],2);
    assert.ok(point[1]>0);
    assert.equal(forward[1],1);
  }
  const end=arrows([scan(0),scan(2),scan(2,0,6),scan(5,0,6)]);
  assert.equal(end.length,2);
  assert.ok(end.every(({point,half})=>point[0]+half<=2));
  assert.equal(arrows([scan(0),scan(0,0,5)]).length,0);
  assert.equal(arrows([scan(0)]).length,0);
});

test('short scan hops never borrow a floor marker from the next leg',()=>{
  for(const length of [.5,1,1.5,2,3,5]){
    const marks=arrows([scan(0),scan(length),scan(length,5)],phone,145);
    assert.ok(marks.length);
    for(const {point,half} of marks){
      assert.equal(point[1],0);
      assert.ok(point[0]-half>=0&&point[0]+half<=length+1e-6);
    }
  }
});

test('the short Student Union 4286 to 3196 step clears the controls on arrival',()=>{
  const scans=[scan(199.5339,15.545,8.2004),scan(200.27852,16.28541,7.1131)];
  const floor=7.1404;
  for(const [W,H,f,inset] of [[375,667,216,109],[320,568,185,148],[1366,768,640,0]]){
    const path=context.breadcrumbPath(scans,{from:0,to:1,inset});
    const pitch=Math.min(0,context.walkPitchLimit(path,scans[0].z-floor,{H,f}));
    const [x,y]=path.forward,c=Math.cos(pitch),s=Math.sin(pitch);
    const b={W,H,f,F:[c*x,c*y,s],R:path.right,U:[-s*x,-s*y,c]};
    const marks=context.breadcrumbFootprints(path,floor,b);
    assert.ok(marks.length>0);
    for(const mark of marks){
      const matrix=context.floorProjection(mark,b,[scans[0].x,scans[0].y,scans[0].z]);
      assert.ok(matrix);
      assert.ok(pixel(matrix,.5,1)[1]<H-inset);
      assert.ok(Math.hypot(mark.point[0]-scans[0].x,mark.point[1]-scans[0].y)+mark.half<=path.length+1e-6);
    }
  }
});

test('a missing depth sample or noisy floor normal keeps the arrows, a wall blocks them',()=>{
  const scans=[scan(0),scan(4)];
  const view=vm.createContext({window:{},S:scans,cur:0,depthLo:new Map(),depthHi:new Map(),
    cam:()=>[0,0,1.5],scanRingHeight:()=>0,raycast:()=>null});
  vm.runInContext(source.slice(source.indexOf('const sub='),source.indexOf('const dirYP=')),view);
  vm.runInContext(source.slice(source.indexOf('function breadcrumbPath('),source.indexOf('const breadcrumbIcons=')),view);
  const path=view.breadcrumbPath(scans,{from:0,to:1});
  assert.equal(view.floorAnchors(path,phone).length,2);
  view.depthLo.set(0,{});
  view.raycast=dir=>({position:[-1.5*dir[0]/dir[2],0,.025],floor:false});
  assert.equal(view.floorAnchors(path,phone).length,2);
  view.depthLo.set(0,{});
  view.raycast=()=>({position:[.3,0,1.25],floor:false});
  assert.equal(view.floorAnchors(path,phone).length,0);
});
