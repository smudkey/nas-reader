import {openPdf,inspectPdfPage} from './local-pdf.mjs';
import {getContent,getOcrState,storePdfPageResults,mirroredPdfPage} from './offline-db.mjs';
import {pendingPages,summarizeOcr} from './ocr-pages.mjs';
import {pagePriority,hasReliableText,rasterKind} from './pdf-page-policy.mjs';

const asset=path=>new URL('/ocr'+path,location.href).href;
async function loadWorker(logger){
 const {createWorker}=await import('tesseract.js');
 let startupError,timer,abandoned=false;
 const failed=new Promise((_,reject)=>{
  startupError=reject;
  timer=setTimeout(()=>reject(new Error('本机识别模型加载超时，请重试。')),45000);
 });
 try{
  return await Promise.race([failed,createWorker(['chi_sim','eng'],1,{
   workerPath:asset('/worker.min.js'),corePath:asset('/tesseract-core-lstm.wasm.js'),
   langPath:asset(''),gzip:false,workerBlobURL:false,cacheMethod:'none',logger,
   errorHandler:error=>startupError(new Error(String(error))),
  }).then(worker=>{if(abandoned)void worker.terminate();return worker;})]);
 }catch(error){abandoned=true;throw error;}
 finally{clearTimeout(timer);}
}
function inspectRaster(canvas){
 const sample=document.createElement('canvas');
 sample.width=96;sample.height=96;
 try{
  const ctx=sample.getContext('2d',{alpha:false,willReadFrequently:true});
  ctx.drawImage(canvas,0,0,96,96);
  const pixels=ctx.getImageData(0,0,96,96).data;
  return rasterKind(pixels);
 }catch{return 'scan';}
 finally{sample.width=sample.height=0;}
}
export async function recognizePdf(key,url,{start,end,onProgress=()=>{},onPage=()=>{},onReadable=()=>{},preferred=()=>null,beforePage,automatic=false,signal}){
 if(!url)throw new Error('本机 PDF 原件不可用。');
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start)throw new Error('请检查起止页码。');
 const initial=await getOcrState(key);
 if(!initial)throw new Error('此书的本机正文已移除。');
 if(end>initial.content.sections.length)throw new Error('结束页码超过了原文页数。');
 const pages=pendingPages(initial.content,automatic?initial.attempted:[],start,end);
 if(!automatic){
  for(let page=start;page<=end;page++)if(['ocr','image'].includes(initial.content.sections[page-1]?.pdfTextState)&&!pages.includes(page))pages.push(page);
 }
 const summary=summarizeOcr(initial.content,initial.attempted);
 onPage({...summary});
 if(!pages.length)return initial.content;
 const check=()=>{if(signal?.aborted)throw new DOMException('已暂停文字识别','AbortError');};
 check();
 const job=openPdf(url);
 let worker,canvas,pageNumber=start,written=0,announced=false,batch=[],last=initial.content;
 const flush=async()=>{
  if(!batch.length)return;
  const completed=batch;batch=[];
  const saved=await storePdfPageResults(key,completed,{details:true});
  if(!saved)throw new Error('此书的本机正文已移除。');
  last=saved.content;
  onPage(summarizeOcr(last,saved.attempted));
  const ready=completed.filter(item=>saved.changed.includes(item.page));
  if(ready.some(item=>item.state==='ocr'&&last.sections[item.page-1]?.pdfTextState==='ocr'))
   window.dispatchEvent(new CustomEvent('offline-ocr-produced',{detail:key}));
  if(ready.length){announced=true;onReadable(ready.map(item=>item.page));}
 };
 try{
  const pdf=await job.promise;
  if(end>pdf.numPages)throw new Error('结束页码超过了原文页数。');
  const remaining=new Set(pages);
  let destination=-1,order=[],cursor=0;
  while(remaining.size){
   check();
   const priority=automatic?(preferred()??start):start;
   if(priority!==destination||cursor>=order.length){destination=priority;order=pagePriority(remaining,priority);cursor=0;}
   pageNumber=order[cursor++];remaining.delete(pageNumber);
   if(beforePage)await beforePage(pageNumber);
   check();
   if(mirroredPdfPage(key,pageNumber))continue;
   const page=await pdf.getPage(pageNumber);
   try{
    const saved=initial.content.sections[pageNumber-1];
    let result=saved.pdfTextState==='scan'?
     {state:'scan',text:'',fallback:saved.pdfTextFallback}:await inspectPdfPage(page);
    check();
    const usedOcr=result.state==='scan';
    if(usedOcr){
     // Text extracted from a nearby page can be shown before loading the OCR model.
     await flush();
     canvas??=document.createElement('canvas');
     const base=page.getViewport({scale:1});
     const render=async limit=>{
      const viewport=page.getViewport({scale:limit/Math.max(base.width,base.height)});
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#fff'}).promise;
     };
     onProgress(`正在准备扫描第 ${pageNumber} 页…`);
     await render(automatic?1750:2200);
     check();
     if(mirroredPdfPage(key,pageNumber))continue;
     const raster=inspectRaster(canvas);
     const previous=saved.text?.trim()||result.fallback?.trim()||'';
     if(raster==='blank')result={state:'blank',text:''};
     else if(automatic&&raster==='photo'&&!previous)result={state:'image',text:''};
     else{
      if(!worker){
       onProgress('正在加载本机识别模型…');
       worker=await loadWorker(message=>{
        if(message.status==='recognizing text')onProgress(`第 ${pageNumber} 页 · ${Math.round(message.progress*100)}%`);
       });
      }
      check();
      let recognition=(await worker.recognize(canvas)).data;
      let found=recognition.text.trim();
      if(automatic&&!/[\p{L}\p{N}]/u.test(found)){
       await render(2200);check();recognition=(await worker.recognize(canvas)).data;found=recognition.text.trim()||found;
      }
      // A low-confidence photo should not produce a page of random
      // characters or sync those characters as authoritative OCR text.
      const photo=automatic&&recognition.confidence<42&&!/\p{L}/u.test(previous)&&
       !/[\u3400-\u9fff]{8}|[a-z]{5}\s+[a-z]{4}/iu.test(found);
      result=photo?{state:'image',text:''}:{state:found?'ocr':previous?'native':'empty',text:found||previous};
     }
    }else if(!result.text&&hasReliableText(saved.text??''))result={state:'native',text:saved.text};
    if(result.text.trim())written++;
    batch.push({page:pageNumber,text:result.text,state:result.state,structure:result.structure});
    if(usedOcr||batch.length>=8||result.text.trim()&&(!announced||pageNumber===priority))await flush();
   }finally{page.cleanup();}
   if(automatic&&!batch.length)await new Promise(resolve=>setTimeout(resolve,0));
  }
  await flush();
  if(!automatic&&!written&&!initial.content.sections.slice(start-1,end).some(section=>section.text?.trim()))
   throw new Error('未识别到文字。可换一页重试，或继续阅读扫描原页。');
  return last??await getContent(key);
 }catch(error){
  await flush().catch(()=>{});
  throw error instanceof Error?error:new Error(String(error));
 }finally{if(canvas)canvas.width=canvas.height=0;await worker?.terminate().catch(()=>{});await job.destroy().catch(()=>{});}
}
