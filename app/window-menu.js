// Search is a normal text input. Arrow keys supplement native Tab and button activation.
export function mountWindowMenu({menu, trigger, workspace}) {
  const doc = menu.ownerDocument, win = doc.defaultView;
  const search = menu.querySelector('input'), list = menu.querySelector('.window-list');
  const submenu = menu.querySelector('.window-submenu'), reset = menu.querySelector('#reset-layout');
  let selected, origin, pending, timer;
  const rowSelector = 'button[data-window]';
  const rows = () => [...list.querySelectorAll(`${rowSelector}:enabled`)];
  const commands = () => [...submenu.querySelectorAll('button')];

  function clearAim() {
    win.clearTimeout(timer);
    pending = origin = null;
  }
  function closeSubmenu() {
    clearAim();
    selected?.setAttribute('aria-expanded','false');
    selected = null;
    submenu.hidden = true;
  }
  function close() {
    menu.hidePopover();
    trigger.focus({preventScroll:true});
  }
  function populate() {
    closeSubmenu();
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    const groups = new Map();
    for (const pane of workspace.windows()) {
      if (!terms.every(term=>`${pane.name} ${pane.group} ${pane.state}`.toLowerCase().includes(term))) continue;
      if (!groups.has(pane.group)) {
        const group = doc.createElement('section'), label = doc.createElement('h2');
        label.textContent = pane.group;
        group.append(label);
        groups.set(pane.group,group);
      }
      const row = doc.createElement('button'), name = doc.createElement('span'), status = doc.createElement('small');
      row.type = 'button';
      row.dataset.window = pane.id;
      row.disabled = pane.state === 'Unavailable';
      row.setAttribute('aria-expanded','false');
      row.setAttribute('aria-controls',submenu.id);
      name.textContent = pane.name;
      status.textContent = pane.state;
      row.append(name,status);
      groups.get(pane.group).append(row);
    }
    list.replaceChildren(...groups.values());
    if (!groups.size) {
      const message = doc.createElement('p');
      message.textContent = 'No matching panes';
      list.append(message);
    }
  }
  function position() {
    const anchor = trigger.getBoundingClientRect();
    const available = win.innerWidth-12;
    const width = Math.min(236,Math.max(152,win.innerWidth*.49),available*.58);
    const side = Math.min(168,Math.max(120,win.innerWidth*.39),available-width);
    menu.style.setProperty('--window-width',`${width}px`);
    menu.style.setProperty('--submenu-width',`${side}px`);
    let left = Math.max(6,Math.min(anchor.left,win.innerWidth-width-6));
    if (win.innerWidth-left-width < side+6 && left < side+6) left = 6;
    const direction = win.innerWidth-left-width >= side+6 ? 'right' : 'left';
    menu.style.setProperty('--menu-x',`${left}px`);
    menu.style.setProperty('--menu-y',`${anchor.bottom+3}px`);
    if (!selected) return;
    const outer = menu.getBoundingClientRect(), row = selected.getBoundingClientRect();
    submenu.dataset.side = direction;
    submenu.style.left = `${direction === 'right' ? outer.right : Math.max(0,outer.left-side)}px`;
    submenu.style.top = `${Math.max(6,Math.min(row.top,win.innerHeight-submenu.offsetHeight-6))}px`;
  }
  function openSubmenu(row, focus = false) {
    if (selected !== row) {
      closeSubmenu();
      const pane = workspace.windows().find(pane=>pane.id === row.dataset.window);
      if (!pane || row.disabled) return;
      selected = row;
      row.setAttribute('aria-expanded','true');
      submenu.setAttribute('aria-label',pane.name);
      const hidden = ['Minimized','Hidden'].includes(pane.state);
      const actions = [
        ['show', 'Show pane'],
        pane.state === 'Maximized' ? ['restore','Restore size'] : ['maximize','Maximize'],
        pane.floating ? ['dock','Dock'] : ['undock','Undock'],
        ...(hidden ? [] : [['minimize','Minimize']]),
      ];
      submenu.replaceChildren(...actions.map(([action,label])=>{
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = ()=>{ close(); workspace.act(pane.id,action,action !== 'minimize'); };
        return button;
      }));
      submenu.hidden = false;
      position();
    }
    if (focus) commands()[0]?.focus();
  }
  function towardsSubmenu(event) {
    if (!origin || submenu.hidden) return false;
    const rect = submenu.getBoundingClientRect();
    const edge = submenu.dataset.side === 'right' ? rect.left : rect.right;
    const fraction = (event.clientX-origin.x)/(edge-origin.x);
    return fraction > 0 && fraction <= 1 &&
      event.clientY >= origin.y+(rect.top-origin.y)*fraction-3 &&
      event.clientY <= origin.y+(rect.bottom-origin.y)*fraction+3;
  }

  menu.addEventListener('beforetoggle',event=>{
    const open = event.newState === 'open';
    trigger.setAttribute('aria-expanded',String(open));
    if (open) {
      search.value = '';
      populate();
      position();
    } else closeSubmenu();
  });
  win.addEventListener('resize',()=>{ if (menu.matches(':popover-open')) position(); });
  list.addEventListener('scroll',()=>{ if (selected) position(); });
  search.addEventListener('input',populate);
  trigger.addEventListener('keydown',event=>{
    if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (!menu.matches(':popover-open')) menu.showPopover({source:trigger});
    (event.key === 'ArrowDown' ? search : rows().at(-1) ?? reset).focus();
  });
  reset.onclick = ()=>{ close(); workspace.reset(); };
  list.addEventListener('click',event=>{
    const row = event.target.closest(rowSelector);
    if (row && !row.disabled) openSubmenu(row,true);
  });
  menu.addEventListener('pointermove',event=>{
    if (event.pointerType !== 'mouse') return;
    if (submenu.contains(event.target)) { clearAim(); return; }
    const row = event.target.closest(rowSelector);
    if (!row || row.disabled) {
      if (!towardsSubmenu(event)) clearAim();
      else { win.clearTimeout(timer); pending = null; }
      return;
    }
    if (row === selected) {
      clearAim();
      origin = {x:event.clientX,y:event.clientY};
    } else if (towardsSubmenu(event)) {
      if (!pending) timer = win.setTimeout(()=>{ if (pending) openSubmenu(pending); },300);
      pending = row;
    } else {
      openSubmenu(row);
      origin = {x:event.clientX,y:event.clientY};
    }
  });
  menu.addEventListener('keydown',event=>{
    const inSubmenu = submenu.contains(event.target), row = event.target.closest(rowSelector);
    const items = inSubmenu ? commands() : [search,reset,...rows()];
    const index = items.indexOf(event.target);
    if (event.key === 'ArrowRight' && row) {
      event.preventDefault();
      openSubmenu(row,true);
    } else if ((event.key === 'ArrowLeft' && inSubmenu) || (event.key === 'Escape' && selected)) {
      event.preventDefault();
      const opener = selected;
      closeSubmenu();
      if (inSubmenu) opener.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && index !== -1) {
      event.preventDefault();
      if (!inSubmenu) closeSubmenu();
      items[(index+(event.key === 'ArrowDown' ? 1 : items.length-1))%items.length].focus();
    }
  });
}
