import {percentile, summarizeRange} from './performance-data.js';
import {timelineGestures,timelineViewport} from './timeline-viewport.js';
import {factButton,escapeHTML as text} from './review-facts.js';

const TARGET_MS = 1000 / 60;
const CHART_LEFT = 45, CHART_RIGHT = 11;
const HOST_THREAD = 'Host callback thread';
const SPAN_PREVIEW = 10;
const MIN_FOLD_SPANS = 4;
const COMPOUND_LIMIT = 5;
const ms = value => value == null ? 'Unavailable' : value.toFixed(2)+' ms';
const timingBar = (duration,extent,start=0) => Number.isFinite(extent) && extent>0
  ? `<i class="perf-span" aria-hidden="true">${Number.isFinite(duration) && duration>0
    ? `<i style="left:${start/extent*100}%;width:${duration/extent*100}%"></i>` : ''}</i>`
  : '<i></i>';

function distributeFolds(counts, available, folds=counts.map(()=>0)) {
  for (; available>0; available--) {
    let best = -1, largest = SPAN_PREVIEW;
    for (const [index,count] of counts.entries()) {
      const remaining = count-folds[index]*SPAN_PREVIEW;
      if (remaining>largest) {
        largest = remaining;
        best = index;
      }
    }
    if (best===-1) break;
    folds[best]++;
  }
  return folds;
}

