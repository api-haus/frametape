import {seekVideo} from './video-decoder.js';
import {videoSamples} from './mp4-samples.js';

// Picture producer. Owns its decoder and original-size pictures, bounded by bytes and count.
// Packets fill the neighbourhood of a paused cursor or run ahead of a playing one; a seeking video element
// serves paused review of media without a packet index.
export class DecodedFrames {
 constructor({document,budget=(globalThis.navigator?.deviceMemory>=8?512:128)*1024*1024}){this.document=document;this.budget=budget;this.entries=new Map();this.waiting=[];this.generation=0;this.worker=0;this.center=null;this.ahead=false}
 reset(media){this.dispose();this.failed=false;this.media=media}
 get(picture){return this.entries.get(picture)}
 release(image){if(image.close)image.close();else image.width=image.height=0}
 limit(){return this.width?Math.min(this.samples?64:7,Math.floor(this.budget/(this.width*this.height*4))):0}
 store(picture,image,center){
  const cost=image.width*image.height*4;
  if(!cost||cost>this.budget||this.entries.has(picture)){this.release(image);return false}
  const bytes=()=>[...this.entries.values()].reduce((n,image)=>n+image.width*image.height*4,0);
  // Playback passes a picture once: those behind the cursor leave first.
  const cursor=this.center??center,rank=i=>Math.abs(i-cursor)+(this.ahead&&i<cursor?1e6:0);
  while(this.entries.size>=this.limit()||bytes()+cost>this.budget){
   const victim=[...this.entries.keys()].reduce((a,b)=>rank(b)>rank(a)?b:a);
   if(rank(picture)>=rank(victim)){this.release(image);return false}
   this.release(this.entries.get(victim));this.entries.delete(victim);
  }
  this.entries.set(picture,image);return true;
 }
 capture(picture,video,center=picture){
  if(this.entries.has(picture))return true;
  if(this.failed||video.seeking||video.readyState<2||!video.videoWidth)return false;
  this.width=video.videoWidth;this.height=video.videoHeight;
  const image=this.document.createElement('canvas');image.width=this.width;image.height=this.height;
  const context=image.getContext('2d');context.drawImage(video,0,0);
  if(!context.getImageData(0,0,1,1).data[3]){image.width=image.height=0;return false}
  return this.store(picture,image,center);
 }
 warm(center,delay=this.samples?0:100){
  if(!this.media||this.failed)return;
  if(this.center===center&&this.running)return;
  this.center=center;this.generation++;
  if(!this.running){clearTimeout(this.timer);this.timer=setTimeout(()=>this.run(),delay)}
 }
 // Picture on demand, or null when only a seek can produce it.
 request(picture){
  if(!this.media||this.failed||this.samples===null)return null;
  return new Promise(resolve=>{this.waiting.push({picture,resolve});this.warm(picture,0)});
 }
 settle(all){this.waiting=this.waiting.filter(({picture,resolve})=>{const image=this.entries.get(picture);if(!image&&!all)return true;resolve(image??null);return false})}
 closeDecoder(){this.decode?.abort();if(this.video){this.video.removeAttribute('src');this.video.load();this.video.remove();this.video=null}}
 neighbors(center,count){
  const pictures=[];
  for(let distance=0;pictures.length<count&&distance<this.media.times.length;distance++)for(const picture of distance?[center+distance,center-distance]:[center])if(picture>=0&&picture<this.media.times.length&&pictures.length<count)pictures.push(picture);
  return pictures;
 }
 indexed(){
  const media=this.media;
  return this.indexing??=this.index().then(samples=>{if(media===this.media){this.samples=samples;if(samples){this.width=samples.width;this.height=samples.height}}return samples});
 }
 async index(){
  const samples=await videoSamples(this.media.url).catch(()=>null);
  if(!samples||samples.count!==this.media.times.length||!globalThis.VideoDecoder||!(await VideoDecoder.isConfigSupported(samples.config).catch(()=>null))?.supported)return null;
  return samples;
 }
 async packets(pictures,center,worker){
  const s=this.samples,last=Math.max(...pictures),wanted=new Set(pictures);let first=Math.min(...pictures);while(!s.keys[first])first--;
  const from=s.offsets[first],to=s.offsets[last]+s.sizes[last];
  const response=await fetch(this.media.url,{headers:{Range:`bytes=${from}-${to-1}`},signal:this.decode.signal});
  if(!response.ok)throw Error('Video packets are unreadable');
  const bytes=new Uint8Array(await response.arrayBuffer()),base=response.status===206?from:0;
  if(worker!==this.worker)return;
  const job=this.job={wanted,center,worker,stored:[]};
  // One decoder serves every request until Play or teardown: creating it costs more than a group of pictures.
  if(this.decoder?.state!=='configured'){
   this.decoder=new VideoDecoder({error:error=>{if(this.job)this.job.failure=error},output:frame=>{
    const job=this.job,picture=Math.round(frame.timestamp/1000);
    if(job?.wanted.has(picture)&&job.worker===this.worker)job.stored.push(createImageBitmap(frame).then(image=>{if(job.worker===this.worker){this.store(picture,image,job.center);this.settle(false)}else image.close()}));
    frame.close();
   }});
   this.decoder.configure(s.config);
  }
  for(let i=first;i<=last;i++)this.decoder.decode(new EncodedVideoChunk({type:s.keys[i]?'key':'delta',timestamp:i*1000,data:bytes.subarray(s.offsets[i]-base,s.offsets[i]-base+s.sizes[i])}));
  await this.decoder.flush();await Promise.all(job.stored);
  if(job.failure)throw job.failure;
  if(worker===this.worker&&job.stored.length!==wanted.size)throw Error('Packet decoder lost pictures');
 }
 closePackets(){this.job=null;for(const decoder of this.decoders??[])if(decoder.state!=='closed')decoder.close();this.decoders=null;if(this.decoder&&this.decoder.state!=='closed')this.decoder.close();this.decoder=null}
 async seek(picture,center,worker,generation){
  const times=this.media.times;
  if(!this.video){const v=this.document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';this.video=v;v.setAttribute('aria-hidden','true');v.tabIndex=-1;v.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';this.document.body.append(v);v.src=this.media.url;v.load()}
  const v=this.video,end=times[picture+1]??times[0]+this.media.duration,at=times[picture]+Math.min(.0005,(end-times[picture])/4);
  await seekVideo(v,at,{signal:this.decode.signal,from:times[picture],to:Math.min(end,at+Math.min(.0005,(end-times[picture])/4))});
  if(worker!==this.worker||generation!==this.generation)return;
  if(v.currentTime<times[picture]-1e-7||v.currentTime>=(times[picture+1]??Infinity))throw Error('Background decoder reached a different picture');
  if(!this.capture(picture,v,center))throw Error('Background decoder supplied no drawable pixels');
 }
 async run(){
  const worker=++this.worker;this.running=true;
  try{
   if(this.samples===undefined){await this.indexed();if(worker!==this.worker)return;if(!this.samples)this.settle(true)}
   let filling=false;
   while(this.center!=null&&worker===this.worker){
    const generation=this.generation,center=this.center,count=this.limit();
    // Packets refill the whole window once the cursor nears its edge; seeks fetch one neighbour at a time.
    const near=this.neighbors(center,this.samples?Math.min(count,9):count);
    if(!filling&&near.every(i=>this.entries.has(i)))break;
    this.decode=new AbortController();
    if(this.samples){
     filling=true;
     const missing=this.neighbors(center,count).filter(i=>!this.entries.has(i));if(!missing.length)break;
     // One keyframe group per turn, nearest first, so a moved cursor waits for at most one.
     const keys=this.samples.keys;let first=missing[0],end=first+1;while(!keys[first])first--;while(end<keys.length&&!keys[end])end++;
     const group=missing[0]===center&&center-first>8?[center]:missing.filter(i=>i>=first&&i<end);
     try{
      await this.packets(group,center,worker);if(worker!==this.worker)return;
      if(!group.some(i=>this.entries.has(i))&&generation===this.generation)break;
      this.settle(false);
     }catch(error){if(worker!==this.worker)return;console.warn('Packet decoding unavailable:',error.message);this.closePackets();this.samples=null;this.settle(true)}
    }else await this.seek(near.find(i=>!this.entries.has(i)),center,worker,generation);
    if(worker!==this.worker)return;
   }
  }catch(error){if(worker===this.worker&&this.center!=null){this.failed=true;console.warn('Frame prefetch unavailable:',error.message)}}
  finally{if(worker===this.worker){this.running=false;this.closeDecoder();this.settle(true)}}
 }
 // Continuous decoding ahead of a playing cursor. The player moves center; false leaves playback to the video element.
 async play(picture,current){
  if(!this.media||this.failed||!await this.indexed()||!current()||!this.samples||this.limit()<8)return false;
  this.stop();this.ahead=true;this.center=picture;this.running=true;this.broken=false;
  const worker=this.worker;
  this.feed(picture,worker).catch(error=>{if(worker===this.worker){console.warn('Continuous decoding unavailable:',error.message);this.broken=true}});
  return true;
 }
 async feed(next,worker){
  const s=this.samples,signal=(this.decode=new AbortController()).signal,room=this.limit()-3;
  while(next<s.count&&this.entries.has(next))next++;
  if(next===s.count)return;
  while(!s.keys[next])next--;
  // Short keyframe groups are independent: rotate them across decoders and drain each one at its end, which
  // outruns bursts one software decoder cannot. Long groups need the undelayed output of latency mode.
  let failure,turn=0,span=0,longest=0;for(const key of s.keys)longest=Math.max(longest,span=key?1:span+1);
  const brief=longest<=8,drain=decoder=>decoder.flush().catch(error=>{failure??=error});
  const decoders=this.decoders=Array.from({length:brief?4:1},()=>new VideoDecoder({error:error=>{failure=error},output:frame=>{
   const picture=Math.round(frame.timestamp/1000);
   if(worker===this.worker&&picture>=this.center&&!this.entries.has(picture))createImageBitmap(frame).then(image=>{if(worker===this.worker)this.store(picture,image,this.center);else image.close()},error=>{failure=error});
   frame.close();
  }}));
  for(const decoder of decoders)decoder.configure({...s.config,optimizeForLatency:!brief});
  const read=first=>{
   if(first>=s.count)return null;
   let end=first+1;while(end<s.count&&s.offsets[end]===s.offsets[end-1]+s.sizes[end-1]&&s.offsets[end]+s.sizes[end]-s.offsets[first]<4*1024*1024)end++;
   const from=s.offsets[first],data=fetch(this.media.url,{headers:{Range:`bytes=${from}-${s.offsets[end-1]+s.sizes[end-1]-1}`},signal}).then(async response=>{if(!response.ok)throw Error('Video packets are unreadable');return {bytes:new Uint8Array(await response.arrayBuffer()),base:response.status===206?from:0}});
   data.catch(()=>{});return {end,data};
  };
  for(let block=read(next),following;block;block=following){
   following=read(block.end);const {bytes,base}=await block.data;
   for(;next<block.end;next++){
    while(worker===this.worker&&!failure&&next>this.center+room)await new Promise(resolve=>setTimeout(resolve,4));
    if(worker!==this.worker)return;
    if(failure)throw failure;
    if(brief&&s.keys[next]){drain(decoders[turn]);turn=(turn+1)%decoders.length}
    decoders[turn].decode(new EncodedVideoChunk({type:s.keys[next]?'key':'delta',timestamp:next*1000,data:bytes.subarray(s.offsets[next]-base,s.offsets[next]-base+s.sizes[next])}));
   }
  }
  await Promise.all(decoders.map(drain));if(failure)throw failure;
 }
 stop(){clearTimeout(this.timer);this.ahead=false;this.center=null;this.generation++;this.worker++;this.running=false;this.closeDecoder();this.closePackets();this.settle(true)}
 dispose(){
  this.stop();
  for(const image of this.entries.values())this.release(image);
  this.entries.clear();this.media=null;this.samples=this.indexing=undefined;
 }
}
