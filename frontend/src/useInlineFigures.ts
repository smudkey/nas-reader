import {findPdfInk,type PdfCrop} from './pdfLayout';
import {insideFigure} from './readerNavigation';
import {useEffect,type RefObject} from 'react';
import type {PDFDocumentLoadingTask,PDFPageProxy,RenderTask} from 'pdfjs-dist';

// Old downloads lack image coordinates. Inspect only a visible scan
// label, without re-importing the book or changing pagination.
async function findScanImage(page:PDFPageProxy,box:number[],previous=false){
 if(page.rotate)return;
 const {pdfjs:{OPS,Util}}=await import('./pdfEngine');
 const {fnArray,argsArray}=await page.getOperatorList();
 const [x0,y0,x1,y1]=page.view,width=x1-x0,height=y1-y0;
 let matrix=[1,0,0,1,0,0];
 const stack:number[][]=[],candidates:number[][]=[];
 for(let i=0;i<fnArray.length;i++){
  const op=fnArray[i],args=argsArray[i];
  if(op===OPS.save||op===OPS.paintFormXObjectBegin){
   stack.push(matrix);
   if(op===OPS.paintFormXObjectBegin&&args?.[0]?.length===6)matrix=Util.transform(matrix,args[0]);
  }else if(op===OPS.restore||op===OPS.paintFormXObjectEnd)matrix=stack.pop()??matrix;
  else if(op===OPS.transform)matrix=Util.transform(matrix,args);
  else if(op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject){
   const [a,b,c,d,x,y]=matrix;
   const l=(x-x0)/width,t=(y1-y-d)/height,w=a/width,h=d/height;
   if(Math.abs(b)+Math.abs(c)>.01||a/d<.8||a/d>1.25||w<.055||h<.055||w>.35||
      l<0||t<0||l+w>1.001||t+h>1.001||Math.abs(box[0]+box[2]/2-l-w/2)>.08)continue;
   if(previous?t+h>=.85:box[1]-t-h>=-.01&&box[1]-t-h<=.085)candidates.push([l,t,w,h]);
  }
 }
 return candidates.length===1?candidates[0]:undefined;
}

// A scanned sheet may contain a second white margin inside the bitmap.
// Sample a small copy once per rendered sheet, never in the touch stream.
const inkBounds=new WeakMap<HTMLCanvasElement,PdfCrop>();
function measureInk(canvas:HTMLCanvasElement){
 const sample=document.createElement('canvas'),scale=180/Math.max(canvas.width,canvas.height);
 sample.width=Math.max(1,Math.round(canvas.width*scale));
 sample.height=Math.max(1,Math.round(canvas.height*scale));
 const ctx=sample.getContext('2d');
 if(!ctx)return;
 ctx.drawImage(canvas,0,0,sample.width,sample.height);
 const crop=findPdfInk(ctx.getImageData(0,0,sample.width,sample.height).data,sample.width,sample.height);
 if(crop)inkBounds.set(canvas,crop);
}

export function hitFigure(target:EventTarget|null,x:number,y:number){
 const cue=(target as Element)?.closest?.<HTMLButtonElement>('button.inline-figure[data-original-page]');
 const canvas=cue?.querySelector('canvas[data-painted]');
 if(!cue||!(canvas instanceof HTMLCanvasElement))return;
 const box=canvas.getBoundingClientRect();
 if(!insideFigure(x-box.left,y-box.top,box.width,box.height,canvas.width,canvas.height))return;
 const crop=inkBounds.get(canvas);
 if(crop){
  const scale=Math.min(box.width/canvas.width,box.height/canvas.height);
  const u=.5+(x-box.left-box.width/2)/(scale*canvas.width);
  const v=.5+(y-box.top-box.height/2)/(scale*canvas.height);
  if(u<crop.x||v<crop.y||u>crop.x+crop.w||v>crop.y+crop.h)return;
 }
 return Number(cue.dataset.originalPage);
}

