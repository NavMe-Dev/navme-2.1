// The footprint covers model x=-100..540 and y=-340..300, north at the top.
const campusDefault=[[1.0420375797176398,.6447994120018576,-8987567.038852977],[-.6447994120018576,1.0420375797176398,4205659.182716779]];
const loadImage=src=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('Map image unavailable. Close and retry.'));image.src=src;});

export async function openAlignment(saved,save){
  const dialog=document.createElement('dialog');
  dialog.style.cssText='width:min(92vw,680px);max-height:94dvh;overflow:auto;padding:16px;border:0;border-radius:14px';
  dialog.innerHTML='<h3>Align map with mesh</h3><p>Drag the campus footprint over the satellite image. Rotate it to match the building edges.</p><canvas width="900" height="900" style="display:block;width:min(100%,58dvh);height:auto;margin:auto;aspect-ratio:1;touch-action:none;cursor:move"></canvas><small>Imagery © Esri and contributors</small><p><label>Rotation <input type="range" min="-180" max="180" step=".1" value="0"> <output>0°</output></label></p><p role="status">Loading UNCC imagery…</p><button data-save disabled>Save alignment</button> <button data-close>Close</button>';
  document.body.append(dialog);dialog.showModal();
  dialog.onclose=()=>dialog.remove();dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  const canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d'),status=dialog.querySelector('[role=status]'),button=dialog.querySelector('[data-save]');
  try{
    let base=saved;
    if(!base){
      const local=['localhost','127.0.0.1'].includes(location.hostname);
      try{const res=await fetch((local?'http://127.0.0.1:8780':'https://wayfinding.navme.space')+'/api/v1/public/dashboard/buildings/uncc-main-campus/viewer-data');if(res.ok)base=(await res.json()).georef?.model_to_epsg3857_affine;}catch{}
    }
    const [[a,b,tx],[c,d,ty]]=base||campusDefault;
    const cx=220,cy=-20,X=a*cx+b*cy+tx,Y=c*cx+d*cy+ty;
    const half=620, scale=450/half;
    const params=new URLSearchParams({bbox:[X-half,Y-half,X+half,Y+half].join(','),bboxSR:'3857',imageSR:'3857',size:'900,900',format:'jpg',f:'image'});
    const [satellite,mesh]=await Promise.all([loadImage('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?'+params),loadImage('/campus-model/overview/alignment-footprint.png')]);
    if(!dialog.open)return;
    let east=0,north=0,angle=0,drag=null;
    function affine(){
      const co=Math.cos(angle),si=Math.sin(angle),aa=co*a-si*c,bb=co*b-si*d,cc=si*a+co*c,dd=si*b+co*d;
      return [[aa,bb,X+east-aa*cx-bb*cy],[cc,dd,Y+north-cc*cx-dd*cy]];
    }
    function paint(){
      ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(satellite,0,0,900,900);
      const [[aa,bb,xx],[cc,dd,yy]]=affine();
      ctx.setTransform(scale*aa/1.6,-scale*cc/1.6,-scale*bb/1.6,scale*dd/1.6,450+scale*(-100*aa+300*bb+xx-X),450-scale*(-100*cc+300*dd+yy-Y));
      ctx.drawImage(mesh,0,0);
    }
    canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};
    canvas.onpointermove=e=>{if(!drag)return;const box=canvas.getBoundingClientRect();east+=(e.clientX-drag[0])*900/box.width/scale;north-=(e.clientY-drag[1])*900/box.height/scale;drag=[e.clientX,e.clientY];paint();};
    canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
    dialog.querySelector('input').oninput=e=>{angle=Number(e.target.value)*Math.PI/180;dialog.querySelector('output').value=e.target.value+'°';paint();};
    paint();status.textContent='';button.disabled=false;
    button.onclick=async()=>{button.disabled=true;try{await save(affine());status.textContent='Alignment saved. Reopen wayfinding to see it.';}catch(e){status.textContent=e.message;}finally{button.disabled=false;}};
  }catch(error){status.textContent=error.message;}
}
