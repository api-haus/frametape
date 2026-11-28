import {baseMark} from './review-transform.js';

const kinds = {
  rectangle: ['rectangle', 'Box'],
  ellipse: ['ellipse', 'Oval'],
  stroke: ['pen', 'Stroke'],
  arrow: ['arrow', 'Arrow'],
  text: ['text', 'Text'],
};

export const colourHex = rgb => '#' + rgb.map(value => value.toString(16).padStart(2, '0')).join('');
export const colourRgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));

// Entries arrive in front-to-back order. Keys are scoped to the current annotation document.
export function mountOutliner({list, empty, iconButton, pick, defaultColour}) {
  const doc = list.ownerDocument;
  let previous = [], previousSelection, rows = new Map();
  return {
    render(entries, selected) {
      if (entries.length === previous.length && entries.every(({key, mark}, i) =>
        key === previous[i].key && mark === previous[i].mark) && selected === previousSelection) return;
      const next = new Map();
      entries.forEach(({key, mark}, i) => {
        const shape = baseMark(mark), [icon, kind] = kinds[shape.mark];
        let row = rows.get(key);
        if (!row) {
          const item = doc.createElement('li'), button = doc.createElement('button');
          item.append(button);
          button.type = 'button';
          button.onclick = () => pick(key);
          row = {item, button};
        }
        const name = shape.mark === 'text' ? shape.text : kind + ' ' + (entries.length - i);
        iconButton(row.button, icon, name);
        row.button.setAttribute('aria-pressed', String(selected === key));
        row.button.style.setProperty('--object-ink', colourHex(shape.colour ?? defaultColour));
        next.set(key, row);
      });
      for (const [key, row] of rows) if (!next.has(key)) row.item.remove();
      let item = list.firstChild;
      for (const row of next.values()) {
        if (item === row.item) item = item.nextSibling;
        else list.insertBefore(row.item, item);
      }
      const active = next.get(selected);
      if (active && selected !== previousSelection) {
        const row = active.item.getBoundingClientRect(), view = list.getBoundingClientRect();
        list.scrollTop += Math.min(0, row.top - view.top) + Math.max(0, row.bottom - view.bottom);
      }
      rows = next;
      previous = entries;
      previousSelection = selected;
      empty.hidden = entries.length > 0;
    },
  };
}

