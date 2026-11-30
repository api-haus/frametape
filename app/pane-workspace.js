import {iconButton} from './review-icons.js';

const layoutKey = 'frametape-window:';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const styles = `
[data-workspace-pane] { display:flex; flex-direction:column; min-width:0; min-height:0; }
[data-workspace-pane][hidden], .pane-title[hidden], .pane-grip[hidden], .pane-drop[hidden] { display:none !important; }
[data-workspace-pane]:is([data-placement=floating],[data-placement=maximized]) {
  position:fixed; box-sizing:border-box; background:var(--panel); border:1px solid var(--edge);
  box-shadow:0 8px 28px #0008; isolation:isolate;
}
.pane-title { display:flex; flex:none; align-items:center; gap:3px; padding:3px 4px 4px 9px;
  background:var(--control); border-bottom:1px solid var(--line); user-select:none; }
.pane-title strong { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-placement=floating] > .pane-title { cursor:move; touch-action:none; }
.pane-title button.icon-button { min-height:24px; min-width:27px; padding:0; background:var(--panel); }
.pane-title button span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
.pane-title button:active { transform:translateY(1px); }
.pane-title[data-docked] { justify-content:flex-end; gap:0; padding:0 2px; background:var(--panel); }
.pane-title[data-docked] strong { display:none; }
.pane-title[data-docked] button.icon-button { min-width:24px; min-height:24px; color:var(--dim); background:transparent; border-color:transparent; }
.pane-title[data-docked] button.icon-button svg { width:14px; height:14px; }
.pane-title[data-docked] button.icon-button:is(:hover,:focus-visible) { background:var(--hover); color:var(--fg); }
.pane-title[data-inline] { margin-inline-start:auto; padding:0; border:0; background:transparent; }
.pane-title[data-inline]:not([data-docked]) { position:absolute; opacity:0; pointer-events:none; }
.pane-title button[hidden] { display:none; }
.pane-title [data-pane-action=move] { cursor:grab; touch-action:none; }
.pane-title [data-pane-action=move] svg { stroke-width:2.6; }
[data-pane-dragging] .pane-title [data-pane-action=move] { cursor:grabbing; }
.pane-drop { position:fixed; z-index:2147483645; pointer-events:none; padding:10px 15px;
  background:var(--panel); color:var(--fg); border:1px dashed var(--accent); border-radius:4px;
  box-shadow:0 4px 16px #0008; white-space:nowrap; }
.pane-drop[data-over] { border-style:solid; color:var(--on-accent); background:var(--accent); }
.pane-grip { position:absolute; z-index:4; inset:auto 0 0 auto; width:20px; height:20px; padding:0;
  color:var(--dim); background:var(--panel); border:0; border-radius:0; cursor:nwse-resize; touch-action:none; }
.pane-grip::after { content:''; position:absolute; inset:auto 3px 3px auto; width:8px; height:8px;
  border-inline-end:2px solid currentColor; border-block-end:2px solid currentColor; }
@media(any-pointer:coarse) {
  .pane-title button.icon-button { min-height:36px; min-width:36px; }
  .pane-title[data-docked] button.icon-button { min-width:32px; min-height:32px; }
  .pane-grip { width:32px; height:32px; }
}
`;

