// Pannellum world yaw is clockwise from +X in the Z-up campus frame.
export function facing(yaw){
  const angle=yaw*Math.PI/180;
  return {x:Math.cos(angle),y:-Math.sin(angle)};
}

// The same camera drives the street tiles, satellite imagery, and indoor
// floors. With no viewport the inset fills its own canvas. On the expanded
// map place the walker in the open rectangle between the navigation panels.
export function followCamera(camera,controls,point,plane,viewport,zoom=1){
  if(!Number.isFinite(point?.yaw))return;
  const f=facing(point.yaw);
  const slope=Math.tan(camera.fov*Math.PI/360)/camera.zoom;
  let height=54/Math.min(1,camera.aspect);
  let ahead=height*slope*.18,across=0;
  if(viewport){
    const {width,height:h,rect}=viewport;
    if(!width||!h)return;
    const r=rect?.width>40&&rect.height>40?rect:{left:0,top:0,width,height:h};
    // Keep a local stretch of the walk visible regardless of total trip length.
    height=Math.max(controls.minDistance||0,27*zoom*h/(2*slope*Math.min(r.width,r.height)));
    const metersPerPixel=height*2*slope/h;
    ahead=(r.top+r.height*.59-h/2)*metersPerPixel;
    across=(width/2-r.left-r.width/2)*metersPerPixel;
  }
  const x=point.x+ahead*f.x+across*f.y,y=point.y+ahead*f.y-across*f.x;
  controls.target.set(x,y,plane);
  // A slight horizontal offset defines heading for Z-up orbit controls.
  camera.position.set(x-f.x*.01,y-f.y*.01,plane+height);
  camera.lookAt(controls.target);
}

// Anchor the pin's tip and the walker's center to the projected coordinates.
export function drawWalkMarker(ctx,[x,y],mini,destination=false){
  const r=destination ? (mini?8:12) : (mini?5:7);
  ctx.save();
  ctx.translate(x,y);
  ctx.fillStyle='#dc3027';
  ctx.strokeStyle='white';
  ctx.lineWidth=2;
  ctx.lineJoin='round';
  ctx.beginPath();
  if(destination){
    ctx.moveTo(0,0);
    ctx.bezierCurveTo(-r*.4,-r*.6,-r,-r,-r,-r*1.6);
    ctx.arc(0,-r*1.6,r,Math.PI,2*Math.PI);
    ctx.bezierCurveTo(r,-r,r*.4,-r*.6,0,0);
    ctx.closePath();
  }else{
    ctx.arc(0,0,r+4,0,2*Math.PI);
    ctx.fillStyle='rgba(220,48,39,.23)';ctx.fill();
    ctx.beginPath();ctx.arc(0,0,r,0,2*Math.PI);
    ctx.fillStyle='#dc3027';
  }
  ctx.fill();ctx.stroke();
  if(destination){
    ctx.beginPath();ctx.arc(0,-r*1.6,r*.37,0,2*Math.PI);
    ctx.fillStyle='white';ctx.fill();
  }
  ctx.restore();
}

// A white badge with a bearing arrow means the destination is off screen.
// Only put a bare pin on the map when its tip can mark the actual location.
export function drawWalkDestination(ctx,target,here,mini,rect){
  if(!rect || !here)return drawWalkMarker(ctx,target,mini,true);
  const {left,top,width,height}=rect;
  const [x,y]=target;
  const pad=mini?16:24;
  const right=left+width,bottom=top+height;
  const safeTop=top+(mini?0:18);
  const safeBottom=bottom-(mini?20:0);
  const underExpand=mini && x>right-35 && y<top+50;
  if(!underExpand && x>=left+pad && x<=right-pad && y>=safeTop+pad*1.5 && y<=safeBottom-2){
    return drawWalkMarker(ctx,target,mini,true);
  }
  const dx=x-here[0],dy=y-here[1];
  const [cx,cy]=here;
  const scale=Math.min(1,
    dx ? ((dx>0?right-pad:left+pad)-cx)/dx : Infinity,
    dy ? ((dy>0?safeBottom-pad:safeTop+pad)-cy)/dy : Infinity);
  const bx=cx+dx*scale,by=cy+dy*scale;
  ctx.save();
  ctx.translate(mini && by<top+38 ? Math.min(bx,right-42) : bx,by);
  if(!mini)ctx.scale(1.35,1.35);
  ctx.beginPath();ctx.arc(0,0,11,0,Math.PI*2);
  ctx.fillStyle='white';ctx.fill();
  ctx.save();ctx.rotate(Math.atan2(dy,dx));
  ctx.beginPath();ctx.moveTo(15,0);ctx.lineTo(9,-5);ctx.lineTo(9,5);ctx.closePath();
  ctx.lineWidth=2;ctx.strokeStyle='white';ctx.stroke();ctx.fillStyle='#dc3027';ctx.fill();
  ctx.restore();
  ctx.scale(.68,.68);
  drawWalkMarker(ctx,[0,11],true,true);
  ctx.restore();
}

// Project the direction through the same camera that renders the floor.
export function drawPosition(ctx,point,project,mini,fallback){
  const [x,y]=project(point);
  let next=fallback;
  if(Number.isFinite(point.yaw)){
    const f=facing(point.yaw);
    next=project({x:point.x+f.x,y:point.y+f.y,z:point.z});
  }
  const angle=mini&&Number.isFinite(point.yaw)?0:next?Math.atan2(next[0]-x,y-next[1]):0;
  const r=mini?11:15;
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);
  ctx.shadowColor='rgba(0,36,23,.45)';ctx.shadowBlur=5;ctx.shadowOffsetY=2;
  ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);
  ctx.fillStyle='#1452d4';ctx.fill();
  ctx.shadowColor='transparent';ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
  ctx.beginPath();ctx.moveTo(0,-r*.75);ctx.lineTo(r*.58,r*.52);
  ctx.lineTo(0,r*.28);ctx.lineTo(-r*.58,r*.52);ctx.closePath();
  ctx.fillStyle='#fff';ctx.fill();ctx.restore();
}
