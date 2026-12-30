/* Pure navmesh routing, shared by the public viewer and the admin route tester.
 *
 * The route is produced ONLY by Recast on the building's navmesh — findClosestPoint +
 * computePath between two POI xyz positions. There is no sweep graph, no door/corridor
 * logic and no stair graph anywhere in this file: the navmesh is a single 3D surface in
 * which stairs are walkable slopes, so floor changes fall out of the geometry itself.
 *
 * Guidance is derived from the finished polyline and never feeds back into it — turns and
 * floor/stair labels are read off the points after the fact, so adding or changing guidance
 * cannot alter the route that Recast produced.
 *
 * Coordinates are Matterport SDK space (Y-up: y is elevation), matching both the navmesh
 * and the x/y/z returned by the navme-pois endpoint, so no transform is applied.
 */
(function (global) {
  "use strict";
  // Keep the surveyed crossings on the Atkins sidewalk.
  function atkinsSidewalk(query,path){
  const gates=[{x:343.694,y:13.94,z:230.983},{x:309.610,y:12.765,z:231.000}];
  const crossings=[];
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i];
    if(a.x===b.x)continue;
    for(const gate of gates){
      const t=(gate.x-a.x)/(b.x-a.x);
      if(t<=0 || t>1)continue;
      if(Math.abs(a.z+(b.z-a.z)*t-gate.z)>8 || Math.abs(a.y+(b.y-a.y)*t-gate.y)>2)continue;
      crossings.push({i,t,gate});
    }
  }
  if(crossings.length!==2 || crossings[0].gate===crossings[1].gate)return path;
  crossings.sort((a,b)=>a.i-b.i || a.t-b.t);
  const [first,last]=crossings;
  const points=[path[first.i-1]];
  for(const {gate} of crossings){
    const snap=query.findClosestPoint(gate,{halfExtents:{x:.5,y:2,z:.5}});
    if(!snap.success || !snap.polyRef || Math.hypot(snap.point.x-gate.x,snap.point.z-gate.z)>.5)return path;
    points.push(snap.point);
  }
  points.push(path[last.i]);
  const replacement=[];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    const leg=query.computePath(a,b,{maxPathPolys:4096});
    const vertices=leg.path;
    const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
    if(!leg.success || !vertices?.length || distance(vertices.at(-1),b)>.2)return path;
    let travelled=0;
    for(let j=1;j<vertices.length;j++)travelled+=distance(vertices[j-1],vertices[j]);
    if(travelled>distance(a,b)*1.12+1)return path;
    if(i===2 && vertices.some(p=>Math.abs(p.z-231)>2))return path;
    replacement.push(...(i===1?vertices:vertices.slice(1)));
  }
  return [...path.slice(0,first.i-1),...replacement,...path.slice(last.i+1)];
}
  function centerPath(query, path, measurements, standard=false) {
    if(standard)path=atkinsSidewalk(query,path);
    if (path.length < 2 || typeof query.raycast !== 'function') return path;
    const distance=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);
    const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
    const grade=(a,b)=>Math.abs(a.y-b.y)<=.10+.16*distance(a,b);
    const refs=new WeakMap();
    function locate(p) {
      if(!refs.has(p)){
        const n=query.findClosestPoint(p,{halfExtents:{x:.12,y:.45,z:.12}});
        refs.set(p,n.success && n.polyRef && distance(n.point,p)<.025 && Math.abs(n.point.y-p.y)<.4?n:null);
      }
      return refs.get(p);
    }
    // Detour rays test XZ only. Also verify the connected surface at the
    // destination, since a gallery can overlap another floor in plan view.
    function visible(a,b) {
      if(!a || !b)return false;
      if(a.polyRef===b.polyRef)return true;
      const hit=query.raycast(a.polyRef,a.point,b.point);
      if(!hit.success || hit.t<.99999)return false;
      if(Math.abs(a.point.y-b.point.y)<.12)return true;
      const move=query.moveAlongSurface(a.polyRef,a.point,b.point);
      if(!move.success || distance(move.resultPosition,b.point)>.025)return false;
      const ref=move.visited.at(-1);
      if(ref===b.polyRef)return true;
      const h=ref && query.getPolyHeight(ref,b.point);
      return h?.success && Math.abs(h.height-b.point.y)<.1;
    }
    function clear(a,b) {
      const start=locate(a),end=locate(b);
      return (grade(a,b) || (distance(a,b)<1.5 && Math.abs(a.y-b.y)<.1+.5*distance(a,b))) &&
        visible(start,end) && visible(end,start);
    }
    const result=[path[0]];
    // Separate stairs, vertical links and other steep transitions before
    // resampling. The two landings of every such link stay fixed.
    for(let first=0;first<path.length-1;){
      let last=first;
      while(last+1<path.length && grade(path[last],path[last+1]) && distance(path[last],path[last+1])>.01)last++;
      if(last===first){result.push(path[++first]);continue;}
      centerRun(first,last);
      first=last;
    }
    return result;

    function centerRun(first,last) {
      // A funnel can return only two points for a whole road. Measure along
      // its length, retaining the original vertices as a connected fallback.
      const samples=[{p:path[first],s:0,vertex:true}];
      let total=0;
      for(let i=first;i<last;i++){
        const a=path[i],b=path[i+1],span=distance(a,b),count=Math.ceil(span/.7);
        for(let j=1;j<=count;j++){
          const p=j===count?b:mix(a,b,j/count);
          // Long outdoor sections can stay level for many meters before
          // climbing. Follow the connected surface under each sample so a
          // linear elevation guess cannot pick an overlapping walkway.
          if(j<count && query.moveAlongSurface && query.getPolyHeight){
            const prev=locate(samples.at(-1).p);
            const move=prev && query.moveAlongSurface(prev.polyRef,prev.point,p);
            if(move?.success && distance(move.resultPosition,p)<.025){
              const ref=move.visited.at(-1)||prev.polyRef;
              const h=query.getPolyHeight(ref,move.resultPosition);
              if(h.success && Math.abs(h.height-prev.point.y)<.5){
                p.y=h.height;
                refs.set(p,{point:p,polyRef:ref});
              }
            }
          }
          samples.push({p,s:total+span*j/count,vertex:j===count});
        }
        total+=span;
      }
      const end=samples.length-1;
      if(end<2){result.push(path[last]);return;}
      const reach=10;
      for(let i=1;i<end;i++){
        const sample=samples[i],{p}=sample,base=locate(p);
        if(!base)continue;
        const a=samples[i-1].p,b=samples[i+1].p;
        const ux=(p.x-a.x)/distance(a,p)+(b.x-p.x)/distance(p,b);
        const uz=(p.z-a.z)/distance(a,p)+(b.z-p.z)/distance(p,b);
        const norm=Math.hypot(ux,uz);
        if(norm<.2)continue;
        const nx=-uz/norm,nz=ux/norm;
        const probe=d=>{
          const hit=query.raycast(base.polyRef,base.point,{x:p.x+d*nx,y:p.y,z:p.z+d*nz});
          return hit.success && hit.t>=0?Math.min(1,hit.t)*reach:NaN;
        };
        const left=probe(reach),right=probe(-reach);
        if(left+right>.12)sample.section={p,nx,nz,left,right};
      }
      // Estimate the width on both approaches to an opening. Cap only the
      // open side so the route continues parallel to the uninterrupted wall.
      let targets=samples.map(({p,s,section},i)=>{
        if(!section)return p;
        const widths=[];
        for(const dir of [-1,1]){
          for(let j=i+dir;j>0 && j<end && Math.abs(samples[j].s-s)<=5;j+=dir){
            const cross=samples[j].section;
            if(cross && cross.left<reach && cross.right<reach)widths.push(cross.left+cross.right);
          }
        }
        widths.sort((a,b)=>a-b);
        const {nx,nz,left,right}=section;
        const width=left+right;
        const typical=widths[Math.floor(widths.length*.3)]??width;
        const half=width>typical*1.32 || Math.max(left,right)>=reach ? Math.min(typical/2,reach/2) : width/2;
        if(width>typical*1.32 || Math.max(left,right)>=reach)samples[i].opening=true;
        if(half>4.5 || Math.min(left,right)>=half)return p;
        // Taper the approach to fixed doors and landings. Limit lateral
        // travel in plazas with no reliable pair of opposing boundaries.
        const shift=Math.sign(left-right)*Math.min(half-Math.min(left,right),s*.75,(total-s)*.75,3.5);
        return {x:p.x+nx*shift,y:p.y,z:p.z+nz*shift};
      });
      // Bridge side rooms between parallel sections. The original shortest
      // path may already be drifting toward a doorway before the next turn.
      for(let i=1;i<end;i++){
        if(!samples[i].opening)continue;
        const a=i-1;
        while(i<end && samples[i].opening)i++;
        const b=i,span=samples[b].s-samples[a].s;
        const u=samples[a].section,v=samples[b].section;
        if(!u || !v || span>10 || u.nx*v.nx+u.nz*v.nz<.93)continue;
        for(let j=a+1;j<b;j++)targets[j]=mix(targets[a],targets[b],(samples[j].s-samples[a].s)/span);
      }
      // Relax neighboring offsets together, rounding the inside apex while
      // leaving the endpoints untouched. Validate after the final pass.
      const measured=targets;
      for(let pass=0;pass<8;pass++){
        targets=targets.map((p,i)=>{
          if(!i || i===end)return p;
          const a=samples[i-1],b=samples[i+1];
          const t=(samples[i].s-a.s)/(b.s-a.s);
          const smoothed=mix(p,mix(targets[i-1],targets[i+1],t),.5);
          // Keep a turn's center of curvature clear of the inside wall.
          const {section}=samples[i];
          const corner=section && Math.min(section.left,section.right)<.25 && !samples[i].opening;
          return mix(smoothed,measured[i],corner ? .18 : .035);
        });
      }
      // Try the whole offset first. Where a column or tight doorway blocks
      // it, reduce the two adjoining offsets locally, never skip the bend.
      const scales=[1,.55,.25,0];
      const levels=samples.map((sample,i)=>!i || i===end?3:0);
      const points=samples.map(({p})=>p);
      function position(i){
        const p=samples[i].p;
        while(levels[i]<3){
          const target=mix(p,targets[i],scales[levels[i]]);
          const n=locate(target);
          // A funnel edge may fall a few centimeters outside a tile seam.
          // Test from the interior as well. Missing intermediate references
          // can use interpolation between two connected measured sections.
          const base=locate(p);
          if(n && distance(p,target)>.02 && grade(p,n.point) &&
             (visible(base,n) || visible(n,base) || (!base && !samples[i].vertex))){
            refs.set(n.point,n);
            return n.point;
          }
          levels[i]++;
        }
        return p;
      }
      for(let i=1;i<end;i++)points[i]=position(i);
      for(let i=1;i<=end;i++){
        if((levels[i-1]===3 && levels[i]===3) || clear(points[i-1],points[i]))continue;
        const k=levels[i-1]<levels[i]?i-1:i;
        levels[k]++;
        points[k]=position(k);
        i=Math.max(0,k-1);
      }
      // Remove redundant samples only where the chord fits the measured
      // centerline to 5 cm and Detour confirms visibility both ways.
      for(let start=0;start<points.length-1;){
        let stop=Math.min(start+16,points.length-1);
        for(;stop>start+1;stop--){
          const a=points[start],b=points[stop],span=distance(a,b);
          if(span<.05)continue;
          let ok=true;
          for(let j=start+1;j<stop;j++){
            const p=points[j];
            const t=((p.x-a.x)*(b.x-a.x)+(p.z-a.z)*(b.z-a.z))/(span*span);
            const expected=mix(a,b,t);
            if(t<0 || t>1 || distance(p,expected)>.05 || Math.abs(p.y-expected.y)>.09){ok=false;break;}
          }
          if(ok && clear(a,b))break;
        }
        const i=stop,m=samples[i].section;
        if(measurements && m){
          const shift=(m.left-m.right)/2;
          if(distance(points[i],{x:m.p.x+m.nx*shift,z:m.p.z+m.nz*shift})<.12)measurements.push(m);
        }
        result.push(points[i]);
        start=stop;
      }
    }
  }

  // A single rounded corner spans several short chords. Use one instruction
  // and one camera target at the middle of its cumulative heading change.
  function routeTurns(path,from=0,to=path.length-1){
    const turns=new Map();
    const heading=(p,q)=>Math.atan2(q.x-p.x,p.z-q.z);
    let group=[],angle=0,span=0;
    function finish(){
      let sum=0;
      for(const entry of group){
        sum+=entry.delta;
        if(Math.abs(sum)>=Math.abs(angle)/2){
          turns.set(entry.i,angle);
          break;
        }
      }
      group=[];angle=0;span=0;
    }
    // Ignore small lateral corrections for spoken guidance only. Keep each
    // retained index in the original route so scan targets stay aligned.
    const indices=[from];
    for(let start=from;start<to;){
      let end=start+1;
      for(let j=start+2;j<=Math.min(start+16,to);j++){
        const a=path[start],b=path[j],dx=b.x-a.x,dz=b.z-a.z;
        const span=Math.hypot(dx,dz);
        if(span<.01)break;
        let ok=true;
        for(let k=start+1;k<j;k++){
          const x=path[k].x-a.x,z=path[k].z-a.z;
          const along=(dx*x+dz*z)/span;
          if(along<0 || along>span || Math.abs(dx*z-dz*x)>.36*span){ok=false;break;}
        }
        if(!ok)break;
        end=j;
      }
      indices.push(end);
      start=end;
    }
    for(let k=1;k<indices.length-1;k++){
      const i=indices[k],a=path[indices[k-1]],b=path[i],c=path[indices[k+1]];
      const diff=heading(b,c)-heading(a,b);
      const delta=Math.atan2(Math.sin(diff),Math.cos(diff))*180/Math.PI;
      span+=Math.hypot(a.x-b.x,a.z-b.z);
      if(delta*angle<=0 || span>2.6 || Math.abs(angle+delta)>175)finish();
      if(Math.abs(delta)<1)continue;
      if(!group.length)span=0;
      group.push({i,delta});
      angle+=delta;
    }
    finish();
    return turns;
  }

  function createRouter() {

  function t(key) { return (global.WFi18n && global.WFi18n.t) ? global.WFi18n.t(key) : key; }

  var RT = null;        // the bundled recast runtime (window.NavMeshRT)
  var navMesh = null;   // imported mesh for the current building
  var craverSeam=false; var navKey = "";      // which building/url the loaded mesh belongs to
  var initPromise = null;
  var queryFilter = null;
  var navQuery = null;
  var elevatorFlags = new Map(), standardRoute=false;

  function rt() {
    if (!RT) RT = global.NavMeshRT;
    if (!RT) throw new Error("recast-navigation bundle not loaded (vendor/recast-navigation.js)");
    return RT;
  }

  /** Load + import the navmesh for a building. Cached per url. */
  async function load(url, key) {
    if (navMesh && navKey === (key || url)) return navMesh;
    if (!initPromise) initPromise = rt().init();
    await initPromise;
    var res = await fetch(url, {cache: "no-store"});
    if (!res.ok) throw new Error("navmesh download failed (" + res.status + ")");
    var bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }
    if (!bytes.byteLength) throw new Error("navmesh file is empty");
    // Queries retain the mesh's native pointers; release their pool before the mesh.
    if (navQuery) {
      try { navQuery.destroy(); } catch (_) { /* Cleanup must not block replacement. */ }
      navQuery = null;
    }
    if (navMesh) { try { navMesh.destroy(); } catch (e) { /* already gone */ } }
    navMesh = null;
    var out = rt().importNavMesh(bytes);
    if (!out || !out.navMesh) throw new Error("could not import navmesh");
    navMesh = out.navMesh;
    elevatorFlags.clear();
    craverSeam=['4534be72-893d-4bfc-8150-4ee42454074c','806d8722-e07f-41c9-9511-54237ca5d07c'].some(revision=>String(url).includes(revision)); navKey = key || url;
    return navMesh;
  }

  function isLoaded() { return !!navMesh; }

  function getQuery() {
    if (navQuery) return navQuery;
    var q = new (rt().NavMeshQuery)(navMesh, { maxNodes: 16384, defaultQueryFilter: queryFilter || undefined });
    // Query.destroy() frees its search pool, but not its separate default filter.
    // Keep one model-independent filter for this runtime instead of leaking one per route.
    if (!queryFilter) queryFilter = q.defaultFilter;
    // Reuse the query too: its WebIDL wrapper is not reclaimed by destroy().
    navQuery = q;
    return q;
  }

  function dist3(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }

  // A pin and a separate look target define the public-facing side. Leave
  // space for a doorway and its surroundings, only on a short walkable line.
  function approach(pin,destination=false) {
    const wall=destination && pin.frontage;
    if(wall){
      const range=Math.min(6,wall.depth);
      // The perpendicular may land inside an obstacle. Search toward the
      // photographer's side of the wall, with the same reachability checks.
      const x=wall.x+range*wall.nx,z=wall.z+range*wall.nz;
      for(const fraction of [0,.5,1]){
        const dx=x+(wall.cameraX-x)*fraction-pin.x,dz=z+(wall.cameraZ-z)*fraction-pin.z;
        const step=Math.min(1,3.8/Math.hypot(dx,dz));
        const front=walkableApproach(pin,dx*step,dz*step);
        if(front!==pin)return front;
      }
    }
    const target=pin.expected;
    if(!target || ![target.x,target.y,target.z].every(Number.isFinite) ||
       Math.abs(target.y-pin.y)>.8)return pin;
    const dx=pin.x-target.x,dz=pin.z-target.z,d=Math.hypot(dx,dz);
    if(d<.5 || d>=3.6)return pin;
    const step=Math.min(1.5,3.6-d);
    return walkableApproach(pin,dx*step/d,dz*step/d);
  }
  function walkableApproach(pin,dx,dz){
    const step=Math.hypot(dx,dz);
    if(!Number.isFinite(step) || step<.1)return pin;
    const point={x:pin.x+dx,y:pin.y,z:pin.z+dz};
    const link=meshRoute(pin,point,{shape:false});
    if(!link.ok || link.partial || link.length_m>step+.2)return pin;
    const start=link.path[0],end=link.path.at(-1);
    if(Math.hypot(start.x-pin.x,start.z-pin.z)>.25 ||
       Math.hypot(end.x-point.x,end.z-point.z)>.25 ||
       link.path.some(p=>Math.abs(p.y-start.y)>.35))return pin;
    return end;
  }
  function route(from,to,options={}){
    if(from.expected || to.expected || to.frontage){
      const a=approach(from),b=approach(to,true);
      if((a!==from || b!==to) && dist3(a,b)>.5){
        const result=routeBetween(a,b,options);
        if(result.ok && !result.partial)return result;
      }
    }
    return routeBetween(from,to,options);
  }
  function routeBetween(from,to,options={}){
    const preferred=preferredRoute(from,to,options);
    if(!standardRoute || (preferred.ok && !preferred.partial))return preferred;
    // "Stairs allowed" prefers the walking path, but can also use an authored
    // elevator when the edited mesh no longer has a connected stair path.
    // Never return a partial route or invent a connection across missing mesh.
    const links=getElevatorLinks();
    if(!links.length)return preferred;
    setElevatorsEnabled(true);
    try{
      const accessible=preferredRoute(from,to,options);
      return accessible.ok && !accessible.partial
        ? {...accessible,elevatorFallback:true} : preferred;
    }finally{
      setElevatorsEnabled(false);
    }
  }
  function preferredRoute(from,to,options={}){
      let direct=meshRoute(from,to,options);
      if (!direct.ok || direct.partial) {
        const opposite=meshRoute(to,from,{...options,shape:false});
        if(opposite.ok && !opposite.partial){
          const anchors=opposite.path.slice().reverse(), path=[];
          let valid=true;
          for(let i=1;i<anchors.length;i++){
            const leg=meshRoute(anchors[i-1],anchors[i],{...options,shape:false});
            if(!leg.ok || leg.partial || dist3(leg.path[0],anchors[i-1])>.5 || dist3(leg.path.at(-1),anchors[i])>.5){valid=false;break;}
            path.push(...(i===1?leg.path:leg.path.slice(1)));
          }
          if(valid && path.length>1){
            const recovered=options.shape===false?path:centerPath(getQuery(),path,undefined,standardRoute);
            const metres=recovered.slice(1).reduce((sum,p,i)=>sum+dist3(recovered[i],p),0);
            direct={ok:true,path:recovered,length_m:Math.round(metres*10)/10,partial:false,
              start_gap_m:dist3(path[0],from),end_gap_m:dist3(path.at(-1),to)};
          }
        }
      }
      if(!craverSeam || (direct.ok && !direct.partial))return direct;
      const craver=p=>(Math.hypot(p.x-216.7325,p.y-7.9932,p.z-238.6475)<.25 ||
        Math.hypot(p.x-198.1785,p.y-5.6276,p.z-242.5607)<.25);
      if(craver(from)===craver(to))return direct;
      let a={x:229.6685,y:3.005,z:59.6108},b={x:229.5234,y:2.9813,z:59.3213};
      if(craver(to))[a,b]=[b,a];
      const first=meshRoute(from,a,options);
      if(!first.ok || first.partial || first.end_gap_m>.1)return direct;
      const last=meshRoute(b,to,options);
      if(!last.ok || last.partial || last.start_gap_m>.1)return direct;
      const path=first.path.concat(last.path);
      const seam=dist3(first.path.at(-1),last.path[0]);
      if(seam>.4)return direct;
      return {ok:true,path,length_m:Math.round((first.length_m+last.length_m+seam)*10)/10,
        partial:false,start_gap_m:first.start_gap_m,end_gap_m:last.end_gap_m};
    }
    function meshRoute(from,to,options={}) {
    if (!navMesh) return { ok: false, error: "No navmesh loaded" };
    var q;
    // 16384 nodes: the default 2048 is too small for large outdoor navmeshes
    // where A* floods thousands of ground-floor polygons before finding stairs.
    try { q = getQuery(); }
    catch (e) { return { ok: false, error: "NavMeshQuery failed: " + e.message }; }

    var a = q.findClosestPoint({ x: from.x, y: from.y, z: from.z });
    var b = q.findClosestPoint({ x: to.x, y: to.y, z: to.z });
    if (!a?.success || !a.polyRef) return { ok: false, error: "Start is not on the navmesh" };
    if (!b?.success || !b.polyRef) return { ok: false, error: "Destination is not on the navmesh" };

    var res;
    try { res = q.computePath(a.point, b.point, { maxPathPolys: 4096 }); }
    catch (e) { return { ok: false, error: "computePath: " + e.message }; }

    // A* can exhaust its node pool in only one direction on a large campus.
    // Retry that direction with more search capacity; do not reverse a path
    // blindly, since off-mesh links can intentionally be one-way.
    const initialPath = res?.path || (Array.isArray(res) ? res : []);
    if (!initialPath.length || dist3(initialPath[initialPath.length - 1], b.point) > .5) {
      let expanded;
      try {
        // Keep the pool within Detour's supported node count. 65536 can
        // invalidate the query and stall retries on the large campus mesh.
        expanded = new (rt().NavMeshQuery)(navMesh, { maxNodes: 32768, defaultQueryFilter: queryFilter });
        const retry = expanded.computePath(a.point, b.point, { maxPathPolys: 16384 });
        const retryPath = retry?.path || [];
        if (retryPath.length && (!initialPath.length || dist3(retryPath[retryPath.length - 1], b.point) < dist3(initialPath[initialPath.length - 1], b.point))) res = retry;
      } catch (error) {
        console.warn('[NavMe route] Expanded search failed', error.message);
      } finally { expanded?.destroy(); }
    }

    var pts = (res && res.path) ? res.path : (Array.isArray(res) ? res : []);
    if (!pts.length) return { ok: false, error: "No path between those points" };

    var path = pts.map(function (p) { return { x: p.x, y: p.y, z: p.z }; });
    if(options.shape!==false)path=centerPath(q,path,undefined,standardRoute);else if(standardRoute)path=atkinsSidewalk(q,path);
    var length = 0;
    for (var i = 1; i < path.length; i++) length += dist3(path[i], path[i - 1]);

    // How far the mesh-snapped ends sit from the requested POIs. Reported, never corrected —
    // nudging the endpoints would mean the drawn route is no longer the mesh's own path.
    var startGap = dist3(path[0], from);
    var endGap = dist3(path[path.length - 1], to);

    return { ok: true, path: path, length_m: Math.round(length * 10) / 10,
             start_gap_m: Math.round(startGap * 10) / 10,
             end_gap_m: Math.round(endGap * 10) / 10,
             partial: startGap > 2 || endGap > 2 };
  }

  // ---------------------------------------------------------------- guidance

  /** Compass-style bearing in the horizontal plane (x east, z depth). */
  function bearing(a, b) {
    return Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
  }

  function turnWord(deg) {
    var a = Math.abs(deg);
    if (a < 10) return null;                      // not a real turn, just drift
    if (a < 40) return deg > 0 ? t("viewer.dirBearRight") : t("viewer.dirBearLeft");
    if (a < 110) return deg > 0 ? t("viewer.dirTurnRight") : t("viewer.dirTurnLeft");
    return deg > 0 ? t("viewer.dirSharpRight") : t("viewer.dirSharpLeft");
  }

  /** Floor whose elevation is closest to y. floors: [{id,label,elevation}] */
  function floorAt(y, floors) {
    if (!floors || !floors.length) return null;
    var best = null, bestD = Infinity;
    for (var i = 0; i < floors.length; i++) {
      var e = floors[i].elevation;
      if (e == null) continue;
      var d = Math.abs(y - e);
      if (d < bestD) { bestD = d; best = floors[i]; }
    }
    return best;
  }

  /**
   * Whether floor elevations are far enough apart to name a floor from a height.
   * Some buildings come through with overlapping or out-of-order elevations (GCU has
   * F2 at 3.43 and F3 at 3.04). Naming floors from those values produces confident
   * nonsense, so when they overlap we say "a level" instead of inventing a number.
   */
  function elevationsUsable(floors) {
    var es = (floors || []).map(function (f) { return f.elevation; })
                           .filter(function (e) { return e != null; })
                           .sort(function (a, b) { return a - b; });
    if (es.length < 2) return false;
    for (var i = 1; i < es.length; i++) if (es[i] - es[i - 1] < 1.5) return false;
    return true;
  }

  /**
   * Derive level bands from the actual spread of POI heights.
   *
   * Both nominal floor sources for this building are unreliable — config.json has
   * overlapping elevations (F2 3.43 / F3 3.04) and every Supabase POI is tagged F1
   * regardless of where it really is. Clustering the heights we can observe gives a
   * self-consistent set of levels, numbered bottom-up, which is honest about what is
   * actually known. Purely cosmetic: this labels guidance and never touches the route.
   *
   * ys: array of POI y values. n: expected level count (from the floor list).
   */
  function deriveLevels(ys, n) {
    var v = (ys || []).filter(function (y) { return y != null && isFinite(y); })
                      .slice().sort(function (a, b) { return a - b; });
    if (v.length < 2) return null;
    n = Math.max(1, Math.min(n || 0, v.length));
    // Split at the largest gaps — floors are separated by empty vertical space.
    var gaps = [];
    for (var i = 1; i < v.length; i++) gaps.push({ at: i, size: v[i] - v[i - 1] });
    gaps.sort(function (a, b) { return b.size - a.size; });
    var cuts = gaps.slice(0, Math.max(0, n - 1))
                   .filter(function (g) { return g.size > 1.2; })
                   .map(function (g) { return g.at; })
                   .sort(function (a, b) { return a - b; });
    if (!cuts.length) return null;
    var bands = [], from = 0;
    cuts.concat([v.length]).forEach(function (c) {
      var part = v.slice(from, c);
      if (part.length) bands.push({ lo: part[0], hi: part[part.length - 1],
                                    mid: (part[0] + part[part.length - 1]) / 2 });
      from = c;
    });
    bands.forEach(function (b, i) { b.label = "Level " + (i + 1); });
    return bands;
  }

  function levelAt(y, bands) {
    if (!bands || !bands.length) return null;
    var best = null, bestD = Infinity;
    for (var i = 0; i < bands.length; i++) {
      var d = (y >= bands[i].lo && y <= bands[i].hi) ? 0
            : Math.min(Math.abs(y - bands[i].lo), Math.abs(y - bands[i].hi));
      if (d < bestD) { bestD = d; best = bands[i]; }
    }
    return best;
  }

  function floorName(y, floors, usable) {
    if (!usable) return null;
    var f = floorAt(y, floors);
    return f ? (f.label || f.id) : null;
  }

  /**
   * Turn-by-turn steps read off a finished route. Pure post-processing over the
   * polyline — it only reads `path`, so guidance can never alter the geometry Recast
   * produced.
   *
   * Every segment is classified by its own pitch (angle above horizontal) and by the
   * heading change at each vertex:
   *   pitch >= ELEVATOR_MIN_DEG (default 75, i.e. the 80-100 deg vertical case) -> elevator
   *   pitch in [STAIR_MIN_DEG, ELEVATOR_MIN_DEG)  (default 35-75)               -> stairs
   *   otherwise                                                                  -> flat walking
   *   heading change >= MIN_TURN_DEG (default 20) at a vertex                    -> a turn
   * Consecutive segments of the same kind are merged, so one staircase is one step
   * rather than one instruction per tread.
   */
  function guidance(path, opts) {
    opts = opts || {};
    var current = global.WF || {};
    var inFeet = ((current.building && current.building.slug) || (current.cfg && current.cfg.slug)) === "uncc-main-campus";
    function walkText(metres) { return "Walk ahead " + Math.round(inFeet ? metres / 0.3048 : metres) + (inFeet ? " ft" : " m"); }
    var floors = opts.floors || [];
    var MIN_TURN_DEG = opts.minTurnDeg != null ? opts.minTurnDeg : 20;
    var STAIR_MIN_DEG = opts.stairMinDeg != null ? opts.stairMinDeg : 35;
    var ELEVATOR_MIN_DEG = opts.elevatorMinDeg != null ? opts.elevatorMinDeg : 75;
    if (!path || path.length < 2) return [];

    var usable = elevationsUsable(floors);
    var bands = (!usable && opts.levelYs) ? deriveLevels(opts.levelYs, (floors || []).length) : null;
    function nameAt(y) {
      if (bands) { var bd = levelAt(y, bands); return bd ? bd.label : null; }
      return floorName(y, floors, usable);
    }

    // --- classify every segment by its pitch, then merge equal neighbours -----
    var segs = [];
    for (var i = 0; i < path.length - 1; i++) {
      var p0 = path[i], p1 = path[i + 1];
      var dy = p1.y - p0.y;
      var run = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      var pitch = Math.atan2(Math.abs(dy), run) * 180 / Math.PI;   // 0 = flat, 90 = vertical
      var confirmedElevator = (opts.elevatorLinks || []).some(function (link) {
        return (dist3(p0, link.from) < 0.6 && dist3(p1, link.to) < 0.6)
          || (dist3(p0, link.to) < 0.6 && dist3(p1, link.from) < 0.6);
      });
      var kind = confirmedElevator || (!opts.explicitElevatorsOnly && pitch >= ELEVATOR_MIN_DEG) ? "elevator"
               : pitch >= STAIR_MIN_DEG   ? "stairs"
               : "flat";
      var last = segs[segs.length - 1];
      if (last && last.kind === kind && (kind === "flat" || (last.rise > 0) === (dy > 0))) {
        last.to = i + 1; last.rise += dy; last.run += run; last.pitch = Math.max(last.pitch, pitch);
      } else {
        segs.push({ kind: kind, from: i, to: i + 1, rise: dy, run: run, pitch: pitch });
      }
    }

    var steps = [];
    var startName = nameAt(path[0].y) || opts.startFloor;
    steps.push({ type: "start", i: 0, point: path[0], dist_m: 0,
                 floor: startName || null,
                 arrow: "\u25CF", dir: "start", rotate: 0,
                 text: "Start" });

    /** Arrow for a step: direction comes from the measured angle, not the wording. */
    function turnArrow(d) {
      var m = instructionAngle(d), right = d > 0;
      if (m < MIN_TURN_DEG) return { arrow: "\u2191", dir: "straight", rotate: 0 };          // up
      if (m < 50)  return { arrow: right ? "\u2197" : "\u2196", dir: right ? "slight-right" : "slight-left", rotate: Math.round(d) };
      if (m < 110) return { arrow: right ? "\u2192" : "\u2190", dir: right ? "right" : "left", rotate: Math.round(d) };
      if (m < 150) return { arrow: right ? "\u2198" : "\u2199", dir: right ? "sharp-right" : "sharp-left", rotate: Math.round(d) };
      return { arrow: "\u21B6", dir: "u-turn", rotate: Math.round(d) };
    }
    function turnWordFor(d) {
      var m = instructionAngle(d);
      if (Math.abs(d) < MIN_TURN_DEG) return null;
      if (m < 50) return d > 0 ? t("viewer.dirBearRight") : t("viewer.dirBearLeft");
      if (m < 110) return d > 0 ? t("viewer.dirTurnRight") : t("viewer.dirTurnLeft");
      return d > 0 ? t("viewer.dirSharpRight") : t("viewer.dirSharpLeft");
    }
    // Bias instruction classification, not route geometry or camera rotation.
    // Ignore numerical drift so a straight corridor remains straight.
    function instructionAngle(d) {
      return Math.abs(d)<.1 ? 0 : Math.min(180,Math.abs(d)+20);
    }

    for (var s2 = 0; s2 < segs.length; s2++) {
      var seg = segs[s2];
      var up = seg.rise > 0;
      var toName = nameAt(path[seg.to].y);

      if (seg.kind === "elevator") {
        steps.push({ type: "elevator", i: seg.from, point: path[seg.from],
          rise_m: Math.round(seg.rise * 10) / 10, pitch_deg: Math.round(seg.pitch),
          floor: toName || null, dist_m: 0,
          arrow: up ? "\u21C8" : "\u21CA", dir: up ? "elevator-up" : "elevator-down", rotate: 0,
          text: "Take the elevator " + (up ? "up" : "down") });
        continue;
      }
      if (seg.kind === "stairs") {
        steps.push({ type: up ? "stairs_up" : "stairs_down", i: seg.from, point: path[seg.from],
          rise_m: Math.round(seg.rise * 10) / 10, pitch_deg: Math.round(seg.pitch),
          floor: toName || null, dist_m: Math.round(seg.run),
          arrow: up ? "\u2B06" : "\u2B07", dir: up ? "stairs-up" : "stairs-down", rotate: 0,
          text: "Take the stairs " + (up ? "up" : "down") });
        continue;
      }

      const turns=routeTurns(path,seg.from,seg.to);
      var acc = 0;
      for (var k = seg.from; k < seg.to; k++) {
        acc += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
        var d = turns.get(k + 1) || 0;
        var w = turnWordFor(d);
        if (!w) continue;
        if (acc >= 1) {
          steps.push({ type: "walk", i: k, point: path[k + 1], dist_m: Math.round(acc),
                       arrow: "\u2191", dir: "straight", rotate: 0,
                       text: walkText(acc) });
        }
        var ar = turnArrow(d);
        steps.push({ type: "turn", i: k + 1, point: path[k + 1], turn_deg: Math.round(d),
                     arrow: ar.arrow, dir: ar.dir, rotate: ar.rotate, text: w });
        acc = 0;
      }
      if (acc >= 1) {
        steps.push({ type: "walk", i: seg.to, point: path[seg.to], dist_m: Math.round(acc),
                     arrow: "\u2191", dir: "straight", rotate: 0,
                     text: walkText(acc) });
      }
    }

    // Attach the nearest Matterport sweep to every step, so the UI can show the real
    // captured view at that spot (Showcase opens at this sweep id).
    // opts.sweeps: [{id,x,y,z}] in MODEL space; step points are SDK space, and
    // model = (x, -z, y) for this building.
    if (opts.sweeps && opts.sweeps.length) {
      for (var si = 0; si < steps.length; si++) {
        var sp = steps[si].point; if (!sp) continue;
        var mx = sp.x, my = -sp.z, mz = sp.y;
        var best = null, bd = Infinity;
        for (var w2 = 0; w2 < opts.sweeps.length; w2++) {
          var sw = opts.sweeps[w2];
          var d2 = (sw.x - mx) * (sw.x - mx) + (sw.y - my) * (sw.y - my) + (sw.z - mz) * (sw.z - mz);
          if (d2 < bd) { bd = d2; best = sw; }
        }
        if (best) { steps[si].sweep = best.id; steps[si].sweep_dist_m = Math.round(Math.sqrt(bd) * 10) / 10; }
      }
    }

    var endName = nameAt(path[path.length - 1].y) || opts.endFloor;
    steps.push({ type: "arrive", i: path.length - 1, point: path[path.length - 1], dist_m: 0,
                 floor: endName || null,
                 arrow: "\u25C9", dir: "arrive", rotate: 0,
                 text: "Arrive" });
    return steps;
  }

  /** Floors the route passes through, in order of first appearance. */
  function floorsUsed(path, floors) {
    var seen = [], out = [];
    for (var i = 0; i < path.length; i++) {
      var f = floorAt(path[i].y, floors);
      if (f && seen.indexOf(f.id) === -1) { seen.push(f.id); out.push(f); }
    }
    return out;
  }

  /**
   * Extract every walkable navigation polygon from the loaded navmesh as a list of
   * { ring:[{x,y,z}], avgY } objects in Matterport SDK Y-up space (y = elevation).
   * Returns null when no navmesh is loaded. Used by the "Show Navmesh" debug overlay.
   */
  function getNavMeshPolygons() {
    if (!navMesh) return null;
    var result = [];
    var maxTiles = navMesh.getMaxTiles();
    for (var g = 0; g < maxTiles; g++) {
      var tile = navMesh.getTile(g);
      var header = tile.header();
      if (!header) continue;
      var polyCount = header.polyCount();
      for (var c = 0; c < polyCount; c++) {
        var poly = tile.polys(c);
        if (poly.getType() === 1) continue; // skip off-mesh connections
        var vertCount = poly.vertCount();
        var ring = [], sumY = 0;
        for (var k = 0; k < vertCount; k++) {
          var u = poly.verts(k) * 3;
          var vx = tile.verts(u), vy = tile.verts(u + 1), vz = tile.verts(u + 2);
          ring.push({ x: vx, y: vy, z: vz });
          sumY += vy;
        }
        if (ring.length >= 3) result.push({ ring: ring, avgY: sumY / vertCount });
      }
    }
    return result;
  }

  /** Debug: expose snap points and poly refs for diagnosis. */
  function routeDebug(from, to) {
    if (!navMesh) return { error: "No navmesh loaded" };
    var q = getQuery();
    var fpResult = null;
    try {
      var a = q.findClosestPoint({ x: from.x, y: from.y, z: from.z });
      var b = q.findClosestPoint({ x: to.x, y: to.y, z: to.z });
      var aSnap = a && a.point ? {x:+a.point.x.toFixed(3),y:+a.point.y.toFixed(3),z:+a.point.z.toFixed(3)} : null;
      var bSnap = b && b.point ? {x:+b.point.x.toFixed(3),y:+b.point.y.toFixed(3),z:+b.point.z.toFixed(3)} : null;
      // Low-level findPath with poly refs directly
      if (a && b && a.polyRef && b.polyRef) {
        try {
          fpResult = q.findPath(a.polyRef, b.polyRef, a.point, b.point);
        } catch(e) { fpResult = {error: e.message}; }
      }

      // Also try computePath with raised maxPathPolys
      var res = (a && b && a.point && b.point)
        ? q.computePath(a.point, b.point, {maxPathPolys: 1024}) : null;
      var pts = res && res.path ? res.path : [];
      var ys = pts.map(function(p){return p.y;});
      return {
        fromSnap: aSnap, toSnap: bSnap,
        fromPolyRef: a ? a.polyRef : null,
        toPolyRef: b ? b.polyRef : null,
        findPath_success: fpResult ? fpResult.success : null,
        findPath_polys: fpResult && fpResult.polys ? fpResult.polys.size : null,
        findPath_lastPoly_isEnd: fpResult && fpResult.polys && b
          ? (fpResult.polys.get(fpResult.polys.size-1) === b.polyRef) : null,
        computePath_success: res ? res.success : null,
        pathPts: pts.length,
        pathMinY: ys.length ? +Math.min.apply(null,ys).toFixed(3) : null,
        pathMaxY: ys.length ? +Math.max.apply(null,ys).toFixed(3) : null,
      };
    } finally {
      try { if (fpResult && fpResult.polys) fpResult.polys.destroy(); } catch (_) { /* Best effort. */ }
    }
  }

  // The campus owner confirmed the near-vertical off-mesh links as elevators.
  // Keep horizontal gap bridges separate; they are not elevator connections.
  function getElevatorLinks() {
    var links = [];
    if (!navMesh) return links;
    for (var i = 0; i < navMesh.getMaxTiles(); i++) {
      var tile = navMesh.getTile(i), header = tile.header();
      if (!header) continue;
      for (var j = 0; j < header.polyCount(); j++) {
        var poly = tile.polys(j);
        if (poly.getType() !== 1 || poly.vertCount() !== 2) continue;
        var points = [0, 1].map(function (k) {
          var v = poly.verts(k) * 3;
          return { x: tile.verts(v), y: tile.verts(v + 1), z: tile.verts(v + 2) };
        });
        var a = points[0], b = points[1];
        if ((poly.areaAndType() & 63) === 63 || (Math.abs(a.y - b.y) >= 2 && Math.hypot(a.x - b.x, a.z - b.z) <= 1.2))
          links.push({ from: a, to: b, ref: navMesh.getPolyRefBase(tile) + j, flags: poly.flags() });
      }
    }
    return links;
  }

  function setElevatorsEnabled(enabled) { standardRoute=!enabled;
    var links = getElevatorLinks();
    links.forEach(function (link) {
      if (!elevatorFlags.has(link.ref)) elevatorFlags.set(link.ref, link.flags);
      // Zero traversal flags excludes this connection from Recast's filter.
      navMesh.setPolyFlags(link.ref, enabled ? elevatorFlags.get(link.ref) : 0);
    });
    return links.length;
  }

  return {
    dispose: function () {
      if(navQuery){navQuery.destroy();navQuery=null;}
      if(navMesh){navMesh.destroy();navMesh=null;}
      if(queryFilter?.destroy){queryFilter.destroy();queryFilter=null;}
    },
    setElevatorsEnabled: setElevatorsEnabled,
    getElevatorLinks: getElevatorLinks,
    canWalkDirect: (a,b)=>!!navMesh && global.NavmeScanPlanner.clearSegment(getQuery(),a,b,navMesh),
    load: load, isLoaded: isLoaded, route: route, routeDebug: routeDebug,
    deriveLevels: deriveLevels, guidance: guidance, floorsUsed: floorsUsed,
    floorAt: floorAt, getNavMeshPolygons: getNavMeshPolygons
  };
  }
  global.WFNavmeshRoute = createRouter();
  global.WFNavmeshRoute.createRouter = createRouter;
  global.WFNavmeshRoute.centerPath = centerPath;
  global.WFNavmeshRoute.routeTurns = routeTurns;
})(typeof window==='undefined'?globalThis:window);
