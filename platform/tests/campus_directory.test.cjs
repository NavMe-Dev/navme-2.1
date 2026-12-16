const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../../dashboard/public/wayfinding');
const ctx = {window:{}};
for (const file of ['vendor/fuse.min.js','department-categories.js','campus-directory.js'])
  vm.runInNewContext(fs.readFileSync(path.join(root,file),'utf8'),ctx);
const directory = ctx.window.CampusDirectory;
const cafe = {name:'110 Starbucks',display_name:'Starbucks · Room 110',category:'student union',x:1,y:2};
const atm = {name:"ATM's", category:'atm',x:100,y:2};
test('six buildings, with local destinations assigned by building', () => {
  assert.equal(directory.buildings.length,6);
  for (const p of ctx.window.WF_LOCAL_POI_ADDITIONS.pois)
    if (!p.id.startsWith('union-deck')) assert.ok(directory.building(p),p.id);
  assert.equal(directory.building({id:'dept-economics-entry'}),'friday building');
  assert.equal(directory.building({name:'Student Union Second Floor Elevator Lobby'}),'student union');
  assert.equal(directory.building(atm),undefined);
  assert.equal(directory.nearby(cafe,atm),99);
  assert.equal(directory.nearby(cafe,{...atm,x:130}),null);
  assert.equal(directory.nearby(cafe,{...atm,x:null}),null);
  assert.equal(directory.nearby(cafe,{...atm,category:'friday building'}),null);
});
test('ranked search preserves POI identity and scopes before limiting', () => {
  const search = directory.index([...Array.from({length:35},()=>({...cafe})),cafe,atm]);
  for(const query of ['110 Starbucks','Starbucks Room 110','110','starbuks','coffee'])
    assert.equal(search(query,p=>p===cafe)[0],cafe);
  assert.equal(search('ATM',p=>p===cafe).length,0);
  assert.equal(search('atm')[0],atm);
});

test('search uses visitor-friendly labels even when older place data has no display name', () => {
  const bookstore = {name:'Barnes&Noble Charlotte'};
  const search = directory.index([bookstore]);
  assert.equal(directory.placeName(bookstore), 'Barnes & Noble Charlotte');
  assert.equal(search('112 Barnes')[0], bookstore);
  assert.equal(directory.placeName({...bookstore,display_name:'Campus bookstore'}), 'Campus bookstore');
  assert.equal(directory.placeName({name:'Lynch Hall',display_name:'Lynch Hall Residence'}), 'Hostel - Lynch Hall');
});

test('place labels omit room suffixes and preserve numbered room names', () => {
  assert.equal(directory.placeName(cafe), 'Starbucks');
  assert.equal(directory.placeName({name:'142 A Shake Smart'}), 'Shake Smart');
  assert.equal(directory.placeName({name:'12 Studio',display_name:'Studio - Room 12A'}), 'Studio');
  assert.equal(directory.placeName({name:'250 Meeting Room'}), 'Meeting Room 250');
  assert.equal(directory.placeName({name:'240 Social 704'}), 'Social 704');
});

test('map groups preserve every place and split apart as zoom increases', async () => {
  const {groupMapPoints} = await import('../../dashboard/public/wayfinding/navme-campus/marker-groups.js');
  const points = [{x:0,y:0},{x:16,y:16},{x:85,y:0}];
  assert.deepEqual(groupMapPoints(points,39), [points.slice(0,2),[points[2]]]);
  const zoomed = points.map(({x,y})=>({x:x*2,y:y*2}));
  assert.deepEqual(groupMapPoints(zoomed,39), zoomed.map(point=>[point]));
  const dense = Array.from({length:43},(_,i)=>({x:i%8*26,y:Math.floor(i/8)*30}));
  const compact = groupMapPoints(dense,58,5);
  assert.ok(compact.length <= 5);
  assert.equal(new Set(compact.flat()).size, dense.length);
});

test('visitor floors use reviewed places and authored floors instead of scan bands', () => {
  const union = name => ({name,category:'student union',floor:'F4'});
  assert.equal(directory.placeFloor(union('110 Starbucks')), 'Ground floor');
  assert.equal(directory.placeFloor(union('250 Meeting Room')), 'Second floor');
  assert.equal(directory.placeFloor(union('340 A Meeting Room')), 'Third floor');
  assert.equal(directory.placeFloor(union('Student Union First Floor Elevator Lobby')), 'Ground floor');
  assert.equal(directory.placeFloor(union('182 Storage')), '');
  assert.equal(directory.placeFloor({name:'Office',floor:'F6',authoredFloor:'Lower Level'}), 'Lower Level');
  assert.equal(directory.placeFloor({id:'urec-basketball-courts',name:'UREC Basketball Courts',floor:'F2'}), 'Third floor');
  assert.equal(directory.placeFloor({id:'mebane-language-resource-center',name:'Language Resource Center'}), 'Fourth floor');
  assert.equal(directory.locationDetail({id:'dept-economics-entry',name:'Department of Economics'}), 'Building entrance');
  assert.equal(directory.locationDetail({name:'101 CHHS'}), 'Floor unverified');
});
