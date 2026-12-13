import {useEffect,useRef,useState} from 'react';
import type * as pdf from 'pdfjs-dist';
import {constrainedPdf,loadPdf,pdfjs} from './pdfEngine';
import './pdfTextLayer.css';
import {notify,type Note} from './api';
import {findPdfInk,fitPdfScale,pdfUncropped,type PdfCrop,type PdfFit} from './pdfLayout';
type Props={versionId:string;localFile?:string;page:number;zoom:number;region:boolean;notes:Note[];onRegion:(rect:number[])=>void;onReady?:()=>void;fit?:PdfFit;crop?:boolean};
export default function PdfPage({versionId,localFile,page,zoom,region,notes,onRegion,onReady,fit='width',crop=false}:Props){
 const outer=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),layer=useRef<HTMLDivElement>(null);
 const [size,setSize]=useState({w:700,h:990,crop:pdfUncropped}),[space,setSpace]=useState({w:700,h:900});
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[drag,setDrag]=useState<number[]|null>(null);
 const origin=useRef<number[]|null>(null),crops=useRef(new Map<number,PdfCrop>());
 const readyCallback=useRef(onReady);readyCallback.current=onReady;
 const previousRender=useRef<ReturnType<pdf.PDFPageProxy['render']>|undefined>(undefined);
 const source=localFile||'/api/versions/'+versionId+'/file';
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
  let alive=true;setOpened(null);setBusy(true);setError('');crops.current.clear();
  const loading=loadPdf(source,{local:!!localFile,compatibility});
  loading.promise.then(value=>{if(alive)setOpened({pdf:value,source,compatibility,retry});}).catch(error=>{if(alive){setError('PDF 文件未载入：'+error.message);setBusy(false);}});
  return()=>{alive=false;void loading.destroy().catch(()=>{});};
 },[source,localFile,compatibility,retry]);
 useEffect(()=>{
  if(!document)return;
  let alive=true,render:ReturnType<pdf.PDFPageProxy['render']>|undefined,cropTask:ReturnType<pdf.PDFPageProxy['render']>|undefined,textLayer:pdf.TextLayer|undefined;
  setBusy(true);setError('');
  const draw=async()=>{
   await previousRender.current?.promise.catch(()=>{});
   if(!alive)return;
   const pdfPage=await document.getPage(page);if(!alive)return;
   const base=pdfPage.getViewport({scale:1});
   let ink=crop?crops.current.get(page):pdfUncropped;
   if(!ink){
    const sample=pdfPage.getViewport({scale:280/Math.max(base.width,base.height)});
    const thumbnail=canvas.current!.ownerDocument.createElement('canvas');
    thumbnail.width=Math.ceil(sample.width);thumbnail.height=Math.ceil(sample.height);
    ink=pdfUncropped;
    try{
     cropTask=pdfPage.render({canvas:thumbnail,viewport:sample,background:'#fff'});
     await cropTask.promise;if(!alive)return;
     const pixels=thumbnail.getContext('2d',{willReadFrequently:true})?.getImageData(0,0,thumbnail.width,thumbnail.height);
     ink=(pixels&&findPdfInk(pixels.data,thumbnail.width,thumbnail.height))||pdfUncropped;
    }catch{if(!alive)return;}
    finally{thumbnail.width=0;thumbnail.height=0;}
    if(crops.current.size>=300)crops.current.clear();
    crops.current.set(page,ink);
   }
   const scale=fitPdfScale({w:base.width*ink.w,h:base.height*ink.h},space.w-2,space.h-2,fit)*zoom;
   const view=pdfPage.getViewport({scale});const cv=canvas.current!;
   const mobile=constrainedPdf(),budget=compatibility?3_200_000:mobile?7_000_000:30_000_000;
   const edge=compatibility?3072:mobile?4096:8192;
   const density=Math.min(devicePixelRatio,Math.sqrt(budget/(view.width*view.height)),edge/Math.max(view.width,view.height));
   setSize({w:view.width,h:view.height,crop:ink});
   cv.width=Math.max(1,Math.floor(view.width*density));cv.height=Math.max(1,Math.floor(view.height*density));cv.style.width=view.width+'px';cv.style.height=view.height+'px';
   const container=layer.current!;container.innerHTML='';container.style.setProperty('--scale-factor',String(scale));container.style.setProperty('--total-scale-factor',String(scale));
   render=pdfPage.render({canvas:cv,viewport:view,transform:[density,0,0,density,0,0]});previousRender.current=render;
   await render.promise;if(!alive)return;
   setBusy(false);readyCallback.current?.();
   try{
    const textContentSource=await pdfPage.getTextContent();if(!alive)return;
    textLayer=new pdfjs.TextLayer({textContentSource,container,viewport:view});await textLayer.render();
    if(alive)container.querySelectorAll('span').forEach((item,index)=>item.setAttribute('data-word-anchor','pdf:p'+page+':s'+index));
   }catch{/* A page can still be read when its optional selection layer fails. */}
  };
  void draw().catch(error=>{
   if(!alive||error.name==='RenderingCancelledException')return;
   if(!compatibility){setCompatSource(source);return;}
   setError('PDF 页面未载入：'+error.message);setBusy(false);
  });
  return()=>{alive=false;cropTask?.cancel();render?.cancel();textLayer?.cancel();};
 },[document,page,space,zoom,crop,fit,source,compatibility]);
 const point=(e:React.PointerEvent)=>{const r=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
 const rectangle=(a:number[],b:number[])=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1])];
 const {w,h,crop:bounds}=size;
 return <div ref={outer} className={'pdf-outer'+(fit==='page'?' pdf-fit-page':'')} aria-busy={busy}>
  {busy&&<div className="loading pdf-render-progress" role="status">正在载入原第 {page} 页…</div>}
  {error&&<p role="alert" className="error">{error} <button type="button" onClick={()=>setRetry(value=>value+1)}>重试</button></p>}
  <div className="pdf-crop-window" style={{width:w*bounds.w,height:h*bounds.h}} data-cropped={bounds!==pdfUncropped?'true':'false'}>
   <div className="pdf-page" data-pdf-page style={{position:'absolute',margin:0,left:-w*bounds.x,top:-h*bounds.y,width:w,height:h}}>
    <canvas ref={canvas}/><div ref={layer} className="textLayer"/>
    {notes.filter(n=>n.page===page&&(n.kind==='region'||n.anchor.rects)).flatMap(n=>(n.anchor.rects||[n.anchor.rect]).flatMap((r,i)=>!r?[]:[<button key={n.id+i} title={n.note||n.quote} aria-label={'查看注释：'+(n.note||n.quote)} className="pdf-mark" style={{left:r[0]*100+'%',top:r[1]*100+'%',width:r[2]*100+'%',height:r[3]*100+'%'}} onClick={()=>notify(n.note||n.quote)}/>]))}
    {region&&<div className="region-layer" onPointerDown={e=>{origin.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();}} onPointerMove={e=>{if(origin.current)setDrag(rectangle(origin.current,point(e)));}} onPointerCancel={()=>{origin.current=null;setDrag(null);}} onPointerUp={e=>{if(origin.current){const r=rectangle(origin.current,point(e));origin.current=null;setDrag(null);if(r[2]>.01&&r[3]>.005)onRegion(r);}}}>{drag&&<div className="region-box" style={{left:drag[0]*100+'%',top:drag[1]*100+'%',width:drag[2]*100+'%',height:drag[3]*100+'%'}}/>}</div>}
   </div>
  </div>
 </div>;
}
