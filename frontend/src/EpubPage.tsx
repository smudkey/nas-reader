import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react';
import {notify,type Note,type Preferences} from './api';
import {bindReadingTouch,createNavigationQueue,createReadingInput,type ReadingGesture} from './readerNavigation';
import {observePassageSelection} from './readerSelection';

export type EpubHandle={turn:(direction:number)=>Promise<void>;forward:()=>Promise<void>;seek:(fraction:number)=>Promise<void>;locate:(target:string|number)=>Promise<void>;search:(query:string,signal:AbortSignal)=>Promise<EpubMatch[]>;clearSearch:()=>void;visibleText:()=>string};
type Navigation={kind:'forward'}|{kind:'turn';value:number}|{kind:'seek';value:number}|{kind:'locate';value:string|number};
import type {EpubMatch} from './readerSearch';
type Props={versionId:string;localFile?:string;section:number;target?:string;paperWidth:number|null;columns?:1|2;prefs:Preferences;notes:Note[];canSwipe:()=>boolean;onSelection:(quote:string,anchor:Note['anchor'],clear:()=>void)=>void;onLocation:(section:number,cfi:string,fraction:number|undefined,toc:{href?:string;label?:string}|undefined,atEnd:boolean)=>void;onInteraction:()=>void;onBlankTap:()=>void;onGesture:(gesture:ReadingGesture|null)=>void;onKey:(event:KeyboardEvent)=>void};

