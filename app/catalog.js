import {VideoPlayer} from './player.js';
import {DecodedFrames} from './decoded-frames.js';
import {mountLibrary,size} from './library.js';
import {annotationPointers} from './annotation-pointer.js';
import {mountSplitPane} from './split-pane.js';
import {iconButton} from './review-icons.js';
import {mountBrushSize} from './review-brush-size.js';
import * as objects from './review-objects.js';
import * as transforms from './review-transform.js';
export function mount(host){

const $=id=>document.getElementById(id);
const review=$('review'), details=$('details');
const share=$('share');
window.frametapeHost=host;
window.FrametapeVideoPlayer=VideoPlayer;
window.FrametapeDecodedFrames=DecodedFrames;
window.frametapeAnnotationPointers=annotationPointers;
window.frametapeSplitPane=mountSplitPane;
window.frametapeEditorTools={...transforms,...objects,iconButton,mountBrushSize};
iconButton($('close-details'),'close','Close');
for(const trigger of document.querySelectorAll('#commands > button')){
  const menu=$(trigger.getAttribute('popovertarget'));
  const actions=()=>[...menu.querySelectorAll('button:enabled:not([hidden])')];
  trigger.setAttribute('aria-expanded','false');
  menu.addEventListener('beforetoggle',event=>{
    const open=event.newState==='open';
    trigger.setAttribute('aria-expanded',String(open));
    if(open){
      const rect=trigger.getBoundingClientRect();
      menu.style.setProperty('--menu-x',rect.left+'px');
      menu.style.setProperty('--menu-y',(rect.bottom+3)+'px');
    }
  });
  trigger.addEventListener('keydown',event=>{
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
    event.preventDefault();
    if(!menu.matches(':popover-open'))trigger.click();
    actions().at(event.key==='ArrowDown'?0:-1)?.focus();
  });
  menu.addEventListener('keydown',event=>{
    const items=actions(), index=items.indexOf(event.target);
    let next;
    if(event.key==='ArrowDown')next=items[(index+1)%items.length];
    else if(event.key==='ArrowUp')next=items[index>0?index-1:items.length-1];
    else if(event.key==='Home')next=items[0];
    else if(event.key==='End')next=items.at(-1);
    if(next){event.preventDefault();next.focus()}
  });
  menu.addEventListener('click',event=>{
    if(event.target.closest('button:enabled'))menu.hidePopover();
  },true);
}
function dismissCommands(){
  const menu=$('commands').querySelector(':popover-open');
  if(!menu)return false;
  menu.hidePopover();
  return true;
}
const main=document.querySelector('main');
const libraryPane=mountSplitPane({container:main,pane:$('library'),rail:$('library-rail'),axis:'x',name:'Recordings',property:'--library-width',bindPointer:annotationPointers(document),limits:()=>{
  const width=main.clientWidth,max=Math.max(0,Math.min(Math.floor(width*(width<=680?.5:.64)),width-168));
  return [Math.min(132,max),max];
}});
if(host.saveMode==='draft'){document.querySelector('#empty p').textContent='Open local .ftape files to play, inspect and annotate. Drafts stay in this browser; export a new recording to share them.';$('download').textContent='Export .ftape';}
let selected=null,openRequest,installedRequest,eventRequest,timer,dirty=false,eventFrame=null;
const library=mountLibrary(host,open);
async function open(id){
  const status=$('open-state');
  openRequest?.controller.abort();
  const request={controller:new AbortController(),focused:document.activeElement,play:false,installed:false};
  openRequest=request;
  const {signal}=request.controller;
  status.textContent='Preparing recording…';status.hidden=false;
  library.showError('');
  try{
    const html=await host.reviewHTML(id,signal);
    if(signal.aborted)return;
    if(!leave()){host.selectedId=selected;return;}
    eventRequest?.abort();clearTimeout(timer);timer=null;eventFrame=null;
    selected=id;
    library.select(id);
    $('empty').style.display='none';review.style.display='block';$('download').disabled=false;share.disabled=false;
    $('toggle').disabled=false;
    request.installed=true;
    installedRequest=request;
    review.srcdoc=html;
    const url=new URL(location.href);url.searchParams.set('take',id);history.replaceState(null,'',url);
  }catch(e){
    if(!signal.aborted)library.showError('Cannot open recording: '+e.message);
  }finally{
    if(!request.installed&&openRequest===request){openRequest=null;status.hidden=true;}
  }
}
review.addEventListener('load',()=>{
  if(!installedRequest)return;
  const request=installedRequest;
  installedRequest=null;
  if(openRequest===request){openRequest=null;$('open-state').hidden=true;}
  const {focused,play}=request;
  if(review.contentWindow.frametapeShortcut)library.markOpened(selected);
  // Native light dismissal only sees events in the document that owns the menu.
  review.contentDocument.addEventListener('pointerdown',dismissCommands,true);
  review.contentDocument.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&dismissCommands())event.preventDefault();
  },true);
  review.contentWindow.addEventListener('keydown',copyLinkShortcut);
  if(!openRequest){
    if(document.activeElement===focused&&!focused.matches('input, select, textarea'))review.focus();
    if(matchMedia('(max-width:680px)').matches)libraryPane.setCollapsed(true);
  }
  if(play)review.contentWindow?.frametapeTogglePlayback?.();
});
async function refresh(){
  const first=host.selectedId;
  const pending=first&&first!==selected?open(first):null;
  await library.refresh();
  await pending;
}
addEventListener('message',event=>{
  if(event.source!==review.contentWindow)return;
  if(event.data?.type==='saved'){
    library.refreshRecord(event.data.id).catch(e=>library.showError(e.message));
    return;
  }
  if(event.data?.id!==selected)return;
  if(event.data.type==='dirty'){dirty=event.data.value;window.frametapeNative?.dirty(dirty);return}
  if(event.data.type!=='frame')return;
  eventFrame=event.data.frame;
  if(details.open)refreshEvents(!event.data.playing);
});
addEventListener('keydown',event=>{
  if(copyLinkShortcut(event))return;
  const target=event.target,inViewer=target===document.body||target===review;
  if(openRequest&&(inViewer||target===openRequest.focused)&&event.key===' '&&!event.defaultPrevented&&
    !event.isComposing&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!target.closest?.('input, textarea, select, [contenteditable]')){
    event.preventDefault();
    if(!event.repeat)openRequest.play=!openRequest.play;
  }else if(inViewer||target.closest?.('.take[aria-current="true"]')){
    review.contentWindow?.frametapeShortcut?.(event);
  }
});
function copyLinkShortcut(event){
  const target=event.target;
  if(share.hidden||share.disabled||event.defaultPrevented||event.isComposing||
    !(event.ctrlKey||event.metaKey)||event.altKey||event.shiftKey||event.key.toLowerCase()!=='c'||
    target.closest?.('input, textarea, select')||target.isContentEditable||
    target.ownerDocument?.getSelection()?.isCollapsed===false)return false;
  event.preventDefault();
  if(!event.repeat)share.click();
  return true;
}
function refreshEvents(cancel=false){
  if(cancel)eventRequest?.abort();
  if(timer||(!cancel&&eventRequest))return;
  timer=setTimeout(async()=>{
    timer=null;
    const id=selected,index=eventFrame,request=new AbortController();eventRequest=request;
    const active=()=>details.open&&selected===id&&!request.signal.aborted;
    const panel=$('events'),download=$('events-download');
    $('frame-label').textContent=index==null?'Channel events':'Frame '+index+' · events';
    panel.textContent='Loading frame events…';download.hidden=true;
    try{
      const result=await host.events(id,index,{signal:request.signal,onText:text=>{if(text&&active())panel.textContent=text}});
      if(!active())return;
      const text=Array.isArray(result)?(result.length?JSON.stringify(result,null,2):''):result.text;
      panel.textContent=text||'No channel events in this frame interval.';
      if(result.clipped){download.href=host.eventsURL(id,index);download.hidden=false;}
    }catch(error){if(active())panel.textContent=error.message;}
    finally{
      if(eventRequest===request){
        eventRequest=null;
        if(active()&&eventFrame!==index)refreshEvents();
      }
    }
  },100);
}
function leave(){if(dirty&&!confirm('Discard unsaved annotations and open another recording?'))return false;dirty=false;$('review').contentWindow?.postMessage({type:'discard'},'*');window.frametapeNative?.dirty(false);return true}
$('open-file').hidden=$('open-folder').hidden=!host.canOpen;
$('open-file').onclick=()=>host.openFiles().catch(e=>library.showError(e.message));
$('open-folder').onclick=()=>host.openFolder().catch(e=>library.showError(e.message));
$('download').onclick=()=>$('review').contentWindow?.postMessage({type:'export'},'*');
if(host.portal){
  if(host.signout){
    const button=$('signout');button.hidden=false;
    button.onclick=async()=>{
      if(!leave())return;
      button.disabled=true;
      try{await host.signout();location.reload()}
      catch(error){library.showError(error.message);button.disabled=false;}
    };
  }
  share.hidden=false;
  let feedback;
  share.onclick=async()=>{
    const status=$('command-status');
    clearTimeout(feedback);
    try{await navigator.clipboard.writeText(location.href);status.textContent='Link copied'}
    catch{status.textContent='Could not copy link'}
    feedback=setTimeout(()=>{status.textContent=''},2500);
  };
  const uploads=$('uploads');
  let revision;
  const poll=async()=>{
    try{
      const {active:rows,revision:next}=await host.uploads();
      uploads.hidden=!rows.length;
      uploads.textContent=rows.length===1?'1 recording uploading':rows.length+' recordings uploading';
      if(revision!==undefined&&revision!==next)await library.refresh();
      revision=next;
    }catch(error){uploads.hidden=false;uploads.textContent='Upload status unavailable'}
    setTimeout(poll,2000);
  };
  poll();
}
host.onChange(refresh);
$('refresh').onclick=()=>library.refresh();
$('toggle').onclick=async()=>{
  const id=selected,metadata=$('metadata'),channels=$('channels');
  metadata.replaceChildren();channels.replaceChildren();$('events-download').hidden=true;
  $('frame-label').textContent='Frame events';$('events').textContent='Loading frame events…';
  details.showModal();
  refreshEvents();
  try{
    const r=await library.record(id);
    if(!details.open||selected!==id)return;
    if(r.error)throw Error(r.error);
    const m=r.manifest;
    const data={'Project':m.metadata.project||m.metadata.host||'Custom','Device':m.metadata.device||'Unknown','Duration':(m.duration_ns/1e9).toFixed(3)+' s','Frames':m.frame_count,'Events':m.event_count,'Size':size(r.bytes),'ID':m.id};
    for(const [key,value] of Object.entries(data)){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value;metadata.append(dt,dd)}
    for(const c of m.channels){const span=document.createElement('span');span.textContent=c.id;span.title=c.schema;channels.append(span)}
  }catch(e){if(details.open&&selected===id)library.showError(e.message)}
};
$('close-details').onclick=()=>details.close();
details.addEventListener('close',()=>{
  eventRequest?.abort();eventRequest=null;
  clearTimeout(timer);timer=null;
});
refresh();

}
