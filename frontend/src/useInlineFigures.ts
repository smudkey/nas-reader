import {useEffect,type RefObject} from 'react';
import type {PDFDocumentLoadingTask,RenderTask} from 'pdfjs-dist';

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
   const {openReadingPdf,pdfLeaf}=await import('./pdfEngine');
   if(serial!==generation)return;
   for(const cue of cues){
    if(serial!==generation)return;
    const number=Number(cue.dataset.originalPage),next=localFile||pdfLeaf(versionId,number);
    if(!doc||source!==next){
     void doc?.destroy().catch(()=>{});
     source=next;doc=openReadingPdf(source,!!localFile);
    }
    const pdf=await doc.promise;
    if(serial!==generation)return;
    const page=await pdf.getPage(localFile?number:1);
    if(serial!==generation||!cue.isConnected)return;
    const [x,y,w,h]=JSON.parse(cue.dataset.bounds!);
    const base=page.getViewport({scale:1});
    const scale=Math.min(820/(base.width*w),420/(base.height*h),3);
    const viewport=page.getViewport({scale,offsetX:-x*base.width*scale,offsetY:-y*base.height*scale});
    const canvas=cue.querySelector('canvas')!;
    canvas.width=Math.ceil(viewport.width*w);canvas.height=Math.ceil(viewport.height*h);
    render=page.render({canvas,viewport});
    await render.promise;
   }
  };
  const draw=()=>void update().catch(()=>{/* Keep the original-page button available. */});
  const observer=new MutationObserver(draw);
  observer.observe(root,{childList:true,subtree:true});draw();
  return()=>{generation++;observer.disconnect();render?.cancel();void doc?.destroy().catch(()=>{});};
 },[host,active,versionId,localFile]);
}
