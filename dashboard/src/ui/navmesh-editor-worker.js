import {init,exportNavMesh,getNavMeshPositionsAndIndices,NavMeshQuery} from 'recast-navigation';
import {generateTiledNavMesh} from '@recast-navigation/generators';
let mesh=null,revision=-1;
const ready=init();
let queue=Promise.resolve();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
self.onmessage=({data})=>{queue=queue.catch(()=>{}).then(async()=>{
  function reply(payload,transfers=[]){
    // Display the actual baked walkable surface, including on a failed route.
    if(mesh&&revision===data.revision){
      const [positions,indices]=getNavMeshPositionsAndIndices(mesh,65535);
      const preview={positions:new Float32Array(positions),indices:new Uint32Array(indices)};
      payload.preview=preview;transfers.push(preview.positions.buffer,preview.indices.buffer);
    }
    self.postMessage(payload,transfers);
  }
  try{
    await ready;
    if(!mesh || revision!==data.revision){
      const {positions:pos,clearance,climb,links}=data;
      if(!pos?.length)throw Error('The mesh needs a walkable surface.');
      const built=generateTiledNavMesh(pos,Uint32Array.from({length:pos.length/3},(_,i)=>i),{cs:.075,ch:.05,tileSize:128,walkableRadius:0,walkableHeight:Math.max(3,Math.round(clearance/.05)),walkableClimb:Math.max(0,Math.round(climb/.05)),minRegionArea:0,offMeshConnections:links});
      if(!built.success)throw Error(built.error || 'Could not build the edited mesh.');
      const next=built.navMesh;
      try{
        if(!getNavMeshPositionsAndIndices(next)[1].length)throw Error('No walkable surface in result.');
        let count=0;
        for(let i=0;i<next.getMaxTiles();i++)count+=next.getTile(i).header()?.offMeshConCount()||0;
        if(count!==links.length)throw Error('A connection lost its landing. Repair the mesh near the landing.');
      }catch(error){next.destroy();throw error;}
      mesh?.destroy();mesh=next;revision=data.revision;
    }
    if(data.action==='save'){
      const bytes=exportNavMesh(mesh);reply({id:data.id,bytes},[bytes.buffer]);return;
    }
    const disabled=[];
    let query;
    try{
      if(data.profile!=='step_free')for(let i=0;i<mesh.getMaxTiles();i++){
        const tile=mesh.getTile(i),header=tile.header();
        for(let j=0;j<(header?.offMeshConCount()||0);j++){
          const link=tile.offMeshCons(j);
          if(Math.abs(link.pos(1)-link.pos(4))>=2 && Math.hypot(link.pos(0)-link.pos(3),link.pos(2)-link.pos(5))<=1.2){
            const ref=mesh.getPolyRefBase(tile)+link.poly(),flags=tile.polys(link.poly()).flags();
            disabled.push([ref,flags]);mesh.setPolyFlags(ref,0);
          }
        }
      }
      query=new NavMeshQuery(mesh,{maxNodes:16384});
      const a=query.findClosestPoint(data.from),b=query.findClosestPoint(data.to);
      if(!a?.point||!b?.point||!a.polyRef||!b.polyRef||distance(a.point,data.from)>1||distance(b.point,data.to)>1)throw Error('Place Start and End on the painted mesh (within 1 m).');
      const result=query.computePath(a.point,b.point,{maxPathPolys:4096});
      if(!result.success||!result.path?.length||distance(result.path.at(-1),b.point)>.25)throw Error('No connected route. Paint across the gap, then click Navigate again.');
      let metres=0;for(let i=1;i<result.path.length;i++)metres+=distance(result.path[i-1],result.path[i]);
      reply({id:data.id,path:result.path,metres,start:a.point,end:b.point});
    }finally{
      if(query){const filter=query.defaultFilter;query.destroy();filter?.destroy?.();}
      for(const [ref,flags] of disabled)mesh.setPolyFlags(ref,flags);
    }
  }catch(error){reply({id:data.id,error:String(error.message||error)});}
});};
