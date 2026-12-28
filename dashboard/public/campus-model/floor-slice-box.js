import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

// Two triangles per sheet. Grid spacing is in world meters and adapts to zoom.
function makeSheet(color) {
  const material = new T.ShaderMaterial({
    uniforms:{tint:{value:new T.Color(color)}, spacing:{value:1}, emphasis:{value:1}},
    vertexShader:"varying vec2 ground; varying vec2 st; void main(){ vec4 world=modelMatrix*vec4(position,1.); ground=world.xz; st=uv; gl_Position=projectionMatrix*viewMatrix*world; }",
    fragmentShader:`
      varying vec2 ground;
      varying vec2 st;
      uniform vec3 tint;
      uniform float spacing;
      uniform float emphasis;
      void main(){
        vec2 cell=ground/spacing;
        vec2 px=abs(fract(cell-.5)-.5)/max(fwidth(cell),vec2(.0001));
        float grid=1.-smoothstep(.35,1.25,min(px.x,px.y));
        vec2 border=min(st,1.-st)/max(fwidth(st),vec2(.00001));
        float edge=1.-smoothstep(.8,2.,min(border.x,border.y));
        gl_FragColor=vec4(tint,emphasis*(.065+.31*grid+.48*edge));
        #include <colorspace_fragment>
      }`,
    transparent:true,depthWrite:false,depthTest:false,side:T.DoubleSide
  });
  const sheet=new T.Mesh(new T.PlaneGeometry(1,1),material);
  sheet.rotation.x=-Math.PI/2;
  sheet.renderOrder=24;
  return sheet;
}

// Draw in world space, but keep the controls large enough to grab at any zoom.
export function makeSliceBox(scene, camera, controls, canvas, changed) {
  const box = new T.Box3();
  const outline = new T.Box3Helper(box, 0x46d8c2);
  outline.material.depthTest = false;
  outline.renderOrder = 30;
  const ray = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({color:0xffcc5a,depthTest:false}));
  ray.renderOrder = 31;
  const sheets = {min:makeSheet(0x32cbbb),max:makeSheet(0x77aaff)};
  const sheetControl = document.getElementById('sheet');
  sheetControl.addEventListener('change',refresh);
  scene.add(outline, ray, sheets.min, sheets.max);
  const layer = document.getElementById('axes');
  const handles = [];
  let active = false;
  let gesture;
  function screen(point) {
    const p = point.clone().project(camera);
    return new T.Vector2((p.x+1)*canvas.clientWidth/2,(1-p.y)*canvas.clientHeight/2);
  }
  function resize(axis, side, value) {
    const opposite = side === 'min' ? 'max' : 'min';
    const limit = box[opposite][axis];
    box[side][axis] = side === 'min' ? Math.min(value,limit-.05) : Math.max(value,limit+.05);
    changed();
  }
  function shiftHeight(event) {
    if (!active || event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const motion = -Math.sign(event.deltaY) * (event.shiftKey ? .05 : .25);
    const side=sheetControl.value;
    if(side==='both'){
      box.min.y += motion;
      box.max.y += motion;
      changed();
    }else resize('y',side,box[side].y+motion);
  }
  canvas.addEventListener('wheel',shiftHeight,{capture:true,passive:false});
  layer.addEventListener('wheel',shiftHeight,{passive:false});
  for (const axis of ['x','y','z']) for (const side of ['min','max']) {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.axis = axis;
    el.dataset.side = side;
    const label = axis === 'y' ? (side==='min'?'Bottom Y':'Top Y') : axis.toUpperCase()+(side==='min'?' −':' +');
    el.setAttribute('aria-label',label);
    el.title = 'Drag '+label+' or use arrow keys';
    el.innerHTML = '<i aria-hidden="true">&#10140;</i><span></span>';
    el.lastChild.textContent = label;
    layer.append(el);
    const h = {axis,side,el};
    handles.push(h);
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      controls.enabled = false;
      if(axis==='y'){sheetControl.value=side;refresh();}
      gesture = {h,id:e.pointerId,x:e.clientX,y:e.clientY,value:box[side][axis],delta:h.delta.clone()};
    };
    el.onpointermove = e => {
      if (gesture?.h !== h || gesture.id !== e.pointerId) return;
      const move = new T.Vector2(e.clientX-gesture.x,e.clientY-gesture.y);
      resize(axis,side,gesture.value + move.dot(gesture.delta)/Math.max(.0001,gesture.delta.lengthSq()));
    };
    el.onlostpointercapture = () => {gesture=null; controls.enabled=true;};
    el.onkeydown = e => {
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      resize(axis,side,box[side][axis]+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1)*(e.shiftKey?.05:.25));
    };
  }
  function refresh() {
    if (!active || box.isEmpty()) return;
    camera.updateMatrixWorld();
    const center = box.getCenter(new T.Vector3());
    const unit = (camera.top-camera.bottom)/camera.zoom/canvas.clientHeight;
    for(const side of ['min','max']){
      const sheet=sheets[side];
      sheet.position.set(center.x,box[side].y,center.z);
      sheet.scale.set(box.max.x-box.min.x,box.max.z-box.min.z,1);
      sheet.material.uniforms.spacing.value=Math.pow(2,Math.ceil(Math.log2(unit*30)));
      sheet.material.uniforms.emphasis.value=sheetControl.value===side||sheetControl.value==='both'?1:.45;
    }
    const end = center.clone();
    end.y = box.max.y + 38*unit;
    const start = center.clone();
    start.y = box.min.y - 38*unit;
    const attr = ray.geometry.getAttribute('position');
    if (!attr) ray.geometry.setFromPoints([start,end]);
    else {attr.setXYZ(0,...start.toArray());attr.setXYZ(1,...end.toArray());attr.needsUpdate=true;}
    ray.frustumCulled=false;
    for (const h of handles) {
      const face = center.clone();
      face[h.axis] = box[h.side][h.axis];
      const base = screen(face);
      face[h.axis] += 1;
      h.delta = screen(face).sub(base);
      const dir = h.delta.clone().normalize().multiplyScalar(h.side==='min'?-1:1);
      const pos = base.addScaledVector(dir,h.axis==='y'?27:8);
      h.el.style.left = pos.x+'px';
      h.el.style.top = pos.y+'px';
      h.el.firstChild.style.transform = 'rotate('+Math.atan2(dir.y,dir.x)+'rad)';
    }
  }
  function show(value) {
    active = value;
    outline.visible = ray.visible = sheets.min.visible = sheets.max.visible = value;
    layer.hidden = !value;
    refresh();
  }
  show(false);
  return {box,refresh,show};
}
