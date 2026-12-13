import {loadPdf,pdfjs} from '@reader/pdfEngine.ts';
import {choosePdfPath,hasReliableText,pdfPaintEvidence} from './pdf-page-policy.mjs';
export function openPdf(url){
 return loadPdf(url,{local:true});
}
export async function inspectPdfPage(page){
 let native='';
 try{
  const payload=await page.getTextContent();
  native=payload.items.map(item=>(item.str??'')+(item.hasEOL?'\n':' ')).join('').trim();
 }catch{/* An unreadable text layer is not proof of an empty page. */}
 if(hasReliableText(native))return {text:native,state:'native'};
 let evidence;
 try{evidence=pdfPaintEvidence(await page.getOperatorList(),page.view,pdfjs.OPS);}
 catch{evidence={ink:true,largeImage:!native.trim()};}
 const state=choosePdfPath(native,evidence);
 return {state,text:state==='native'?native:'',fallback:state==='scan'?native:''};
}
