export function installReaderCompatibility(workerPolyfills) {
 // Streamed books use the installed NAS web UI, which can predate the APK.
 // Keep its first paragraph and landscape insets aligned with the measuring columns.
 if(typeof document!=='undefined'&&location.hash.startsWith('#/read/')){
  // Online books are rendered by the NAS, in a separate first-party WebView.
  // Mirror the same device's intervals and confirmed note changes only. Never
  // replay an activity request or copy the server's historical note list.
  const sink=globalThis.NasDeviceReading??globalThis.webkit?.messageHandlers?.NasDeviceReading;
  const route=/^#\/read\/([0-9a-f]{32})\/([0-9a-f]{32})(?:\?|$)/.exec(location.hash);
  if(sink&&route&&window===window.top){
   const [,book,version]=route;
   const send=event=>{
    try{sink.postMessage(JSON.stringify({book,version,...event}));}catch{/* NAS reading stays independent. */}
   };
   const request=globalThis.fetch;
   globalThis.fetch=function(url,options){
    const method=options?.method;
    const result=request.apply(this,arguments);
    if(url==='/api/activity'&&method==='POST'){
     try{
      const data=JSON.parse(options.body);
      if(data.book_id===book&&data.version_id===version){
       const {id,start,end,exposures}=data;
       send({type:'activity',activity:{id,start,end,exposures}});
      }
     }catch{/* Ignore unrelated payloads. */}
    }else if(typeof url==='string'&&(url==='/api/notes'&&method==='POST'||
       method==='PATCH'&&/^\/api\/notes\/[a-f0-9]{32}$/.test(url)||
       method==='DELETE'&&/^\/api\/notes\/[a-f0-9]{32}(?:\?undo_highlight=true)?$/.test(url))){
     return result.then(async response=>{
      if(response.ok&&!response.redirected){
       if(method==='DELETE')send({type:'remove',id:url.slice(11,43)});
       else try{
        const note=await response.clone().json();
        if(note.book_id===book&&(!note.version_id||note.version_id===version))send({type:'note',note});
       }catch{/* Keep the original API response available to the reader. */}
      }
      return response;
     });
    }
    return result;
   };
  }
  const alignPages=()=>{
   const style=document.createElement('style');
   style.textContent=`
    .text-page-content>:first-child:is(.text-source-paragraph,.text-reflow-list,.text-reflow-quote,.text-reflow-code,.text-reflow-heading){margin-top:0!important}
    @media(max-height:480px){
     .reader-refined .reading-text.text-page-content{padding-block:max(12px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-bottom))!important}
    }`;
   document.head?.append(style);
  };
  if(document.head)alignPages();
  else document.addEventListener('readystatechange',alignPages,{once:true});
 }
 const c=globalThis.crypto;
 if(c&&typeof c.randomUUID!=='function'&&typeof c.getRandomValues==='function'){
  Object.defineProperty(c,'randomUUID',{configurable:true,writable:true,value(){
   const bytes=c.getRandomValues(new Uint8Array(16));
   bytes[6]=(bytes[6]&15)|64;
   bytes[8]=(bytes[8]&63)|128;
   const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
   return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }});
 }
 if(!workerPolyfills||typeof Worker!=='function')return;
 // Only the NAS's PDF.js worker needs a compatibility prelude. Its original module
 // is still loaded at its own URL with the same origin, cookie jar and CSP.
 globalThis.Worker=class NasPdfWorker extends Worker {
  constructor(value,options){
   let url;
   try{url=new URL(value,location.href);}catch{}
   if(options?.type!=='module'||url?.origin!==location.origin||
      !/\/pdf\.worker(?:\.min)?(?:-[\w-]+)?\.mjs$/.test(url.pathname)){
    super(value,options);
    return;
   }
   const queue='const nasMessages=[];const nasQueue=e=>{e.stopImmediatePropagation();nasMessages.push(e);};self.addEventListener("message",nasQueue);';
   const start='\nawait import('+JSON.stringify(url.href)+');self.removeEventListener("message",nasQueue);for(const nasMessage of nasMessages)self.dispatchEvent(nasMessage);';
   const entry=URL.createObjectURL(new Blob([queue,workerPolyfills,start],{type:'text/javascript'}));
   try{
    super(entry,options);
   }catch(error){
    URL.revokeObjectURL(entry);
    throw error;
   }
   const release=()=>URL.revokeObjectURL(entry);
   this.addEventListener('message',release,{once:true});
   this.addEventListener('error',release,{once:true});
   this.nativeTerminate=()=>{release();super.terminate();};
  }
  terminate(){if(this.nativeTerminate)this.nativeTerminate();else super.terminate();}
 };
}
