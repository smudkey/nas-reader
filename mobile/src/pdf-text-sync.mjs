import {pagePriority} from './pdf-page-policy.mjs';

export function reusablePdfText(value){
 const text=(value??'').trim();
 if(!text||/^(?:page|p\.?|第)\s*\d+\s*(?:页)?$/iu.test(text))return false;
 const useful=text.match(/[\p{L}\p{Nd}]/gu)?.length??0,replacement=text.match(/\uFFFD/gu)?.length??0;
 return (/\p{L}/u.test(text)||useful>=24)&&!(replacement>2&&replacement>useful/4);
}
const usable=section=>reusablePdfText(section?.text);

export function applyPdfPages(item,results){
 if(!item?.content?.sections)return {item,changed:[],updated:false};
 const content=item.content,sections=[...content.sections],attempts=new Set(item.ocrAttempted??[]);
 const changed=[];let updated=false;
 for(const {page,text,state,structure} of results){
  if(!Number.isInteger(page)||page<1||typeof text!=='string')continue;
  const section=sections[page-1];
  if(!section)continue;
  const same=text===section.text;
  const hints=(state==='native'||state==='nas')&&Array.isArray(structure)&&structure.length?structure:undefined;
  // A later extraction can supply the missing geometry without changing
  // a single character. Invalidate the page index, not the reading anchors.
  if(same&&hints&&!section.structure?.length&&section.pdfTextState===state){
   sections[page-1]={...section,structure:hints};
   changed.push(page);updated=true;attempts.add(page);
   continue;
  }
  if(state==='nas'&&(!usable({text})||usable(section))||state!=='nas'&&section.pdfTextState==='nas')continue;
  if(same&&state===section.pdfTextState&&attempts.has(page))continue;
  if(!same||hints&&!section.structure?.length||!text&&state!==section.pdfTextState)changed.push(page);
  updated=true;attempts.add(page);
  sections[page-1]={...section,text,pdfTextState:state,pdfTextFallback:undefined,
   structure:same&&section.structure?.length?section.structure:hints};
 }
 if(!updated)return {item,changed,updated};
 const merged={...content,sections,reflowRevision:(content.reflowRevision??0)+Number(changed.length>0),
  version:{...content.version,text_pages:sections.filter(page=>page.text?.trim()).length}};
 return {item:{...item,content:merged,ocrAttempted:[...attempts]},changed,updated};
}

export async function exchangePdfPages({binding,preferred=1,upload=false,read,merge,request,onInventory=()=>{}}){
 const initial=await read();
 if(!initial?.content.sections.length)return {pulled:0,pushed:0};
 const missing=pagePriority(initial.content.sections.flatMap((section,i)=>usable(section)?[]:[i+1]),preferred);
 const first=await request({...binding,action:'inventory',want:missing.slice(0,16)});
 const available=new Set(first.available);
 onInventory(available);
 const wanted=new Set(missing);let pulled=0,pushed=0;
 const accept=async response=>{
  const texts=response.texts.filter(item=>wanted.has(item.page)&&reusablePdfText(item.text));
  for(const item of texts)wanted.delete(item.page);
  if(texts.length)pulled+=(await merge(texts.map(item=>({...item,state:'nas'})))).length;
 };
 await accept(first);
 const remainder=missing.filter(page=>available.has(page)&&wanted.has(page));
 for(let i=0;i<remainder.length;i+=16){
  await accept(await request({...binding,version:first.version,action:'pull',want:remainder.slice(i,i+16)}));
 }
 if(!upload)return {pulled,pushed};
 const current=await read();
 if(!current)return {pulled,pushed};
 let batch=[],bytes=0;const encoder=new TextEncoder();
 const push=async()=>{
  if(!batch.length)return;
  const response=await request({...binding,version:first.version,action:'push',changes:batch});
  pushed+=response.written;batch=[];bytes=0;
 };
 for(const page of pagePriority(current.content.sections.flatMap((section,i)=>
  section.pdfTextState==='ocr'&&usable(section)&&!available.has(i+1)?[i+1]:[]),preferred)){
  const text=current.content.sections[page-1].text,entry={page,text},size=encoder.encode(JSON.stringify(entry)).length;
  if(text.length>40_000||size>350_000)continue;
  if(batch.length===8||bytes+size>350_000)await push();
  batch.push(entry);bytes+=size;
 }
 await push();
 return {pulled,pushed};
}