export function mountPerformance({overview,detail,showDetail,data,seek,bindPointer}) {
  const doc = overview.ownerDocument, win = doc.defaultView;
  const frames = data.frames;
  const whole = frames.length - 1;
  const view = timelineViewport(frames.length);
  let start = 0, end = whole, current = 0, fitSelection = false, active = false, inspecting = false, playing = false;
  let selectedPass = null, selectedOccurrence = 0, selectedThread = false, drag = null, chart = null;
  let summary;
  let loaded = false, pending = false, loadError = false, contextRequest, paint = 0, chartPaint = 0;
  let factPointer = null, factRenderPending = false;
  const loadRequest = new AbortController();
  const contexts = new Map();
  const groups = new Set(['cpu','host','graph','gpu','context']);

  overview.innerHTML = `
    <div class="perf-heading">
      <h2>Recorded frame cadence</h2>
      <div class="perf-range">
        <form class="perf-range">
          <label>From <input name="start" type="number" min="0" max="${whole}" required></label>
          <label>to <input name="end" type="number" min="0" max="${whole}" required></label>
          <button class="review-action">Apply range</button>
        </form>
        <button type="button" class="review-action" data-zoom>Zoom to range</button>
        <button type="button" class="review-action" data-whole>Whole take</button>
      </div>
    </div>
    <dl class="perf-stats"></dl>
    <div class="perf-chart" role="group" tabindex="0" aria-label="Cadence by source frame. Arrow keys step. Enter inspects the current frame. Drag to select a range. Plus and minus zoom. Zero fits the whole take.">
      <canvas aria-hidden="true"></canvas><i class="perf-brush" hidden></i><i class="perf-cursor" hidden></i>
    </div>
    <div class="perf-key">
      <small><i class="perf-reference"></i>16.67 ms · 60 Hz reference</small>
      <small><i class="perf-gpu-key"></i>GPU sampled</small>
      <small><i class="perf-picture-key"></i>Captured picture</small>
      <small>Drag to select a range · Click to inspect a frame</small>
    </div>
    <p class="perf-loading" role="status" hidden></p>
    <div class="perf-rank">
      <section><h2>CPU threads</h2><div data-cpu-rank></div></section>
      <section><h2>GPU passes</h2><div data-gpu-rank></div></section>
    </div>`;
  const find = selector => overview.querySelector(selector);
  const rangeForm = find('form'), zoom = find('[data-zoom]'), reset = find('[data-whole]');
  const chartSurface = find('.perf-chart'), canvas = find('canvas');
  const cursor = find('.perf-cursor'), brush = find('.perf-brush');
  const cpuRank = find('[data-cpu-rank]'), gpuRank = find('[data-gpu-rank]'), status = find('.perf-loading');

  function marker() {
    if (!chart) return;
    cursor.hidden = view.x(current+.5)<0 || view.x(current+.5)>1;
    cursor.style.left = chart.x(current + .5)+'px';
  }

  function drawChart() {
    const width = chartSurface.clientWidth, height = chartSurface.clientHeight;
    if (!active || width<=CHART_LEFT+CHART_RIGHT || !height || !frames.length) {
      chart=null;
      cursor.hidden=true;
      return;
    }
    const ratio = win.devicePixelRatio || 1, left = CHART_LEFT, right = width - CHART_RIGHT, top = 8, base = height - 36;
    const first = view.first, last = view.last;
    const dx = (right - left) / view.span;
    const x = index => left + view.x(index)*(right-left);
    chart = {x,left,right};
    canvas.width = Math.round(width*ratio);
    canvas.height = Math.round(height*ratio);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio,0,0,ratio,0,0);
    let peak = TARGET_MS;
    for (let index=first; index<=last; index++) peak = Math.max(peak,frames[index].interval);
    const spacing = Math.max(5,Math.ceil(peak / 4 / 5)*5);
    const limit = spacing*4;
    const y = value => base - value/limit*(base-top);
    const selectionLeft = Math.max(left,x(start)), selectionRight = Math.min(right,x(end+1));
    if (selectionLeft < selectionRight && (selectionLeft>left || selectionRight<right)) {
      ctx.fillStyle = '#392f47';
      ctx.fillRect(selectionLeft,top,selectionRight-selectionLeft,base-top+15);
    }
    ctx.font = '11px system-ui';
    for (let value=0; value<=limit; value+=spacing) {
      const line = y(value);
      ctx.fillStyle = '#3b3945';
      ctx.fillRect(left,line,right-left,1);
      ctx.fillStyle = '#bfb7c6';
      ctx.textAlign = 'right';
      ctx.fillText(value+' ms',left-5,line+4);
    }
    ctx.save(); ctx.beginPath(); ctx.rect(left,0,right-left,height); ctx.clip();
    const thickness = Math.max(.7,dx*.75);
    for (let index=first; index<=last; index++) {
      const frame = frames[index], at = x(index);
      ctx.fillStyle = index < start || index > end ? '#62586b' : frame.interval > TARGET_MS ? '#cda779' : '#857e9b';
      const top = y(frame.interval);
      ctx.fillRect(at,top,thickness,Math.max(1,base-top));
      if (frame.gpu) {
        ctx.fillStyle = '#ac98ce';
        ctx.fillRect(at,base+4,Math.max(1,dx),4);
      }
      if (frame.picture != null) {
        ctx.fillStyle = '#b4dcca';
        ctx.fillRect(at,base+11,Math.max(1,dx),3);
      }
    }
    ctx.setLineDash([5,5]);
    ctx.strokeStyle = '#ddbb8b';
    ctx.beginPath();
    ctx.moveTo(left,y(TARGET_MS));
    ctx.lineTo(right,y(TARGET_MS));
    ctx.stroke();
    ctx.restore();
    const ticks = Math.min(last-first+1,width<510?4:7);
    ctx.fillStyle = '#bfb7c6';
    for (let mark=0; mark<ticks; mark++) {
      const index = first + Math.round(mark*(last-first)/Math.max(1,ticks-1));
      ctx.textAlign = mark===0?'left':mark===ticks-1?'right':'center';
      ctx.fillText(index,Math.max(left,Math.min(right,x(index+.5))),height-5);
    }
    marker();
  }
  const resize = new win.ResizeObserver(drawChart);
  resize.observe(chartSurface);

  function rank() {
    const count = end - start + 1;
    const coverage = observed => observed+'/'+count;
    const cite = (label,value,source) => factButton({scope:`Performance · Source frames ${start}–${end}`,label,value,source});
    const line = (label,value,source) => `<p data-fact-row>${text(label)} · ${text(value)}${cite(label,value,source)}</p>`;
    const statistic = (label,value,source) => `<div data-fact-row><dt>${label}</dt><dd>${value}</dd>${value==='—'?'':cite(label,value,source)}</div>`;
    const {cadence} = summary;
    find('.perf-stats').innerHTML =
      statistic('Median',ms(percentile(cadence,.50)),'Timeline · duration_ns') +
      statistic('p95',ms(percentile(cadence,.95)),'Timeline · duration_ns') +
      statistic('p99',ms(percentile(cadence,.99)),'Timeline · duration_ns') +
      statistic('Cadence samples',coverage(cadence.length),'Timeline') +
      statistic('CPU execution samples',loaded?coverage(summary.cpuFrames):'—','Frame telemetry · callback_thread_cpu_ns') +
      statistic('GPU pass samples',loaded?coverage(summary.gpuFrames):'—','GPU pass timing') +
      statistic('Captured pictures',coverage(summary.pictures),'Timeline · video_frame');

    status.hidden = !pending && !loadError;
    status.textContent = loadError ? 'Timing channels could not be loaded. Reopen Performance to retry.' : 'Loading timing channels…';
    const row = (label,mean,observed,button,measure,source) => `<tr data-fact-row><td><button type="button" class="perf-row" ${button}>${text(label)}</button></td>
      <td>${mean.toFixed(2)}</td><td>${coverage(observed)}</td><td>${cite(label,`${ms(mean)} ${measure} · ${coverage(observed)} frames`,source)}</td></tr>`;
    const table = (work,measure,rows) => `<table><thead><tr><th>${work}</th><th>${measure} (ms)</th><th>Coverage</th><th aria-label="Reference"></th></tr></thead><tbody>${rows}</tbody></table>`;
    const peak = (reading,index) => `<span class="perf-neighbor" data-fact-row><button type="button" class="review-action" data-frame="${index}">Open highest ${reading} · frame ${index}</button>`+
      cite('Highest '+reading,`Source frame ${index}`)+'</span>';
    const thread = summary.cpuPeak ? table('Thread','Mean on-CPU',row(HOST_THREAD,summary.cpuMean,summary.cpuFrames,
      `data-thread aria-pressed="${selectedThread}"`,'mean on-CPU','Frame telemetry · callback_thread_cpu_ns')) +
      (selectedThread ? peak('on-CPU',summary.cpuPeak.index) : '') : line('CPU execution','Unavailable in this range');
    cpuRank.innerHTML = loaded ? thread : '';
    const showMore = gpuRank.querySelector('details')?.open;
    const passRows = items=>items.map(pass=>row(pass.name,pass.mean,pass.count,
      `data-rank-pass="${text(pass.name)}" aria-pressed="${selectedPass===pass.name}"`,
      'mean duration','GPU pass timing · sum of matching passes per sampled frame')).join('');
    const selected = summary.passes.find(pass=>pass.name===selectedPass);
    const gpuDetails = selected ? line(selected.name,`${coverage(selected.count)} frames`) + peak('cost',selected.peak.index)
      : selectedPass ? line(selectedPass,'Unsampled in this range') : '';
    gpuRank.innerHTML = !loaded ? '' : summary.gpuFrames === 0 ? line('GPU passes','Unsampled in this range') + gpuDetails :
      line('GPU extent median',summary.extentFrames ? ms(summary.medianExtent)+' · '+coverage(summary.extentFrames)+' frames' : 'Unavailable · Pass durations recorded','GPU pass timing · Timed extent') +
      gpuDetails + table('Pass','Mean duration',passRows(summary.passes.slice(0,3))) +
      (summary.passes.length>3 ? `<details${showMore?' open':''}><summary>More passes (${summary.passes.length-3})</summary>${table('Pass','Mean duration',passRows(summary.passes.slice(3)))}</details>` : '');
  }

  function setRange(a,b) {
    start = Math.min(a,b); end = Math.max(a,b);
    if (fitSelection) {
      view.fit(start,end);
      fitSelection=!view.full;
    }
    summary = summarizeRange(frames,start,end);
    rangeForm.elements.start.value = start;
    rangeForm.elements.end.value = end;
    drawZoom();
    rank();
    drawChart();
  }
  function drawZoom() {
    reset.disabled = zoom.disabled = start===0 && end===whole && view.full;
    zoom.textContent = view.full ? 'Zoom to range' : 'Show full chart';
    zoom.setAttribute('aria-pressed',!view.full);
  }
  rangeForm.addEventListener('submit',event=>{
    event.preventDefault();
    if (rangeForm.reportValidity()) setRange(rangeForm.elements.start.valueAsNumber,rangeForm.elements.end.valueAsNumber);
  });
  reset.onclick = ()=>{ fitSelection=false; view.fit(); setRange(0,whole); rangeForm.elements.start.focus({preventScroll:true}); };
  zoom.onclick = ()=>{
    fitSelection=view.full;
    if (fitSelection) view.fit(start,end);
    else view.fit();
    drawZoom();
    drawChart();
  };
  const chartBounds = () => [
    chartSurface.getBoundingClientRect().left+chartSurface.clientLeft+CHART_LEFT,
    chartSurface.clientWidth-CHART_LEFT-CHART_RIGHT,
  ];
  const chartFrame = clientX => {
    const [left,width] = chartBounds();
    return view.frame((clientX-left)/Math.max(1,width));
  };
  const pinchChart = timelineGestures(chartSurface,{
    view,bounds:chartBounds,signal:loadRequest.signal,
    redraw() {
      fitSelection=false;
      if (!chartPaint) chartPaint = win.requestAnimationFrame(()=>{
        chartPaint=0;
        drawZoom();
        drawChart();
      });
    },
  });
  function open(index) {
    showDetail();
    seek(index);
  }
  bindPointer(chartSurface,{
    pinch:pinchChart,
    start(event) {
      if (chart) drag = {start:chartFrame(event.clientX), x:event.clientX, moved:false};
    },
    move(event) {
      if (!drag || !chart) return;
      drag.moved ||= Math.abs(event.clientX-drag.x)>4;
      if (!drag.moved) return;
      const index = chartFrame(event.clientX);
      brush.hidden = false;
      const left = Math.max(chart.left,chart.x(Math.min(index,drag.start)));
      const right = Math.min(chart.right,chart.x(Math.max(index,drag.start)+1));
      brush.style.left = left+'px';
      brush.style.width = Math.max(0,right-left)+'px';
    },
    finish(event,canceled) {
      const saved = drag;
      drag = null;
      brush.hidden = true;
      if (canceled || !saved || !chart) return;
      const index = chartFrame(event.clientX);
      if (saved.moved) setRange(saved.start,index);
      else open(index);
    },
  },{signal:loadRequest.signal});
  chartSurface.addEventListener('keydown',event=>{
    if (event.key==='Enter') { event.preventDefault(); open(current); }
  });
  overview.addEventListener('click',event=>{
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-thread')) {
      selectedThread = !selectedThread;
      rank();
      find('[data-thread]')?.focus();
    } else if (button.hasAttribute('data-rank-pass')) {
      const name = button.dataset.rankPass;
      selectedPass = selectedPass===name ? null : name;
      selectedOccurrence = 0;
      rank();
      render();
      [...gpuRank.querySelectorAll('[data-rank-pass]')].find(row=>row.dataset.rankPass===name)?.focus();
    } else if (button.hasAttribute('data-frame')) {
      const group = button.closest('[data-gpu-rank]') ? 'gpu' : 'host';
      groups.add(group);
      groups.add(group==='host'?'cpu':'gpu');
      open(Number(button.dataset.frame));
      detail.querySelector(`[data-group="${group}"] > summary`)?.focus();
    }
  });

  const frameFact = (index,label,value,source) => factButton({scope:`Frame timing · Source frame ${index}`,label,value,source});
  const cite = (label,value,source) => frameFact(current,label,value,source);
  const group = (id,label,body,depth=0) => `<details class="perf-group${depth?' perf-compound':''}" data-group="${id}"${groups.has(id)?' open':''}${depth?` style="--fold-depth:${depth}"`:''}><summary data-fact-row>${label}</summary>${body}</details>`;
  const headline = (label,value,source) => text(label)+cite(label,value,source)+`<span class="perf-value">${text(value)}</span>`;
  const note = (label,value,source) => `<p data-fact-row>${text(value)}${cite(label,value,source)}</p>`;

  function spanRows(id, entries, duration, rows, budget, {spanSource,selected,depth=1}) {
    if (!budget || entries.length<=SPAN_PREVIEW) return rows(entries);
    const ranked = entries.map((entry,index)=>({entry,index,ms:duration(entry)}))
      .sort((a,b)=>Number(b.entry===selected)-Number(a.entry===selected) || b.ms-a.ms);
    const threshold = ranked[Number(ranked[0].entry===selected)].ms/2;
    const limit = Math.min(SPAN_PREVIEW,entries.length-MIN_FOLD_SPANS);
    let count = Math.min(limit,Math.max(SPAN_PREVIEW/2,Math.ceil((entries.length-SPAN_PREVIEW)/budget)));
    while (count<limit && ranked[count].ms>=threshold) count++;

    const cuts = [-1,entries.length];
    let folds = [];
    for (const {index} of ranked.slice(0,count)) {
      cuts.splice(cuts.findIndex(end=>end>index),0,index);
      const streaks = [];
      let hidden = 0;
      for (let cut=1; cut<cuts.length; cut++) {
        const start = cuts[cut-1]+1, end = cuts[cut];
        if (end-start<MIN_FOLD_SPANS) continue;
        streaks.push({start,end});
        hidden += end-start;
      }
      if (entries.length-hidden>SPAN_PREVIEW) break;
      if (streaks.length<=budget) folds = streaks;
    }
    if (!folds.length) return rows(entries);

    const next = distributeFolds(folds.map(({start,end})=>end-start),budget-folds.length);
    let body = '', cursor = 0;
    for (const [island,{start,end}] of folds.entries()) {
      body += rows(entries.slice(cursor,start));
      const spans = entries.slice(start,end);
      const child = `${id}-${island+1}`;
      let total = 0, min = Infinity, max = 0;
      for (const span of spans) {
        const value = duration(span);
        total += value;
        min = Math.min(min,value);
        max = Math.max(max,value);
      }
      const low = min.toFixed(2), high = max.toFixed(2);
      const range = low===high ? low : `${low}–${high}`;
      const label = `Small passes (${spans.length})`;
      const each = `${range} ms each`;
      body += group(child,headline(`${label} · ${each}`,`${ms(total)} total`,spanSource(spans)),
        spanRows(child,spans,duration,rows,next[island],{spanSource,depth:depth+1}),depth);
      cursor = end;
    }
    return body + rows(entries.slice(cursor));
  }

  function cpuDetail(frame, encode, other, [encodeFolds,otherFolds]) {
    const cpu = frame.cpu;
    if (!cpu) return group('cpu','CPU threads',loaded ? note('CPU timing','CPU timing unsampled on this frame.') :
      `<p>CPU timing ${loadError?'unavailable.':'loading…'}</p>`);
    const source = field=>`Frame telemetry · ${cpu.channel} · ${field}`;
    const spanSource = entries=>source('cpu_elapsed_ms · '+(entries.length===1 ? entries[0][0] : JSON.stringify(entries.map(([name])=>name))));
    let extent = Math.max(cpu.elapsed??0,cpu.onCpu??0);
    for (const duration of cpu.phases.values()) {
      if (Number.isFinite(duration)) extent = Math.max(extent,duration);
    }
    const lane = (label,duration,value,source)=>`<span class="perf-lane"><span>${text(label)}</span>
      ${timingBar(duration,extent)}<span>${text(value)}</span></span>${cite(label,value,source)}`;
    const reading = (label,duration,value,source)=>`<p class="perf-lane-row perf-reading" data-fact-row>${lane(label,duration,value,source)}</p>`;
    const phaseRows = entries=>entries.map(entry=>reading(entry[2]??entry[0],entry[1],ms(entry[1])+' elapsed',spanSource([entry]))).join('');
    const graph = cpu.phases.get('graph/record');
    const phaseDuration = ([,value])=>value;
    const graphRows = graph == null ? '' : group('graph',lane('Graph recording',graph,ms(graph)+' elapsed',source('cpu_elapsed_ms · graph/record')),
      spanRows('encoding-compound',encode,phaseDuration,phaseRows,encodeFolds,{spanSource}));
    const otherRows = other.length ? group('phases','Recorded phases',spanRows('phases-compound',other,phaseDuration,phaseRows,otherFolds,{spanSource})) : '';
    const body = (cpu.elapsed==null?'':reading('Callback elapsed',cpu.elapsed,ms(cpu.elapsed),source('callback_ns'))) +
      (cpu.offCpu==null?'':reading('Off-CPU remainder',cpu.offCpu,ms(cpu.offCpu),source('max(0, callback_ns − callback_thread_cpu_ns)'))) +
      graphRows + otherRows + '<small data-fact-row>CPU stack and scheduler intervals unavailable.'+
      cite('CPU stack and scheduler intervals','Unavailable')+'</small>';
    const measure = cpu.onCpu == null ? 'Execution unavailable' : ms(cpu.onCpu)+' on-CPU';
    const scale = `<p class="perf-lane-row"><span class="perf-lane"><span>Duration · Start times unavailable</span>
      ${extent>0 ? `<span class="perf-scale"><span>0 ms</span><span>${ms(extent)}</span></span>` : '<span></span>'}<span></span></span></p>`;
    return group('cpu','CPU · Host process',scale+group('host',lane(HOST_THREAD,cpu.onCpu,measure,source('callback_thread_cpu_ns')),body));
  }

  function gpuDetail(frame, folds) {
    const gpu = frame.gpu;
    if (!gpu) return group('gpu','GPU passes',(loaded ? note('GPU timing','GPU unsampled on this frame.') :
      `<p>GPU timing ${loadError?'unavailable.':'loading…'}</p>`)+
      (selectedPass ? `<p>${text(selectedPass)} selected</p>` : ''));
    const {passes,origin,extent} = gpu;
    const occurrences = new Map();
    const numbered = passes.map((pass,index)=>{
      const occurrence = occurrences.get(pass.name) ?? 0;
      occurrences.set(pass.name,occurrence+1);
      return {pass,index,occurrence};
    });
    const selected = numbered.find(row=>row.pass.name===selectedPass && row.occurrence===selectedOccurrence)
      ?? numbered.find(row=>row.pass.name===selectedPass);
    const selectedIndex = selected?.index ?? -1;
    const picked = selected?.pass;
    const intervals = extent != null;
    const gpuSource = `GPU pass timing · ${gpu.channel}`;
    const spanSource = entries=>entries.length===1 ? `${gpuSource} · passes[${entries[0].pass.sourceIndex}]`
      : `${gpuSource} · passes indices [${entries.map(({pass})=>pass.sourceIndex).join(', ')}]`;
    const passLabel = ({pass,occurrence})=>occurrences.get(pass.name)>1 ? `${pass.name} (occurrence ${occurrence+1})` : pass.name;
    const rows = entries=>entries.map(row=>{
      const {pass,index,occurrence} = row;
      const span = timingBar(pass.duration,extent,pass.begin-origin);
      return `<div class="perf-lane-row" data-fact-row><button type="button" class="perf-row perf-lane" data-pass="${text(pass.name)}" data-pass-occurrence="${occurrence}" title="${text(pass.name)}" aria-pressed="${index===selectedIndex}">
        <span>${text(pass.name)}</span>${span}<span>${ms(pass.duration)}</span></button>${cite(passLabel(row),ms(pass.duration)+' duration',spanSource([row]))}</div>`;
    }).join('');
    const interval = picked && intervals ? `Begin ${(picked.begin-origin).toFixed(3)} ms · End ${(picked.end-origin).toFixed(3)} ms · GPU clock` : 'Pass timing offsets unavailable.';
    const before = passes[selectedIndex-1]?.name??'Start of timed passes';
    const after = passes[selectedIndex+1]?.name??'End of timed passes';
    const pickedSource = picked && spanSource([selected]);
    const witness = picked ? `<div class="perf-pass"><div data-fact-row><strong>${text(picked.name)}</strong> · ${ms(picked.duration)} duration`+
      cite(passLabel(selected),ms(picked.duration)+' duration',pickedSource)+'</div>'+
      note(passLabel(selected),interval,pickedSource)+
      (intervals ? `<small data-fact-row>Before · ${text(before)}${cite(picked.name+' · Before',before,pickedSource)}</small><br>
        <small data-fact-row>After · ${text(after)}${cite(picked.name+' · After',after,pickedSource)}</small>` : '')+'</div>' : selectedPass ?
        note(selectedPass,selectedPass+' · unsampled on this frame') : '';
    const summary = intervals ? headline('0 ms · First timed pass',ms(extent)+' · GPU clock',gpuSource+' · Timed extent') : 'Recorded duration';
    const order = intervals ? numbered : numbered.sort((a,b)=>b.pass.duration-a.pass.duration);
    return group('gpu','GPU passes',`<p data-fact-row>${summary}</p>`+witness+
      spanRows('gpu-compound',order,({pass})=>pass.duration,rows,folds,{spanSource,selected}));
  }

  function contextDetail() {
    if (!data.hasContext) return '';
    const value = contexts.get(current);
    if (!value) return group('context','Simulation &amp; input',`<p>${playing?'Pause to inspect frame events.':'Loading frame events…'}</p>`);
    if (value.error) return group('context','Simulation &amp; input','<p>Frame events could not be loaded.</p>');
    const title = value.snapshot ? 'Snapshot · '+(Number.isSafeInteger(value.snapshot.entities)?value.snapshot.entities+' entities':'recorded') : value.changes.length+' component changes';
    const inputs = value.inputs.length ? value.inputs.join(', ') : 'No input event on this source frame';
    return group('context',headline('Simulation & input',title,'Entity events'),
      note('Input events',inputs,'Input channels')+(value.changes.length?group('components',value.snapshot?'Snapshot components':'Changed components',
        '<ul>'+value.changes.map(([entity,component],index)=>`<li data-fact-row>${text(entity)} <small>· ${text(component)}</small>${cite(entity,component,`Entity events · displayed component row ${index+1}`)}</li>`).join('')+'</ul>'):''));
  }

  function render(opening=false) {
    if (!inspecting) return;
    const focused = detail.contains(doc.activeElement) ? doc.activeElement : null;
    const mode = doc.documentElement.dataset.factMode;
    if (!opening && (factPointer!==null || playing && (mode==='pick' || mode==='reveal' &&
        (focused?.matches('.fact-copy:focus-visible') || detail.querySelector('[data-fact-revealed]'))))) {
      factRenderPending=true;
      return;
    }
    factRenderPending=false;
    const matchingFacts = () => [...detail.querySelectorAll('[data-fact]')].filter(button=>button.dataset.fact===focused.dataset.fact);
    const factPosition = focused?.dataset.fact ? matchingFacts().indexOf(focused) : -1;
    // A selection or frame update can replace the DOM before its toggle event arrives.
    for (const item of detail.querySelectorAll('.perf-compound')) rememberOpen(item);
    const row = frames[current];
    const focusGroup = focused?.closest('[data-group]')?.dataset.group;
    const selected = focused?.hasAttribute('data-pass');
    const nearby = [current-1,current,current+1].filter(index=>frames[index]).map(index=>
      `<span class="perf-neighbor" data-fact-row><button type="button" class="review-action" data-frame="${index}" aria-pressed="${index===current}">${index} · ${ms(frames[index].interval)}</button>${frameFact(index,'Frame interval',ms(frames[index].interval),'Timeline · duration_ns')}</span>`).join('');
    const phases = [...(row.cpu?.phases ?? [])];
    const hasGraph = row.cpu?.phases.has('graph/record');
    const encode = hasGraph ? phases.filter(([name])=>name.startsWith('encode/')).map(([name,value])=>
      [name,value,name==='encode/custom'?'Custom encoding':name.slice(7)+' encoding']).sort((a,b)=>b[1]-a[1]) : [];
    const other = phases.filter(([name])=>name!=='graph/record'&&!(hasGraph&&name.startsWith('encode/')));
    const counts = [encode.length, other.length, row.gpu?.passes.length??0];
    // An interior top span can leave a compound on either side.
    const minimum = [1,2,row.gpu?.extent!=null || selectedPass!=null ? 2 : 1]
      .map((folds,index)=>counts[index]>SPAN_PREVIEW ? folds : 0);
    const folds = distributeFolds(counts,COMPOUND_LIMIT-minimum.reduce((sum,folds)=>sum+folds,0),minimum);
    const scroll = detail.scrollTop;
    const sourceTime = `${(row.at/1000).toFixed(3)} s`;
    detail.innerHTML = `<header class="perf-detail-head"><div class="perf-heading">
      <h2 data-fact-row>Frame ${current} · ${ms(row.interval)} interval${cite('Frame interval',ms(row.interval),'Timeline · duration_ns')}</h2>
      <small data-fact-row>${sourceTime} · source time${cite('Source time',sourceTime,'Timeline · timestamp_ns')}</small></div>
      <div class="perf-nearby" aria-label="Neighboring frame intervals">${nearby}</div></header>`+
      cpuDetail(row,encode,other,folds)+gpuDetail(row,folds[2])+contextDetail();
    detail.scrollTop = scroll;
    const target = factPosition>=0 ? matchingFacts()[factPosition]
      : selected ? detail.querySelector('.perf-lane[aria-pressed=true]') ?? detail.querySelector('[data-group=gpu] > summary')
      : focused?.hasAttribute('data-frame') ? detail.querySelector('[data-frame][aria-pressed=true]')
      : focusGroup ? detail.querySelector(`[data-group="${focusGroup}"] > summary`) : null;
    if (focused && !target) detail.closest('[data-workspace-pane]')?.focus({preventScroll:true});
    else target?.focus({preventScroll:true});
  }
  function rememberOpen(item) {
    if (item.open) groups.add(item.dataset.group);
    else groups.delete(item.dataset.group);
  }
  detail.addEventListener('toggle',event=>{
    const item=event.target;
    if (!detail.contains(item) || !item.dataset.group) return;
    rememberOpen(item);
  },true);
  detail.addEventListener('pointerdown',event=>{
    const mode = doc.documentElement.dataset.factMode;
    if (event.isPrimary && event.button===0 && (mode==='pick' || mode==='reveal') &&
        event.target.closest('[data-fact-row]')) factPointer=event.pointerId;
  },{signal:loadRequest.signal});
  const endFact = ()=>{
    factPointer=null;
    if (factRenderPending) scheduleRender();
  };
  const releaseFact = event=>{ if (event.pointerId===factPointer) endFact(); };
  for (const target of new Set([win,win.parent])) {
    for (const event of ['pointerup','pointercancel']) target.addEventListener(event,releaseFact,{capture:true,signal:loadRequest.signal});
  }
  win.addEventListener('blur',endFact,{signal:loadRequest.signal});
  detail.addEventListener('focusout',event=>{
    if (factRenderPending && event.target.matches('.fact-copy')) scheduleRender();
  },{signal:loadRequest.signal});
  detail.addEventListener('click',event=>{
    const row = event.target.closest('button');
    if (row?.hasAttribute('data-pass')) {
      selectedPass = row.dataset.pass;
      selectedOccurrence = Number(row.dataset.passOccurrence);
      rank();
      render();
      detail.querySelector('.perf-pass')?.scrollIntoView({block:'nearest'});
    } else if (row?.hasAttribute('data-frame')) open(Number(row.dataset.frame));
  });

  function storeContext(index,value) {
    if (contexts.size>=16) contexts.delete(contexts.keys().next().value);
    contexts.set(index,value);
  }

  function updateContext() {
    if (!active || !inspecting || playing || !data.hasContext || contexts.has(current)) return;
    if (contextRequest?.index === current) return;
    contextRequest?.abort();
    const request = new AbortController(), index=current;
    request.index = index;
    contextRequest=request;
    data.context(index,request.signal).then(value=>{
      if (request.signal.aborted) return;
      storeContext(index,value);
    }).catch(()=>{
      if (!request.signal.aborted) storeContext(index,{error:true});
    }).finally(()=>{
      if (contextRequest===request) contextRequest=null;
      if (!request.signal.aborted && current===index) scheduleRender();
    });
  }

  function scheduleRender() {
    if (!active || !inspecting || paint) return;
    paint=win.requestAnimationFrame(()=>{
      paint=0;
      render();
      updateContext();
    });
  }

  function setActive(next, inspect) {
    if (next === active && inspecting === inspect) return;
    const activating = next && !active;
    const opening = inspect && !inspecting;
    active=next;
    inspecting=inspect;
    if (!inspecting) { contextRequest?.abort();contextRequest=null; }
    if (!active) return;
    if (!loaded && !pending) {
      pending=true;
      loadError=false;
      data.load(loadRequest.signal).then(()=>{
        loaded=true;
      }).catch(()=>{
        loadError=true;
      }).finally(()=>{
        pending=false;
        if (active && !loadRequest.signal.aborted) {
          summary = summarizeRange(frames,start,end);
          rank();
          drawChart();
          scheduleRender();
        }
      });
    }
    if (activating) setRange(start,end);
    render(opening);
    updateContext();
  }

  return {
    setActive,
    position(index) {
      if (index===current) return;
      contextRequest?.abort();
      contextRequest=null;
      current=index;
      if (active) marker();
      scheduleRender();
    },
    playback(on) {
      if (on===playing) return;
      playing=on;
      if (on) { contextRequest?.abort();contextRequest=null; }
      scheduleRender();
    },
    dispose() {
      active=false;
      loadRequest.abort();
      contextRequest?.abort();
      win.cancelAnimationFrame(paint);
      win.cancelAnimationFrame(chartPaint);
      resize.disconnect();
    },
  };
}
