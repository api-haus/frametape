const styles = `
.pane-rail { position:relative; z-index:3; background:var(--line); -webkit-user-select:none; user-select:none; }
.pane-rail[data-axis=x] { width:8px; }
.pane-rail[data-axis=y] { height:8px; }
.pane-rail[data-axis=x][data-collapsed=true] { width:24px; }
.pane-rail[data-axis=y][data-collapsed=true] { height:24px; }
.pane-rail[data-collapsed=true] { background:var(--panel); }
.pane-resizer { position:absolute; inset:0; background:var(--bg); touch-action:none; }
.pane-rail[data-axis=x] .pane-resizer { cursor:col-resize; }
.pane-rail[data-axis=y] .pane-resizer { cursor:row-resize; }
.pane-resizer::after { content:''; position:absolute; border-radius:2px; background:var(--dim); }
.pane-rail[data-axis=x] .pane-resizer::after { width:2px; height:28px; left:3px; top:calc(50% - 68px); }
.pane-rail[data-axis=y] .pane-resizer::after { height:2px; width:28px; top:3px; left:calc(50% - 58px); }
@media(any-pointer:coarse) {
  .pane-rail[data-collapsed=false] .pane-resizer::before { content:''; position:absolute; }
  .pane-rail[data-axis=x] .pane-resizer::before { width:24px; height:44px; left:-8px; top:calc(50% - 76px); }
  .pane-rail[data-axis=y] .pane-resizer::before { height:24px; width:44px; top:-8px; left:calc(50% - 66px); }
}
.pane-resizer:hover::after, .pane-rail[data-dragging] .pane-resizer::after { background:var(--accent); }
.pane-rail[data-collapsed=true] .pane-resizer { background:transparent; cursor:default; }
.pane-rail[data-collapsed=true] .pane-resizer::after { display:none; }
.pane-rail > .pane-lip { position:absolute; display:grid; place-items:center; padding:0; background:var(--panel); color:var(--fg); touch-action:none; }
.pane-rail > .pane-lip:hover { background:var(--hover); }
.pane-rail[data-axis=x] .pane-lip { right:0; top:50%; width:24px; height:44px; margin-top:-22px; border-radius:6px 0 0 6px; }
.pane-rail[data-axis=y] .pane-lip { bottom:0; left:50%; width:44px; height:24px; margin-left:-22px; border-radius:6px 6px 0 0; }
.pane-lip svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
.pane-rail[data-axis=x][data-collapsed=true] svg { transform:rotate(180deg); }
.pane-rail[data-axis=x][data-reverse][data-collapsed=false] svg { transform:rotate(180deg); }
.pane-rail[data-axis=x][data-reverse][data-collapsed=true] svg { transform:none; }
.pane-rail[data-axis=y] svg { transform:rotate(-90deg); }
.pane-rail[data-axis=y][data-collapsed=true] svg { transform:rotate(90deg); }
.pane-resizer:focus-visible, .pane-lip:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
`;

