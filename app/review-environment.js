import {frameTelemetry} from './performance-data.js';
import {iconButton} from './review-icons.js';

const styles = `
.take-details-trigger { flex:none; min-height:32px; padding-inline:8px; }
.take-details-trigger[aria-expanded=true] { background:var(--selected); border-color:var(--edge); }
.take-details { position:fixed; inset:auto 8px auto auto; margin:0;
  width:min(356px,calc(100% - 16px)); max-height:var(--take-details-space); overflow:auto;
  background:var(--panel); color:var(--fg); border:1px solid var(--edge); border-radius:8px;
  padding:0; font-variant-numeric:tabular-nums; }
.take-details-title { position:sticky; top:0; display:flex; align-items:center; justify-content:space-between;
  gap:8px; padding:4px 8px 4px 12px; background:var(--control); border-bottom:1px solid var(--line); }
.take-details h2 { margin:0; font-size:13px; }
.take-details-title button.icon-button { min-height:28px; min-width:28px; padding:4px; }
.take-details-title button span { position:absolute; width:1px; height:1px; overflow:hidden;
  clip-path:inset(50%); white-space:nowrap; }
.take-details section { padding:8px 12px 10px; }
.take-details section + section { border-top:1px solid var(--line); }
.take-details h3 { margin:0 0 5px; font-size:12px; color:var(--accent); }
.take-details dl { display:grid; grid-template-columns:minmax(0,7fr) minmax(0,9fr); gap:3px 12px; margin:0; }
.take-details dt,.take-details p { color:var(--dim); }
.take-details dt,.take-details dd { overflow-wrap:anywhere; }
.take-details dd { margin:0; }
.take-details p { margin:5px 0 0; font-size:12px; }
@media(any-pointer:coarse) {
  .take-details-trigger, .take-details-title button.icon-button { min-height:40px; }
  .take-details-title button.icon-button { min-width:40px; }
}
`;

const label = value => typeof value === 'string' ? value.trim() : '';
const rate = value => Number.isFinite(value) && value > 0;
const size = value => Number.isSafeInteger(value?.width) && value.width > 0 &&
  Number.isSafeInteger(value.height) && value.height > 0 ? `${value.width} × ${value.height} px` : '';

function recordingRows(metadata, picture, capture) {
  const {title,app,project,scene,host,device,os,cpu,cpu_arch,gpu,gpu_backend,gpu_timestamp_query,video_fps} = metadata;
  const target = metadata.capture === 'wayland-shm' ? metadata.target : null;
  const displayMode = capture?.display_mode;
  const displaySize = size(displayMode);
  const refresh = rate(displayMode?.refresh_millihz) ? ` · ${displayMode.refresh_millihz / 1000} Hz` : '';
  return [
    ['Application',label(app) || target?.class],['Project',project],['Scene',scene],['Device',device],
    ['OS',os === 'linux' ? 'Linux' : os],['CPU',cpu],['CPU architecture',cpu_arch],
    ['GPU',gpu],['Graphics backend',gpu_backend],
    ['Capture size',size(capture)],['Encoded picture',size(picture)],
    ['Initial display mode',displaySize && `${displaySize}${refresh}`],
    ['Display output',metadata.capture === 'wayland-shm' && !target && !label(metadata.output).startsWith('window:') ? metadata.output : ''],
    ['Video rate setting',rate(video_fps) ? `${video_fps} fps` : ''],
    ['Title',title],['Window at capture start',target?.title],['Recorder',host],
    ['Build',label(metadata.manifest_build) || metadata.build],
    ['GPU timestamp queries',typeof gpu_timestamp_query === 'boolean' ? (gpu_timestamp_query ? 'Enabled' : 'Disabled') : ''],
    ['Capture method',metadata.capture],['Encoder',capture?.encoder],
  ];
}

