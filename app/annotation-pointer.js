// One pointer owns an editor gesture. A pen entering the editor supersedes touch input.
export function annotationPointers(doc) {
  let active, penSeen = false, penNear = false;
  const drawingSurfaces = new WeakSet(), blocked = new Set();
  const rejectsTouch = event => event.pointerType === 'touch' && (penNear || (penSeen && drawingSurfaces.has(event.target)));
  function release(surface,id) {
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }
  function finish(event, canceled) {
    const gesture = active;
    active = null;
    if (!gesture.touches) {
      if (!canceled) gesture.begin();
      if (gesture.started) gesture.finish(event, canceled);
      release(gesture.surface,gesture.id);
    } else {
      for (const id of gesture.touches.keys()) release(gesture.surface,id);
    }
  }
  function noticePen(event) {
    if (event.pointerType !== 'pen') return;
    penSeen = penNear = true;
    if (active?.type === 'touch') finish(null, true);
  }
  doc.addEventListener('pointerover', noticePen, true);
  doc.addEventListener('pointerdown', event => {
    noticePen(event);
    blocked.delete(event.pointerId);
    if (rejectsTouch(event)) blocked.add(event.pointerId);
  }, true);
  doc.addEventListener('pointerout', event => {
    if (event.pointerType === 'pen' && !event.relatedTarget) penNear = false;
  }, true);
  doc.addEventListener('pointercancel', event => blocked.delete(event.pointerId), true);
  doc.addEventListener('pointerup', event => {
    if (blocked.has(event.pointerId)) setTimeout(() => blocked.delete(event.pointerId));
  }, true);
  doc.addEventListener('click', event => {
    if (rejectsTouch(event) || blocked.has(event.pointerId)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  return function bind(surface, { start, move, finish: end, pinch }, { drawing = false, documentEvents = false, pointerType, signal } = {}) {
    if (drawing) drawingSurfaces.add(surface);
    const owns = event => active?.surface === surface && (active.touches
      ? active.touches.has(event.pointerId) : event.pointerId === active.id);
    const options = {signal};
    const events = documentEvents ? doc : surface;
    function point(event) {
      return {x:event.clientX,y:event.clientY};
    }
    function sample() {
      const [a,b] = active.touches.values();
      return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y))};
    }
    surface.addEventListener('pointerdown', event => {
      if (event.button !== 0 || blocked.has(event.pointerId) ||
          (pointerType && event.pointerType !== pointerType)) return;
      if (active) {
        if (!pinch || active.surface!==surface || active.type!=='touch' ||
            event.pointerType!=='touch' || active.touches) return;
        const {id,position,started} = active;
        active.touches = new Map([[id,position],[event.pointerId,point(event)]]);
        surface.setPointerCapture(event.pointerId);
        if (started) end(null,true);
        const initial = sample();
        pinch(initial,initial);
        return;
      }
      const gesture = active = {surface,id:event.pointerId,type:event.pointerType,finish:end,
        started:false,position:pinch && point(event),begin() {
          if (gesture.started) return;
          gesture.started = true;
          start(event);
        }};
      surface.setPointerCapture(event.pointerId);
      if (!pinch || event.pointerType!=='touch') gesture.begin();
    }, options);
    events.addEventListener('pointermove', event => {
      if (!owns(event)) return;
      if (documentEvents && !event.buttons) return finish(event, true);
      if (!pinch) return move(event);
      const position = point(event);
      if (active.touches) {
        if (active.touches.size!==2) return;
        const previous = sample();
        active.touches.set(event.pointerId,position);
        pinch(previous,sample());
        return;
      }
      if (!active.started && Math.hypot(position.x-active.position.x,position.y-active.position.y)<=4) return;
      active.position = position;
      active.begin();
      move(event);
    }, options);
    const drop = (event,canceled) => {
      if (!owns(event)) return;
      if (!active.touches) return finish(event,canceled);
      active.touches.delete(event.pointerId);
      if (!active.touches.size) finish(event,canceled);
      release(surface,event.pointerId);
    };
    events.addEventListener('pointerup', event => drop(event,false), options);
    events.addEventListener('pointercancel', event => drop(event,true), options);
    surface.addEventListener('lostpointercapture', event => {
      if (!documentEvents || !event.buttons || !surface.isConnected) drop(event,true);
    }, options);
    signal?.addEventListener('abort',()=>{if(active?.surface===surface)finish(null,true);},{once:true});
  };
}
