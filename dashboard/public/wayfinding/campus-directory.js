// Published categories identify buildings. Locally curated POIs also include amenities and outdoor stops.
window.CampusDirectory = (() => {
  const buildings = [
    ['student union','Student Union',/^student union$/i],
    ['university recreation center','UREC',/^urec building$/i],
    ['chhs center','CHHS Center',/^101 chhs$/i],
    ['mebane building','Mebane Hall',/^mebane\s+building$/i],
    ['woodward building','Woodward Hall',/^woodward building$/i],
    ['friday building','Friday Building',/^friday building$/i],
    ['lynch hall','Lynch Hall',/^(?:hostel - )?lynch hall(?: residence)?$/i],
    ['atkins library','J. Murrey Atkins Library',/\batkins library$/i],
  ];
  const landmarks = [
    ['Lynch Hall', /^(?:hostel - )?lynch hall(?: residence)?$/i, 'building2'],
    ['J. Murrey Atkins Library', /\batkins library$/i, 'book-open'],
  ];
  const normalize = text => String(text || '').normalize('NFKD').toLowerCase()
    .replace(/\p{M}|['’]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  function building(p) {
    const name = String(p.base_name || p.name || '').trim();
    const landmark = buildings.slice(-2).find(([, , pattern]) => pattern.test(name));
    if (landmark) return landmark[0];
    if (p.id === 'dept-economics-entry') return 'friday building';
    if (p.id === 'dept-biological-sciences-entry') return 'woodward building';
    if (/^(dept-|mebane-)/.test(p.id)) return 'mebane building';
    if (/^urec-/.test(p.id)) return 'university recreation center';
    if (/^student-union-/.test(p.id) || /^Student Union .*Elevator Lobby/i.test(p.base_name || p.name)) return 'student union';
    const category = normalize(p.category);
    return buildings.find(([key])=>key === category)?.[0];
  }
  // Assign IDs before filtering by search, floor or the opposite route endpoint.
  function buildingNumbers(pois,key,placeLabel,includeEntrance=false) {
    const entry=buildings.find(([k])=>k===key);
    const places=[],entrances=[];
    for(const p of pois){
      if(building(p)!==key || p._remote || ![p.x,p.y,p.z].every(Number.isFinite))continue;
      const label=placeLabel(p).trim();
      const entrance=entry?.[2].test((p.base_name || p.name || "").trim()) || entry?.[2].test(label) ||
        label.toLowerCase()===entry?.[1].toLowerCase();
      (entrance ? entrances : places).push(p);
    }
    const sort=(a,b)=>Math.round(a.z)-Math.round(b.z) ||
      placeLabel(a).localeCompare(placeLabel(b),'en',{numeric:true}) || String(a.id).localeCompare(String(b.id));
    const ordered=places.sort(sort);
    if(includeEntrance)ordered.push(...entrances.sort(sort));
    return new Map(ordered.map((p,i)=>[p.id,i+1]));
  }
  function nearby(anchor,p) {
    if (!anchor || building(p) || ![anchor.x,anchor.y,p.x,p.y].every(Number.isFinite)) return null;
    // mp_app converts SDK positions to horizontal model metres in x/y.
    const metres = Math.hypot(anchor.x-p.x,anchor.y-p.y);
    return metres <= 120 ? Math.round(metres) : null;
  }
  const types = [
    [/^(student union|urec building|friday building|woodward building|mebane\s+building)$/i,'Building','apartment','building2'],
    [/starbucks|shake smart|wendy|norm's|social 704|empanadas|dining|market/i,'Food & drink','restaurant','utensils'],
    [/meeting room/i,'Meeting rooms','groups','users'],
    [/elevator|lift|stairs|walkway|crossing/i,'Access','elevator','move-vertical'],
    [/electrical|storage|janitor/i,'Maintenance','construction','map-pin'],
    [/barnes|niner tech/i,'Shopping','storefront','store'],
    [/library/i,'Library','local_library','book-open'],
    [/plaza|entrance/i,'Outdoor places','park','map-pin'],
    [/residence|lynch hall/i,'Housing','apartment','building2'],
    [/atm/i,'ATM','payments','map-pin'],
    [/parking|union deck/i,'Parking','local_parking','map-pin'],
    [/department|education|advising|language resource/i,'Academics','school','building2'],
    [/urec |theat(?:er|re)|gaming/i,'Recreation','sports_basketball','map-pin'],
  ];
  function kind(p) {
    return types.find(([pattern])=>pattern.test(p.base_name || p.name))?.slice(1) || ['Campus services','place','map-pin'];
  }
  function fullPlaceName(p) {
    if (landmarks[0][1].test(p.base_name || p.name)) return landmarks[0][0];
    if (p.display_name?.trim()) return p.display_name.trim();
    const name = String(p.name || '').trim().replace(/\s+/g, ' ');
    const building = buildings.find(([, , pattern])=>pattern.test(name));
    const title = building?.[0] === 'university recreation center' ? 'University Recreation Center' : building?.[1];
    if (title) return title;
    if (/^atm'?s$/i.test(name)) return 'ATM';
    if (/^(?:112\s+)?Barnes\s*&\s*Noble Charlotte$/i.test(name)) return 'Barnes & Noble Charlotte · Room 112';
    const room = /^(\d+[A-Z]?)(?:\s+([A-Z]))?\s+(.+)$/i.exec(name);
    if (!room) return name;
    const [,number,suffix='',rawTitle] = room;
    const roomNumber = number + suffix;
    const roomTitle = rawTitle.replace(/Barnes\s*&\s*Noble/i,'Barnes & Noble');
    if (/^(meeting room|storage|electrical|janitor)$/i.test(roomTitle)) {
      const types = {'meeting room':'Meeting Room',storage:'Storage Room',electrical:'Electrical Room',janitor:'Custodial Room'};
      return types[roomTitle.toLowerCase()] + ' ' + roomNumber;
    }
    return roomTitle + ' · Room ' + roomNumber;
  }
  function withoutRoomSuffix(name) {
    return String(name || '').replace(/\s+[·–—-]\s*Room\s+\d+[A-Z]?\s*$/i, '').trim();
  }
  // Only normalize visitor copy. The authored name remains searchable.
  function americanEnglish(text) {
    return String(text ?? '')
      .replace(/\bground([ -])floor\b/gi, (word, space) => (word.startsWith('G') ? 'First' : 'first') + space + word.slice(-5))
      .replace(/\b(Theat|theat|Cent|cent)re(s?)\b/g, '$1er$2')
      .replace(/\bLift(s?)\b/g, 'Elevator$1')
      .replace(/\bHostel - Lynch Hall\b/i, 'Lynch Hall');
  }
  function placeName(p) {
    return americanEnglish(withoutRoomSuffix(fullPlaceName(p)));
  }
  const reviewedFloors = new Map([
    ['student-union-dining-area-wendys','First floor'],
    ['d1293e13-66f8-4800-8d47-140f9d5c9f21','First floor'],
    // These Student Union pins align with the registered L1 and L2 floor plans.
    ['2b354a40-681c-4c06-8b75-af5fedb8b4d0','First floor'],
    ['2c713c94-aa4a-48ed-83a1-5821b4ad1eb7','First floor'],
    ['5fc16906-2bd1-477e-8f33-d81509568b5d','First floor'],
    ['0e23010e-a039-4b9b-92cb-8acdb76940ec','First floor'],
    ['89bf4937-2cd8-4b21-a4bc-85757c1faef2','First floor'],
    ['e1149fa8-297e-4092-8216-79e03e083dc4','First floor'],
    ['f678a998-18a0-4453-bff4-33a91f209386','Second floor'],
  ]);
  function placeFloor(p) {
    if (building(p) !== 'student union') return '';
    const reviewed = reviewedFloors.get(p.id);
    if (reviewed) return reviewed;
    // The reviewed Student Union label plans place these destinations by level.
    const name = normalize(p.base_name || p.name);
    const room = /^([123])\d{2}[a-z]?\b/.exec(name);
    if (room) return ['First floor', 'Second floor', 'Third floor'][Number(room[1])-1];
    const publishedName = normalize(fullPlaceName({...p,name:p.base_name || p.name}));
    if (/\bfirst floor elevator lobby\b/.test(name) ||
        /\b(starbucks|barnes and noble|barnes noble|shake smart|wendys|niner tech|ninertech|union theat(?:er|re)|norms|market|half moon empanadas)\b/.test(publishedName))
      return 'First floor';
    if (/\b(second floor elevator lobby|social 704|center for student involvement|leadership community engagement|reservations event services|niner nest)\b/.test(publishedName) ||
        /\b(?:meeting room (?:200|250|26[0-7])|student union room 260)\b/.test(publishedName))
      return 'Second floor';
    if (/\b(third floor elevator lobby|meeting room 340[a-i]?)\b/.test(publishedName))
      return 'Third floor';
    if (/\besports gaming arena\b/.test(publishedName)) return 'Mezzanine';
    return window.WFFloorLabels.format(p.authoredFloor || '');
  }
  function locationDetail(p) {
    if (p.id === 'dept-biological-sciences-entry' || p.id === 'dept-economics-entry')
      return 'Building entrance';
    if (buildings.some(([,,pattern])=>pattern.test((p.base_name || p.name || '').trim())) &&
        !/^101 CHHS$/i.test(p.base_name || p.name)) return 'Building overview';
    return placeFloor(p);
  }
  function index(pois) {
    const rows = pois.map(p=>{
      const fullTitle = fullPlaceName(p);
      const title = normalize(withoutRoomSuffix(fullTitle));
      const name = p.base_name || p.name;
      const alias = /starbucks/i.test(name) ? 'coffee cafe' : /barnes/i.test(name) ? 'bookstore' :
        /elevator/i.test(name) ? 'lift' : /atm/i.test(name) ? 'cash' : '';
      const text = normalize([name,p.name,fullTitle,americanEnglish(fullTitle),p.code,p.category,p.tagsText,kind(p)[0],alias].join(' '));
      return {p,title,text};
    });
    const fuzzy = new Fuse(rows,{keys:['text'],threshold:.28,ignoreLocation:true});
    return (query,accept=()=>true,limit=Infinity)=>{
      const q = normalize(query);
      if (!q) return rows.filter(r=>accept(r.p)).slice(0,limit).map(r=>r.p);
      const tokens = q.split(' ');
      const hits = rows.filter(r=>accept(r.p) && tokens.every(t=>r.text.includes(t)));
      if (!hits.length && q.length >= 4 && !/^\d+$/.test(q))
        return fuzzy.search(q).filter(r=>accept(r.item.p)).slice(0,limit).map(r=>r.item.p);
      const rank = r=>r.title===q ? 0 : r.title.startsWith(q) ? 1 :
        r.title.includes(q) ? 2 : r.text.startsWith(q) ? 3 : 4;
      return hits.sort((a,b)=>rank(a)-rank(b)).slice(0,limit).map(r=>r.p);
    };
  }
  return {americanEnglish,buildings,landmarks,building,buildingNumbers,nearby,kind,placeName,withoutRoomSuffix,placeFloor,locationDetail,index};
})();
