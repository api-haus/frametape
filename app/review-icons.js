const icons = {
  file:'M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6m-3-3v6',
  folder:'M3 7h7l2 2h9v11H3z M3 7V5h7l2 2h8v2',
  download:'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
  link:'M10 13a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-6-6l-2 2m3 4a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 6 6l2-2',
  unlink:'M4 4l16 16M9 8l3-3a4 4 0 0 1 6 6l-1 1m-5 4-2 2a4 4 0 0 1-6-6l2-2',
  refresh:'M20 7v5h-5M4 17v-5h5m10-2a7 7 0 0 0-12-4L4 9m1 5a7 7 0 0 0 12 4l3-3',
  data:'M4 4h16v16H4zM4 9h16M9 9v11',
  logout:'M10 4H4v16h6m5-12 4 4-4 4m-7-4h11',
  close:'m6 6 12 12M18 6 6 18',
  check:'m5 12 4 4 10-10',
  transform:'M7 4h10v16H7zM4 7v10m16-10v10M10 12h4m-2-2v4',
  rectangle:'M4 6h16v12H4z',
  ellipse:'M20 12a8 6 0 1 1-16 0 8 6 0 1 1 16 0z',
  pen:'m4 20 4-1 11-11-3-3L5 16zM14 7l3 3',
  arrow:'M4 19 19 4m-8 0h8v8',
  text:'M5 7V4h14v3M12 4v16m-4 0h8',
  erase:'m5 14 10-10 5 5L10 19H8zM9 10l6 6m-5 3h10',
  size:'M5 7h14M3 12h18M1 18h22',
  undo:'M9 5 4 10l5 5m-5-5h10a5 5 0 0 1 0 10h-3',
  redo:'m15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
  first:'M5 5v14m13-14L8 12l10 7z',
  back:'m15 5-9 7 9 7z',
  play:'m8 5 11 7-11 7z',
  pause:'M9 5v14m6-14v14',
  next:'m9 5 9 7-9 7z',
  last:'M19 5v14M6 5l10 7-10 7z',
  save:'M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-6h8v6',
  copy:'M8 8h12v12H8zM16 4H4v12',
  up:'m6 15 6-6 6 6',
  down:'m6 9 6 6 6-6',
  left:'m15 6-6 6 6 6',
  right:'m9 6 6 6-6 6',
  key:'M14 11a4 4 0 1 0-4-4l-7 7v5h5v-3h3v-3z M10 7h0',
};
const styles = `
button.icon-button { display:inline-flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; min-height:36px; padding:3px 7px; line-height:1.1; white-space:nowrap; }
button.icon-button svg { width:16px; height:16px; flex:none; fill:none; stroke:currentColor; stroke-width:1.65; stroke-linecap:round; stroke-linejoin:round; }
button.icon-button span { font-size:10px; }
button.icon-button[hidden] { display:none; }
button.icon-button svg[hidden] { display:none; }
@media(max-width:680px){button.icon-button{padding-inline:4px}button.icon-button span{font-size:9px}}
`;

export function iconButton(button, icon, label, title = label) {
  const doc = button.ownerDocument;
  if (!doc.getElementById('review-icon-style')) {
    const style = doc.createElement('style');
    style.id = 'review-icon-style';
    style.textContent = styles;
    doc.head.append(style);
  }
  if (!button.classList.contains('icon-button')) {
    button.classList.add('icon-button');
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span></span>';
  }
  if (button.dataset.icon !== icon) {
    button.dataset.icon = icon;
    button.querySelector('path').setAttribute('d', icons[icon]);
  }
  const text = button.lastElementChild;
  if (text.textContent !== label) text.textContent = label;
  button.title = title;
}
