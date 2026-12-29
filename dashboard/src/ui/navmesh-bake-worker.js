import {editorStops,nearbyScans} from './navmesh-scan-plan.mjs';
import '../../../platform/viewer/wf_navmesh_route.js';
import {bridgeMesh} from './navmesh-local-bridge.mjs';
import {init,importNavMesh,exportNavMesh,getNavMeshPositionsAndIndices,NavMeshQuery} from 'recast-navigation';
import {excludeObstacleTops} from './navmesh-obstacles.mjs';
import {repairDetailHeights} from './navmesh-height-validation.mjs';
import {generateTiledNavMesh} from '@recast-navigation/generators';
let mesh=null,revision=-1,exactBytes=null;
const ready=init();
let queue=Promise.resolve();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

// Sample the final line independently of its vertex count. A long straight
// road can have only two vertices, and a tight bend can have many.
function roadOrientations(query,path){
  const samples=[];
  const reach=10;
  let next=.75;
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],dx=b.x-a.x,dz=b.z-a.z;
    const length=Math.hypot(dx,dz);
    if(length<.01 || Math.abs(a.y-b.y)>.1+.5*length)continue;
    const nx=-dz/length,nz=dx/length;
    if(!samples.length && i===path.length-1 && length<next)next=length/2;
    for(;next<length;next+=1.5){
      const t=next/length;
      const p={x:a.x+t*dx,y:a.y+t*(b.y-a.y),z:a.z+t*dz};
      const ref=query.findClosestPoint(p,{halfExtents:{x:.08,y:.35,z:.08}});
      if(!ref.success || !ref.polyRef || Math.abs(ref.point.y-p.y)>.3)continue;
      const measure=scale=>{
        const hit=query.raycast(ref.polyRef,ref.point,{x:p.x+nx*scale,y:p.y,z:p.z+nz*scale});
        return hit.success && hit.t>=0 && hit.t<=1?hit.t*reach:null;
      };
      samples.push({p,nx,nz,left:measure(reach),right:measure(-reach)});
    }
    next-=length;
  }
  return samples;
}

