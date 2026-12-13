import '../../../platform/viewer/wf_navmesh_route.js';
import {init,exportNavMesh,getNavMeshPositionsAndIndices,NavMeshQuery} from 'recast-navigation';
import {excludeObstacleTops} from './navmesh-obstacles.mjs';
import {repairDetailHeights} from './navmesh-height-validation.mjs';
import {generateTiledNavMesh} from '@recast-navigation/generators';
let mesh=null,revision=-1;
const ready=init();
let queue=Promise.resolve();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
self.onmessage=({data})=>{queue=queue.catch(()=>{}).then(async()=>{
  function reply(payload,transfers=[]){
    // Display the actual baked walkable surface, including on a failed route.
    if(data.action!=='save'&&mesh&&revision===data.revision){
      const [positions,indices]=getNavMeshPositionsAndIndices(mesh,65535);
      const preview={positions:new Float32Array(positions),indices:new Uint32Array(indices)};
      payload.preview=preview;transfers.push(preview.positions.buffer,preview.indices.buffer);
    }
    self.postMessage(payload,transfers);
  }
  try{
    await ready;
    if(!mesh || revision!==data.revision){
      const {clearance,climb,links}=data;
      const pos=data.positions;
      if(!pos?.length)throw Error('The mesh needs a walkable surface.');
      if(data.obstacleFaces)excludeObstacleTops(pos,data.obstacleFaces);
      const indices=Uint32Array.from({length:pos.length/3},(_,i)=>i);
      const config={cs:data.cellSize===.075?.075:.15,ch:.025,tileSize:128,walkableRadius:0,walkableHeight:Math.max(3,Math.round(clearance/.025)),walkableClimb:data.profile==='step_free'?3:Math.max(0,Math.round(climb/.025)),walkableSlopeAngle:data.profile==='step_free'?15:45,minRegionArea:0};
      let built=generateTiledNavMesh(pos,indices,config);
      if(!built.success)throw Error(built.error || 'Could not build the edited mesh.');
      try{repairDetailHeights(built.navMesh,pos);}catch(error){built.navMesh.destroy();throw error;}
      if(links.length){
        // Voxelization raises landings slightly. Snap links to the baked surface,
        // not the raw floor, so the strict step-free climb limit keeps them valid.
        const landingQuery=new NavMeshQuery(built.navMesh);
        let snapped;
        try{
          function snap(point,radius){
            const reach=Math.max(.65,Math.min(1.2,radius||0));
            const candidates=landingQuery.queryPolygons(point,{x:reach,y:.5,z:reach});
            let best=null,bestDistance=Infinity;
            for(const ref of candidates.polyRefs){
              const {success,closestPoint:p}=landingQuery.closestPointOnPoly(ref,point);
              if(!success||Math.abs(p.y-point.y)>.5||Math.hypot(p.x-point.x,p.z-point.z)>reach)continue;
              const d=distance(p,point);
              if(d<bestDistance){best=p;bestDistance=d;}
            }
            return best;
          }
          snapped=[];
          for(const link of links){
            const startPosition=snap(link.startPosition,link.radius),endPosition=snap(link.endPosition,link.radius);
            if(startPosition&&endPosition)snapped.push({...link,startPosition,endPosition});
          }
        }finally{const filter=landingQuery.defaultFilter;landingQuery.destroy();filter?.destroy?.();}
        if(snapped.length){
          const connected=generateTiledNavMesh(pos,indices,{...config,offMeshConnections:snapped});
          if(connected.success){built.navMesh.destroy();built=connected;}
        }
      }
      const next=built.navMesh;
      try{
        repairDetailHeights(next,pos);
        if(!getNavMeshPositionsAndIndices(next)[1].length)throw Error('No walkable surface in result.');
      }catch(error){next.destroy();throw error;}
      mesh?.destroy();mesh=next;revision=data.revision;
    }
    if(data.action==='build'){reply({id:data.id});return;}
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
          if((tile.polys(link.poly()).areaAndType()&63)===63 || data.elevatorIds?.includes(link.userId()) || Math.abs(link.pos(1)-link.pos(4))>=2 && Math.hypot(link.pos(0)-link.pos(3),link.pos(2)-link.pos(5))<=1.2){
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
      const measurements=[];
      const path=globalThis.WFNavmeshRoute.centerPath(query,result.path,measurements);
      let metres=0;for(let i=1;i<path.length;i++)metres+=distance(path[i-1],path[i]);
      reply({id:data.id,path,metres,measurements,start:a.point,end:b.point});
    }finally{
      if(query){const filter=query.defaultFilter;query.destroy();filter?.destroy?.();}
      for(const [ref,flags] of disabled)mesh.setPolyFlags(ref,flags);
    }
  }catch(error){reply({id:data.id,error:String(error.message||error),landing:error.landing});}
});};
