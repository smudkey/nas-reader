import {getOcrState,getOriginal} from './offline-db.mjs';
import {originalUrl,prepareNasPdfText,waitForNasPdfPage} from './offline-client.mjs';
import {pendingPages,prioritizedPdfBooks} from './ocr-pages.mjs';

let candidates=[],active=null,controller=null,manualCount=0,preferred='',processing='';
const failed=new Set(),done=new Set();
const preferredPages=new Map();
const changed=key=>window.dispatchEvent(new CustomEvent('offline-ocr',{detail:key}));
const report=(key,progress,phase='working')=>window.dispatchEvent(new CustomEvent('offline-ocr-progress',{detail:{key,progress,phase}}));
const readable=(key,pages)=>window.dispatchEvent(new CustomEvent('offline-ocr-partial',{detail:{key,pages}}));

export function updateOcrQueue(books,key){
 const pdfs=books.filter(entry=>entry.version.format==='pdf');
 const next=new Set(pdfs.map(entry=>entry.key));
 for(const entry of candidates)if(!next.has(entry.key)){done.delete(entry.key);failed.delete(entry.key);preferredPages.delete(entry.key);}
 if(controller&&(document.hidden||key&&key!==preferred&&pdfs.some(entry=>entry.key===key)))controller.abort();
 candidates=pdfs;preferred=key;
 kick();
}

export function prioritizeOcr(key,page){
 preferred=key;
 if(Number.isInteger(page)&&page>0)preferredPages.set(key,page);
 failed.delete(key);
 if(controller&&processing!==key)controller.abort();
 kick();
}

function kick(){
 if(active||manualCount||document.hidden||!candidates.some(entry=>!done.has(entry.key)&&!failed.has(entry.key)))return;
 controller=new AbortController();
 const {signal}=controller;
 active=(async()=>{
  const books=prioritizedPdfBooks(candidates,preferred);
  for(const entry of books){
   if(signal.aborted||document.hidden)return;
   if(done.has(entry.key)||failed.has(entry.key)||!candidates.some(book=>book.key===entry.key))continue;
   let url;
   try{
    let state=await getOcrState(entry.key);
    const end=state?.content.sections.length??0;
    if(!end||!pendingPages(state.content,state.attempted,1,end).length){done.add(entry.key);continue;}
    await prepareNasPdfText(entry,preferredPages.get(entry.key)??Number(entry.state?.position?.section??0)+1);
    if(signal.aborted||document.hidden)return;
    state=await getOcrState(entry.key);
    if(!state||!pendingPages(state.content,state.attempted,1,end).length){done.add(entry.key);continue;}
    url=originalUrl(entry);
    if(entry.local){const file=await getOriginal(entry.key);if(file)url=URL.createObjectURL(file);}
    if(!url){failed.add(entry.key);continue;}
    processing=entry.key;
    window.dispatchEvent(new CustomEvent('offline-ocr-work',{detail:entry.key}));
    const {recognizePdf}=await import('./local-ocr.mjs');
    await recognizePdf(entry.key,url,{start:1,end,automatic:true,signal,preferred:()=>preferredPages.get(entry.key)??Number(entry.state?.position?.section??0)+1,
     beforePage:page=>waitForNasPdfPage(entry.key,page),
     onPage:progress=>report(entry.key,progress),onReadable:pages=>readable(entry.key,pages)});
    done.add(entry.key);
   }catch(error){if(!signal.aborted){failed.add(entry.key);report(entry.key,null,'error');}}
   finally{
    if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
    if(url){changed(entry.key);if(!failed.has(entry.key))report(entry.key,null,'idle');window.dispatchEvent(new CustomEvent('offline-ocr-work',{detail:''}));}
    processing='';
   }
  }
 })().finally(()=>{active=null;controller=null;kick();});
}

let manualTail=Promise.resolve();
export function recognizeManually(key,url,range){
 manualCount++;
 controller?.abort();
 const task=manualTail.then(async()=>{
  await active;
  const {recognizePdf}=await import('./local-ocr.mjs');
  return recognizePdf(key,url,{...range,onPage:progress=>report(key,progress)});
 });
 manualTail=task.catch(()=>{});
 return task.finally(()=>{changed(key);report(key,null,'idle');manualCount--;kick();});
}
