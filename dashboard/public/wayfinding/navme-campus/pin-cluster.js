// Keep the wheel grouped by the same place types as the directory, even
// when a search or floor filter leaves just one place in a category.
const symbols = {
  Recreation:'fitness', Academics:'graduation-cap', 'Campus services':'info',
  'Outdoor places':'landmark', ATM:'atm', Parking:'parking', Maintenance:'tools'
};

export function groupPlaces(pins) {
  const groups = new Map();
  for (const pin of pins) {
    const title = pin.placeType || 'Other places';
    if (!groups.has(title)) groups.set(title,{title,icon:symbols[title] || pin.icon,items:[]});
    groups.get(title).items.push(pin);
  }
  return [...groups.values()];
}

export function createPinCluster(layer, icon) {
  const root = document.createElement('div');
  root.className = 'building-places';
  root.hidden = true;
  root.setAttribute('role','group');
  root.innerHTML = '<button type="button" class="place-hub" aria-controls="place-ring"></button><div id="place-ring"></div>';
  layer.append(root);
  const hub = root.querySelector('.place-hub');
  const ring = root.querySelector('#place-ring');
  let pins = [], groups = [], selected;

  function expand(open) {
    ring.hidden = !open;
    hub.setAttribute('aria-expanded',String(open));
    hub.setAttribute('aria-label',open ? 'Collapse categories' : 'Show categories');
    hub.replaceChildren(icon(open ? 'collapse' : 'categories'));
  }

  function highlight(number) {
    for (const group of groups) {
      group.button.setAttribute('aria-pressed',String(group === selected));
      group.button.classList.toggle('pin-focus',!!number && group.items.some(p=>String(p.number)===number));
    }
  }

  function populate() {
    ring.replaceChildren();
    groups.forEach((group,index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = group.title + ' · ' + group.items.length;
      button.setAttribute('aria-label',group.title + ', ' + group.items.length + (group.items.length===1?' place':' places'));
      button.style.setProperty('--angle',360*index/groups.length+'deg');
      button.style.setProperty('--delay',index*24+'ms');
      button.append(icon(group.icon));
      button.onclick = () => {
        selected = group;
        highlight();
        const ids = group.items.map(item => item.id.slice('category:overviewpoi:'.length));
        window.parent.dispatchEvent(new CustomEvent('navme-overview-cluster',{detail:ids}));
      };
      group.button = button;
      ring.append(button);
    });
    highlight();
    expand(true);
  }

  hub.onclick = () => expand(ring.hidden);
  root.onclick = event => event.stopPropagation();
  root.onkeydown = event => {
    if (ring.hidden) return;
    if (event.key === 'Escape') {
      expand(false);
      hub.focus();
    } else if (/^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      const index = groups.findIndex(group => group.button === document.activeElement);
      const step = ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1;
      groups[index < 0 ? 0 : (index+step+groups.length)%groups.length].button.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    set(tags) {
      const next = tags.filter(tag => tag.selectedBuilding && tag.directoryPlace && tag.number);
      if (next.length === pins.length && next.every((p,i) => p.id === pins[i].id && p.placeType === pins[i].placeType)) return;
      pins = next;
      selected = null;
      root.hidden = true;
      groups = groupPlaces(pins);
      if (!pins.length) return;
      root.setAttribute('aria-label',pins[0].buildingName + ' categories');
      populate();
    },
    reset() {
      if (!pins.length) return;
      selected = null;
      highlight();
      expand(true);
    },
    layout(projected, {left,top,right,bottom}) {
      const points = projected.filter(p => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom);
      const width=right-left, height=bottom-top;
      root.hidden = !pins.length || !points.length || height<48;
      if (root.hidden) return pins.length>0;
      const x=points.reduce((sum,p)=>sum+p.x,0)/points.length;
      const y=points.reduce((sum,p)=>sum+p.y,0)/points.length;
      const radius=Math.min(84,(height-50)/2,(width-50)/2);
      // Adjacent buttons need a full touch target. On short screens use
      // a scrollable strip when there isn't enough circumference.
      const compact=radius<46 || (groups.length>2 && 2*radius*Math.sin(Math.PI/groups.length)<45);
      root.classList.toggle('compact',compact);
      root.style.setProperty('--radius',radius+'px');
      root.style.setProperty('--available',Math.max(100,width-12)+'px');
      const pad=compact || ring.hidden ? 24 : radius+24;
      root.style.left=(compact && !ring.hidden ? (left+right)/2 : Math.max(left+pad,Math.min(right-pad,x)))+'px';
      root.style.top=Math.max(top+pad,Math.min(bottom-pad,y))+'px';
      return true;
    },
    highlight
  };
}
