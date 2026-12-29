// React Bits PinCluster adapted to the native campus map and its directory.
const categories = [
  ['utensils', '#ff9b62', 'Food & drink'],
  ['users', '#78d8a9', 'Meeting rooms'],
  ['store', '#94c5ff', 'Shopping'],
  ['move-vertical', '#ff97af', 'Access'],
  ['book-open', '#ffd06b', 'Library'],
  ['map-pin', '#d2b4fa', 'Other places']
];

function groupPlaces(pins) {
  if (pins.length <= 5) return pins.map((pin,index) => ({
    icon:pin.icon, color:categories[index][1], title:pin.label, items:[pin]
  }));
  const remaining = new Set(pins);
  const groups = [];
  for (const [icon,color,title] of categories) {
    const items = [...remaining].filter(pin => icon === 'map-pin' || pin.icon === icon);
    if (!items.length) continue;
    items.forEach(pin => remaining.delete(pin));
    groups.push({icon,color,title,items});
  }
  return groups;
}

export function createPinCluster(layer, icon, choose) {
  const root = document.createElement('div');
  root.className = 'building-places';
  root.hidden = true;
  root.setAttribute('role','group');
  root.innerHTML = `
    <button type="button" class="place-hub" aria-controls="place-ring"></button>
    <div id="place-ring" hidden></div>
    <button type="button" class="place-preview" hidden>
      <span class="place-symbol"></span>
      <span class="place-text"><strong></strong><small></small></span>
      <span aria-hidden="true">›</span>
    </button>`;
  layer.append(root);
  const hub = root.querySelector('.place-hub');
  const ring = root.querySelector('#place-ring');
  const card = root.querySelector('.place-preview');
  let pins = [], groups = [], points = [], bounds;
  let active, selected, focused;

  function preview(group, pin) {
    active = group;
    const item = pin || (group.items.length === 1 ? group.items[0] : null);
    const symbol = card.firstElementChild;
    symbol.style.background = group.color;
    symbol.replaceChildren(icon(item?.icon || group.icon));
    card.querySelector('strong').textContent = item?.label || group.title;
    card.querySelector('small').textContent = item?.detail || (item ? group.title :
      group.items.length + (selected === group ? ' places' : ' places · View list'));
    for (const button of ring.children) {
      button.setAttribute('aria-pressed', String(button === group.button));
    }
  }

  function activate(group) {
    if (group.items.length === 1) {
      choose(group.items[0].id);
      return;
    }
    selected = group;
    preview(group);
    if (bounds.right - bounds.left < 470) collapse();
    const ids = group.items.map(item => item.id.slice('category:overviewpoi:'.length));
    window.parent.dispatchEvent(new CustomEvent('navme-overview-cluster',{detail:ids}));
  }

  function draw() {
    root.hidden = !pins.length || !points.length || bounds.bottom - bounds.top < 52;
    if (root.hidden) return;
    const {left,top,right,bottom} = bounds;
    const width = right-left, height = bottom-top;
    const target = points.find(p => String(p.label.number) === focused);
    const x = target && ring.hidden ? target.x : points.reduce((sum,p)=>sum+p.x,0)/points.length;
    const y = target && ring.hidden ? target.y : points.reduce((sum,p)=>sum+p.y,0)/points.length;
    const compact = height < 224 || width < 235;
    root.classList.toggle('compact',compact);
    const radius = Math.max(55,Math.min(86,(height-116)/2,(width-64)/2));
    root.style.setProperty('--radius',radius+'px');
    const reserve = width < 470 && height < 345 ? 56 : 0;
    const available = width-reserve-12;
    root.style.setProperty('--available',Math.max(130,available)+'px');
    const half = ring.hidden ? hub.offsetWidth/2 : Math.min(available/2,132);
    const above = ring.hidden ? 25 : compact ? 24 : radius+26;
    const below = ring.hidden ? 25 : compact ? 88 : radius+88;
    root.style.left = Math.max(left+half, Math.min(right-half-reserve,x)) + 'px';
    const credit = width < 470 && (compact || ring.hidden) && height >= 140 ? 22 : 0;
    root.style.top = Math.max(top+above+credit,Math.min(bottom-below,y-(below-above)/2)) + 'px';
  }

  function collapse(pin) {
    ring.hidden = true;
    card.hidden = true;
    hub.setAttribute('aria-expanded','false');
    hub.replaceChildren();
    if (!pin) {
      for (const group of selected ? [selected] : groups.slice(0,3)) {
        const disc = document.createElement('span');
        disc.style.background = group.color;
        disc.append(icon(group.icon));
        hub.append(disc);
      }
    }
    const text = document.createElement('strong');
    text.textContent = pin ? pin.label : selected ? selected.title + ' · ' + selected.items.length : pins[0].countLabel;
    hub.append(text);
    hub.setAttribute('aria-label',pin ? pin.label : pins[0].buildingName + ', ' + pins[0].countLabel);
    draw();
  }

  function expand() {
    hub.setAttribute('aria-expanded','true');
    hub.setAttribute('aria-label','Close places');
    hub.textContent = '×';
    ring.hidden = card.hidden = false;
    ring.replaceChildren();
    groups.forEach((group,index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label',group.items.length === 1 ? group.items[0].label :
        group.title + ', ' + group.items.length + ' places');
      button.style.background = group.color;
      button.style.setProperty('--angle',360*index/groups.length+'deg');
      button.style.setProperty('--delay',index*24+'ms');
      button.append(icon(group.icon));
      button.onpointerenter = event => {
        if (event.pointerType === 'mouse') preview(group);
      };
      button.onfocus = () => preview(group);
      button.onclick = () => activate(group);
      group.button = button;
      ring.append(button);
    });
    preview(selected || groups[0]);
    draw();
  }

  hub.onclick = () => {
    if (pins.length === 1) return choose(pins[0].id);
    if (ring.hidden) expand();
    else collapse();
  };
  card.onclick = () => activate(active);
  root.onclick = event => event.stopPropagation();
  root.onkeydown = event => {
    if (ring.hidden) return;
    if (event.key === 'Escape') {
      collapse();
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
      if (next.length === pins.length && next.every((p,i) => p.id === pins[i].id && p.label === pins[i].label)) return;
      pins = next;
      points = [];
      selected = active = focused = null;
      root.hidden = true;
      if (!pins.length) return;
      groups = groupPlaces(pins);
      root.setAttribute('aria-label',pins[0].buildingName);
      collapse(pins.length === 1 ? pins[0] : null);
    },
    reset() {
      if (!pins.length) return;
      selected = null;
      collapse(pins.length === 1 ? pins[0] : null);
    },
    layout(projected, rect) {
      bounds = rect;
      points = projected.filter(p => p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom);
      draw();
      return pins.length > 0;
    },
    highlight(number) {
      if (pins.length < 2 || focused === number) return;
      focused = number;
      const pin = pins.find(item => String(item.number) === number);
      if (ring.hidden) collapse(pin);
      else preview(pin ? groups.find(group => group.items.includes(pin)) : selected || groups[0],pin);
    }
  };
}