// Only visible cues request source pixels. The invisible pagination strip reserves
// identical space but must not open a second document or decode any images.
export function useInlineFigures(host:RefObject<HTMLElement|null>,active:boolean,versionId:string,localFile?:string){
 useEffect(()=>{
  const root=host.current;
  if(!root||!active)return;
  let source='',doc:Pick<PDFDocumentLoadingTask,'promise'|'destroy'>|undefined,render:RenderTask|undefined,generation=0;
  const update=async()=>{
   const serial=++generation;
   render?.cancel();
   const cues=Array.from(root.querySelectorAll<HTMLButtonElement>('.text-page-visible .inline-figure'));
   if(!cues.length)return;
   for(const cue of cues){
    if(serial!==generation)return;
    const canvas=cue.querySelector('canvas')!;
    if(canvas.hasAttribute('data-painted'))continue;
    const number=Number(cue.dataset.originalPage);
    const plate=cue.closest('.picture-page');
    delete cue.dataset.failed;
    try{
     const {openReadingPdf,pdfLeaf}=await import('./pdfEngine');
     if(serial!==generation)return;
     const next=localFile||pdfLeaf(versionId,number);
     if(!doc||source!==next){
      void doc?.destroy().catch(()=>{});
      source=next;doc=openReadingPdf(source,!!localFile);
     }
     const pdf=await doc.promise;
     if(serial!==generation)return;
     let page=await pdf.getPage(localFile?number:1);
     if(serial!==generation||!cue.isConnected)return;
     if(cue.dataset.scanBox){
      const box=JSON.parse(cue.dataset.scanBox);
      let rect=await findScanImage(page,box);
      if(!rect&&localFile&&number>1&&box[1]<.15){
       const prior=await pdf.getPage(number-1);
       rect=await findScanImage(prior,box,true);
       if(rect){
        page=prior;
        cue.dataset.originalPage=String(number-1);
        cue.dataset.caption='原第 '+(number-1)+' 页 · 点按放大';
        cue.setAttribute('aria-label','放大原第 '+(number-1)+' 页图表');
       }
      }
      if(serial!==generation||!cue.isConnected)return;
      if(rect)cue.dataset.bounds=JSON.stringify(rect);
      delete cue.dataset.scanBox;
     }
     const [x,y,w,h]=JSON.parse(cue.dataset.bounds!);
     const base=page.getViewport({scale:1});
     const scale=Math.min((plate?1250:820)/(base.width*w),(plate?1600:Math.max(420,cue.clientHeight*1.5))/(base.height*h),3);
     const viewport=page.getViewport({scale,offsetX:-x*base.width*scale,offsetY:-y*base.height*scale});
     inkBounds.delete(canvas);
     canvas.width=Math.ceil(viewport.width*w);canvas.height=Math.ceil(viewport.height*h);
     render=page.render({canvas,viewport});
     await render.promise;
     if(serial!==generation||!cue.isConnected)return;
     canvas.dataset.painted='';
     if(plate)cue.dataset.caption='原第 '+number+' 页 · 点按放大';
     if(plate||w*h>.85)measureInk(canvas);
    }catch{
     if(serial!==generation)return;
     // A rejected PDF load task cannot be reused. Let a second figure on
     // this spread render even when the first one is unavailable.
     void doc?.destroy().catch(()=>{});
     doc=undefined;
     if(plate)cue.dataset.failed='';
    }
   }
  };
  const draw=()=>void update();
  const retry=(event:MouseEvent)=>{
   if((event.target as Element)?.closest?.('.text-page-visible .figure-retry'))draw();
  };
  root.addEventListener('click',retry);
  const observer=new MutationObserver(draw);
  observer.observe(root,{childList:true,subtree:true});draw();
  return()=>{generation++;root.removeEventListener('click',retry);observer.disconnect();render?.cancel();void doc?.destroy().catch(()=>{});};
 },[host,active,versionId,localFile]);
}
