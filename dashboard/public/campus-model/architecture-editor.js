// Object identities are shared across material batches and floor/stack/site GLBs.
export function filteredIndices(source,parts,removed){
  const indices=new Uint32Array(source.length),ranges=[];
  let count=0;
  for(let j=0;j<parts.length;j+=2){
    const start=parts[j],id=parts[j+1],end=parts[j+2]??source.length;
    if(removed.has(id))continue;
    ranges.push(count,id);
    indices.set(source.subarray(start,end),count);count+=end-start;
  }
  return {indices:indices.subarray(0,count),ranges};
}

// Repack only referenced vertices, retaining all material/texture bindings.
// Source data is read-only, including when a whole object batch disappears.
export function editedGLB(data,removed){
  const view=new DataView(data),len=view.getUint32(12,true),base=len+28;
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,len)));
  const oldViews=doc.bufferViews,oldAccessors=doc.accessors;
  const blocks=[],meshes=[],lookup=new Map();
  doc.bufferViews=[];doc.accessors=[];
  let size=0;
  function push(bytes){
    const offset=size,pad=(4-bytes.byteLength%4)%4;
    blocks.push(bytes,new Uint8Array(pad));size+=bytes.byteLength+pad;
    return doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.byteLength})-1;
  }
  function bytes(id){
    const v=oldViews[id];
    return new Uint8Array(data,base+v.byteOffset,v.byteLength);
  }
  for(const img of doc.images??[])img.bufferView=push(bytes(img.bufferView));
  for(const [index,m] of doc.meshes.entries()){
    const p=m.primitives[0],idx=oldAccessors[p.indices];
    const source=new Uint32Array(data,base+oldViews[idx.bufferView].byteOffset,idx.count);
    const {indices,ranges}=filteredIndices(source,m.extras.parts,removed.get(m.extras.floor)||new Set());
    if(!indices.length)continue;
    const count=oldAccessors[p.attributes.POSITION].count;
    const remap=new Int32Array(count).fill(-1),used=[];
    for(let j=0;j<indices.length;j++){
      const old=indices[j];
      if(remap[old]<0)remap[old]=used.push(old)-1;
      indices[j]=remap[old];
    }
    for(const [name,id] of Object.entries(p.attributes)){
      const a=oldAccessors[id],src=bytes(a.bufferView),stride=src.length/count;
      const buf=new Uint8Array(stride*used.length);
      for(let j=0;j<used.length;j++)buf.set(src.subarray(used[j]*stride,(used[j]+1)*stride),j*stride);
      const next={...a,bufferView:push(buf),count:used.length};
      if(name==='POSITION'){
        next.min=[Infinity,Infinity,Infinity];next.max=[-Infinity,-Infinity,-Infinity];
        const positions=new Float32Array(buf.buffer);
        for(let i=0;i<positions.length;i++){
          next.min[i%3]=Math.min(next.min[i%3],positions[i]);
          next.max[i%3]=Math.max(next.max[i%3],positions[i]);
        }
      }
      p.attributes[name]=doc.accessors.push(next)-1;
    }
    p.indices=doc.accessors.push({...idx,bufferView:push(indices),count:indices.length})-1;
    m.extras.parts=ranges;
    lookup.set(index,meshes.push(m)-1);
  }
  if(!meshes.length)throw Error('The model is empty. Undo an edit before downloading.');
  for(const node of doc.nodes)if(node.mesh!==undefined){
    if(lookup.has(node.mesh))node.mesh=lookup.get(node.mesh);
    else delete node.mesh;
  }
  doc.meshes=meshes;doc.buffers[0].byteLength=size;
  const json=new TextEncoder().encode(JSON.stringify(doc)),padded=(json.length+3)&~3;
  const head=new Uint8Array(padded+28).fill(32),h=new DataView(head.buffer);
  head.set(json,20);
  [0x46546c67,2,head.length+size,padded,0x4e4f534a].forEach((n,i)=>h.setUint32(4*i,n,true));
  h.setUint32(20+padded,size,true);h.setUint32(24+padded,0x004e4942,true);
  return new Blob([head,...blocks],{type:'model/gltf-binary'});
}

