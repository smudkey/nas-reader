// Plain HTTP on a LAN exposes getRandomValues but not necessarily randomUUID.
export function readingId(source:Crypto=crypto){
 const bytes=source.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;
 bytes[8]=(bytes[8]&63)|128;
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

// End an interval exactly once, even when blur, visibilitychange and pagehide
// arrive together. Never count time before loading, in the background or asleep.
export function activityClock(visible:boolean,now=Date.now()){
 let start:number|null=visible?now:null;
 return {
  resume(time=Date.now()){start??=time;},
  tick(stop=false,time=Date.now()){
   const from=start;
   if(from===null)return;
   start=stop?null:time;
   if(time-from<1000||time-from>35000)return;
   return {start:new Date(from).toISOString(),end:new Date(time).toISOString()};
  }
 };
}

// Keep failed intervals for this page lifetime, even when the reader has
// returned to the library. A retry must reuse the original event ID.
export function activityDelivery<T>(send:(event:T)=>Promise<unknown>){
 const pending=new Set<T>();
 let timer:ReturnType<typeof setTimeout>|undefined;
 let delay=3000,replaying=false;
 function schedule(){
  if(timer||replaying||!pending.size)return;
  if(navigator.onLine)timer=setTimeout(flush,delay);
  window.addEventListener('online',flush);
  window.addEventListener('reader-auth',clear);
 }
 function clear(){
  clearTimeout(timer);timer=undefined;
  window.removeEventListener('online',flush);
  window.removeEventListener('reader-auth',clear);
  pending.clear();delay=3000;
 }
 const transient=(error:unknown)=>['network','timeout'].includes((error as {kind?:string})?.kind??'');
 async function submit(event:T){
  try{await send(event);}
  catch(error){
   if(!transient(error)||pending.size>=240)throw error;
   pending.add(event);schedule();
  }
 }
 async function flush(){
  if(replaying)return;
  replaying=true;clearTimeout(timer);timer=undefined;
  try{
   for(const event of pending){
    try{await send(event);}
    catch(error){
     if(transient(error)){delay=Math.min(delay*2,60000);break;}
     window.dispatchEvent(new CustomEvent('reader-toast',{detail:'部分阅读时长未能补记，请检查书库连接。'}));
    }
    pending.delete(event);
   }
  }finally{
   replaying=false;
   if(pending.size)schedule();else clear();
  }
 }
 return submit;
}
