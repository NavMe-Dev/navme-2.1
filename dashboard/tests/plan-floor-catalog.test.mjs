import test from 'node:test';
import assert from 'node:assert/strict';
import {planFloorCatalog} from '../scripts/plan-floor-catalog.mjs';

test('the registered pool sheet belongs to UREC Floor 1 only', () => {
  const scans = {U1:{building:'UREC',name:'Floor 1'},U2:{building:'UREC',name:'Floor 2'}};
  const fits = ['U1','U2'].map(id=>({id,building:'UREC',plan:'U1',registration:'pool-and-stair'}));
  const [pool,other] = planFloorCatalog(scans,fits);
  assert.equal(pool.dir,'./plan-floors/U1/');
  assert.equal(other.model,'./architecture-v2/U2.glb');
});

test('V2 controls floor order and names even when a drawing is missing or mislabeled', () => {
  const floor = (building, name) => ({building, name, title: building});
  const scans = {
    L1: floor('Student-Union', 'First floor'),
    M: floor('Student-Union', 'Mezzanine'),
    L3: floor('Student-Union', 'Third floor'),
    U1: floor('UREC', 'Floor 1'),
    U2: floor('UREC', 'Floor 2'),
    U3: floor('UREC', 'Floor 3'),
    U4: floor('UREC', 'Floor 4'),
    U5: floor('UREC', 'Floor 5'),
    E0: floor('Mebane', 'Lower level'),
    H1: floor('CHHS', 'Floor 1'),
    site: {}
  };
  const result = planFloorCatalog(scans, [
    {id:'U3', building:'UREC', name:'Third floor', plan:'U3'},
    {id:'U2', building:'UREC', name:'First floor', plan:'U1'},
    {id:'U1', building:'UREC', plan:'U1'},
    {id:'E0', building:'Mebane', plan:'E0'}
  ]);
  assert.deepEqual(result.map(f => f.id), ['L1','M','L3','U1','U2','U3','U4','U5','E0']);
  for (const f of result) assert.equal(f.name, scans[f.id].name);
  assert.equal(result[0].dir, './union-first/');
  assert.equal(result[5].dir, './plan-floors/U3/');
  assert.equal(result[8].dir, './plan-floors/E0/');
  for (const id of ['M','L3','U1','U2','U4','U5']) {
    const entry = result.find(f => f.id === id);
    assert.equal(entry.model, './architecture-v2/'+id+'.glb');
    assert.equal(entry.dir, undefined);
  }
});
