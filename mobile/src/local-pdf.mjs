import {nativePdfLines} from './pdf-lines.mjs';
import {loadPdf,pdfjs} from '@reader/pdfEngine.ts';
import {choosePdfPath,hasReliableText,pdfPaintEvidence} from './pdf-page-policy.mjs';
export function openPdf(url){
 return loadPdf(url,{local:true});
}
export async function inspectPdfPage(page){
 let native='',structure;
 try{
  const payload=await page.getTextContent();
  ({text:native,structure}=nativePdfLines(payload.items,page.view,page.rotate));
 }catch{/* An unreadable text layer is not proof of an empty page. */}
 if(hasReliableText(native))return {text:native,state:'native',structure};
 let evidence;
 try{evidence=pdfPaintEvidence(await page.getOperatorList(),page.view,pdfjs.OPS);}
 catch{evidence={ink:true,largeImage:!native.trim()};}
 const state=choosePdfPath(native,evidence);
 return {state,structure:state==='native'?structure:undefined,text:state==='native'?native:'',fallback:state==='scan'?native:''};
}
