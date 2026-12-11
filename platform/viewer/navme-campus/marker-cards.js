// Markers are already projected by the viewer. Reuse those screen coordinates
// so callouts need neither a second projection pass nor DOM measurements.
export function markerCards(host) {
  let container;
  const slots = [];
  function clear() {
    if (container && !container.hidden) container.hidden = true;
  }
  function makeSlot() {
    const line = document.createElement('div');
    const card = document.createElement('div');
    const title = document.createElement('strong');
    const detail = document.createElement('small');
    line.style.cssText = 'position:absolute;left:0;top:0;height:2px;background:#245d97;transform-origin:0 50%';
    card.style.cssText = 'position:absolute;left:0;top:0;box-sizing:border-box;height:44px;padding:5px 8px;background:#fff;color:#15283a;border:1px solid #ccd7e1;border-radius:8px;font:12px/16px system-ui;text-align:left';
    for (const text of [title,detail]) text.style.cssText = 'display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    card.append(title,detail);
    container.append(line,card);
    return {card,line,title,detail};
  }
  function draw(markers,w,h) {
    if (!markers.length || markers.length > 5 || w < 140 || h < 60) { clear(); return; }
    if (!container) {
      container = document.createElement('div');
      container.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict;z-index:2';
      host.append(container);
    }
    const width = Math.min(154,Math.round(w*.42));
    const boxes = [];
    if(container.hidden)container.hidden=false;
    markers.forEach(({x,y,label,name,info},i) => {
      const slot = slots[i] ||= makeSlot();
      const sameLayout=slot.count===markers.length && slot.label===label && slot.width===w && slot.height===h &&
        Math.abs(x-slot.originX)<10 && Math.abs(y-slot.originY)<10;
      let best,score=Infinity;
      if(sameLayout){
        const l=Math.max(4,Math.min(w-width-4,Math.round(x+slot.dx)));
        const t=Math.max(4,Math.min(h-48,Math.round(y+slot.dy)));
        const ex=Math.max(l,Math.min(l+width,x)),ey=Math.max(t,Math.min(t+44,y));
        best={l,t,ex,ey,len:Math.hypot(ex-x,ey-y)};
      }else{
      for (const dy of [-55,12,-100,57,-145,102]) {
        for (const dx of [22,-width-22,-width/2]) {
          const l=Math.round(Math.max(4,Math.min(w-width-4,x+dx)));
          const t=Math.round(Math.max(4,Math.min(h-48,y+dy)));
          const overlap=boxes.reduce((sum,b)=>sum+Math.max(0,Math.min(l+width,b.l+width)-Math.max(l,b.l))*Math.max(0,Math.min(t+44,b.t+44)-Math.max(t,b.t)),0);
          const covers=markers.some(m=>m.x>=l-9 && m.x<=l+width+9 && m.y>=t-9 && m.y<=t+53);
          const ex=Math.max(l,Math.min(l+width,x)),ey=Math.max(t,Math.min(t+44,y));
          const len=Math.hypot(ex-x,ey-y);
          const cost=overlap*10+(covers?10000:0)+len;
          if (cost<score) {score=cost;best={l,t,ex,ey,len};}
        }
      }
        Object.assign(slot,{count:markers.length,label,width:w,height:h,originX:x,originY:y,dx:best.l-x,dy:best.t-y});
      }
      boxes.push(best);
      if(slot.card.hidden)slot.card.hidden=slot.line.hidden=false;
      const heading=label+' · '+name;
      if(slot.title.textContent!==heading)slot.title.textContent=heading;
      if(slot.detail.textContent!==info)slot.detail.textContent=info;
      slot.card.style.width=width+'px';
      slot.card.style.transform='translate('+best.l+'px,'+best.t+'px)';
      slot.line.style.width=best.len+'px';
      slot.line.style.transform='translate('+x+'px,'+y+'px) rotate('+Math.atan2(best.ey-y,best.ex-x)+'rad)';
    });
    for(let i=markers.length;i<slots.length;i++)slots[i].card.hidden=slots[i].line.hidden=true;
  }
  return {draw,clear};
}
