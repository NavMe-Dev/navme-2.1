import * as T from '../wayfinding/navme-campus/vendor/three.module.min.js';

// Small, deterministic, repeating finishes for the estimated geometry only.
// Each texture is generated once per floor, independent of zoom and display size.
function surface(width,height){
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  let seed=359;
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  function texture(){
    const map=new T.CanvasTexture(canvas);
    map.wrapS=map.wrapT=T.RepeatWrapping;map.colorSpace=T.SRGBColorSpace;
    return map;
  }
  return {ctx,random,texture};
}

function floorPattern(id,finish){
  const union=id.startsWith('L'),wood=id==='U3',carpet=id.startsWith('E');
  const size=512,meters=union?4.8:wood?3.6:3;
  const {ctx,random,texture}=surface(size,size);
  ctx.fillStyle=finish.floor;ctx.fillRect(0,0,size,size);
  const rows=wood?24:union?8:6,cols=wood?2:rows;
  const w=size/cols,h=size/rows;
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const x=i*w,y=j*h;
    ctx.fillStyle=random()>.5?'#ffffff':'#201b19';
    ctx.globalAlpha=random()*(wood?.16:.065);
    ctx.fillRect(x,y,w,h);
    ctx.globalAlpha=1;
    ctx.strokeStyle=carpet?'#211d1a16':union?'#c5c6c45c':'#291e1438';
    ctx.lineWidth=union?1.15:.8;
    ctx.strokeRect(x+(wood?j%2*w/2:0),y,w,h);
    if(union&&i%2===1&&j%2===1){
      ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
      ctx.fillStyle='#e2d9c2';ctx.fillRect(-6,-6,12,12);ctx.restore();
    }
  }
  // Fine grain remains visible at room scale. Mipmaps filter it at building scale.
  for(let i=0;i<14000;i++){
    const x=random()*size,y=random()*size;
    ctx.fillStyle=random()>.5?'#ffffff20':'#211b1930';
    if(wood)ctx.fillRect(x,y,random()*36,.6);
    else if(carpet)ctx.fillRect(x,y,.85,2.5);
    else ctx.fillRect(x,y,random()*1.9,random()*1.9);
  }
  if(union){
    for(let i=0;i<80;i++){
      let x=random()*size,y=random()*size;
      ctx.beginPath();ctx.moveTo(x,y);
      for(let j=0;j<9;j++){
        x+=random()*6-1;y+=random()*6-4;ctx.lineTo(x,y);
      }
      ctx.strokeStyle='#e2e4ec22';ctx.lineWidth=.7;ctx.stroke();
    }
  }
  return {map:texture(),meters};
}

export function floorFinish(id,finish,extent,shading){
  const {map,meters}=floorPattern(id,finish);
  map.repeat.set(extent[0]/meters,extent[1]/meters);
  map.anisotropy=shading.anisotropy;
  const top=new T.MeshBasicMaterial({map,aoMap:shading,transparent:true,opacity:.99,depthWrite:false});
  if(finish.lobby){
    // Use the unscaled slab UV for the transition and the repeated UV for
    // the material grain. This keeps both finishes aligned during orbit.
    const lobby=floorPattern('U1',{floor:finish.lobby.color});
    lobby.map.anisotropy=map.anisotropy;
    top.addEventListener('dispose',()=>lobby.map.dispose());
    top.onBeforeCompile=shader=>{
      shader.uniforms.lobbyMap={value:lobby.map};
      shader.uniforms.lobbyStart={value:finish.lobby.boundary};
      shader.fragmentShader='uniform sampler2D lobbyMap; uniform float lobbyStart;\n'+
        shader.fragmentShader.replace('#include <map_fragment>',`
          vec4 court=texture2D(map,vMapUv);
          vec4 tile=texture2D(lobbyMap,vMapUv*${meters/lobby.meters});
          diffuseColor*=mix(court,tile,step(lobbyStart,vAoMapUv.x));
        `);
    };
  }
  const sides=new T.MeshBasicMaterial({color:new T.Color(finish.floor).multiplyScalar(.48)});
  return [top,sides];
}

export function wallFinish(id,finish){
  const union=id.startsWith('L');
  const {ctx,random,texture}=surface(512,256);
  const rail=union?138:156;
  ctx.fillStyle=finish.upper;ctx.fillRect(0,0,512,rail);
  ctx.fillStyle=finish.lower;ctx.fillRect(0,rail,512,256-rail);
  if(union){
    for(let i=0;i<1300;i++){
      const x=random()*512,y=random()*rail;
      ctx.fillStyle=random()>.5?'#70452126':'#ffecc72e';
      ctx.fillRect(x,y,random()*1.4,Math.min(rail-y,random()*74));
    }
    for(let x=0;x<512;x+=128){
      ctx.fillStyle='#8e693e';ctx.fillRect(x,0,1.5,rail);
      ctx.fillStyle='#f2d6a7';ctx.fillRect(x+1.5,0,1,rail);
    }
    ctx.fillStyle='#9babbe52';
    for(let x=0;x<512;x+=64)ctx.fillRect(x,rail,1,256-rail);
    for(let y=rail;y<256;y+=39)ctx.fillRect(0,y,512,1);
  }
  ctx.fillStyle=union?'#ecd0a1':'#ffffff55';ctx.fillRect(0,rail-6,512,5);
  ctx.fillStyle='#281f1c80';ctx.fillRect(0,rail-1,512,2);
  ctx.fillStyle='#16171b99';ctx.fillRect(0,244,512,12);
  // Reserve the top strip for the light cut face of each partition.
  ctx.fillStyle=union?'#efd4a8':'#e5dfd6';ctx.fillRect(0,0,512,6);
  const material=new T.MeshBasicMaterial({map:texture(),vertexColors:true});
  // Scale each box face by its true length to maintain a constant panel
  // width across different runs, without splitting the instanced batch.
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
      #include <uv_vertex>
      float faceMeters=length(abs(normal.z)>.5?instanceMatrix[0].xyz:instanceMatrix[2].xyz);
      vMapUv.x*=faceMeters/3.6;
      vMapUv.y=abs(normal.y)>.5?.99:mix(.005,.969,uv.y);
    `);
  };
  return material;
}
