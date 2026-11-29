import {baseMark} from './review-transform.js';
import {strokeWidthPresets} from './review-brush-size.js';

const kinds = {
  rectangle: ['rectangle', 'Box'],
  ellipse: ['ellipse', 'Oval'],
  stroke: ['pen', 'Stroke'],
  arrow: ['arrow', 'Arrow'],
  text: ['text', 'Text'],
};

export const colourHex = rgb => '#' + rgb.map(value => value.toString(16).padStart(2, '0')).join('');
export const colourRgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));

const line = '<path d="M3 8h22"/>';
const strokePatterns = [
  {value:'dotted', name:'Dotted', dash:[0.1, 3]},
  {value:'dashed', name:'Dashed', dash:[3, 2]},
  {value:'solid', name:'Solid'},
].map(pattern => ({
  ...pattern,
  glyph: pattern.dash ? `<path d="M3 8h22" stroke-dasharray="${pattern.dash.map(length => length * 1.65).join(' ')}"/>` : line,
}));
const [dotted, dashed, solid] = strokePatterns;
const strokePattern = style => style?.dotted ? dotted : style?.dashed ? dashed : solid;
export const strokeDash = (style, width) => strokePattern(style).dash?.map(length => length * width);
const arrowheadChoices = [
  {value:'none', name:'None', glyph:line},
  {value:'open', name:'Open', glyph:`${line}<path d="m18 3 7 5-7 5"/>`},
  {value:'triangle', name:'Triangle', glyph:'<path d="M3 8h14"/><path d="m16 3 9 5-9 5Z" fill="currentColor"/>'},
];
const strokeWidths = strokeWidthPresets.map((value, index) => ({
  value, name:short => (value * short).toFixed(2) + ' px',
  glyph:`<path d="M4 8h20" stroke-width="${1 + index}"/>`,
}));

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
    const sync = shape => { input.value = read(shape); };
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
  function colour(caption, key, fallback) {
    const read = shape => colourHex(shape[key] ?? fallback(shape));
    const input = field(caption, 'input', {type:'text', spellcheck:false, maxLength:7}, read,
      input => /^#?[0-9a-f]{6}$/i.test(input.value) ? {[key]:colourRgb('#'+input.value.slice(-6))} : null);
    const row = doc.createElement('div'), swatch = doc.createElement('input'), label = input.parentElement;
    row.className = 'object-colour';
    swatch.type = 'color';
    swatch.setAttribute('aria-label', caption + ' picker');
    label.replaceWith(row);
    row.append(label, swatch);
    swatch.onchange = () => { input.value = swatch.value; input.onchange(); };
    fields.push(shape => {
      swatch.value = read(shape);
      row.hidden = input.disabled = swatch.disabled = key === 'fill' && !shape.fill;
    });
  }
  const number = (caption, unit, attributes, read, patch) => field(caption, 'input',
    {type:'number', ...attributes}, read, (input, shape) => input.validity.valid && Number.isFinite(input.valueAsNumber)
      ? patch(input.valueAsNumber, shape) : null, unit);
  function choices(name, options, read, patch, {caption = name, mirror = false} = {}) {
    const row = doc.createElement('div'), set = doc.createElement('div');
    row.className = 'object-field';
    set.className = 'object-choices';
    set.setAttribute('role','radiogroup');
    set.setAttribute('aria-label',name);
    set.toggleAttribute('data-mirror',mirror);
    if (caption) {
      const text = doc.createElement('span');
      text.textContent = caption;
      row.append(text);
    } else row.classList.add('object-field-wide');
    row.append(set);
    group.append(row);

    const controls = options.map(({value, name:label, glyph}) => {
      const tile = doc.createElement('label'), input = doc.createElement('input');
      input.type = 'radio';
      input.name = panel.id + '-' + name;
      input.value = value;
      tile.append(input);
      tile.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 28 16" aria-hidden="true">${glyph}</svg>`);
      set.append(tile);
      return {tile, input, value, label};
    });
    const sync = shape => {
      const selected = read(shape);
      for (const {tile,input,value,label} of controls) {
        input.checked = value === selected;
        tile.title = typeof label === 'function' ? label(short) : label;
        input.setAttribute('aria-label',tile.title);
      }
    };
    fields.push(sync);
    for (const {input,value} of controls) input.onchange = () => {
      if (!current || !input.checked) return;
      write(current, patch(value, baseMark(current)));
      if (current) sync(baseMark(current));
    };
  }
  function controls(kind) {
    panel.replaceChildren();
    fields = [];
    const text = kind === 'text', key = text ? 'size' : 'width';
    if (kind === 'arrow') {
      section('Arrowheads');
      choices('Start arrowhead', arrowheadChoices, shape => shape.start_head ?? 'none',
        value => ({start_head:value}), {caption:'Start', mirror:true});
      choices('End arrowhead', arrowheadChoices, shape => shape.end_head ?? 'open',
        value => ({end_head:value}), {caption:'End'});
    }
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
    choices('Width presets', strokeWidths,
      shape => strokeWidthPresets.find(value => Math.abs(value - (shape.width ?? defaults.width)) < 1e-8),
      value => ({width:value}), {caption:''});
    choices('Pattern', strokePatterns, shape => strokePattern(shape.style).value,
      (value, shape) => style(shape, {dashed:value === 'dashed', dotted:value === 'dotted' || undefined}));
    section('');
    if (kind === 'rectangle' || kind === 'ellipse') {
      const outline = kind === 'rectangle' ? 'rect x="7" y="3" width="14" height="10" rx="1"' :
        'ellipse cx="14" cy="8" rx="7" ry="5"';
      choices('Fill', [
        {value:false, name:'No fill', glyph:`<${outline}/>`},
        {value:true, name:'Solid fill', glyph:`<${outline} fill="currentColor"/>`},
      ], shape => !!shape.fill,
      (value, shape) => ({fill:value ? shape.colour ?? defaults.colour : undefined}));
      colour('Fill colour', 'fill', shape => shape.colour ?? defaults.colour);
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