export default forwardRef<EpubHandle,Props>(function EpubPage({versionId,localFile,section,target,paperWidth,columns=1,prefs,notes,canSwipe,onSelection,onLocation,onInteraction,onBlankTap,onGesture,onKey},ref){
 const host=useRef<HTMLDivElement>(null);
 const view=useRef<any>(null);
 const selectedCfis=useRef(new Set<string>());
 const navigation=useRef<ReturnType<typeof createNavigationQueue<Navigation>>|null>(null);
 const beforeMount=useRef<Navigation|null>(null);
 const [error,setError]=useState('');
 const [status,setStatus]=useState('正在载入原书排版…');
 const [ready,setReady]=useState(false);
 const callbacks=useRef({onSelection,onLocation,onInteraction,onBlankTap,onGesture,onKey,notes,canSwipe});
 callbacks.current={onSelection,onLocation,onInteraction,onBlankTap,onGesture,onKey,notes,canSwipe};
 const navigate=(target:Navigation,replace=true)=>{
  if(navigation.current)return navigation.current.submit(target,replace);
  beforeMount.current=target;return Promise.resolve();
 };
 useImperativeHandle(ref,()=>({
  turn:direction=>navigate({kind:'turn',value:direction},false),
  forward:()=>navigate({kind:'forward'},false),
  seek:fraction=>navigate({kind:'seek',value:fraction}),
  locate:position=>navigate({kind:'locate',value:position}),
  search:async(query,signal)=>{
   for(let i=0;i<80&&!signal.aborted&&!view.current?.renderer;i++)await new Promise<void>(resolve=>setTimeout(resolve,100));
   const element=view.current;const hits:EpubMatch[]=[];
   if(!element?.book||signal.aborted)return hits;
   // Use Foliate's source ranges (CFIs); no server index or data transfer.
   for await(const entry of element.search({query,matchCase:false,matchWholeWords:false})){
    if(signal.aborted)break;
    for(const result of entry?.subitems??[]){
     const excerpt=result.excerpt;
     hits.push({cfi:result.cfi,label:entry.label||'EPUB',pre:excerpt.pre||'',match:excerpt.match||query,post:excerpt.post||''});
     if(hits.length>=300)break;
    }
    if(hits.length>=300)break;
   }
   return hits;
  },
  clearSearch:()=>view.current?.clearSearch?.(),
  visibleText:()=>view.current?.lastLocation?.range?.toString?.()||'',
 }),[]);
 useEffect(()=>{
  let active=true;let element:any;const download=new AbortController();
  const queue=createNavigationQueue<Navigation>(async target=>{
   if(target.kind==='turn')await (target.value<0?element.goLeft():element.goRight());
   else if(target.kind==='forward')await element.next();
   else if(target.kind==='seek')await element.goToFraction(target.value);
   else await element.goTo(target.value);
  });
  navigation.current=queue;
  if(beforeMount.current){void queue.submit(beforeMount.current);beforeMount.current=null;}
  const timeout=setTimeout(()=>{if(active)setError('原书排版载入超时，请切换到纯文字模式继续阅读。');},20000);
  const url='/vendor/foliate-js-78914ae-r1/view.js';const overlayUrl='/vendor/foliate-js-78914ae-r1/overlayer.js';
  Promise.all([import(/* @vite-ignore */url),import(/* @vite-ignore */overlayUrl),fetch(localFile||'/api/versions/'+versionId+'/file',{signal:download.signal}).then(response=>{if(!response.ok)throw new Error('EPUB 文件暂不可访问');return response.blob();})]).then(async([,overlay,blob])=>{
   if(!active)return;
   element=document.createElement('foliate-view');element.style.height='100%';element.style.width='100%';element.style.display='block';element.style.position='relative';view.current=element;host.current?.append(element);
   element.addEventListener('load',(event:any)=>{
    if(!active)return;
    const {doc,index}=event.detail;setStatus('');
    const gesture=createReadingInput();
    doc.documentElement.style.touchAction='pan-y pinch-zoom';
    const interactive=(target:EventTarget|null)=>!!(target as Element)?.closest?.('a,button,input,textarea,select,[contenteditable=true]');
    const sample=(event:PointerEvent|MouseEvent)=>({id:(event as PointerEvent).pointerId??0,x:event.clientX,y:event.clientY,at:Date.now(),touch:(event as PointerEvent).pointerType==='touch',button:event.button,selected:!!doc.getSelection()?.toString().trim(),interactive:interactive(event.target)});
    const touchSample=(touch:Touch,target:EventTarget|null)=>({id:touch.identifier,x:touch.clientX,y:touch.clientY,at:Date.now(),touch:true,selected:!!doc.getSelection()?.toString().trim(),interactive:interactive(target)});
    const context=()=>{
     const box=host.current?.getBoundingClientRect();
     const frame=doc.defaultView?.frameElement?.getBoundingClientRect();
     return{left:(box?.left||0)-(frame?.left??box?.left??0),width:box?.width||0,blocked:!active};
    };
    const disposeSelection=observePassageSelection(doc,()=>doc.documentElement,()=>{
     if(!active||!doc.defaultView?.frameElement?.isConnected)return;
     const selection=doc.getSelection(),quote=selection?.toString().trim();
     if(selection&&!selection.isCollapsed&&selection.rangeCount&&quote&&quote.length<=10000){
      const cfi=element.getCFI(index,selection.getRangeAt(0));
      if(cfi)callbacks.current.onSelection(quote,{section:index,cfi,mode:'epub'},()=>selection.removeAllRanges());
     }
    });
    // Own the touch stream in capture phase so foliate cannot also snap/turn
    // the same gesture. Read native Touch Events before suppressing its handler.
    const nativeTouch=(event:TouchEvent)=>{
     if(!active)return false;
     const phase=event.type;let claimed=false;
     event.stopImmediatePropagation();if(phase==='touchstart')callbacks.current.onInteraction();
     for(const touch of Array.from(event.changedTouches)){
      const point=touchSample(touch,event.target);
      if(phase==='touchstart')gesture.start('touch',point);else if(phase==='touchmove'){if(gesture.move('touch',point,context()))claimed=true;}else if(phase==='touchcancel')gesture.cancel('touch',touch.identifier);else callbacks.current.onGesture(gesture.end('touch',point,context()));
     }
     return claimed&&callbacks.current.canSwipe();
    };
    const disposeTouch=bindReadingTouch(doc,{start:nativeTouch,move:nativeTouch,end:nativeTouch,cancel:nativeTouch});
    // Keep ownership with the chapter document. A reader-level disposer list
    // would retain every old iframe while moving through a long book.
    doc.defaultView?.addEventListener('pagehide',()=>{disposeTouch();disposeSelection();},{once:true});
    for(const name of ['pointerdown','keydown','scroll','wheel'])doc.addEventListener(name,()=>callbacks.current.onInteraction(),true);
    doc.addEventListener('pointerdown',(event:PointerEvent)=>gesture.start('pointer',sample(event)),true);
    doc.addEventListener('pointermove',(event:PointerEvent)=>gesture.move('pointer',sample(event)),true);
    doc.addEventListener('pointercancel',(event:PointerEvent)=>gesture.cancel('pointer',event.pointerId),true);
    doc.addEventListener('pointerup',(event:PointerEvent)=>callbacks.current.onGesture(gesture.end('pointer',sample(event),context())),true);
    doc.addEventListener('click',(event:MouseEvent)=>{
     const target=event.target as Element;
     callbacks.current.onGesture(gesture.click(sample(event),context(),event.detail===0));
     if(!interactive(target)&&(!target?.closest?.('p,h1,h2,h3,h4,h5,h6,li,blockquote,table,pre,figure,svg,img')||!target.textContent?.trim()))
      callbacks.current.onBlankTap();
    },true);
    doc.addEventListener('keydown',(event:KeyboardEvent)=>{if(event.defaultPrevented)return;callbacks.current.onKey(event);if(event.defaultPrevented)event.stopPropagation();},true);
   });
   element.addEventListener('draw-annotation',(event:any)=>event.detail.draw(overlay.Overlayer.highlight,{color:'#e4c745'}));
   element.addEventListener('create-overlay',()=>{for(const note of callbacks.current.notes)if(note.anchor.cfi&&['highlight','annotation'].includes(note.kind))void element.addAnnotation({value:note.anchor.cfi}).catch(()=>{});});
   element.addEventListener('relocate',(event:any)=>{
    if(!active)return;
    const index=element.renderer.getContents()[0]?.index??0;
    callbacks.current.onLocation(index,event.detail.cfi,event.detail.fraction,event.detail.tocItem,element.renderer.atEnd===true);
   });
   element.addEventListener('external-link',(event:Event)=>{event.preventDefault();notify('书内外部链接已阻止，可复制链接后自行打开');});
   setStatus('正在解析 EPUB…');await element.open(new File([blob],'book.epub',{type:'application/epub+zip'}));
   if(!active){element.close?.();return;}
   element.renderer.setAttribute('flow','paginated');
   element.renderer.setAttribute('max-column-count','1');
   await element.goTo(target||section);
   if(active){await queue.ready();clearTimeout(timeout);setReady(true);setStatus('');setError('');}
  }).catch(error=>{clearTimeout(timeout);if(active)setError('原书排版无法载入：'+error.message+'。可切换到纯文字模式。');});
  return()=>{active=false;download.abort();queue.dispose();navigation.current=null;clearTimeout(timeout);selectedCfis.current.clear();try{element?.close?.();}finally{element?.remove();view.current=null;}};
 },[versionId,localFile]);
 useEffect(()=>{
  if(!ready||!view.current)return;
  const background=prefs.theme==='dark'?'#20242c':prefs.theme==='warm'?'#fff8e9':'#fff';const foreground=prefs.theme==='dark'?'#e5e8ee':prefs.theme==='warm'?'#352d21':'#172033';
  view.current.renderer.setAttribute('max-inline-size',String(paperWidth===null?(columns===2?740:100000):paperWidth/columns));
  view.current.renderer.setAttribute('max-column-count',String(columns));
  view.current.renderer.setAttribute('margin',String(prefs.margin||36));
  view.current.renderer.setStyles?.(`html{color:${foreground}!important;background:${background}!important}body{font-size:${prefs.fontSize||20}px!important;line-height:${prefs.lineHeight||1.9}!important;font-family:${prefs.font==='sans'?'sans-serif':'serif'}!important}img,svg{max-width:100%!important}a{color:${prefs.theme==='dark'?'#a4c0ff':'#2458d3'}}::selection{background:#e5cc8070}`);
 },[prefs,ready,paperWidth,columns]);
 useEffect(()=>{
  const element=view.current;if(!ready||!element)return;
  const next=new Set(notes.flatMap(note=>note.anchor.cfi&&['highlight','annotation'].includes(note.kind)?[note.anchor.cfi]:[]));
  for(const key of selectedCfis.current)if(!next.has(key))void element.deleteAnnotation({value:key}).catch(()=>{});
  for(const key of next)if(!selectedCfis.current.has(key))void element.addAnnotation({value:key}).catch(()=>{});
  selectedCfis.current=next;
 },[notes,ready]);
 return <div className="epub-host"><div className="epub-mount" ref={host}/>{status&&!error&&<p className="loading epub-status">{status}</p>}{error&&<p className="error epub-status">{error}</p>}</div>;
});
