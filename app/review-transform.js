const identity = [1, 0, 0, 1, 0, 0];
const radians = Math.PI / 180;
const handles = [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]];
const delta = (p,q) => [p[0]-q[0],p[1]-q[1]];
const magnitude = p => Math.hypot(...p);
const angle = (p,center) => Math.atan2(p[1]-center[1],p[0]-center[0]);
const clamp = (value,min,max) => Math.min(max,Math.max(min,value));

export const baseMark = mark => mark.mark === 'transform' ? mark.shape : mark;
export const markPoints = mark => mark.mark === 'stroke' ? mark.points : mark.mark === 'arrow' ? [mark.from,mark.to] : mark.mark === 'text' ? [mark.at] : [mark.a,mark.b];
export const mapPoint = ([a,b,c,d,e,f], [x,y]) => [a*x+c*y+e,b*x+d*y+f];
export const worldPoint = (mark, point) => mapPoint(mark.matrix || identity,point);
export function localPoint(mark, point) {
  if (!mark.matrix) return point;
  const [a,b,c,d,e,f] = mark.matrix, [x,y] = delta(point,[e,f]), determinant = a*d-b*c;
  return [(x*d-y*c)/determinant,(y*a-x*b)/determinant];
}
export function pixelMatrix([a,b,c,d,e,f], w, h) {
  return [a,b*h/w,c*w/h,d,e*w,f*h];
}

export function arrowheads(mark, w, h) {
  const {from, to, start_head = 'none', end_head = 'open'} = mark;
  const a = [from[0]*w, from[1]*h], b = [to[0]*w, to[1]*h];
  const direction = angle(b,a), length = .03*Math.min(w,h);
  return [[start_head,a,direction+Math.PI], [end_head,b,direction]]
    .filter(([kind]) => kind !== 'none')
    .map(([kind, tip, angle]) => {
      const wing = offset => [tip[0]-length*Math.cos(angle+offset), tip[1]-length*Math.sin(angle+offset)];
      return {kind, points:[wing(-.5),tip,wing(.5)]};
    });
}

function bounds(mark, w, h, ctx) {
  const short = Math.min(w,h), points = markPoints(mark);
  if (mark.mark === 'text') {
    const [x,y] = mark.at, size = (mark.size || .035) * short;
    ctx.save();
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    const width = Math.max(1,ctx.measureText(mark.text).width);
    ctx.restore();
    return {center:[x*w+width/2,y*h],w:width,h:size};
  }
  let l=Infinity, r=-Infinity, t=Infinity, b=-Infinity;
  for (const [x,y] of points) {
    l=Math.min(l,x*w); r=Math.max(r,x*w); t=Math.min(t,y*h); b=Math.max(b,y*h);
  }
  if (!points.length) return null;
  if (mark.mark === 'arrow') {
    for (const head of arrowheads(mark,w,h)) for (const [x,y] of head.points) {
      l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
    }
  }
  const min = Math.max(1,(mark.width || .0035)*short);
  return {center:[(l+r)/2,(t+b)/2],w:Math.max(min,r-l),h:Math.max(min,b-t)};
}

function axes({theta,crossAngle}) {
  return [[Math.cos(theta),Math.sin(theta)],[Math.cos(theta+crossAngle),Math.sin(theta+crossAngle)]];
}
function project([u,v],[x,y]) {
  const det=u[0]*v[1]-u[1]*v[0];
  return [(x*v[1]-y*v[0])/det,(u[0]*y-u[1]*x)/det];
}
function offset(p,u,x,v,y) {
  return [p[0]+u[0]*x+v[0]*y,p[1]+u[1]*x+v[1]*y];
}
function geometry(mark,w,h,ctx) {
  const source = bounds(baseMark(mark),w,h,ctx);
  if (!source) return null;
  const m=pixelMatrix(mark.matrix || identity,w,h);
  const theta=Math.atan2(m[1],m[0]);
  return {
    source,center:mapPoint(m,source.center),
    w:source.w*Math.hypot(m[0],m[1]),h:source.h*Math.hypot(m[2],m[3]),
    theta,crossAngle:Math.atan2(m[3],m[2])-theta,
  };
}
function transformed(mark,g,w,h) {
  const [u,v]=axes(g);
  const sx=g.w/g.source.w,sy=g.h/g.source.h;
  const a=u[0]*sx,b=u[1]*sx,c=v[0]*sy,d=v[1]*sy;
  const [x,y]=g.source.center;
  const e=g.center[0]-a*x-c*y,f=g.center[1]-b*x-d*y;
  return {mark:'transform',matrix:pixelMatrix([a,b,c,d,e,f],1/w,1/h),shape:baseMark(mark)};
}
function controls(g, unit, width, height) {
  const [u,v]=axes(g);
  const box=(x,y)=>offset(g.center,u,x*g.w/2,v,y*g.h/2);
  const candidates=[[0,-1],[0,1],[-1,0],[1,0]].map(([x,y])=>{
    const anchor=box(x,y);
    return {anchor,rotate:offset(anchor,u,x*28*unit,v,y*28*unit)};
  });
  const inset=12*unit;
  const handle=candidates.find(({rotate:[x,y]})=>x>=inset&&x<=width-inset&&y>=inset&&y<=height-inset) || candidates[0];
  return {box,pins:handles.map(([x,y])=>box(x,y)),...handle};
}

