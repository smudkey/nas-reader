import {refineViewport} from './pdfDetail';
import {useEffect,useRef,useState} from 'react';
import type * as pdf from 'pdfjs-dist';
import {constrainedPdf,openReadingPdf,pdfLeaf,pdfjs} from './pdfEngine';
import './pdfTextLayer.css';
import {notify,type Note} from './api';
import {columnBounds,detectPdfGutter,findPdfInk,fitPdfScale,pdfUncropped,type PdfCrop,type PdfFit} from './pdfLayout';
type Props={versionId:string;localFile?:string;page:number;zoom:number;region:boolean;notes:Note[];onRegion:(rect:number[])=>void;onReady?:(columns:number)=>void;columns?:number;part?:number;fit?:PdfFit;crop?:boolean};
export default function PdfPage({versionId,localFile,page,zoom,region,notes,onRegion,onReady,fit='width',crop=false,columns=1,part=0}:Props){
 const outer=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),layer=useRef<HTMLDivElement>(null);
 const [size,setSize]=useState({w:700,h:990,crop:pdfUncropped}),[space,setSpace]=useState({w:700,h:900});
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[drag,setDrag]=useState<number[]|null>(null);
 const origin=useRef<number[]|null>(null),crops=useRef(new Map<number,PdfCrop>());
 const gutters=useRef(new Map<number,number|null>());
 const readyCallback=useRef(onReady);readyCallback.current=onReady;
 const painted=useRef<{page:pdf.PDFPageProxy;scale:number;density:number;textReady:boolean}|undefined>(undefined);
 const lastPage=useRef(page);
 const previousRender=useRef<ReturnType<pdf.PDFPageProxy['render']>|undefined>(undefined);
 const source=localFile||pdfLeaf(versionId,page);
 const [compatSource,setCompatSource]=useState(''),[retry,setRetry]=useState(0);
 const compatibility=compatSource===source;
 const [opened,setOpened]=useState<{pdf:pdf.PDFDocumentProxy;source:string;compatibility:boolean;retry:number}|null>(null);
 const document=opened?.source===source&&opened.compatibility===compatibility&&opened.retry===retry?opened.pdf:null;
 useEffect(()=>{
  const element=outer.current,host=element?.parentElement;if(!element||!host)return;
  const obs=new ResizeObserver(()=>{
   const style=getComputedStyle(element);
   const w=Math.max(120,element.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight));
   const h=Math.max(120,host.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom));
   setSpace(old=>old.w===w&&old.h===h?old:{w,h});
  });
  obs.observe(element);if(fit==='page')obs.observe(host);
  return()=>obs.disconnect();
 },[fit]);
 useEffect(()=>{
  let alive=true;painted.current=undefined;setOpened(null);setBusy(true);setError('');crops.current.clear();gutters.current.clear();
  const loading=openReadingPdf(source,!!localFile,compatibility);
  loading.promise.then(value=>{if(alive)setOpened({pdf:value,source,compatibility,retry});}).catch(error=>{if(alive){setError('PDF 文件未载入：'+error.message);setBusy(false);}});
  return()=>{alive=false;void loading.destroy().catch(()=>{});};
 },[source,localFile,compatibility,retry]);
 useEffect(()=>{
  if(!document)return;
  let alive=true,render:ReturnType<pdf.PDFPageProxy['render']>|undefined,cropTask:ReturnType<pdf.PDFPageProxy['render']>|undefined,textLayer:pdf.TextLayer|undefined;
  setBusy(true);setError('');
  let disposeDetail:(()=>void)|undefined;
  let prefetch:ReturnType<typeof setTimeout>|undefined;
  const draw=async()=>{
   await previousRender.current?.promise.catch(()=>{});
   if(!alive)return;
   const pdfPage=await document.getPage(localFile?page:1);if(!alive)return;
   const base=pdfPage.getViewport({scale:1});
   let ink=crop||columns===0?crops.current.get(page):pdfUncropped;
   if(!ink){
    const sample=pdfPage.getViewport({scale:280/Math.max(base.width,base.height)});
    const thumbnail=canvas.current!.ownerDocument.createElement('canvas');
    thumbnail.width=Math.ceil(sample.width);thumbnail.height=Math.ceil(sample.height);
    ink=pdfUncropped;
    try{
     cropTask=pdfPage.render({canvas:thumbnail,viewport:sample,background:'#fff'});
     await cropTask.promise;if(!alive)return;
     const pixels=thumbnail.getContext('2d',{willReadFrequently:true})?.getImageData(0,0,thumbnail.width,thumbnail.height);
     gutters.current.set(page,pixels?detectPdfGutter(pixels.data,thumbnail.width,thumbnail.height):null);
     ink=(pixels&&findPdfInk(pixels.data,thumbnail.width,thumbnail.height))||pdfUncropped;
    }catch{if(!alive)return;}
    finally{thumbnail.width=0;thumbnail.height=0;}
    if(crops.current.size>=300){crops.current.clear();gutters.current.clear();}
    crops.current.set(page,ink);
   }
   const gutter=gutters.current.get(page)??null;
   const count=columns||(gutter?2:1);
   ink=columnBounds(crop?ink:pdfUncropped,count,part,columns===0?gutter:null);
   const scale=fitPdfScale({w:base.width*ink.w,h:base.height*ink.h},space.w-2,space.h-2,fit)*zoom;
   const view=pdfPage.getViewport({scale});const cv=canvas.current!;
   const mobile=constrainedPdf()||((navigator as Navigator&{deviceMemory?:number}).deviceMemory??8)<=4;
   const budget=compatibility?3_200_000:mobile?7_000_000:24_000_000;
   const edge=compatibility?3072:mobile?4096:8192;
   const pixels=view.width*view.height;
   const detail=!compatibility&&(pixels*devicePixelRatio**2>budget||Math.max(view.width,view.height)*devicePixelRatio>edge);
   const density=Math.min(devicePixelRatio,Math.sqrt(budget*(detail ? .48 : 1)/pixels),edge/Math.max(view.width,view.height));
   const cached=painted.current;
   const reuse=cached?.page===pdfPage&&Math.abs(cached.scale-scale)<1e-6&&Math.abs(cached.density-density)<1e-6;
   if(!reuse){
    painted.current=undefined;
    const surface=cv.ownerDocument.createElement('canvas');
    surface.width=Math.max(1,Math.floor(view.width*density));surface.height=Math.max(1,Math.floor(view.height*density));
    try{
     if(cv.width*cv.height>2_000_000){
      const old=cv.ownerDocument.createElement('canvas');
      old.width=640;old.height=Math.min(1024,Math.ceil(640*cv.height/cv.width));
      old.getContext('2d')?.drawImage(cv,0,0,old.width,old.height);
      cv.width=old.width;cv.height=old.height;cv.getContext('2d')?.drawImage(old,0,0);
     }
     render=pdfPage.render({canvas:surface,viewport:view,transform:[density,0,0,density,0,0]});previousRender.current=render;
     await render.promise;if(!alive)return;
     cv.width=surface.width;cv.height=surface.height;cv.style.width=view.width+'px';cv.style.height=view.height+'px';
     cv.getContext('2d')!.drawImage(surface,0,0);
     painted.current={page:pdfPage,scale,density,textReady:false};
    }finally{surface.width=surface.height=0;}
   }
   setSize({w:view.width,h:view.height,crop:ink});
   if(detail&&cv.parentElement)disposeDetail=refineViewport(pdfPage,scale,cv.parentElement,density,budget*.5);
   setBusy(false);readyCallback.current?.(count);
   const adjacent=page+(page<lastPage.current?-1:1);
   lastPage.current=page;
   if(adjacent>0&&adjacent<=document.numPages&&!compatibility&&!mobile&&!localFile?.startsWith('blob:')){
    prefetch=setTimeout(()=>{if(alive&&!cv.ownerDocument.hidden)void document.getPage(adjacent).catch(()=>{});},220);
   }
   if(reuse&&cached.textReady)return;
   const container=layer.current!;container.replaceChildren();container.style.setProperty('--scale-factor',String(scale));container.style.setProperty('--total-scale-factor',String(scale));
   try{
    const textContentSource=await pdfPage.getTextContent();if(!alive)return;
    textLayer=new pdfjs.TextLayer({textContentSource,container,viewport:view});await textLayer.render();
    if(alive&&painted.current)painted.current.textReady=true;
    if(alive)container.querySelectorAll('span').forEach((item,index)=>item.setAttribute('data-word-anchor','pdf:p'+page+':s'+index));
   }catch{/* A page can still be read when its optional selection layer fails. */}
  };
  const start=setTimeout(()=>void draw().catch(error=>{
   if(!alive||error.name==='RenderingCancelledException')return;
   if(!compatibility){setCompatSource(source);return;}
   setError('PDF 页面未载入：'+error.message);setBusy(false);
  }),zoom===1?0:75);
  return()=>{alive=false;disposeDetail?.();clearTimeout(prefetch);clearTimeout(start);cropTask?.cancel();render?.cancel();textLayer?.cancel();};
 },[document,page,space,zoom,crop,fit,source,compatibility,part,columns,localFile]);
 const point=(e:React.PointerEvent)=>{const r=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
 const rectangle=(a:number[],b:number[])=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1])];
 const {w,h,crop:bounds}=size;
 return <div ref={outer} className={'pdf-outer'+(fit==='page'?' pdf-fit-page':'')} aria-busy={busy} data-column-reading={columns>1||columns===0&&!!gutters.current.get(page)}>
  {busy&&<div className="loading pdf-render-progress" role="status">正在载入原第 {page} 页…</div>}
  {error&&<p role="alert" className="error">{error} <button type="button" onClick={()=>setRetry(value=>value+1)}>重试</button></p>}
  <div className="pdf-crop-window" style={{width:w*bounds.w,height:h*bounds.h}} data-cropped={bounds!==pdfUncropped?'true':'false'}>
   <div className="pdf-page" data-pdf-page inert={busy||!!error} style={{position:'absolute',margin:0,left:-w*bounds.x,top:-h*bounds.y,width:w,height:h}}>
    <canvas ref={canvas}/><div className="pdf-detail-layer" aria-hidden="true"/><div ref={layer} className="textLayer"/>
    {!busy&&!error&&notes.filter(n=>n.page===page&&(n.kind==='region'||n.anchor.rects)).flatMap(n=>(n.anchor.rects||[n.anchor.rect]).flatMap((r,i)=>!r?[]:[<button key={n.id+i} title={n.note||n.quote} aria-label={'查看注释：'+(n.note||n.quote)} className="pdf-mark" style={{left:r[0]*100+'%',top:r[1]*100+'%',width:r[2]*100+'%',height:r[3]*100+'%'}} onClick={()=>notify(n.note||n.quote)}/>]))}
    {region&&<div className="region-layer" onPointerDown={e=>{origin.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();}} onPointerMove={e=>{if(origin.current)setDrag(rectangle(origin.current,point(e)));}} onPointerCancel={()=>{origin.current=null;setDrag(null);}} onPointerUp={e=>{if(origin.current){const r=rectangle(origin.current,point(e));origin.current=null;setDrag(null);if(r[2]>.01&&r[3]>.005)onRegion(r);}}}>{drag&&<div className="region-box" style={{left:drag[0]*100+'%',top:drag[1]*100+'%',width:drag[2]*100+'%',height:drag[3]*100+'%'}}/>}</div>}
   </div>
  </div>
 </div>;
}
