// One pointer owns an editor gesture. A pen entering the editor supersedes touch input.
export function annotationPointers(doc) {
  let active, penSeen = false, penNear = false;
  const drawingSurfaces = new WeakSet(), blocked = new Set();
  const rejectsTouch = event => event.pointerType === 'touch' && (penNear || (penSeen && drawingSurfaces.has(event.target)));
  function finish(event, canceled) {
    const gesture = active;
    active = null;
    gesture.finish(event, canceled);
    if (gesture.surface.hasPointerCapture(gesture.id)) gesture.surface.releasePointerCapture(gesture.id);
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

  return function bind(surface, { start, move, finish: end }, { drawing = false, documentEvents = false, pointerType } = {}) {
    if (drawing) drawingSurfaces.add(surface);
    const owns = event => active?.surface === surface && event.pointerId === active.id;
    const events = documentEvents ? doc : surface;
    surface.addEventListener('pointerdown', event => {
      if (active || event.button !== 0 || blocked.has(event.pointerId) ||
          (pointerType && event.pointerType !== pointerType)) return;
      active = { surface, id: event.pointerId, type: event.pointerType, finish: end };
      surface.setPointerCapture(event.pointerId);
      start(event);
    });
    events.addEventListener('pointermove', event => {
      if (!owns(event)) return;
      if (documentEvents && !event.buttons) finish(event, true);
      else move(event);
    });
    events.addEventListener('pointerup', event => { if (owns(event)) finish(event, false); });
    events.addEventListener('pointercancel', event => { if (owns(event)) finish(event, true); });
    surface.addEventListener('lostpointercapture', event => { if (owns(event)) finish(event, true); });
  };
}
