import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const window = {};
for (const file of ['floor-labels.js', 'campus-directory.js']) {
  const script = await fs.readFile(new URL('../public/wayfinding/' + file, import.meta.url), 'utf8');
  vm.runInNewContext(script, {window});
}
const directory = window.CampusDirectory;

test('map and Directions share numbers even when an endpoint is excluded',()=>{
  const key='student union';
  const point=(id,name,z=1)=>({id,name,category:key,x:1,y:2,z});
  const pois=[
    point('door','Student Union'),point('b','Meeting Room 262'),
    point('a','Meeting Room 25'),point('c','Starbucks',0),
    point('invalid','Missing',NaN),point('urec-gym','UREC Gym')
  ];
  const label=p=>p.name;
  const map=directory.buildingNumbers(pois,key,label);
  const directions=directory.buildingNumbers([...pois].reverse(),key,label,true);
  assert.deepEqual(structuredClone([...map]),[['c',1],['a',2],['b',3]]);
  assert.deepEqual(structuredClone([...directions]).filter(([id])=>id!=='c'),[['a',2],['b',3],['door',4]]);
});

test('Student Union uses American floor numbers without changing route IDs', () => {
  for (const [name, expected] of [
    ['110 Starbucks', 'First floor'], ['Union Theatre', 'First floor'],
    ['269 Meeting Room', 'Second floor'], ['340 B Meeting Room', 'Third floor'],
    ['Student Union Second Floor Elevator Lobby', 'Second floor'],
    ['Information Desk', 'First floor'],
  ]) {
    const poi = Object.freeze({name, category: 'Student Union', authoredFloor: 'Ground Floor', floor: 'F0'});
    assert.equal(directory.placeFloor(poi), expected);
    assert.equal(directory.locationDetail(poi), expected);
  }
});

test('other campus POIs omit floor labels and unverified placeholders', () => {
  for (const poi of [
    {id: 'urec-gym', name: 'UREC Gym'},
    {id: 'dept-counseling-entry', name: 'Department of Counseling'},
    {category: 'CHHS Center', name: '161 CHHS'},
    {category: 'parking', name: 'Union Deck'},
  ]) {
    poi.authoredFloor = 'Second floor';
    assert.equal(directory.placeFloor(poi), '');
    assert.equal(directory.locationDetail(poi), '');
  }
  assert.equal(directory.locationDetail({name: 'UREC Building'}), 'Building overview');
});

test('American display names preserve authored search terms', () => {
  const poi = Object.freeze({name: 'Union Theatre'});
  assert.equal(directory.placeName(poi), 'Union Theater');
  assert.equal(directory.placeName({name: 'Hostel - Lynch Hall'}), 'Lynch Hall');
  assert.equal(directory.americanEnglish('The ground-floor theatre'), 'The first-floor theater');
});