export function mountEnvironment({trigger,take,readEvents}) {
  const doc = trigger.ownerDocument, win = doc.defaultView;
  const lifetime = new AbortController();
  const readFrame = frameTelemetry(take,readEvents);
  const captureChannels = take.channels.filter(channel=>channel.schema === 'frametape:capture:v1').map(channel=>channel.id);
  let picture, capture, captureLoading = false, captureError = false;
  let current = 0, playing = false, frameRequest, opened = false;

  const style = doc.createElement('style');
  style.textContent = styles;
  doc.head.append(style);
  const panel = doc.createElement('section');
  panel.id = 'take-details';
  panel.className = 'take-details';
  panel.setAttribute('popover','manual');
  panel.setAttribute('aria-labelledby','take-details-title');
  panel.innerHTML = `
    <header class="take-details-title"><h2 id="take-details-title">Take details</h2><button type="button"></button></header>
    <section><h3 data-frame-title></h3><dl><dt>Render output</dt><dd></dd></dl>
      <p>Internal resolution, render scale and adaptive performance settings were not recorded.</p>
    </section>
    <section><h3>Recording</h3><dl data-recording></dl><p data-recording-status hidden></p></section>`;
  trigger.after(panel);
  trigger.setAttribute('aria-controls',panel.id);
  trigger.setAttribute('aria-expanded','false');
  const close = panel.querySelector('button');
  iconButton(close,'close','Close take details');
  const frameTitle = panel.querySelector('[data-frame-title]');
  const renderOutput = panel.querySelector('dd');
  const recording = panel.querySelector('[data-recording]');
  const recordingStatus = panel.querySelector('[data-recording-status]');

  function showRecording() {
    const rows = recordingRows(take.metadata ?? {},picture,capture).flatMap(([name,value])=>{
      if (!label(value)) return [];
      const term = doc.createElement('dt'), detail = doc.createElement('dd');
      term.textContent = name;
      detail.textContent = value;
      return [term,detail];
    });
    recording.replaceChildren(...rows);
    recordingStatus.textContent = captureError ? 'Capture details could not load. Reopen Take details to retry.' :
      captureLoading ? 'Loading capture details…' : rows.length ? '' : 'No recording details were recorded.';
    recordingStatus.hidden = !recordingStatus.textContent;
  }

  async function showFrame() {
    frameRequest?.abort();
    if (!opened) return;
    frameTitle.textContent = playing || !take.timeline.length ? 'Frame settings' : `Source frame ${current}`;
    renderOutput.textContent = !readFrame || !take.timeline.length ? 'Not recorded' :
      playing ? 'Pause to inspect' : 'Loading…';
    if (!readFrame || !take.timeline.length || playing) return;
    const request = frameRequest = new AbortController();
    try {
      const sample = await readFrame(current,request.signal);
      if (!request.signal.aborted) renderOutput.textContent = size(sample) || 'Not sampled';
    } catch {
      if (!request.signal.aborted) renderOutput.textContent = 'Could not load frame sample';
    }
  }

  async function loadCapture() {
    if (!captureChannels.length || captureLoading || capture !== undefined) return;
    captureLoading = true;
    captureError = false;
    showRecording();
    try {
      const events = await readEvents({channels:captureChannels,signal:lifetime.signal});
      lifetime.signal.throwIfAborted();
      capture = events.find(event=>event.frame == null && event.timestamp_ns === 0 && size(event.data))?.data ?? null;
    } catch {
      if (!lifetime.signal.aborted) captureError = true;
    } finally {
      captureLoading = false;
      if (!lifetime.signal.aborted && opened) showRecording();
    }
  }

  function dismiss(restoreFocus = false) {
    if (!opened) return false;
    opened = false;
    frameRequest?.abort();
    panel.hidePopover();
    trigger.setAttribute('aria-expanded','false');
    if (restoreFocus) trigger.focus({preventScroll:true});
    return true;
  }

  function layout() {
    if (!opened) return;
    const {top,bottom,height} = trigger.getBoundingClientRect();
    if (!height) { dismiss(); return; }
    const before = Math.max(0,top - 14), after = Math.max(0,win.innerHeight - bottom - 14);
    const above = after < 270 && before >= after;
    panel.style.top = above ? 'auto' : `${bottom + 6}px`;
    panel.style.bottom = above ? `${win.innerHeight - top + 6}px` : 'auto';
    panel.style.setProperty('--take-details-space',`${above ? before : after}px`);
  }

  trigger.onclick = () => {
    if (dismiss()) return;
    opened = true;
    showRecording();
    showFrame();
    panel.showPopover();
    trigger.setAttribute('aria-expanded','true');
    layout();
    close.focus({preventScroll:true});
    loadCapture();
  };
  close.onclick = () => dismiss(true);
  doc.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && dismiss(panel.contains(doc.activeElement))) event.preventDefault();
  },{signal:lifetime.signal});

  return {
    position(index) {
      if (current === index) return;
      current = index;
      if (!playing && opened) showFrame();
    },
    playback(active) {
      if (playing === active) return;
      playing = active;
      if (opened) showFrame();
    },
    picture(value) {
      if (picture === value) return;
      picture = value;
      if (opened) showRecording();
    },
    layout,
    dismiss,
    dispose() {
      dismiss();
      lifetime.abort();
      trigger.onclick = null;
      panel.remove();
      style.remove();
    },
  };
}
