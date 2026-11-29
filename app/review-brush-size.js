const minWidth=.001,maxWidth=.05;
export const strokeWidthPresets=[.001,.0035,.0075,.015,.03];

export function mountBrushSize({ink,button,pen,iconButton,mediaSize,read,write,persist,isBrush,isBusy}) {
  const doc=ink.ownerDocument,win=doc.defaultView;
  const picker=doc.createElement('div'), preview=doc.createElement('span');
  picker.className='brush-picker';
  picker.id='brush-size-picker';
  picker.setAttribute('popover','auto');
  picker.setAttribute('aria-label','Line width');
  preview.className='brush-preview';
  preview.hidden=true;
  preview.setAttribute('aria-hidden','true');
  ink.parentElement.append(preview);
  doc.body.append(picker);

  const legend=doc.createElement('div'), samples=doc.createElement('div'), controls=doc.createElement('div');
  legend.textContent='Line width';
  samples.className='brush-sizes';
  controls.className='brush-size-fields';
  const range=doc.createElement('input'), number=doc.createElement('input');
  range.type='range';
  range.min=minWidth;
  range.max=maxWidth;
  range.step='any';
  range.setAttribute('aria-label','Line width');
  number.type='number';
  number.step='0.1';
  number.setAttribute('aria-label','Line width in pixels');
  const units=doc.createElement('span');
  units.textContent='px';
  controls.append(range,number,units);
  const choices=strokeWidthPresets.map(value=>{
    const choice=doc.createElement('button'), dot=doc.createElement('span');
    choice.type='button';
    choice.append(dot);
    dot.style.setProperty('--sample',`${Math.round(3+8*Math.sqrt(value/maxWidth))}px`);
    choice.onclick=()=>{set(value);persist()};
    samples.append(choice);
    return choice;
  });
  picker.append(legend,samples,controls);
  iconButton(button,'size','Width','Line width');
  button.setAttribute('aria-controls',picker.id);
  for (const invoker of [button,pen]) invoker.setAttribute('popovertarget',picker.id);

  const shortSide=()=>Math.min(...mediaSize());
  let hover=null, pinch=null;
  const touches=new Map();
  function sync() {
    const width=read(), short=shortSide();
    range.value=width;
    if (doc.activeElement!==number) number.value=(width*short).toFixed(1);
    number.min=(minWidth*short).toFixed(1);
    number.max=(maxWidth*short).toFixed(1);
    for (const [index,choice] of choices.entries()) {
      choice.title=(strokeWidthPresets[index]*short).toFixed(1)+' px';
      choice.setAttribute('aria-label',choice.title);
      choice.setAttribute('aria-pressed',String(Math.abs(width-strokeWidthPresets[index])<.00005));
    }
    showPreview();
  }
  function showPreview() {
    preview.hidden=!hover||!isBrush()||isBusy();
    if (!preview.hidden) {
      const rect=ink.getBoundingClientRect();
      preview.style.left=hover[0]-rect.left+'px';
      preview.style.top=hover[1]-rect.top+'px';
      preview.style.setProperty('--brush-diameter',Math.max(2,read()*Math.min(rect.width,rect.height))+'px');
    }
  }
  function set(width) {
    if (!Number.isFinite(width)) { sync(); return; }
    write(Math.min(maxWidth,Math.max(minWidth,width)));
    sync();
  }
  range.oninput=()=>set(range.valueAsNumber);
  range.onchange=persist;
  number.onchange=()=>{set(number.valueAsNumber/shortSide());persist()};
  number.onkeydown=event=>{if(event.key==='Enter')number.blur()};
  function toggle(anchor=button) {
    if (picker.matches(':popover-open')) { picker.hidePopover(); return; }
    sync();
    const rect=anchor.getBoundingClientRect();
    picker.style.left=Math.max(8,Math.min(rect.right+8,win.innerWidth-216))+'px';
    picker.style.top=Math.max(8,Math.min(rect.top,win.innerHeight-151))+'px';
    picker.showPopover({source:anchor});
  }
  picker.addEventListener('toggle',()=>button.setAttribute('aria-expanded',String(picker.matches(':popover-open'))));
  button.setAttribute('aria-expanded','false');
  button.onclick=event=>{event.preventDefault();toggle()};

  const clearHover=()=>{ if(pinch)persist(); hover=null; pinch=null; touches.clear(); showPreview(); };
  function penHover(event) {
    if (event.pointerType!=='pen'||event.buttons) return;
    hover=[event.clientX,event.clientY];
    showPreview();
  }
  ink.addEventListener('pointerover',penHover);
  ink.addEventListener('pointermove',penHover);
  ink.addEventListener('pointerout',event=>{if(event.pointerType==='pen')clearHover()});
  ink.addEventListener('pointerdown',event=>{if(event.pointerType==='pen')clearHover()});
  const coordinates=event=>[event.clientX,event.clientY];
  function distance() {
    const [a,b]=touches.values();
    return Math.hypot(a[0]-b[0],a[1]-b[1]);
  }
  doc.addEventListener('pointerdown',event=>{
    if (event.target!==ink||event.pointerType!=='touch'||!hover||!isBrush()||isBusy()) return;
    touches.set(event.pointerId,coordinates(event));
    if (touches.size===2) pinch={distance:Math.max(8,distance()),width:read()};
    else pinch=null;
  },true);
  doc.addEventListener('pointermove',event=>{
    if (!touches.has(event.pointerId)) return;
    touches.set(event.pointerId,coordinates(event));
    if (pinch && !isBusy()) set(pinch.width*distance()/pinch.distance);
  },true);
  for (const type of ['pointerup','pointercancel']) doc.addEventListener(type,event=>{
    if (touches.delete(event.pointerId)&&pinch) { pinch=null; persist(); }
  },true);
  sync();
  return {sync,toggle};
}
