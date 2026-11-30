export function timelineViewport(count) {
  count = Math.max(1,count);
  let first = 0, span = count;
  const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
  const last = () => Math.min(count-1,Math.ceil(first+span)-1);
  return {
    get first() { return Math.floor(first); },
    get last() { return last(); },
    get span() { return span; },
    get full() { return span===count; },
    x: edge => (edge-first)/span,
    frame: fraction => clamp(Math.floor(first+fraction*span),Math.floor(first),last()),
    fit(from=0,to=count-1) { first=from; span=to-from+1; },
    snapshot: () => ({first,span}),
    transform(scale,from,to,origin={first,span}) {
      const nextSpan = clamp(origin.span/scale,1,count);
      const nextFirst = clamp(origin.first+origin.span*from-nextSpan*to,0,count-nextSpan);
      if (nextFirst===first && nextSpan===span) return false;
      first=nextFirst;
      span=nextSpan;
      return true;
    },
  };
}

export function timelineGestures(surface,{view,bounds,redraw,scrollY,signal}) {
  const fraction = (x,left,width) => Math.min(1,Math.max(0,(x-left)/width));
  function transform(scale,from,to=from,scroll=0,origin) {
    const [left,width] = bounds();
    if (width<=0) return;
    const changed = view.transform(scale,fraction(from,left,width),fraction(to,left,width),origin);
    if (scrollY?.(scroll) || changed) redraw();
  }
  surface.addEventListener('wheel', event => {
    const [,width] = bounds();
    if (width<=0) return;
    const unit = event.deltaMode===1 ? 16 : event.deltaMode===2 ? width : 1;
    const dx = event.deltaX*unit, dy = event.deltaY*unit;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      transform(Math.exp(-dy/250),event.clientX);
      return;
    }
    const horizontal = event.shiftKey ? dx || dy : Math.abs(dx)>Math.abs(dy) ? dx : 0;
    if (horizontal && !view.full) {
      event.preventDefault();
      if (view.transform(1,0,-horizontal/width)) redraw();
    } else if (!event.shiftKey && scrollY && dy) {
      event.preventDefault();
      if (scrollY(dy)) redraw();
    }
  }, {passive:false,signal});
  surface.addEventListener('keydown',event=>{
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const scale = event.key==='+' || event.key==='=' ? 1.5 : event.key==='-' ? 1/1.5 : null;
    if (scale) {
      if (view.transform(scale,.5,.5)) redraw();
    } else if (event.key==='0') {
      if (!view.full) { view.fit(); redraw(); }
    } else return;
    event.preventDefault();
  }, {signal});

  let safariScale;
  const finePointer = surface.ownerDocument.defaultView.matchMedia('(any-pointer: fine)');
  surface.addEventListener('gesturestart',event=>{if(finePointer.matches)safariScale=event.scale;}, {signal});
  surface.addEventListener('gesturechange',event=>{
    if (!safariScale || !event.scale) return;
    transform(event.scale/safariScale,event.clientX);
    safariScale=event.scale;
  }, {signal});
  surface.addEventListener('gestureend',()=>{safariScale=undefined;}, {signal});

  let pinchStart, pinchView;
  return (previous,next) => {
    safariScale=undefined;
    if (previous===next) {
      pinchStart=next;
      pinchView=view.snapshot();
      return;
    }
    transform(next.distance/pinchStart.distance,pinchStart.x,next.x,previous.y-next.y,pinchView);
  };
}
