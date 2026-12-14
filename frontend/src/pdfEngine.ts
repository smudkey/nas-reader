import {readerBytes} from './readerParts';
import * as pdfjs from 'pdfjs-dist';
import workerPath from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc=workerPath;
export {pdfjs};

// Android and iOS can expose a canvas or ImageDecoder API that still fails
// for large/eccentric PDF images. Use PDF.js's JPEG decoder on handhelds.
export const constrainedPdf=()=>/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||
 (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);

export function loadPdf(url:string|Uint8Array<ArrayBuffer>,{local=false,compatibility=false}={}){
 const constrained=constrainedPdf();
 const asset=(directory:string)=>new URL('/pdfjs/'+directory+'/',document.baseURI).href;
 return pdfjs.getDocument({
  ...(typeof url==='string'?{url}:{data:url}),enableXfa:false,wasmUrl:asset('wasm'),iccUrl:asset('iccs'),
  cMapUrl:asset('cmaps'),standardFontDataUrl:asset('standard_fonts'),useWorkerFetch:true,
  // Capacitor file URLs and blobs provide the local source without relying on range support.
  disableRange:local,
  isImageDecoderSupported:!constrained&&!compatibility,
  isOffscreenCanvasSupported:typeof OffscreenCanvas!=='undefined'&&!compatibility,
  canvasMaxAreaInBytes:constrained?24_000_000:64_000_000,
 });
}

export function openReadingPdf(source:string,local:boolean,compatibility=false){
 if(local)return loadPdf(source,{local,compatibility});
 const controller=new AbortController();
 let task:pdfjs.PDFDocumentLoadingTask|undefined;
 const promise=readerBytes(source,controller.signal).then(data=>{
  if(controller.signal.aborted)throw new DOMException('取消载入','AbortError');
  task=loadPdf(data,{compatibility});
  return task.promise;
 });
 return {promise,async destroy(){controller.abort();await task?.destroy();}};
}

export const pdfLeaf=(versionId:string,page:number)=>'/versions/'+versionId+'/reader/page?page='+page;
