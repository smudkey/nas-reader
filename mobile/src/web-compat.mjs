export function installReaderCompatibility(workerPolyfills) {
 // Streamed books use the installed NAS web UI, which can predate the APK.
 // Keep its first paragraph and landscape insets aligned with the measuring columns.
 if(typeof document!=='undefined'&&location.hash.startsWith('#/read/')){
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