// Definitions outlive their DOM attachments. A recording replaces only its attachments.
export function createPaneWorkspace(getStorage, definitions, resetKeys = []) {
  const read = id => {
    try { return JSON.parse(getStorage().getItem(layoutKey + id)); } catch { return null; }
  };
  const write = (id, value) => {
    try {
      if (value == null) getStorage().removeItem(layoutKey + id);
      else getStorage().setItem(layoutKey + id, JSON.stringify(value));
    } catch {}
  };
  const entries = new Map(definitions.map(([id, name, group, floatSize]) => {
    const saved = read(id);
    const state = {floating:saved?.floating === true};
    if (typeof saved?.minimized === 'boolean') state.minimized = saved.minimized;
    if (['x','y','w','h'].every(key => Number.isFinite(saved?.rect?.[key]))) state.rect = saved.rect;
    return [id, {id, name, group, floatSize, state}];
  }));
  let maximum = read('maximum'), order = 10;
  const listeners = new Set(), resetters = new Set();
  const minimized = entry => entry.state.minimized ?? entry.attachment?.defaultMinimized?.() ?? false;
  const placement = entry => maximum === entry.id && !minimized(entry) ? 'maximized' : entry.state.floating ? 'floating' : 'docked';
  const visible = entry => !!entry.attachment && !minimized(entry) &&
    (placement(entry) !== 'docked' || (entry.attachment.dockVisible?.() ?? true));
  const activeMaximum = () => entries.has(maximum) && visible(entries.get(maximum)) ? maximum : null;

  function refresh() {
    const max = activeMaximum();
    const hiddenFocus = [];
    for (const entry of entries.values()) {
      const element = entry.attachment?.render(max);
      if (element) hiddenFocus.push(element);
    }
    for (const listener of listeners) listener();
    for (const element of hiddenFocus) element.dispatchEvent(new element.ownerDocument.defaultView.CustomEvent('panehidden',{bubbles:true}));
  }
  function focus(id) {
    const entry = entries.get(id);
    entry.attachment?.focus();
  }
  function act(id, action, moveFocus = true) {
    const entry = entries.get(id), attachment = entry?.attachment;
    if (!attachment) return;
    const state = entry.state;
    if (maximum && (['restore','dock','undock'].includes(action) || (action === 'show' && maximum !== id))) {
      maximum = null;
      write('maximum', null);
    }
    if (action === 'minimize') state.minimized = true;
    else {
      state.minimized = false;
      if (action === 'undock' || action === 'dock') state.floating = action === 'undock';
      if (action === 'maximize') { maximum = id; write('maximum', id); }
      attachment.raise();
      attachment.onShow?.();
    }
    write(id, state);
    refresh();
    if (moveFocus && action !== 'minimize') focus(id);
  }
  function reset() {
    for (const entry of entries.values()) {
      entry.state = {floating:false};
      write(entry.id, null);
    }
    maximum = null;
    write('maximum', null);
    for (const key of resetKeys) {
      try { getStorage().removeItem(key); } catch {}
    }
    for (const resetter of resetters) resetter();
    refresh();
  }
  function subscribe(listener, resetter) {
    listeners.add(listener);
    if (resetter) resetters.add(resetter);
    return () => { listeners.delete(listener); resetters.delete(resetter); };
  }

  function attach(id, {element, bindPointer, bounds = element.ownerDocument.documentElement, defaultMinimized, dockVisible, dockHeader, onShow, dock = {element:bounds, edge:()=>'center'}}) {
    const entry = entries.get(id), doc = element.ownerDocument, win = doc.defaultView;
    if (!doc.getElementById('pane-workspace-style')) {
      const style = doc.createElement('style');
      style.id = 'pane-workspace-style';
      style.textContent = styles;
      doc.head.append(style);
    }
    element.dataset.workspacePane = id;
    if (!element.hasAttribute('aria-label')) element.setAttribute('aria-label', entry.name);
    element.tabIndex = -1;
    const title = doc.createElement('div'), name = doc.createElement('strong'), grip = doc.createElement('button');
    title.className = 'pane-title';
    title.setAttribute('role','group');
    name.textContent = entry.name;
    title.append(name);
    const button = (action, icon, label) => {
      const control = doc.createElement('button');
      control.type = 'button';
      iconButton(control, icon, label);
      control.dataset.paneAction = action;
      control.onclick = () => act(id, control.dataset.paneAction);
      title.append(control);
      return control;
    };
    const maximize = button('maximize','maximize','Maximize pane');
    button('minimize','minimize','Collapse pane');
    const move = button('move','move','Move pane');
    move.onclick = event => {
      if (!event.detail) act(id,placement(entry) === 'docked' ? 'undock' : 'dock');
    };
    const drop = doc.createElement('div');
    drop.className = 'pane-drop';
    drop.textContent = `Dock ${entry.name}`;
    drop.hidden = true;
    doc.body.append(drop);
    grip.type = 'button';
    grip.className = 'pane-grip';
    grip.title = grip.ariaLabel = 'Resize floating pane with arrow keys';
    element.prepend(title);
    element.append(grip);
    const offset = ++order;
    let front = offset, drag;
    const raise = () => { front = ++order; if (element.dataset.placement === 'floating') element.style.zIndex = front; };
    const box = () => {
      const {left,top,right,bottom} = bounds.getBoundingClientRect();
      return {left:Math.max(left,0), top:Math.max(top,0), right:Math.min(right,win.innerWidth), bottom:Math.min(bottom,win.innerHeight)};
    };
    function fit(rect, {left,top,right,bottom} = box()) {
      const width = Math.max(0,right-left), height = Math.max(0,bottom-top);
      const w = clamp(rect.w, Math.min(220,width), width), h = clamp(rect.h, Math.min(124,height), height);
      return {x:clamp(rect.x,0,width-w), y:clamp(rect.y,0,height-h), w, h};
    }
    function geometry() {
      const area = box();
      if (element.dataset.placement === 'maximized') {
        element.style.cssText = `inset:${area.top}px ${win.innerWidth-area.right}px ${win.innerHeight-area.bottom}px ${area.left}px;z-index:2147483646;`;
      } else if (element.dataset.placement === 'floating') {
        const [width,height] = entry.floatSize;
        const {x,y,w,h} = fit(entry.state.rect ?? {x:20+offset%5*18,y:22+offset%5*16,w:width,h:height},area);
        element.style.cssText = `left:${area.left+x}px;top:${area.top+y}px;width:${w}px;height:${h}px;z-index:${front};`;
      } else element.removeAttribute('style');
    }
    function render(max) {
      const mode = placement(entry), shown = visible(entry);
      const focused = doc.activeElement;
      const focusInTitle = title.contains(focused);
      const moveFocus = !shown && !element.hidden && (focusInTitle || element.contains(focused));
      const header = mode === 'docked' && dockHeader ? dockHeader : element;
      // Keep the handle in place until its captured drag finishes.
      if (!drag && title.parentElement !== header) {
        if (header === element) element.prepend(title);
        else header.append(title);
        if (focusInTitle && shown) focused.focus({preventScroll:true});
      }
      element.hidden = !shown;
      element.dataset.placement = mode;
      title.hidden = !shown;
      title.inert = element.inert = max !== null && max !== id;
      title.toggleAttribute('data-docked',mode === 'docked');
      title.toggleAttribute('data-inline',title.parentElement !== element);
      title.tabIndex = mode === 'floating' ? 0 : -1;
      title.ariaLabel = mode === 'floating' ? entry.name + ' pane. Use arrow keys to move.' : entry.name + ' pane controls';
      move.hidden = mode === 'maximized';
      const moveHint = mode === 'docked' ? 'Drag or press Enter to undock' : 'Drag to move or dock. Press Enter to dock.';
      iconButton(move,'move',`Move ${entry.name}`,moveHint);
      grip.hidden = mode !== 'floating';
      maximize.dataset.paneAction = mode === 'maximized' ? 'restore' : 'maximize';
      iconButton(maximize, mode === 'maximized' ? 'restore' : 'maximize', mode === 'maximized' ? 'Restore pane' : 'Maximize pane');
      geometry();
      return moveFocus ? element : null;
    }
    function currentRect() {
      const {x,y,width,height} = element.getBoundingClientRect(), {left,top} = box();
      return {x:x-left,y:y-top,w:width,h:height};
    }
    function adjust(rect, dx, dy, resize) {
      const area = box();
      if (resize) {
        rect.w = Math.min(rect.w+dx,area.right-area.left-rect.x);
        rect.h = Math.min(rect.h+dy,area.bottom-area.top-rect.y);
      } else { rect.x += dx; rect.y += dy; }
      entry.state.rect = fit(rect,area);
      geometry();
    }
    function showDrop() {
      const {left,top,right,bottom,width,height} = dock.element.getBoundingClientRect();
      const edge = dock.edge();
      const x = edge === 'left' ? left+12 : edge === 'right' ? right-12 : left+width/2;
      const y = edge === 'top' ? top+12 : edge === 'bottom' ? bottom-12 : top+height/2;
      const shiftX = edge === 'left' ? 0 : edge === 'right' ? -100 : -50;
      const shiftY = edge === 'top' ? 0 : edge === 'bottom' ? -100 : -50;
      drop.style.cssText = `left:${x}px;top:${y}px;transform:translate(${shiftX}%,${shiftY}%);`;
      drop.hidden = false;
      drag.target = drop.getBoundingClientRect();
    }
    function overDrop(event) {
      const r = drag.target;
      return r && r.left <= event.clientX && event.clientX < r.right && r.top <= event.clientY && event.clientY < r.bottom;
    }
    function finishDrag(event, canceled) {
      const gesture = drag;
      const shouldDock = !canceled && overDrop(event);
      drag = null;
      drop.hidden = true;
      drop.removeAttribute('data-over');
      element.removeAttribute('data-pane-dragging');
      if (!gesture.moved) return;
      if (canceled) {
        entry.state = gesture.before;
        refresh();
      } else if (shouldDock) act(id,'dock');
      else {
        write(id,entry.state);
        if (gesture.docked && dockHeader) refresh();
      }
      if (!shouldDock && gesture.docked && dockHeader && doc.activeElement === element) {
        move.focus({preventScroll:true});
      }
    }
    function cancelDrag(event) {
      if (!drag || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      const {pointer,handle} = drag;
      finishDrag(event,true);
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    }
    for (const handle of [name,move,grip]) {
      const resize = handle === grip;
      bindPointer(handle, {
        start(event) {
          const mode = placement(entry);
          if (mode === 'maximized') return;
          drag = {handle,pointer:event.pointerId,x:event.clientX,y:event.clientY,rect:currentRect(),
            before:{...entry.state}, docked:mode === 'docked'};
          element.dataset.paneDragging = '';
          (handle === name ? title : handle).focus({preventScroll:true});
        },
        move(event) {
          if (!drag) return;
          if (!drag.moved) {
            if (!resize && Math.hypot(event.clientX-drag.x,event.clientY-drag.y) < 6) return;
            drag.moved = true;
            if (drag.docked) {
              const area = box(), [width,height] = entry.floatSize;
              const size = fit(entry.state.rect ?? {x:0,y:0,w:width,h:height},area);
              const right = area.left+drag.rect.x+drag.rect.w-drag.x;
              const top = Math.max(0,drag.y-area.top-drag.rect.y);
              drag.rect = {...size,x:event.clientX-area.left-size.w+right,y:event.clientY-area.top-top};
              entry.state.rect = fit(drag.rect,area);
              entry.state.floating = true;
              entry.state.minimized = false;
              raise();
              refresh();
              if (dockHeader) element.focus({preventScroll:true});
              drag.x = event.clientX;
              drag.y = event.clientY;
            }
            if (!resize) showDrop();
          }
          adjust({...drag.rect},event.clientX-drag.x,event.clientY-drag.y,resize);
          drop.toggleAttribute('data-over',!!overDrop(event));
        },
        finish(event,canceled) { if (drag) finishDrag(event,canceled); },
      }, {documentEvents:true});
    }
    for (const handle of [title,move,grip]) {
      handle.addEventListener('keydown',event=>{
        if (event.defaultPrevented || event.target !== handle) return;
        if (placement(entry) !== 'floating') return;
        const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
        if (!delta) return;
        event.preventDefault();
        const step = event.shiftKey ? 32 : 8;
        adjust(currentRect(),delta[0]*step,delta[1]*step,handle === grip);
        write(id,entry.state);
      });
    }
    doc.addEventListener('keydown',cancelDrag,true);
    element.addEventListener('pointerdown',raise);
    const resizeWindow = () => { geometry(); if (drag?.target) showDrop(); };
    const observer = new win.ResizeObserver(resizeWindow);
    observer.observe(bounds);
    win.addEventListener('resize',resizeWindow);
    const attachment = {defaultMinimized,dockVisible,onShow,render,raise,focus:()=>{
      (placement(entry) === 'docked' && !dockHeader ? element : title).focus({preventScroll:true});
    }};
    entry.attachment = attachment;
    return () => {
      observer.disconnect();
      win.removeEventListener('resize',resizeWindow);
      doc.removeEventListener('keydown',cancelDrag,true);
      drop.remove();
      title.remove();
      grip.remove();
      if (entry.attachment === attachment) {
        if (drag) entry.state = drag.before;
        drag = null;
        entry.attachment = null;
      }
    };
  }
  return {
    attach, act, focus, reset, refresh, subscribe,
    maximum:activeMaximum,
    isExplicitlyShown:id=>entries.get(id).state.minimized === false,
    isMinimized:id=>minimized(entries.get(id)),
    isVisible:id=>visible(entries.get(id)),
    isDocked:id=>placement(entries.get(id)) === 'docked',
    isFloating:id=>entries.get(id).state.floating && !minimized(entries.get(id)),
    windows:()=>Array.from(entries.values(),entry=>({id:entry.id,name:entry.name,group:entry.group,
      state:!entry.attachment ? 'Unavailable' : minimized(entry) ? 'Minimized' : !visible(entry) ? 'Hidden' :
        {docked:'Docked',floating:'Floating',maximized:'Maximized'}[placement(entry)],
      floating:entry.state.floating})),
  };
}
