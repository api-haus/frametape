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
    const [a,z] = points.map(([x,y])=>[x*w,y*h]), direction = angle(z,a);
    for (const offset of [-.5,.5]) {
      const x=z[0]-short*.03*Math.cos(direction+offset), y=z[1]-short*.03*Math.sin(direction+offset);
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
function controls(g, unit, height) {
  const [u,v]=axes(g);
  const box=(x,y)=>offset(g.center,u,x*g.w/2,v,y*g.h/2);
  const top=box(0,-1), bottom=box(0,1);
  const above=offset(top,u,0,v,-26*unit), below=offset(bottom,u,0,v,26*unit);
  const flip=(above[1]<10*unit||above[1]>height-10*unit) && below[1]>=10*unit && below[1]<=height-10*unit;
  return {box,pins:handles.map(([x,y])=>box(x,y)),anchor:flip?bottom:top,rotate:flip?below:above};
}

export function mountTransform({ink,panel,iconButton,mediaSize,read,find,pick,commit,erase,redraw}) {
  const doc=ink.ownerDocument, ctx=ink.getContext('2d');
  const fields={};
  let selection=null, gesture=null, enabled=false, lock=true;
  try { lock=doc.defaultView.localStorage.getItem('review-transform-uniform')!=='false'; } catch {}
  for (const [key,name,description] of [['x','X','Center X in pixels'],['y','Y','Center Y in pixels'],['w','W','Width in pixels'],['h','H','Height in pixels'],['angle','Angle','Rotation in degrees']]) {
    const label=doc.createElement('label'), input=doc.createElement('input');
    label.textContent=name;
    input.type='number';
    input.step='any';
    if (key==='w'||key==='h') input.min='1';
    input.setAttribute('aria-label',description);
    input.title=description;
    input.addEventListener('change',()=>change(key,input.valueAsNumber));
    input.addEventListener('keydown',event=>{if(event.key==='Enter')input.blur()});
    label.append(input);
    panel.append(label);
    fields[key]=input;
  }
  const ratio=doc.createElement('button');
  ratio.type='button';
  panel.append(ratio);
  ratio.onclick=()=>{
    lock=!lock;
    try { doc.defaultView.localStorage.setItem('review-transform-uniform',String(lock)); } catch {}
    updateRatio();
  };
  function updateRatio() {
    iconButton(ratio,lock?'link':'unlink','Ratio','Lock aspect ratio (Shift temporarily reverses)');
    ratio.setAttribute('aria-pressed',String(lock));
  }
  updateRatio();

  function selected() {
    if (!enabled||!selection) return null;
    const mark=read(selection);
    if (!mark) return null;
    const [w,h]=mediaSize(),g=geometry(mark,w,h,ctx);
    return g && {mark,g,w,h};
  }
  const point = (event,w,h) => {
    const rect=ink.getBoundingClientRect();
    return [(event.clientX-rect.left)*w/rect.width,(event.clientY-rect.top)*h/rect.height];
  };
  const unit = w => w / Math.max(ink.clientWidth,1);
  function target(active,p,kind) {
    const {g,w,h}=active,scale=unit(w),grips=controls(g,scale,h);
    const threshold=(kind==='touch'?14:9)*scale;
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
  function change(key,value) {
    const active=selected();
    if (!active||!Number.isFinite(value)||gesture) { refresh(); return; }
    const {mark,g,w,h}=active,limit=Math.max(w,h)*16;
    if (key==='x'||key==='y') g.center[key==='x'?0:1]=clamp(value,-limit,limit);
    else if (key==='angle') g.theta=((value%360+540)%360-180)*radians;
    else {
      const other=key==='w'?'h':'w', sized=clamp(value,1,limit);
      if (lock) {
        const factor=clamp(sized/g[key],1/Math.min(g.w,g.h),limit/Math.max(g.w,g.h));
        g[other]*=factor;
        g[key]*=factor;
      } else g[key]=sized;
    }
    commit(selection,transformed(mark,g,w,h));
  }
  function refresh() {
    panel.hidden=!enabled;
    if (!enabled) return;
    const current=selected(), g=gesture?.preview ?? current?.g;
    const values=g ? {x:g.center[0],y:g.center[1],w:g.w,h:g.h,angle:((g.theta/radians%360+540)%360)-180} : {};
    for (const [key,input] of Object.entries(fields)) {
      input.disabled=!g;
      if (doc.activeElement!==input) input.value=g?String(Math.round(values[key]*10)/10):'';
    }
    ratio.disabled=!g;
  }

  return {
    setActive(on) { if (!on) selection=null; enabled=on; refresh(); },
    clear() { selection=null; },
    remove() {
      if (!selected()) return false;
      const key=selection;
      selection=null;
      erase(key);
      return true;
    },
    refresh,
    get dragging() { return !!gesture; },
    preview(container,index) {
      return gesture?.preview && selection[0]===container && selection[1]===index
        ? transformed(gesture.mark,gesture.preview,gesture.w,gesture.h) : null;
    },
    start(event) {
      const [w,h]=mediaSize(),p=point(event,w,h);
      let active=selected(), action=active ? target(active,p,event.pointerType) : null;
      if (action===null) {
        selection=find([p[0]/w,p[1]/h]);
        pick(selection);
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
    finish(canceled) {
      const current=gesture;
      gesture=null;
      if (current?.preview&&!canceled) commit(selection,transformed(current.mark,current.preview,current.w,current.h));
      else redraw();
    },
    cursor(event) {
      const active=selected();
      if (!active) return 'default';
      const action=target(active,point(event,active.w,active.h),event.pointerType);
      return action==='rotate'?'crosshair':action==='move'?'move':action===null?'default':
        ['nwse-resize','ns-resize','nesw-resize','ew-resize','nwse-resize','ns-resize','nesw-resize','ew-resize'][action];
    },
    paint(canvasW,canvasH) {
      const current=selected();
      if (!current) return;
      const {w,h}=current,g=gesture?.preview ?? current.g,grips=controls(g,unit(w),h);
      const px=([x,y])=>[x*canvasW/w,y*canvasH/h], dpr=canvasW/Math.max(ink.clientWidth,1);
      ctx.save();
      ctx.lineWidth=dpr;
      ctx.strokeStyle='#ffb53d';ctx.fillStyle='#101216';
      ctx.beginPath();
      for (const [index,corner] of [[-1,-1],[1,-1],[1,1],[-1,1]].entries()) {
        ctx[index?'lineTo':'moveTo'](...px(grips.box(...corner)));
      }
      ctx.closePath();ctx.stroke();
      ctx.beginPath();ctx.moveTo(...px(grips.anchor));ctx.lineTo(...px(grips.rotate));ctx.stroke();
      for (const grip of grips.pins) {
        const [x,y]=px(grip), size=8*dpr;
        ctx.fillRect(x-size/2,y-size/2,size,size);ctx.strokeRect(x-size/2,y-size/2,size,size);
      }
      ctx.beginPath();ctx.arc(...px(grips.rotate),4*dpr,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.restore();
    },
  };
}
