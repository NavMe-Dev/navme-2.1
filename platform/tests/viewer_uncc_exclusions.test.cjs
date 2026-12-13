const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const campus = path.join(__dirname, '../viewer/navme-campus');
const scans = JSON.parse(fs.readFileSync(path.join(campus, 'vr-scan-poses.json'))).scans;
const source = fs.readFileSync(path.join(campus, 'uncc-scan-exclusions.js'), 'utf8');

test('the approved locations and their original numeric route aliases are excluded only at UNCC', () => {
  const window = {WF:{building:{slug:'uncc-main-campus'}}};
  vm.runInNewContext(source, {window});
  const policy = window.UnccScanExclusions;
  assert.equal(scans.filter(scan=>policy.has(scan.matterport_id)).length, 151);
  for (const scan of scans) {
    const blocked = policy.has(scan.matterport_id);
    for (const alias of [scan.id, 's'+scan.id, scan.matterport_id])
      assert.equal(policy.blocksRouteId(alias), blocked);
  }
  assert.equal(policy.blocksRouteId(3166), true);
  window.WF.building.slug = 'gcu';
  assert.equal(policy.blocksRouteId(3166), false);
});

test('removing a disabled scan also removes incident edges in both directions', () => {
  const window = {};
  vm.runInNewContext(source, {window});
  const hidden = scans.find(s=>s.id===3166).matterport_id;
  const graph = {nodes:[{id:'door'}, {id:hidden}, {id:'stairs'}],
    edges:[{u:'door',v:hidden}, {u:hidden,v:'stairs'}, {u:'stairs',v:'door'}]};
  const filtered = window.UnccScanExclusions.filterGraph(graph);
  assert.deepEqual(filtered.nodes, [graph.nodes[0], graph.nodes[2]]);
  assert.deepEqual(filtered.edges, [graph.edges[2]]);
});
