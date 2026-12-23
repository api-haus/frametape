// Server-backed storage/media adapter. Native shell supplies file dialogs; review remains shared.
const base=new URL('./',location.href);
async function json(path,options){const response=await fetch(new URL(path,base),options);if(!response.ok)throw new Error(await response.text());return response.json()}
async function prepared(path,{signal,headers,...options}={}){
  const end=performance.now()+300000;
  let delay=8;
  do{
    const response=await fetch(new URL(path,base),{...options,signal,headers:{Prefer:'respond-async',...headers}});
    if(response.status!==202&&response.status!==409&&response.status!==503){if(!response.ok)throw new Error(await response.text());return response;}
    await response.body?.cancel();
    delay=Math.min(350,delay*2);
    await new Promise((resolve,reject)=>{
      signal?.throwIfAborted();
      const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},delay);
      function abort(){clearTimeout(timer);reject(signal.reason)}
      signal?.addEventListener('abort',abort,{once:true});
    });
  }while(performance.now()<end);
  throw Error('Recording preparation timed out. Open the recording again to retry.');
}

export const host={
  saveMode:'recording',
  canOpen:!!window.frametapeNative,
  portal: document.documentElement.dataset.portal === 'true',
  signout:async()=>{const response=await fetch('/auth/logout',{method:'POST'});if(!response.ok)throw Error(await response.text())},
  uploads:()=>json('uploading'),
  selectedId:new URL(location.href).searchParams.get('take'),
  list:()=>json('catalog'),
  record:id=>json('record/'+encodeURIComponent(id)),
  frame:async(id,index)=>{await prepared(`frame-ready/${id}/${index}`);return new URL(`frame/${id}/${index}`,base).href},
  events:async(id,{frame,channels,signal})=>{
    const path='events/'+encodeURIComponent(id);
    const query=new URLSearchParams(channels?.map(channel=>['channel',channel]));
    const response=await prepared(frame==null?path+'?'+query:path+'/'+frame,{signal});
    return response.json();
  },
  reviewHTML:async(id,signal)=>(await prepared('review/'+id,{signal})).text(),
  video:async(id,compatible=false,signal)=>{const media=await (await prepared(`media/${id}/${compatible?1:0}`,{signal})).json();return {...media,url:new URL(media.url,base).href}},
  save:(id,annotations,revision)=>json('annotations/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,annotations})}),
  export:async(id,annotations,revision)=>{const response=await fetch(new URL('copy/'+id,base),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({annotations,revision})});if(!response.ok)throw new Error(await response.text());const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='recording-annotated.ftape';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);return {state:'download'}},
  openFiles:async()=>window.frametapeNative?.open('file'),
  openFolder:async()=>window.frametapeNative?.open('folder'),
  download:async id=>{const link=document.createElement('a');link.href=new URL('download/'+id,base);link.download='';link.click()},
  onChange:()=>{},
};
