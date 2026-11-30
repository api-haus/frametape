import {reviewIcon} from './review-icons.js';

export const escapeHTML = value => String(value).replace(/[&<>"']/g, char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

const link = reviewIcon('link');
const liveFacts = new WeakMap();

function factLines({scope,label,value,source}) {
  const lines = [scope, `${label} — ${value}`];
  if (source) lines.push(`Source: ${source}`);
  return lines;
}

export function factButton(fact) {
  const {scope,label,value} = fact;
  const title = escapeHTML(`Copy reference for ${label}`);
  const name = value == null ? title : escapeHTML(`Copy reference for ${label}, ${value}, ${scope}`);
  return `<button type="button" class="fact-copy" data-fact="${value == null ? '' : escapeHTML(JSON.stringify(factLines(fact)))}"
    aria-label="${name}" title="${title}">${link}</button>`;
}

export function mountLiveFact(row,label,read) {
  row.setAttribute('data-fact-row','');
  row.insertAdjacentHTML('beforeend',factButton({label}));
  liveFacts.set(row.lastElementChild,()=>factLines({label,...read()}));
}


const preferenceKey = 'frametape:fact-references';
const preferences = new Set(['picker','reveal','off']);
const rowSelector = '[data-fact-row]';
const factIn = row => row?.querySelector(':scope > .fact-copy, :scope > :is(td,dd) > .fact-copy');

export function mountFactReferences({trigger,choices,status,storage,copyText}) {
  const buttons = [...choices.querySelectorAll('[data-fact-preference]')];
  let mode = 'picker', active, selected, picking = false, timer, attempt = 0;
  try {
    const saved = storage().getItem(preferenceKey);
    if (preferences.has(saved)) mode = saved;
  } catch {}

  function clearSelection() {
    selected?.removeAttribute('data-fact-revealed');
    selected = null;
  }
  function reveal(row) {
    if (row === selected) return;
    clearSelection();
    if (factIn(row)) {
      selected = row;
      selected.setAttribute('data-fact-revealed','');
    }
  }
  function setPick(next) {
    picking = next;
    const root = active?.document.documentElement;
    if (root) root.dataset.factMode = picking ? 'pick' : mode;
    trigger.hidden = !active || mode !== 'picker';
    trigger.setAttribute('aria-pressed',String(picking));
    trigger.textContent = picking ? 'Pick a fact' : 'Copy a fact';
    trigger.title = picking ? 'Select a highlighted fact. Escape cancels.' : 'Pick a fact to copy its reference';
  }
  function announce(message,timeout = 0) {
    clearTimeout(timer);
    status.textContent = message;
    if (timeout) timer = setTimeout(()=>{status.textContent = '';},timeout);
  }
  function syncChoices() {
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.factPreference===mode));
  }
  choices.addEventListener('click',event=>{
    const next = event.target.closest('button')?.dataset.factPreference;
    if (!preferences.has(next)) return;
    attempt++;
    mode = next;
    try { storage().setItem(preferenceKey,mode); } catch {}
    syncChoices();
    clearSelection();
    setPick(false);
    announce('');
  });
  trigger.addEventListener('click',event=>{
    attempt++;
    setPick(!picking);
    if (picking) {
      const first = [...active.document.querySelectorAll('.fact-copy')].find(button=>button.getClientRects().length);
      announce(first ? 'Select a highlighted fact' : 'Open a pane with recorded facts',2200);
      if (event.detail === 0) first?.focus();
    } else {
      announce('');
    }
  });
  function escape(event) {
    if (!picking || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    attempt++;
    setPick(false);
    announce('');
    trigger.focus({preventScroll:true});
  }
  syncChoices();

  return {
    attach(view) {
      active = view;
      setPick(false);
      const {document,recording} = view;
      const lifetime = new AbortController();
      const listeners = {capture:true,signal:lifetime.signal};
      trigger.ownerDocument.addEventListener('keydown',escape,listeners);
      document.addEventListener('keydown',escape,listeners);
      document.addEventListener('selectionchange',()=>{
        if (mode !== 'reveal') return;
        const selection = document.getSelection();
        if (selection?.isCollapsed === false) reveal(selection.focusNode?.parentElement?.closest(rowSelector));
      },listeners);
      document.addEventListener('click',async event=>{
        const row = event.target.closest(rowSelector);
        const button = picking ? factIn(row) : mode === 'reveal' ? event.target.closest('.fact-copy') : null;
        if (!button) {
          if (mode === 'reveal') reveal(row);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const version = ++attempt;
        try {
          const read = liveFacts.get(button);
          const lines = read ? read() : JSON.parse(button.dataset.fact);
          const fields = lines.map(line=>line.replaceAll('\r','\\r').replaceAll('\n','\\n'));
          await copyText([recording,'Frametape fact',...fields].join('\n'));
        } catch {
          if (active === view && version === attempt) announce('Could not copy fact reference',2400);
          return;
        }
        if (active !== view || version !== attempt) return;
        if (picking) {
          setPick(false);
          trigger.focus({preventScroll:true});
        }
        clearSelection();
        announce('Fact reference copied',2200);
      },listeners);
      return ()=>{
        lifetime.abort();
        delete document.documentElement.dataset.factMode;
        if (active !== view) return;
        active = null;
        clearSelection();
        setPick(false);
        announce('');
      };
    },
  };
}