self.onmessage=({data})=>{queue=queue.catch(()=>{}).then(async()=>{
  function reply(payload,transfers=[]){
    // Display the actual baked walkable surface, including on a failed route.
    if(data.action!=='save' && data.action!=='scan-options' && mesh&&revision===data.revision){
      const [positions,indices]=getNavMeshPositionsAndIndices(mesh,65535);
      const preview={positions:new Float32Array(positions),indices:new Uint32Array(indices)};
      payload.preview=preview;transfers.push(preview.positions.buffer,preview.indices.buffer);
    }
    self.postMessage(payload,transfers);
  }
  try{
    await ready;
    if(data.action==='bridge-local'){
      const result=bridgeMesh(data.baseBytes,data.bridgePatch,data.from,data.to,data.profile);
      mesh?.destroy();mesh=result.mesh;exactBytes=result.bytes;revision=data.revision;
      const bytes=exactBytes.slice();
      reply({id:data.id,bytes},[bytes.buffer]);
      return;
    }
    if(data.baseBytes){
      const next=importNavMesh(data.baseBytes).navMesh;
      mesh?.destroy();mesh=next;revision=data.revision;exactBytes=data.baseBytes;
    }else if(!mesh || revision!==data.revision){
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
      mesh?.destroy();mesh=next;revision=data.revision;exactBytes=null;
    }
    if(data.action==='build'){reply({id:data.id});return;}
    if(data.action==='save'){
      const bytes=exactBytes?.slice()??exportNavMesh(mesh);reply({id:data.id,bytes},[bytes.buffer]);return;
    }
    const disabled=[];
    let query;
    try{
      if(data.action==='bridge' || data.profile!=='step_free')for(let i=0;i<mesh.getMaxTiles();i++){
        const tile=mesh.getTile(i),header=tile.header();
        for(let j=0;j<(header?.offMeshConCount()||0);j++){
          const link=tile.offMeshCons(j);
          if(data.action==='bridge' || (tile.polys(link.poly()).areaAndType()&63)===63 || data.elevatorIds?.includes(link.userId()) || Math.abs(link.pos(1)-link.pos(4))>=2 && Math.hypot(link.pos(0)-link.pos(3),link.pos(2)-link.pos(5))<=1.2){
            const ref=mesh.getPolyRefBase(tile)+link.poly(),flags=tile.polys(link.poly()).flags();
            disabled.push([ref,flags]);mesh.setPolyFlags(ref,0);
          }
        }
      }
      query=new NavMeshQuery(mesh,{maxNodes:16384});
      if(data.action==='scan-options'){
        const {origin,candidates}=data.scanInput;
        reply({id:data.id,choices:nearbyScans(query,origin,candidates,data.scanInput)});return;
      }
      const a=query.findClosestPoint(data.from),b=query.findClosestPoint(data.to);
      if(!a?.point||!b?.point||!a.polyRef||!b.polyRef||distance(a.point,data.from)>1||distance(b.point,data.to)>1)throw Error('Place Start and End on the painted mesh (within 1 m).');
      if(data.action==='bridge'){
        // Check the actual baked strip, never a centered detour through an
        // adjacent corridor or an existing off-mesh link.
        const span=distance(data.from,data.to);
        if(distance(a.point,data.from)>.28 || distance(b.point,data.to)>.28 ||
           distance(a.point,b.point)<span*.65)throw Error('Move both points farther onto the red mesh.');
        for(const [p,q] of [[a,b],[b,a]]){
          const ray=query.raycast(p.polyRef,p.point,q.point);
          const leg=query.computePath(p.point,q.point,{maxPathPolys:256});
          if(!ray.success || ray.t<.999 || !leg.success || !leg.path?.length ||
            distance(leg.path.at(-1),q.point)>.12 ||
            leg.path.slice(1).reduce((d,v,i)=>d+distance(v,leg.path[i]),0)>span*1.25+.25){
            throw Error('The edge is still disconnected. Try a wider bridge or pick farther inside both surfaces.');
          }
        }
        reply({id:data.id});return;
      }
      let result=query.computePath(a.point,b.point,{maxPathPolys:4096});
      // Match wayfinding's elevator fallback for scan previews only. The
      // normal mesh test still checks the stairs-only connection.
      if(data.action==='scan-route' && disabled.length &&
        (!result.success || !result.path?.length || distance(result.path.at(-1),b.point)>.25)){
        for(const [ref,flags] of disabled)mesh.setPolyFlags(ref,flags);
        result=query.computePath(a.point,b.point,{maxPathPolys:4096});
      }
      if(!result.success||!result.path?.length||distance(result.path.at(-1),b.point)>.25)throw Error('No connected route. Paint across the gap, then click Navigate again.');
      const path=globalThis.WFNavmeshRoute.centerPath(query,result.path);
      const measurements=roadOrientations(query,path);
      let metres=0;for(let i=1;i<path.length;i++)metres+=distance(path[i-1],path[i]);
      let scanRoute;
      if(data.action==='scan-route'){
        const plannerUrl=self.location.origin+'/wayfinding/scan-route-planner.js?v=onroute1';
        const liftUrl=self.location.origin+'/lift-route.js?v=doors1';
        await import(/* @vite-ignore */ plannerUrl);
        const {markLiftRides}=await import(/* @vite-ignore */ liftUrl);
        scanRoute=editorStops(query,path,data,globalThis.NavmeScanPlanner,markLiftRides,mesh);
      }
      reply({id:data.id,path,metres,measurements,start:a.point,end:b.point,scanRoute});
    }finally{
      if(query){const filter=query.defaultFilter;query.destroy();filter?.destroy?.();}
      for(const [ref,flags] of disabled)mesh.setPolyFlags(ref,flags);
    }
  }catch(error){reply({id:data.id,error:String(error.message||error),landing:error.landing});}
});};
