import type {PDFPageProxy} from 'pdfjs-dist';

// A low resolution full page remains visible during pans. Only refine the
// intersection of the cropped column and the viewport, plus a small overscan.
export function refineViewport(page:PDFPageProxy,scale:number,container:HTMLElement,baseDensity:number,limit:number){
 const host=container.closest<HTMLElement>('.reading-viewport,.reader-preview-page');
 const clip=container.parentElement;
 if(!host||!clip)return;
 const viewport=page.getViewport({scale});
 let current:ReturnType<PDFPageProxy['render']>|undefined,shown:HTMLCanvasElement|undefined;
 let timer=0,revision=0;
 const draw=async()=>{
  const token=revision;
  const box=container.getBoundingClientRect(),bounds=clip.getBoundingClientRect(),view=host.getBoundingClientRect();
  const x=Math.max(0,Math.floor(Math.max(bounds.left,view.left-80)-box.left));
  const y=Math.max(0,Math.floor(Math.max(bounds.top,view.top-128)-box.top));
  const w=Math.ceil(Math.min(bounds.right,view.right+80)-box.left-x);
  const h=Math.ceil(Math.min(bounds.bottom,view.bottom+128)-box.top-y);
  if(w<=0||h<=0)return;
  const density=Math.min(devicePixelRatio,Math.sqrt(limit/(w*h)),4096/Math.max(w,h));
  if(density<=baseDensity*1.1)return;
  const tile=container.ownerDocument.createElement('canvas');
  tile.className='pdf-detail';tile.setAttribute('aria-hidden','true');
  tile.width=Math.ceil(w*density);tile.height=Math.ceil(h*density);
  Object.assign(tile.style,{position:'absolute',pointerEvents:'none',left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  try{
   current=page.render({canvas:tile,viewport,transform:[density,0,0,density,-x*density,-y*density]});
   await current.promise;
   if(token!==revision||!container.isConnected)return;
   shown?.remove();shown=tile;container.querySelector('.pdf-detail-layer')?.append(tile);
  }catch{/* Cancellation or an unsupported detail layer leaves the base page intact. */}
  finally{if(shown!==tile)tile.width=tile.height=0;}
 };
 const schedule=()=>{
  revision++;current?.cancel();clearTimeout(timer);
  timer=window.setTimeout(()=>void draw(),110);
 };
 const observer=new ResizeObserver(schedule);observer.observe(host);
 host.addEventListener('scroll',schedule,{passive:true});schedule();
 return()=>{
  revision++;observer.disconnect();host.removeEventListener('scroll',schedule);
  clearTimeout(timer);current?.cancel();shown?.remove();
 };
}
