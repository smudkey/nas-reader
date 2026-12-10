import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPdfPages,exchangePdfPages} from '../src/pdf-text-sync.mjs';

test('pulls the active page first, preserves local text, and uploads just the missing NAS OCR pages',async()=>{
 let item={content:{version:{},sections:Array.from({length:26},()=>({text:'',pdfTextState:'pending'}))}};
 item.content.sections[0]={text:'Phone read this page',pdfTextState:'ocr'};
 item.content.sections[17]={text:'Existing mobile reading anchor',pdfTextState:'ocr'};
 const requests=[];
 const result=await exchangePdfPages({
  binding:{library:'l',digest:'h',page_count:26,version:'v'},preferred:20,upload:true,
  read:async()=>item,
  merge:async pages=>{const out=applyPdfPages(item,pages);item=out.item;return out.changed;},
  request:async ({action,want,changes})=>{
   requests.push({action,want,changes});
   const available=Array.from({length:25},(_,i)=>i+2);
   if(action==='push'){assert.deepEqual(changes,[{page:1,text:'Phone read this page'}]);return {written:1,available:[1,...available]};}
   return {version:'v',available,texts:want.filter(page=>page>1).map(page=>({page,text:'NAS text '+page}))};
  },
 });
 assert.equal(requests[0].want[0],20);
 assert.equal(item.content.sections[17].text,'Existing mobile reading anchor');
 assert.equal(item.content.sections[19].text,'NAS text 20');
 assert.deepEqual(result,{pulled:24,pushed:1});
});

test('a late local OCR result cannot overwrite text already delivered by NAS',()=>{
 const item={content:{version:{},sections:[{text:'',pdfTextState:'pending'}]}};
 const first=applyPdfPages(item,[{page:1,text:'NAS scan text',state:'nas'}]);
 const late=applyPdfPages(first.item,[{page:1,text:'Phone scan text',state:'ocr'}]);
 assert.deepEqual(first.changed,[1]);
 assert.deepEqual(late.changed,[]);
 assert.equal(late.item.content.sections[0].text,'NAS scan text');
 assert.equal(late.item.content.reflowRevision,1);
});