const degrees = value => (value%360+540)%360-180;
const valuesOf = g => ({x:g.center[0],y:g.center[1],w:g.w,h:g.h,angle:degrees(g.theta/radians)});
const groups = [
  ['Position',[['x','X','Center X in pixels'],['y','Y','Center Y in pixels']]],
  ['Size',[['w','W','Width in pixels'],['h','H','Height in pixels']]],
  ['Rotation',[['angle','Angle','Rotation in degrees']]],
];

export function mountTransform({ink,panel,iconButton,bindPointer,mediaSize,selection,read,find,pick,commit,pause,redraw,previewFrame}) {
  const doc=ink.ownerDocument, ctx=ink.getContext('2d');
  const fields={};
  let gesture=null, enabled=false, inspector=false, lock=true;
  try { lock=doc.defaultView.localStorage.getItem('review-transform-uniform')!=='false'; } catch {}
  const ratio=doc.createElement('button');
  ratio.type='button';
  ratio.id='transform-ratio';
  ratio.setAttribute('aria-label','Lock aspect ratio');
  const hint=doc.createElement('span'), empty=doc.createElement('span');
  hint.id='transform-hint';
  hint.textContent='Drag labels to adjust';
  empty.className='transform-empty';
  empty.textContent='Select an element to transform it';
  for (const [name,specs] of groups) {
    const group=doc.createElement('div');
    group.className='transform-group';
    group.setAttribute('role','group');
    group.setAttribute('aria-label',name);
    for (const [key,caption,description] of specs) {
      if (key==='h') group.append(ratio);
      addField(group,key,caption,description);
    }
    panel.append(group);
  }
  panel.append(hint,empty);
  ratio.onclick=()=>{
    lock=!lock;
    try { doc.defaultView.localStorage.setItem('review-transform-uniform',String(lock)); } catch {}
    updateRatio();
  };
  function updateRatio() {
    iconButton(ratio,lock?'link':'unlink','Ratio','Lock aspect ratio (Shift reverses while resizing on canvas)');
    ratio.setAttribute('aria-pressed',String(lock));
  }
  updateRatio();

  function selected() {
    const key=selection();
    if (!key) return null;
    const mark=read(key);
    if (!mark) return null;
    const [w,h]=mediaSize(),g=geometry(mark,w,h,ctx);
    return g && {selection:key,mark,g,w,h};
  }
  const point = (event,w,h) => {
    const rect=ink.getBoundingClientRect();
    return [(event.clientX-rect.left)*w/rect.width,(event.clientY-rect.top)*h/rect.height];
  };
  const unit = w => w / Math.max(ink.clientWidth,1);
  function target(active,p,kind) {
    const {g,w,h}=active,scale=unit(w),grips=controls(g,scale,w,h);
    const threshold=(kind==='touch'?16:9)*scale;
    if (magnitude(delta(p,grips.rotate))<=threshold) return 'rotate';
    let index=-1, closest=threshold;
    for (const [i,grip] of grips.pins.entries()) {
      const distance=magnitude(delta(p,grip));
      if (distance<closest) { index=i; closest=distance; }
    }
    if (index>=0) return index;
    const [x,y]=project(axes(g),delta(p,g.center));
    if (Math.abs(x)<=g.w/2 && Math.abs(y)<=g.h/2) return 'move';
    return null;
  }
  function adjusted({g:source,w,h},key,value) {
    const g={...source,center:[...source.center]},limit=Math.max(w,h)*16;
    if (key==='x'||key==='y') g.center[key==='x'?0:1]=clamp(value,-limit,limit);
    else if (key==='angle') g.theta=degrees(value)*radians;
    else {
      const other=key==='w'?'h':'w', sized=clamp(value,1,limit);
      if (lock) {
        const factor=clamp(sized/g[key],1/Math.min(g.w,g.h),limit/Math.max(g.w,g.h));
        g[other]*=factor;
        g[key]*=factor;
      } else g[key]=sized;
    }
    return g;
  }
  function finish(canceled) {
    const current=gesture;
    gesture=null;
    const next=current?.preview;
    const initial=next&&valuesOf(current.g);
    if (next&&!canceled&&selection()===current.selection&&read(current.selection)===current.mark &&
        Object.entries(valuesOf(next)).some(([key,value])=>Math.abs(value-initial[key])>1e-6)) {
      commit(current.selection,transformed(current.mark,next,current.w,current.h));
    } else redraw();
  }
  function addField(group,key,caption,description) {
    const field=doc.createElement('div'), handle=doc.createElement('label');
    const input=doc.createElement('input'), suffix=doc.createElement('span');
    field.className='transform-field';
    handle.className='transform-scrub';
    input.id='transform-'+key;
    input.type='number';
    input.inputMode='decimal';
    input.step='any';
    if (key==='w'||key==='h') input.min='1';
    input.setAttribute('aria-label',description);
    handle.htmlFor=input.id;
    handle.textContent=caption;
    handle.title='Drag to adjust. Shift moves faster. Alt makes finer adjustments.';
    suffix.textContent=key==='angle'?'°':'px';
    suffix.setAttribute('aria-hidden','true');
    field.append(handle,input,suffix);
    group.append(field);
    fields[key]=input;
    function change(value) {
      const active=selected();
      if (!active||!Number.isFinite(value)||gesture) { refresh(); return; }
      pause();
      gesture={...active,preview:adjusted(active,key,value)};
      finish(false);
    }
    let reverting=false;
    input.addEventListener('change',()=>{ if (!reverting) change(input.valueAsNumber); });
    input.addEventListener('blur',refresh);
    input.addEventListener('keydown',event=>{
      if (event.key==='Enter') input.blur();
      if (event.key==='Escape') {
        const g=selected()?.g;
        reverting=true;
        input.value=g?displayValue(valuesOf(g)[key]):'';
        input.blur();
        reverting=false;
        event.preventDefault();
      }
    });
    let start, scrubbed, previousX, amount;
    function slide(event) {
      const x=event.clientX;
      if (!scrubbed) {
        if (Math.abs(x-start)<(event.pointerType==='mouse'?3:6)) return;
        doc.activeElement?.blur();
        const active=selected();
        if (!active||gesture) return;
        pause();
        gesture={...active,scrub:key,preview:null};
        scrubbed=true;
        amount=valuesOf(active.g)[key];
        redraw();
      }
      if (gesture?.scrub!==key) return;
      const speed=event.altKey ? .1 : event.shiftKey ? 10 : 1;
      amount+=(x-previousX)*speed;
      previousX=x;
      const next=adjusted(gesture,key,amount);
      // Keep the scrub responsive when reversing direction at a size or position limit.
      if (key!=='angle') amount=valuesOf(next)[key];
      gesture.preview=next;
      previewFrame();
    }
    bindPointer(handle,{
      start(event) {
        start=previousX=event.clientX;
        scrubbed=false;
        event.preventDefault();
      },
      move:slide,
      finish(event,canceled) {
        if (gesture?.scrub!==key) return;
        if (!canceled) slide(event);
        finish(canceled);
      },
    },{documentEvents:true});
    handle.addEventListener('click',event=>{
      if (scrubbed) { scrubbed=false; event.preventDefault(); }
    });
  }
  const displayValue=value=>String(Math.round(value*10)/10);
  function refresh() {
    panel.hidden=!(enabled||inspector);
    if (panel.hidden) return;
    const current=selected(), g=gesture?.preview ?? current?.g;
    panel.toggleAttribute('data-selected',!!g);
    const values=g ? valuesOf(g) : {};
    for (const [key,input] of Object.entries(fields)) {
      input.disabled=!g;
      input.parentElement.toggleAttribute('data-scrubbing',gesture?.scrub===key);
      if (doc.activeElement!==input) input.value=g?displayValue(values[key]):'';
    }
    ratio.disabled=!g;
  }

  return {
    setActive(on) { enabled=on; refresh(); },
    setInspector(open) { inspector=open; refresh(); },
    refresh,
    get dragging() { return !!gesture; },
    preview(container,index) {
      return gesture?.preview && gesture.selection[0]===container && gesture.selection[1]===index
        ? transformed(gesture.mark,gesture.preview,gesture.w,gesture.h) : null;
    },
    start(event) {
      const [w,h]=mediaSize(),p=point(event,w,h);
      let active=selected(), action=active ? target(active,p,event.pointerType) : null;
      if (action===null) {
        pick(find([p[0]/w,p[1]/h]));
        active=selected();
        if (active) action='move';
      }
      if (active&&action!==null) gesture={...active,action,start:p,preview:null};
      redraw();
    },
    move(event) {
      if (!gesture) return;
      const {w,h,g,start,action}=gesture;
      const pos=point(event,w,h), d=delta(pos,start);
      if (!gesture.preview&&magnitude(d)<unit(w)*.6) return;
      const next={...g,center:[...g.center]};
      if (action==='move') next.center=[g.center[0]+d[0],g.center[1]+d[1]];
      else if (action==='rotate') {
        next.theta=g.theta+angle(pos,g.center)-angle(start,g.center);
        if (event.shiftKey) next.theta=Math.round(next.theta/(15*radians))*15*radians;
      } else {
        const [x,y]=handles[action],basis=axes(g),[u,v]=basis,limit=Math.max(w,h)*16;
        const [dx,dy]=project(basis,d);
        next.w=clamp(g.w+x*dx,1,limit);
        next.h=clamp(g.h+y*dy,1,limit);
        if (lock!==event.shiftKey) {
          const fx=next.w/g.w,fy=next.h/g.h;
          const factor=clamp(Math.abs(fx-1)>Math.abs(fy-1)?fx:fy,1/Math.min(g.w,g.h),limit/Math.max(g.w,g.h));
          next.w=g.w*factor; next.h=g.h*factor;
        }
        next.center=offset(g.center,u,x*(next.w-g.w)/2,v,y*(next.h-g.h)/2);
      }
      gesture.preview=next;
    },
    finish,
    cursor(event) {
      const active=selected();
      if (!active) return 'default';
      const action=target(active,point(event,active.w,active.h),event.pointerType);
      if (action==='rotate') return 'crosshair';
      if (action==='move') return 'move';
      if (action===null) return 'default';
      const [x,y]=handles[action],[u,v]=axes(active.g);
      const direction=offset([0,0],u,x,v,y);
      const octant=Math.round(Math.atan2(direction[1],direction[0])/(Math.PI/4));
      return ['ew-resize','nwse-resize','ns-resize','nesw-resize'][(octant+4)%4];
    },
    paint(canvasW,canvasH) {
      if (!enabled) return;
      const current=selected();
      if (!current) return;
      const {w,h}=current,g=gesture?.preview ?? current.g,grips=controls(g,unit(w),w,h);
      const px=([x,y])=>[x*canvasW/w,y*canvasH/h], dpr=canvasW/Math.max(ink.clientWidth,1);
      ctx.save();
      const outline='#c4dfea', shadow='#182124';
      const stroke=()=>{
        ctx.lineWidth=3*dpr;ctx.strokeStyle=shadow;ctx.stroke();
        ctx.lineWidth=dpr;ctx.strokeStyle=outline;ctx.stroke();
      };
      ctx.beginPath();
      for (const [index,corner] of [[-1,-1],[1,-1],[1,1],[-1,1]].entries()) {
        ctx[index?'lineTo':'moveTo'](...px(grips.box(...corner)));
      }
      ctx.closePath();stroke();
      ctx.beginPath();ctx.moveTo(...px(grips.anchor));ctx.lineTo(...px(grips.rotate));stroke();
      ctx.fillStyle=outline;
      ctx.strokeStyle=shadow;
      for (const grip of grips.pins) {
        const [x,y]=px(grip), size=7*dpr;
        ctx.fillRect(x-size/2,y-size/2,size,size);ctx.strokeRect(x-size/2,y-size/2,size,size);
      }
      ctx.beginPath();ctx.arc(...px(grips.rotate),5*dpr,0,Math.PI*2);ctx.fill();ctx.stroke();
      const [x,y]=px(g.center), radius=4*dpr;
      ctx.beginPath();ctx.moveTo(x-radius,y);ctx.lineTo(x+radius,y);ctx.moveTo(x,y-radius);ctx.lineTo(x,y+radius);stroke();
      ctx.restore();
    },
  };
}