export function createEditor(T,canvas,camera,model,invalidate){
  const $=id=>document.getElementById(id);
  const erase=$('erase'),undo=$('undo'),hint=$('editHint');
  const key='navme.architecture.objects.1';
  let history=[],enabled=false,down,hover,queued=false,pointer;
  try{history=JSON.parse(localStorage.getItem(key)||'[]');}catch{}
  const deleted=new Map(),ray=new T.Raycaster(),meshes=[],overlay=[];
  const highlight=new T.MeshBasicMaterial({color:0xff5a39,side:T.DoubleSide,transparent:true,opacity:.66,
    depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  const message=()=>enabled?'Click an object to erase · Drag to rotate · Esc to exit':'';
  const updateHint=text=>{hint.textContent=text;hint.hidden=!text;};
  const floorSet=()=>new Set(meshes.map(m=>m.userData.edit.floor));
  function update(){
    clear();
    deleted.clear();
    for(const [floor,id] of history){
      if(!deleted.has(floor))deleted.set(floor,new Set());
      deleted.get(floor).add(id);
    }
    for(const m of meshes){
      const e=m.userData.edit;
      const {indices,ranges}=filteredIndices(e.source,e.parts,deleted.get(e.floor)||new Set());
      m.geometry.index.array.set(indices);
      m.geometry.index.needsUpdate=true;
      m.geometry.setDrawRange(0,indices.length);
      e.ranges=ranges;
      m.visible=!!indices.length;
    }
    const floors=floorSet();
    undo.disabled=!history.some(([f])=>floors.has(f));
    updateHint(message());
    invalidate();
  }
  function save(){
    update();
    try{localStorage.setItem(key,JSON.stringify(history));}
    catch{updateHint('Edits are temporary. Download the GLB to keep them.');}
  }
  function clear(){
    hover=null;
    for(const m of overlay){m.removeFromParent();m.geometry.dispose();}
    overlay.length=0;
    invalidate();
  }
  function toggle(){
    enabled=!enabled;erase.setAttribute('aria-pressed',String(enabled));
    canvas.style.cursor=enabled?'crosshair':'';
    $('labels').hidden=enabled;
    clear();updateHint(message());
  }
  erase.onclick=toggle;
  undo.onclick=()=>{
    const floors=floorSet();
    const index=history.findLastIndex(([f])=>floors.has(f));
    if(index<0)return;
    history.splice(index,1);save();
  };
  window.addEventListener('keydown',e=>{
    if($('info').open||e.target.matches('input,textarea,select'))return;
    if(e.key==='Escape'&&enabled)toggle();
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey&&!undo.disabled){
      e.preventDefault();undo.click();
    }
  });
  function pick(x,y){
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(x-r.left)/r.width*2-1,y:1-(y-r.top)/r.height*2},camera);
    const hit=ray.intersectObjects(meshes,false)[0];
    if(!hit)return;
    const {floor,ranges}=hit.object.userData.edit;
    let j=0;
    while(j+2<ranges.length&&ranges[j+2]<=hit.faceIndex*3)j+=2;
    const id=ranges[j+1];
    // Protect the main floor slab from clicks between objects.
    if(hit.object.name==='Paving'||(hit.object.name==='Solid'&&hit.object.worldToLocal(hit.point.clone()).y<-.001))return;
    return [floor,id];
  }
  function preview(){
    queued=false;
    if(!enabled||down||!pointer)return;
    const target=pick(...pointer);
    if(hover&&target&&target[0]===hover[0]&&target[1]===hover[1])return;
    clear();
    if(!target)return;
    hover=target;
    for(const m of meshes){
      const {floor,ranges}=m.userData.edit;
      if(floor!==target[0])continue;
      const coords=[],pos=m.geometry.attributes.position.array,indices=m.geometry.index.array;
      for(let j=0;j<ranges.length;j+=2)if(ranges[j+1]===target[1]){
        const end=ranges[j+2]??m.geometry.drawRange.count;
        for(let k=ranges[j];k<end;k++){
          const p=3*indices[k];coords.push(pos[p],pos[p+1],pos[p+2]);
        }
      }
      if(!coords.length)continue;
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(coords,3));
      const mark=new T.Mesh(g,highlight);
      mark.renderOrder=100;m.add(mark);overlay.push(mark);
    }
    invalidate();
  }
  canvas.addEventListener('pointerdown',e=>{
    if(!enabled)return;
    if(!e.isPrimary||e.button!==0){down=null;return;}
    down=[e.clientX,e.clientY];clear();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!enabled)return;
    if(down&&Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)down=null;
    if(e.buttons||e.pointerType==='touch')return;
    pointer=[e.clientX,e.clientY];
    if(!queued){queued=true;requestAnimationFrame(preview);}
  });
  canvas.addEventListener('pointerup',e=>{
    const start=down;down=null;
    if(!enabled||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
    const target=pick(e.clientX,e.clientY);
    if(target){history.push(target);save();}
  });
  canvas.addEventListener('pointercancel',()=>{down=null;clear();});
  canvas.addEventListener('pointerleave',()=>{pointer=null;if(hover)clear();});
  return {
    reset(){
      clear();meshes.length=0;down=null;pointer=null;
      if(enabled)toggle();
    },
    bind(){
      model.traverse(m=>{if(m.userData.edit)meshes.push(m);});
      update();
    },
    async download(event,getData,name){
      if(undo.disabled)return;
      event.preventDefault();
      try{
        const blob=editedGLB(await getData(),deleted);
        const link=document.createElement('a');
        link.href=URL.createObjectURL(blob);link.download=name+'-edited.glb';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      }catch(err){updateHint(err.message);}
    }
  };
}

