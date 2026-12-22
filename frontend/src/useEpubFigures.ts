import {useEffect,useState,type RefObject} from 'react';
import {readerBytes} from './readerParts';
import {epubSource} from './epubSource';

type LocalBook={loadBlob:(path:string)=>Promise<Blob|null>;destroy:()=>Promise<void>};
async function localBook(url:string,signal:AbortSignal):Promise<LocalBook>{
 // Reading an indexed picture needs the ZIP directory, not the book's
 // chapter parser or TOC (some otherwise readable EPUBs have a broken NCX).
 const path='/vendor/foliate-js-78914ae-r1/vendor/zip.js';
 const [{ZipReader,BlobReader,BlobWriter,configure},file]=await Promise.all([import(/* @vite-ignore */path),epubSource(url,true,signal)]);
 configure({useWebWorkers:false});
 const zip=new ZipReader(new BlobReader(file));
 try{
  const entries=new Map<string,{uncompressedSize:number;getData:(writer:unknown)=>Promise<Blob>}>();
  for(const entry of await zip.getEntries())entries.set(entry.filename,entry);
  return {
   async loadBlob(name){
    const entry=entries.get(name);
    if(!entry?.uncompressedSize||entry.uncompressedSize>32*1024*1024)return null;
    return entry.getData(new BlobWriter());
   },
   destroy:()=>zip.close(),
  };
 }catch(error){await zip.close();throw error;}
}

// Only the visible page owns resource requests. Neither measuring columns nor
// prepainting a detached neighbour should decompress any images.
export function useEpubFigures(host:RefObject<HTMLElement|null>,active:boolean,versionId:string,localFile?:string){
 const [preview,setPreview]=useState('');
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 useEffect(()=>{
  const root=host.current;
  if(!active||!root)return;
  const lifetime=new AbortController();
  let local:Promise<LocalBook>|undefined;
  type Entry={request:AbortController;url?:string;blob?:Blob;failed?:boolean};
  const visible=new Map<HTMLButtonElement,Entry>();
  const release=(cue:HTMLButtonElement,entry:Entry)=>{
   entry.request.abort();
   if(entry.url)URL.revokeObjectURL(entry.url);
   visible.delete(cue);
  };
  const load=async(cue:HTMLButtonElement)=>{
   const entry:Entry={request:new AbortController()};
   visible.set(cue,entry);
   const path=cue.dataset.epubImage!;
   cue.setAttribute('aria-label','正在载入插图');
   try{
    let blob:Blob|null;
    if(localFile){
     local??=localBook(localFile,lifetime.signal).catch(e=>{local=undefined;throw e;});
     const book=await local;
     if(entry.request.signal.aborted)return;
     blob=await book.loadBlob(path);
    }else{
     const bytes=await readerBytes('/versions/'+versionId+'/reader/resource?member='+encodeURIComponent(path),entry.request.signal);
     blob=new Blob([bytes]);
    }
    if(entry.request.signal.aborted)return;
    if(!blob?.size)throw Error();
    if(/\.svg$/i.test(path))blob=new Blob([blob],{type:'image/svg+xml'});
    const img=new Image();
    img.alt='原书插图';
    img.src=entry.url=URL.createObjectURL(blob);
    await img.decode();
    if(entry.request.signal.aborted||!cue.isConnected)return;
    // Fit the clickable button to the painted pixels, not the empty sides.
    const height=cue.parentElement!.getBoundingClientRect().height;
    cue.style.width=Math.floor(height*img.naturalWidth/img.naturalHeight)+'px';
    cue.setAttribute('aria-label','放大原书插图');
    entry.blob=blob;
    cue.replaceChildren(img);
   }catch{
    entry.failed=true;
    if(!entry.request.signal.aborted)cue.setAttribute('aria-label','插图载入失败，点按重试');
   }
  };
  const update=()=>{
   for(const [cue,entry] of visible)if(!root.contains(cue))release(cue,entry);
   for(const cue of root.querySelectorAll<HTMLButtonElement>('.text-page-visible button[data-epub-image]'))
    if(!visible.has(cue))void load(cue);
  };
  const click=(event:MouseEvent)=>{
   const cue=(event.target as Element).closest<HTMLButtonElement>('button[data-epub-image]');
   const entry=cue&&visible.get(cue);
   if(!entry)return;
   if(entry.blob)setPreview(URL.createObjectURL(entry.blob));
   else if(entry.failed){release(cue,entry);void load(cue);}
  };
  root.addEventListener('click',click);
  const observer=new MutationObserver(update);
  observer.observe(root,{childList:true,subtree:true});update();
  return()=>{
   observer.disconnect();root.removeEventListener('click',click);lifetime.abort();
   visible.forEach((entry,cue)=>release(cue,entry));
   void local?.then(book=>book.destroy()).catch(()=>{});
  };
 },[active,versionId,localFile,host]);
 return {preview,close:()=>setPreview('')};
}
