const NS_PER_MS = 1e6;
const FRAME_TELEMETRY = 'raycat:frame-telemetry:v1';
const timingSchemas = new Map([
  [FRAME_TELEMETRY, 'cpu'],
  ['raycat:gpu-pass-timing:v1', 'duration'],
  ['raycat:gpu-pass-timing:v2', 'interval'],
]);
const nonnegative = value => Number.isFinite(value) && value >= 0;
const milliseconds = value => nonnegative(value) ? value / NS_PER_MS : null;

function atSourceFrame(timeline, event) {
  const frame = timeline[event.frame];
  return frame && frame.timestamp_ns === event.timestamp_ns;
}

export function frameTelemetry(take, readEvents) {
  const channels = new Set(take.channels.filter(channel=>channel.schema === FRAME_TELEMETRY).map(channel=>channel.id));
  if (!channels.size) return null;
  return async (frame, signal) => {
    const events = await readEvents({frame,signal});
    signal.throwIfAborted();
    return events.findLast(event=>event.frame === frame && channels.has(event.channel) &&
      atSourceFrame(take.timeline,event))?.data;
  };
}

function cpuTiming(data) {
  const elapsed = milliseconds(data.callback_ns);
  const onCpu = milliseconds(data.callback_thread_cpu_ns);
  const phases = new Map();
  for (const [name, elapsed] of Array.isArray(data.cpu_elapsed_ms)
    ? data.cpu_elapsed_ms.filter(pair => Array.isArray(pair) && pair.length === 2) : []) {
    if (typeof name === 'string' && name && nonnegative(elapsed)) {
      phases.set(name, (phases.get(name) ?? 0) + elapsed);
    }
  }
  if (elapsed == null && onCpu == null && !phases.size) return null;
  return {elapsed, onCpu, offCpu: elapsed != null && onCpu != null ? Math.max(0, elapsed - onCpu) : null, phases};
}

function gpuTiming(data, schema) {
  if (data.status !== 'sampled' || !Array.isArray(data.passes) || !data.passes.length) return null;
  const interval = schema === 'interval';
  const passes = [];
  for (const pass of data.passes) {
    const duration = milliseconds(pass?.duration_ns);
    if (typeof pass?.label !== 'string' || !pass.label || duration == null) return null;
    const begin = interval ? milliseconds(pass.begin_ns) : null;
    const end = interval ? milliseconds(pass.end_ns) : null;
    if (interval && (begin == null || end == null || end < begin ||
        Math.abs(pass.end_ns - pass.begin_ns - pass.duration_ns) >
        4 * Number.EPSILON * Math.max(pass.end_ns, pass.duration_ns))) return null;
    passes.push({name:pass.label, duration, begin, end, sourceIndex:passes.length});
  }
  let origin = null, extent = null;
  if (interval) {
    passes.sort((a,b)=>a.begin-b.begin);
    origin = passes[0].begin;
    extent = passes.reduce((end, pass)=>Math.max(end, pass.end), origin) - origin;
  }
  return {passes, origin, extent};
}

export function percentile(sorted, fraction) {
  return sorted[Math.round((sorted.length - 1) * fraction)];
}

export function summarizeRange(frames, first, last) {
  const cadence = [], gpuExtents = [], passRows = new Map();
  let pictures = 0, gpuFrames = 0, cpuFrames = 0, cpuTotal = 0, cpuPeak = null;
  for (let index = first; index <= last; index++) {
    const frame = frames[index];
    cadence.push(frame.interval);
    if (frame.picture != null) pictures++;
    const onCpu = frame.cpu?.onCpu;
    if (onCpu != null) {
      cpuFrames++;
      cpuTotal += onCpu;
      if (!cpuPeak || onCpu > cpuPeak.duration) cpuPeak = {index,duration:onCpu};
    }
    if (!frame.gpu) continue;
    gpuFrames++;
    if (frame.gpu.extent != null) gpuExtents.push(frame.gpu.extent);
    const durations = new Map();
    for (const pass of frame.gpu.passes) {
      durations.set(pass.name, (durations.get(pass.name) ?? 0) + pass.duration);
    }
    for (const [name, duration] of durations) {
      const row = passRows.get(name) ?? {name, total:0, count:0, peak:{index,duration}};
      row.total += duration;
      row.count++;
      if (duration > row.peak.duration) row.peak = {index,duration};
      passRows.set(name, row);
    }
  }
  cadence.sort((a,b)=>a-b);
  gpuExtents.sort((a,b)=>a-b);
  const passes = [...passRows.values()].map(row=>({...row, mean:row.total/row.count}));
  passes.sort((a,b)=>b.mean-a.mean);
  return {
    cadence, pictures, gpuFrames, cpuFrames, passes,
    extentFrames:gpuExtents.length, medianExtent:percentile(gpuExtents,.50),
    cpuMean:cpuFrames ? cpuTotal/cpuFrames : null, cpuPeak,
  };
}

// Host supplies original events. The adapter interprets producer schemas for this open take.
export function performanceData(take, readEvents) {
  const frames = take.timeline.map(frame=>({
    at:frame.timestamp_ns / NS_PER_MS, interval:frame.duration_ns / NS_PER_MS, picture:frame.video_frame,
  }));
  const schemas = new Map(take.channels.map(channel=>[channel.id,channel]));
  const timing = new Map(take.channels.flatMap(channel=>{
    const schema = timingSchemas.get(channel.schema);
    return schema ? [[channel.id,schema]] : [];
  }));
  const hasContext = take.channels.some(({kind,schema})=>kind==='input'||schema==='raycat:entity-jsonl:v1');

  async function load(signal) {
    if (!timing.size) return;
    const events = await readEvents({channels:[...timing.keys()],signal});
    signal.throwIfAborted();
    for (const event of events) {
      if (!atSourceFrame(take.timeline,event) || !event.data) continue;
      const schema = timing.get(event.channel);
      if (!schema) continue;
      const frame = frames[event.frame];
      const sample = schema === 'cpu' ? cpuTiming(event.data) : gpuTiming(event.data,schema);
      if (sample) frame[schema === 'cpu' ? 'cpu' : 'gpu'] = {...sample,channel:event.channel};
    }
  }

  async function context(index, signal) {
    if (!hasContext) return null;
    const events = await readEvents({frame:index,signal});
    signal.throwIfAborted();
    let snapshot = null;
    const changes = [], inputs = [];
    for (const {channel, data} of events) {
      const schema = schemas.get(channel);
      if (schema?.kind === 'input') {
        inputs.push(typeof data?.type === 'string' ? data.type : schema.id);
      }
      if (schema?.schema !== 'raycat:entity-jsonl:v1' || !data) continue;
      if (data.meta?.snapshot === true) {
        snapshot = {entities:data.meta.entity_count};
        changes.length = 0;
      } else if (typeof data.e === 'string' && typeof data.c === 'string') {
        changes.push([data.e,data.c]);
      } else if (typeof data.gone === 'string') {
        changes.push([data.gone,'Removed']);
      }
    }
    return {snapshot,changes,inputs};
  }

  return {frames,load,context,hasContext};
}
