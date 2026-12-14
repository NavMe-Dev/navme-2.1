import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {markLiftRides} from '../public/lift-route.js';

const source=fs.readFileSync(new URL('../public/wayfinding/mp_preview.js',import.meta.url),'utf8');
const published=JSON.parse(fs.readFileSync(new URL('../public/triple/route-scans.json',import.meta.url),'utf8'));
const editor=source.slice(source.indexOf('  async function editPreviewScans('),source.indexOf('  // When route.sweep_ids is empty'))
  .replace(/await import\('\/combined-scanpoints\.js(?:\?[^']*)?'\)/,'combinedModule');

for(const [identity,copy] of Object.entries(published)){
  const parts=JSON.parse(identity.slice('combined-uncc:route-stops:'.length));
  test(`published ${parts[2]} edits preserve all saved stops through post-processing`,async()=>{
    const ground=copy.stops.map(s=>({...s.anchor}));
    const nodes=[{id:'automatic-start',routeIndex:0},{id:'automatic-end',routeIndex:ground.length-1}];
    const route={routing_profile:parts[2],_fromPoi:{id:parts[3]},_toPoi:{id:parts[4]}};
    const context={console,URLSearchParams,navmeTourUrl:'tour',modelId:parts[1],
      savedScanRouteKey:()=> 'navme-route-scans:v2:'+JSON.stringify([...parts,999,'different-geometry']),
      combinedModule:{readCombinedScans:async()=>copy},location:{search:''},tourGroundPath:ground,
      window:{WF:{building:{slug:parts[0]}},WFNav:{routeScanCopies:{}}}};
    const edit=vm.runInNewContext('('+editor+')',context);
    const scans=copy.stops.map(s=>({sid:s.id,position:{x:s.anchor.x,y:s.anchor.z,z:-s.anchor.y}}));
    const excluded=await edit(nodes,scans,route,{});
    assert.equal(excluded.authored,true);
    assert.deepEqual(nodes.map(n=>n.id),copy.stops.map(s=>s.id));
    // Exercise the actual automatic post-processing block: none may alter saved stops.
    const stage=source.slice(source.indexOf('    excludedPreviewScans=Array.from(excluded||[]);'),source.indexOf("    if(route._stepFree || route.routing_profile==='step_free'){",source.indexOf('    excludedPreviewScans=Array.from(excluded||[]);')));
    const unexpected=()=>assert.fail('Automatic planning rewrote saved stops');
    vm.runInNewContext(stage,{excluded,route,navmeTourUrl:'tour',nodes,applyEndpointViews:unexpected,addDistanceStops:unexpected,removeOpeningBacktrack:unexpected,endpointScan:unexpected});
  });
}

test('authored elevator stops remain in order, with adjacent floor changes marked',()=>{
  const nodes=[0.5,0.5,7.2,7.2,12.7,12.7].map((z,i)=>({id:String(i),x:176.5,y:22.9,z}));
  const route={routing_profile:'step_free',steps:[{type:'elevator',point:{x:176.5,z:-22.9}}]};
  markLiftRides(nodes,route,{preserveStops:true});
  assert.deepEqual(nodes.map(n=>n.id),['0','1','2','3','4','5']);
  assert.deepEqual(nodes.filter(n=>n.liftRide).map(n=>n.id),['2','4']);
  const automatic=nodes.map(n=>({...n}));
  markLiftRides(automatic,route);
  assert.ok(automatic.length<nodes.length,'unedited routes retain automatic lift consolidation');
});
