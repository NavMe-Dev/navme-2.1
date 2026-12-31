// Build-time import only. This command reads the registered university
// drawings and the already exported NavMe wall sections, never remote APIs.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {footprints} from './architectural-interiors.mjs';
const dashboard=fileURLToPath(new URL('../',import.meta.url));
const assets=path.join(dashboard,'public/wayfinding/navme-campus');
const local=process.argv[2]||path.join(dashboard,'campus.local');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const catalog=json(path.join(assets,'floors/catalog.json'));
const sections=json(path.join(assets,'campus-sections.json'));
const drawings=json(path.join(local,'drawings.json'));
const plans=json(path.join(dashboard,'public/campus-model/plan-floors/catalog.json'));
const slabs={};
// Student Union drawing coordinates before registration. Follow the outer
// wall faces and projecting bays, including the narrow lower-level walkway.
const unionEdges={
  LL:[
    [[-19.9,15.1],[-6.3,1.7],[-16.8,-9.1],[-12.6,-13.3],[-17.6,-18.4],[-8.8,-26.5],[-4.7,-22.3],[5,-31],[9.4,-31],[9.4,-34.1],[16.3,-34.1],[16.3,-31],[19.5,-31],[19.5,-34],[20.5,-34],[20.5,-31],[23.6,-31],[23.6,-27.4],[28,-27.4],[28,3.1],[35.5,10.8],[6.8,40.1],[-13.7,19.6],[-12.9,18.9],[-17.3,14.4],[-18.8,16.1]],
    [[-35.5,-.55],[-34.98,-1.1],[-19.32,14.56],[-19.84,15.1]]
  ],
  L1:[[[-55.7,14.7],[-40.7,-.4],[-52.7,-13],[-46.6,-19],[-48.7,-18.8],[-52.5,-22.5],[-52.5,-27.4],[-44.1,-35.8],[-40.3,-31.8],[-42,-29.5],[-39.8,-27.4],[-28.7,-37],[-24.4,-37],[-24.4,-40.2],[-18,-40.2],[-18,-42],[22,-42],[22,-40.2],[29.3,-40.2],[29.3,-37],[33.9,-37],[33.9,-17],[43.4,-7.5],[40.3,-4.4],[44,1],[43,2],[55.7,14.3],[55.7,16.7],[51.4,20.9],[52.1,22.8],[31.4,43.7],[18.4,30.5],[11.4,30.5],[11.4,32.5],[9.2,32.5],[9.2,30.6],[6.5,30.6],[6.5,32.5],[-1.4,32.5],[-1.4,30.6],[-4.1,30.6],[-4.1,32.5],[-6.3,32.5],[-6.3,30.5],[-13.5,30.5],[-26.5,43.7]]],
  L2:[[[-48.6,15.9],[-35.3,2.9],[-37,1.2],[-33.7,-2.1],[-46.5,-16.2],[-44.6,-18.1],[-49.9,-21.8],[-41.6,-30.9],[-38.1,-28.2],[-40.7,-25.4],[-39.8,-23.5],[-27,-36],[-23.2,-36],[-23.2,-40.3],[-15.2,-40.3],[-15.2,-36.2],[20.6,-36.2],[20.6,-40.3],[28.6,-40.3],[28.6,-36],[32.7,-36],[32.7,-16.4],[42.3,-7.2],[39.3,-4.4],[42.6,.2],[41.3,1.6],[53.7,15.6],[48.7,21],[50.4,23],[31,42],[18,29],[11.2,29],[11.2,31],[-5.7,31],[-5.7,29],[-13,29],[-25.9,41.9],[-44.5,23.3],[-43.6,22.4],[-48.6,17.5]]]
};
const target=path.join(assets,'interiors');
fs.mkdirSync(target,{recursive:true});
// The roof trace cuts through the gym. Use the registered U1 and U3 north walls.
const gym=catalog.UREC.rings[0];
const edge=gym.findIndex(([x,z])=>x===-4.91&&z===-22.03);
if(edge<1)throw Error('Check the UREC north wall against the new footprint');
gym.splice(edge,1,[-16.92,-21.73],[-16.92,-30.16],[14.39,-30.76]);