// The inspector sends a patch for the mark it last rendered. The editor owns history and writes.
export function mountMarkProperties({panel, heading, removeButton, defaults, mediaSize, write, remove}) {
  const doc = panel.ownerDocument;
  let current, short, group, fields = [];
  removeButton.onclick = () => remove(current);
  function section(title) {
    group = doc.createElement('fieldset');
    if (title) {
      const legend = doc.createElement('legend');
      legend.textContent = title;
      group.append(legend);
    }
    panel.append(group);
  }
  function field(caption, tag, attributes, read, patch, unit) {
    const label = doc.createElement('label'), input = Object.assign(doc.createElement(tag), attributes);
    const name = doc.createElement('span');
    name.textContent = caption;
    label.className = 'object-field';
    label.append(name, input);
    group.append(label);
    if (unit) {
      const suffix = doc.createElement('span');
      suffix.className = 'object-unit';
      suffix.textContent = unit;
      suffix.setAttribute('aria-hidden', 'true');
      label.append(suffix);
      input.setAttribute('aria-label', caption + (unit === 'px' ? ' in pixels' : ' in percent'));
    }
    const sync = shape => {
      if (input.type === 'checkbox') input.checked = read(shape);
      else input.value = read(shape);
    };
    fields.push(sync);
    input.onchange = () => {
      if (!current) return;
      const update = patch(input, baseMark(current));
      if (update) write(current, update);
      if (current) sync(baseMark(current));
    };
    if (input.type === 'number' || input.type === 'text') input.onkeydown = event => {
      if (event.key === 'Enter') input.blur();
    };
    return input;
  }
  function colour(caption, key, fallback, toggle) {
    const read = shape => colourHex(shape[key] ?? fallback(shape));
    const input = field(caption, 'input', {type:'text', spellcheck:false, maxLength:7}, read,
      input => /^#?[0-9a-f]{6}$/i.test(input.value) ? {[key]:colourRgb('#'+input.value.slice(-6))} : null);
    const row = doc.createElement('div'), swatch = doc.createElement('input'), label = input.parentElement;
    row.className = 'object-colour';
    swatch.type = 'color';
    swatch.setAttribute('aria-label', caption + ' picker');
    label.replaceWith(row);
    row.append(label, swatch);
    if (toggle) {
      row.classList.add('object-fill');
      row.prepend(toggle.parentElement);
      input.setAttribute('aria-label', caption);
      label.firstElementChild.hidden = true;
    }
    swatch.onchange = () => { input.value = swatch.value; input.onchange(); };
    fields.push(shape => {
      swatch.value = read(shape);
      input.disabled = swatch.disabled = key === 'fill' && !shape.fill;
    });
  }
  const number = (caption, unit, attributes, read, patch) => field(caption, 'input',
    {type:'number', ...attributes}, read, (input, shape) => input.validity.valid && Number.isFinite(input.valueAsNumber)
      ? patch(input.valueAsNumber, shape) : null, unit);
  function options(caption, values, read, patch) {
    const select = field(caption, 'select', {}, read, (input, shape) => patch(input.value, shape));
    for (const [value, name] of values) select.add(new doc.defaultView.Option(name, value));
  }
  function controls(kind) {
    panel.replaceChildren();
    fields = [];
    const text = kind === 'text', key = text ? 'size' : 'width';
    section(text ? '' : 'Stroke');
    if (text) {
      field('Text', 'textarea', {rows:2}, shape => shape.text,
        input => input.value.trim() ? {text:input.value.trim()} : null);
    }
    colour('Colour', 'colour', () => defaults.colour);
    number(text ? 'Size' : 'Width', 'px', {min:0.01, step:'any'},
      shape => Number(((shape[key] ?? defaults[key]) * short).toFixed(2)),
      value => Number.isFinite(Math.fround(value / short)) ? {[key]:value / short} : null);
    if (text) return;
    const style = (shape, values) => ({style:{...shape.style, ...values}});
    options('Pattern', [['solid', 'Solid'], ['dashed', 'Dashed']],
      shape => shape.style?.dashed ? 'dashed' : 'solid',
      (value, shape) => style(shape, {dashed:value === 'dashed'}));
    if (kind === 'arrow') {
      section('Arrowheads');
      const heads = [['none', 'None'], ['open', 'Open'], ['triangle', 'Triangle']];
      for (const [caption, key, fallback] of [['Start','start_head','none'], ['End','end_head','open']]) {
        options(caption, heads, shape => shape[key] ?? fallback, value => ({[key]:value}));
      }
    }
    section('');
    if (kind === 'rectangle' || kind === 'ellipse') {
      const toggle = field('Fill', 'input', {type:'checkbox'}, shape => !!shape.fill,
        (input, shape) => ({fill:input.checked ? shape.colour ?? defaults.colour : undefined}));
      colour('Fill colour', 'fill', shape => shape.colour ?? defaults.colour, toggle);
    }
    number('Ink opacity', '%', {min:0, max:100, step:1}, shape => shape.style?.opacity ?? 100,
      (value, shape) => style(shape, {opacity:value}));
  }
  return {
    render(mark) {
      const size = Math.min(...mediaSize());
      if (current === mark && short === size) return;
      const shape = mark && baseMark(mark);
      if (shape && (!current || baseMark(current).mark !== shape.mark)) controls(shape.mark);
      current = mark;
      short = size;
      heading.textContent = shape ? kinds[shape.mark][1] + ' properties' : 'Properties';
      removeButton.hidden = !shape;
      if (shape) for (const sync of fields) sync(shape);
    },
  };
}
