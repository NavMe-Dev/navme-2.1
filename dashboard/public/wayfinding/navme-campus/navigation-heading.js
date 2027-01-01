// Pannellum world yaw is clockwise from +X in the Z-up campus frame.
export function facing(yaw){
  const angle=yaw*Math.PI/180;
  return {x:Math.cos(angle),y:-Math.sin(angle)};
}

// Keep the route ahead visible above the pointer. A small horizontal offset
// defines the up direction for a nearly vertical camera with Z-up controls.
export function followInset(camera,controls,point,plane){
  if(!Number.isFinite(point?.yaw))return;
  const f=facing(point.yaw);
  const height=54/Math.min(1,camera.aspect);
  const ahead=height*Math.tan(camera.fov*Math.PI/360)*.18;
  const x=point.x+ahead*f.x,y=point.y+ahead*f.y;
  controls.target.set(x,y,plane);
  camera.position.set(x-f.x*.01,y-f.y*.01,plane+height);
  camera.lookAt(controls.target);
}

// One pointer for the Esri imagery and the interior cutaways. On an expanded
// map, project the camera direction through the user's current orbit.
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
  ctx.fillStyle='#005035';ctx.fill();
  ctx.shadowColor='transparent';ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
  ctx.beginPath();ctx.moveTo(0,-r*.75);ctx.lineTo(r*.58,r*.52);
  ctx.lineTo(0,r*.28);ctx.lineTo(-r*.58,r*.52);ctx.closePath();
  ctx.fillStyle='#fff';ctx.fill();ctx.restore();
}