// The uptown drawings have no shared routing coordinates with the main campus.
const uptown=['D0','D1','D4','D7','D10'].map((id,i)=>{
  const {width,depth}=drawings[id];
  const [[l,t,r,b],...outline]=footprints[id];
  const rings=outline.map(points=>Array.from({length:points.length/2},(_,j)=>[
    ((points[2*j]-l)/(r-l)-.5)*width,((points[2*j+1]-t)/(b-t)-.5)*depth]));
  return {id,name:'Level '+id.slice(1),elevation:[-4,0,12,24,36][i],rings};
});
catalog.Dubois={title:'Dubois Center',center:[0,0],rings:uptown.flatMap(f=>f.rings),floors:uptown,viewOnly:true};
for(const [key,building] of Object.entries(catalog)){
  const layers={};
  for(const {id} of building.floors){
    const plan=plans.find(p=>p.id===id);
    const drawing=drawings[building.viewOnly?id:id==='L1'?'S01':plan?.plan];
    const walls=[],detail=[];
    const round=n=>Math.round(n*100)/100;
    if(drawing){
      const [x,y,s,r]=building.viewOnly?[0,0,1,0]:plan.fit||[-2.619,-10.578,.99582,-.000418];
      const point=(u,v)=>[round(x+s*(u*Math.cos(r)-v*Math.sin(r))),round(y+s*(u*Math.sin(r)+v*Math.cos(r)))];
      if(!building.viewOnly){
        // Use the traced plate of this level, including detached wings.
        // Register it with the same transform as the wall linework.
        const [[l,t,right,bottom],...traces]=footprints[id==='L1'?'S01':plan.plan];
        const rings=unionEdges[id]||traces.map(trace=>
          Array.from({length:trace.length/2},(_,i)=>[
            ((trace[2*i]-l)/(right-l)-.5)*drawing.width,
            ((trace[2*i+1]-t)/(bottom-t)-.5)*drawing.depth
          ]));
        slabs[id]=rings.map(ring=>({outline:ring.map(p=>point(...p))}));
        // The upper-level rotunda overlooks the first floor.
        if(id==='L2')slabs[id][0].opening=[...point(2.5,10.6),round(8.4*s)];
        if(id==='U1'){
          const deck=slabs[id][0];
          deck.pool=[[-29.8,-2.4],[4.8,-2.4],[4.8,14.1],[4.3,16.2],
            [2.3,18.2],[.1,18.7],[-22.1,18.7],[-24.7,17.5],[-25.9,15],[-25.9,8.6],[-29.8,8.6]]
            .map(p=>point(...p));
          // Centerlines between the paired 30 cm lane edges in room 112.
          deck.poolLanes=[-.397,1.935,4.268,6.601].map(z=>[point(-27.187,z),point(-8.328,z)]);
        }
      }
      for(const [i,[a,b,c,d]] of drawing.lines.entries()){
        const pen=drawing.pens[i];
        if(![0,255,65280].includes(pen)||Math.hypot(c-a,d-b)<(pen===255?.37:.8))continue;
        (pen===255?walls:detail).push(...point(a,b),...point(c,d));
      }
    }else{
      const {runs}=sections[building.name].find(f=>f.id===id);
      for(let i=0;i<runs.length;i+=4){
        const x=runs[i]-building.center[0],y=building.center[1]-runs[i+1];
        walls.push(round(x),round(y),round(x+runs[i+2]),round(y-runs[i+3]));
      }
    }
    if(!walls.length)throw Error('No local wall layer for '+id);
    layers[id]={source:drawing?'plan':'scan',walls,detail};
    console.log(id,layers[id].source,walls.length/4);
  }
  fs.writeFileSync(path.join(target,key+'.json'),JSON.stringify(layers)+'\n');
}
fs.writeFileSync(path.join(target,'catalog.json'),JSON.stringify(catalog)+'\n');
fs.writeFileSync(path.join(target,'slabs.json'),JSON.stringify(slabs)+'\n');
