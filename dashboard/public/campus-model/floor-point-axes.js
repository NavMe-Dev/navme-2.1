import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

// The combined editor uses world X and Z across the floor and Y for elevation.
export function createPointAxes(scene, camera, canvas, onDrag, beforeMove) {
  const root=new T.Group();
  const grid=new T.GridHelper(1,12,0x8297a4,0x8297a4);
  grid.material.transparent=true;
  grid.material.opacity=.34;
  grid.material.depthWrite=false;
  scene.add(grid);
  scene.add(root);
  const layer=document.getElementById('axes');
  const handles=[];
  let drag;
  function screen(p) {
    const q=p.clone().project(camera);
    return new T.Vector2((1+q.x)*canvas.clientWidth/2,(1-q.y)*canvas.clientHeight/2);
  }
  for(const [letter,vector,color] of [
    ['X',new T.Vector3(1,0,0),0xf85454],
    ['Z',new T.Vector3(0,0,1),0x38ca73],
    ['Y',new T.Vector3(0,1,0),0x5c98ff]
  ]) for(const sign of [-1,1]){
    const direction=vector.clone().multiplyScalar(sign);
    const arrow=new T.ArrowHelper(direction,new T.Vector3(),1,color,.14,.066);
    for(const object of [arrow.line,arrow.cone]){
      object.material.color.setHex(color);
      object.material.depthTest=false;
      object.renderOrder=40;
    }
    root.add(arrow);
    const el=document.createElement('button');
    el.textContent=(sign<0?'−':'+')+letter;
    el.style.color='#'+color.toString(16).padStart(6,'0');
    el.setAttribute('aria-label','Move '+(sign<0?'negative ':'positive ')+letter);
    layer.append(el);
    const handle={el,direction,arrow,letter};handles.push(handle);
    el.onpointerdown=e=>{
      if(e.button!==0)return;
      e.preventDefault();
      beforeMove();
      el.setPointerCapture(e.pointerId);
      drag={handle,id:e.pointerId,x:e.clientX,y:e.clientY,delta:handle.delta.clone()};
    };
    el.onpointermove=e=>{
      if(drag?.handle!==handle||e.pointerId!==drag.id)return;
      const displacement=new T.Vector2(e.clientX-drag.x,e.clientY-drag.y);
      const amount=displacement.dot(drag.delta)/Math.max(.0001,drag.delta.lengthSq());
      drag.x=e.clientX;drag.y=e.clientY;
      onDrag(direction,amount);
    };
    el.onlostpointercapture=()=>{drag=null};
    el.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();beforeMove();
      onDrag(direction,(['ArrowUp','ArrowRight'].includes(e.key)?1:-1)*(e.shiftKey?.05:.25));
    };
  }
  return function refresh(position, visible, width, depth){
    root.visible=grid.visible=visible;layer.hidden=!visible;
    if(!visible)return;
    root.position.copy(position);
    const length=92*(camera.top-camera.bottom)/camera.zoom/canvas.clientHeight;
    grid.position.copy(position);grid.scale.set(width,1,depth);
    camera.updateMatrixWorld();
    const center=screen(position);
    for(const h of handles){
      h.delta=screen(position.clone().add(h.direction)).sub(center);
      const reach=(h.letter==='X'?width/2:h.letter==='Z'?depth/2:0)+length*.45;
      h.arrow.setLength(reach,length*.13,length*.076);
      const tip=center.clone().addScaledVector(h.delta,reach);
      h.el.style.left=tip.x+'px';h.el.style.top=tip.y+'px';
    }
  };
}
