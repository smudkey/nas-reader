import * as pdfjs from 'pdfjs-dist';
import workerPath from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc=workerPath;
export {pdfjs};

// Android and iOS can expose a canvas or ImageDecoder API that still fails
// for large/eccentric PDF images. Use PDF.js's JPEG decoder on handhelds.
export const constrainedPdf=()=>/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||
 (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);

export function loadPdf(url:string,{local=false,compatibility=false}={}){
 const constrained=constrainedPdf();
 const asset=(directory:string)=>new URL('/pdfjs/'+directory+'/',document.baseURI).href;
 return pdfjs.getDocument({
  url,enableXfa:false,wasmUrl:asset('wasm'),iccUrl:asset('iccs'),
  cMapUrl:asset('cmaps'),standardFontDataUrl:asset('standard_fonts'),useWorkerFetch:true,
  // Capacitor file URLs and blobs provide the local source without relying on range support.
  disableRange:local,
  isImageDecoderSupported:!constrained&&!compatibility,
  isOffscreenCanvasSupported:typeof OffscreenCanvas!=='undefined'&&!compatibility,
  canvasMaxAreaInBytes:constrained?24_000_000:64_000_000,
 });
}
