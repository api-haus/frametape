import {VideoPlayer} from './player.js';
import {DecodedFrames} from './decoded-frames.js';
import {mountLibrary} from './library.js';
import {annotationPointers} from './annotation-pointer.js';
import {preventPageZoom} from './page-zoom.js';
import {timelineGestures,timelineViewport} from './timeline-viewport.js';
import {mountSplitPane} from './split-pane.js';
import {createPaneWorkspace} from './pane-workspace.js';
import {mountWindowMenu} from './window-menu.js';
import {iconButton} from './review-icons.js';
import {mountBrushSize} from './review-brush-size.js';
import {mountPerformance} from './review-performance.js';
import {performanceData} from './performance-data.js';
import {mountEnvironment} from './review-environment.js';
import {mountFactReferences,mountLiveFact} from './review-facts.js';
import * as objects from './review-objects.js';
import * as transforms from './review-transform.js';
export function mount(host){

const $=id=>document.getElementById(id);
const review=$('review');
const share=$('share');
const copyText=value=>navigator.clipboard.writeText(value);
const facts=mountFactReferences({trigger:$('fact-picker'),choices:$('fact-choices'),status:$('fact-status'),
  storage:()=>window.localStorage,copyText});
preventPageZoom(document);
window.frametapeHost=host;
window.FrametapeVideoPlayer=VideoPlayer;
window.FrametapeDecodedFrames=DecodedFrames;
window.frametapeAnnotationPointers=annotationPointers;
window.frametapePreventPageZoom=preventPageZoom;
window.frametapeTimeline={timelineGestures,timelineViewport};
window.frametapeSplitPane=mountSplitPane;
window.frametapePerformance=({take,readEvents,...view})=>mountPerformance({...view,data:performanceData(take,readEvents)});
window.frametapeEnvironment=mountEnvironment;
window.frametapeEditorTools={...transforms,...objects,iconButton,mountBrushSize,mountLiveFact};
for(const trigger of document.querySelectorAll('#commands > button:not(#window-menu-button)')){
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
  if(menu.id==='window-menu')$('window-menu-button').focus({preventScroll:true});
  return true;
}
const main=document.querySelector('main');
const workspace=window.frametapeWorkspace=createPaneWorkspace(()=>window.localStorage,[
  ['library','Recordings','Library',[404,500]],
  ['picture','Picture','Editor',[820,520]],
  ['tools','Annotation tools','Editor',[240,430]],
  ['elements','Elements','Editor',[340,380]],
  ['properties','Properties','Editor',[350,485]],
  ['timeline','Timeline','Review',[720,230]],
  ['performance','Performance','Review',[720,540]],
  ['timing','Frame timing','Review',[440,560]],
],['frametape-pane:library','frametape-pane:objects','frametape-pane:scrob','frametape-window:review-view']);
mountWindowMenu({menu:$('window-menu'),trigger:$('window-menu-button'),workspace});
const narrow=matchMedia('(max-width:680px)');
let takeLoaded=false;
narrow.addEventListener('change',workspace.refresh);
const bindLibraryPointer=annotationPointers(document);
workspace.attach('library',{element:$('library-slot'),bindPointer:bindLibraryPointer,bounds:main,dock:{element:main,edge:()=> 'left'},
  dockHeader:document.querySelector('.library-search-row'),
  defaultMinimized:()=>libraryPane.legacyCollapsed ?? (takeLoaded && narrow.matches)});
const libraryPane=mountSplitPane({container:main,pane:$('library'),rail:$('library-rail'),axis:'x',name:'Recordings',
  property:'--library-width',bindPointer:bindLibraryPointer,
  mode:()=>workspace.isDocked('library') && workspace.isVisible('library') ? 'open' : workspace.isFloating('library') ? 'floating' : 'closed',
  toggle:closed=>workspace.act('library',closed?'minimize':'show',false),
  limits:()=>{
    const width=main.clientWidth,max=Math.max(0,Math.min(Math.floor(width*(width<=680?.5:.64)),width-168));
    return [Math.min(132,max),max];
  },
});
workspace.subscribe(()=>{
  const maximum=workspace.maximum();
  main.toggleAttribute('data-editor-max',maximum!==null && maximum!=='library');
  $('library-rail').inert=maximum!==null;
  review.inert=maximum==='library';
  libraryPane.refresh();
},libraryPane.reset);
main.addEventListener('panehidden',()=>{
  const rail=$('library-rail');
  const target=rail.hidden || rail.inert ? $('window-menu-button') : rail.querySelector('.pane-lip');
  target?.focus({preventScroll:true});
});
workspace.refresh();
if(host.saveMode==='draft'){document.querySelector('#empty p').textContent='Open local .ftape files to play and annotate. Drafts save automatically in this browser.';$('download').textContent='Export .ftape';}
let selected=null,openRequest,installedRequest;
const library=mountLibrary(host,open);
async function open(id){
  if(main.inert)return;
  const status=$('open-state');
  openRequest?.controller.abort();
  const request={id,controller:new AbortController(),focused:document.activeElement,play:false,installed:false};
  openRequest=request;
  const {signal}=request.controller;
  status.textContent='Preparing recording…';status.hidden=false;
  library.showError('');
  try{
    let html, generation;
    do {
      generation=review.contentWindow?.frametapeSaveGeneration;
      html=await host.reviewHTML(id,signal);
      if(signal.aborted)return;
      if(!await leave(signal)){if(!signal.aborted)host.selectedId=selected;return;}
      if(signal.aborted)return;
    } while(id===selected&&generation!==review.contentWindow?.frametapeSaveGeneration);
    selected=id;
    library.select(id);
    $('empty').style.display='none';review.style.display='block';$('download').disabled=false;share.disabled=false;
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
  const {id,focused,play}=request;
  const url=new URL(location.pathname,location.href);
  url.searchParams.set('take',id);
  const disposeFacts=facts.attach({
    document:review.contentDocument,recording:host.portal?url.href:`Recording ID: ${host.historyKey?.(id)??id}`,
  });
  review.contentWindow.addEventListener('pagehide',disposeFacts,{once:true});
  if(review.contentWindow.frametapeShortcut)library.markOpened(selected);
  // Native light dismissal only sees events in the document that owns the menu.
  review.contentDocument.addEventListener('pointerdown',dismissCommands,true);
  review.contentDocument.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&dismissCommands())event.preventDefault();
  },true);
  review.contentWindow.addEventListener('keydown',copyLinkShortcut);
  if(!openRequest){
    if(document.activeElement===focused&&!focused.matches('input, select, textarea'))review.focus();
    takeLoaded=true;
    workspace.refresh();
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
  if(event.data?.type==='saved')library.refreshRecord(event.data.id).catch(e=>library.showError(e.message));
});
addEventListener('keydown',event=>{
  if(main.inert)return;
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
async function leave(signal){
  const editor=review.contentWindow;
  if(!editor?.frametapeFlush || await editor.frametapeFlush())return true;
  if(signal?.aborted||!confirm('Discard unsaved annotations?'))return false;
  editor.frametapeDiscard();
  return true;
}
window.frametapePrepareLeave=async()=>{
  const saved=await (review.contentWindow?.frametapeFlush?.() ?? true);
  main.inert=true;
  return saved;
};
window.frametapeDiscard=()=>review.contentWindow?.frametapeDiscard?.();
window.frametapeCancelLeave=()=>{main.inert=false;};
$('open-file').hidden=$('open-folder').hidden=!host.canOpen;
$('open-file').onclick=()=>host.openFiles().catch(e=>library.showError(e.message));
$('open-folder').onclick=()=>host.openFolder().catch(e=>library.showError(e.message));
$('download').onclick=()=>$('review').contentWindow?.postMessage({type:'export'},'*');
if(host.portal){
  if(host.signout){
    const button=$('signout');button.hidden=false;
    button.onclick=async()=>{
      button.disabled=true;
      try{
        if(!await leave()){button.disabled=false;return;}
        main.inert=true;
        await host.signout();location.reload();
      }catch(error){window.frametapeCancelLeave();library.showError(error.message);button.disabled=false;}
    };
  }
  share.hidden=false;
  let feedback;
  share.onclick=async()=>{
    const status=$('command-status');
    clearTimeout(feedback);
    try{await copyText(location.href);status.textContent='Link copied'}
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
refresh();

}