// The host supplies the layout bounds in CSS pixels. This control owns the size and collapsed state.
export function mountSplitPane({container, pane, rail, axis, name, property, limits, measure, bindPointer,
  reverseX = false, initiallyCollapsed = () => false, onCollapse}) {
  const doc = container.ownerDocument, win = doc.defaultView;
  const getAxis = typeof axis === 'function' ? axis : () => axis;
  const isCollapsed = () => collapsed ?? initiallyCollapsed();
  const storageKey = 'frametape-pane:' + pane.id;
  const preferred = {};
  let collapsed, size = 0, drag = null;
  try {
    const saved = JSON.parse(win.localStorage.getItem(storageKey));
    if (Number.isFinite(saved?.size)) preferred[getAxis()] = saved.size;
    for (const key of ['x','y']) if (Number.isFinite(saved?.sizes?.[key])) preferred[key] = saved.sizes[key];
    if (typeof saved?.collapsed === 'boolean') collapsed = saved.collapsed;
  } catch {}

  if (!doc.getElementById('pane-rail-style')) {
    const style = doc.createElement('style');
    style.id = 'pane-rail-style';
    style.textContent = styles;
    doc.head.append(style);
  }
  rail.classList.add('pane-rail');
  rail.toggleAttribute('data-reverse', reverseX);
  const separator = doc.createElement('div'), lip = doc.createElement('button');
  separator.className = 'pane-resizer';
  separator.tabIndex = 0;
  separator.title = 'Resize ' + name.toLowerCase();
  separator.setAttribute('role', 'separator');
  separator.setAttribute('aria-label', name);
  separator.setAttribute('aria-controls', pane.id);
  separator.setAttribute('aria-valuemin', '0');
  lip.type = 'button';
  lip.className = 'pane-lip';
  lip.setAttribute('aria-controls', pane.id);
  lip.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 4-4 4 4 4"/></svg>';
  rail.append(separator, lip);

  function render() {
    const axis = getAxis(), closed = isCollapsed(), dimension = axis === 'x' ? 'width' : 'height';
    rail.dataset.axis = axis;
    rail.dataset.collapsed = closed;
    if (pane.hidden !== closed) {
      const moveFocus = closed && pane.contains(doc.activeElement);
      pane.hidden = closed;
      onCollapse?.(closed);
      if (moveFocus) lip.focus();
    }
    if (preferred[axis] === undefined && !closed) container.style.removeProperty(property);
    const [min, max] = limits(axis);
    size = closed ? 0 : Math.round(Math.min(max, Math.max(min, preferred[axis] ?? pane.getBoundingClientRect()[dimension])));
    container.style.setProperty(property, `${size}px`);
    separator.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
    separator.setAttribute('aria-valuemax', max);
    separator.setAttribute('aria-valuenow', size);
    separator.setAttribute('aria-valuetext', closed ? 'Collapsed' : `${size} pixels`);
    lip.setAttribute('aria-expanded', !closed);
    lip.title = (closed ? 'Show ' : 'Hide ') + name.toLowerCase();
    lip.setAttribute('aria-label', lip.title);
  }
  function save() {
    try { win.localStorage.setItem(storageKey, JSON.stringify({sizes:preferred, collapsed})); } catch {}
  }
  function setCollapsed(value) { collapsed = value; render(); }
  function toggle() { setCollapsed(!isCollapsed()); save(); }
  lip.addEventListener('click', toggle);
  let touchPressed = false;
  bindPointer(lip, {
    start() { touchPressed = true; },
    move() {},
    finish(_event, canceled) { if (canceled) touchPressed = false; },
  }, {pointerType:'touch'});
  lip.addEventListener('touchend', event => {
    if (!touchPressed) return;
    touchPressed = false;
    const touch = event.changedTouches[0];
    if (event.touches.length || event.changedTouches.length !== 1 ||
        doc.elementFromPoint(touch.clientX, touch.clientY) !== lip) return;
    event.preventDefault();
    lip.focus({preventScroll:true});
    toggle();
  }, {passive:false});
  separator.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    const step = event.shiftKey ? 48 : 16;
    if (key === 'Enter' || key === 'Home') {
      if (key === 'Enter' || !isCollapsed()) toggle();
    } else {
      const axis = getAxis(), [min, max] = limits(axis);
      const grow = axis === 'x' ? (reverseX ? 'ArrowLeft' : 'ArrowRight') : 'ArrowUp';
      const shrink = axis === 'x' ? (reverseX ? 'ArrowRight' : 'ArrowLeft') : 'ArrowDown';
      if (key === 'End') preferred[axis] = max;
      else if (key === grow) preferred[axis] = Math.min(max, size + step);
      else if (key === shrink) preferred[axis] = Math.max(min, size - step);
      else return;
      collapsed = false;
      render();
      save();
    }
    event.preventDefault();
  });
  bindPointer(separator, {
    start(event) {
      if (isCollapsed()) return;
      const axis = getAxis(), coordinate = axis === 'x' ? 'clientX' : 'clientY';
      drag = {axis, coordinate, at:event[coordinate], size};
      rail.dataset.dragging = '';
      event.preventDefault();
    },
    move(event) {
      if (!drag || getAxis() !== drag.axis) return;
      const [min, max] = limits(drag.axis), direction = drag.axis === 'x' && !reverseX ? 1 : -1;
      preferred[drag.axis] = Math.min(max, Math.max(min, drag.size + direction * (event[drag.coordinate] - drag.at)));
      render();
    },
    finish() {
      if (!drag) return;
      drag = null;
      delete rail.dataset.dragging;
      save();
    },
  }, {documentEvents:true});
  const observer = new win.ResizeObserver(render);
  observer.observe(container);
  if (measure) observer.observe(measure);
  render();
  return {setCollapsed, toggle, refresh:render};
}
