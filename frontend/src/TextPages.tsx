import {footnotePreview,sheetAt,type SheetTarget} from './markdownBook';
import {forwardRef,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import type {Content,Note,Preferences} from './api';
import {fillPdfPage,measureReaderWindow,measureTextWindow,paintTextPage} from './textPageLayout';
import {beforeCursor,compareCursor,normalizeCursor,pageAt,referencePageAt,referenceTextPages,relativeTextPage,type TextCursor,type TextPage} from './textWindow';
import {textModel} from './readerAnalysis';
import {mergeTextOutline,type TextOutlineItem} from './textStructure';
import {notify} from './api';
import type {TextMatch} from './readerSearch';
import {pdfJumpStart} from './pdfFlow';
import {pageFlow,textIndexSignature,textIndexStyles,type TextIndexStore} from './textIndexProfile';
import {indexPassageMarks,passagePositions} from './textPagination';

const noMarks=new Map();

export type TextAnchor={section:number;paragraph:number;offset:number};
export type TextLocation={anchor:TextAnchor;page:number;pages:number;referencePage?:number;referencePages?:number;fraction:number;screenKey?:string;pending?:boolean;canPrevious?:boolean;canNext?:boolean;chapterScreens?:number;remainingChars?:number;sourceSpan?:number;singleLeaf?:boolean};
export type TextPagesHandle={footnote:(target:TextAnchor)=>string|undefined;turn:(direction:number)=>void;seek:(fraction:number)=>void;page:(index:number)=>void;locate:(anchor:TextAnchor&{align?:'start'})=>void;location:()=>TextLocation};
type Props={typography?:Content['typography'];panel?:string;pageLabel?:string;chapter?:string;onTableMatch?:(target:SheetTarget)=>void;sections:Content['sections'];title:string;pdf:boolean;format?:string;outline?:Content['outline'];onOutline?:(items:TextOutlineItem[])=>void;prefs:Preferences;notes:Note[];search?:TextMatch;allowSpread?:boolean;initial:TextAnchor;onLocation:(location:TextLocation)=>void;suspended?:boolean;indexStore?:TextIndexStore;onIndexProgress?:(percent:number)=>void};
type Visit={start:TextAnchor;end:TextAnchor};
type Target={kind:'page'|'fraction';value:number};

export default forwardRef<TextPagesHandle,Props>(function TextPages({typography,panel,pageLabel,chapter,onTableMatch,sections,title,pdf,format,outline:originalOutline,onOutline,prefs,notes,search,allowSpread=false,initial,onLocation,suspended=false,indexStore,onIndexProgress},ref){
 const frame=useRef<HTMLDivElement>(null),measurement=useRef<HTMLDivElement>(null),strip=useRef<HTMLElement>(null),visible=useRef<HTMLElement>(null);
 const anchor=useRef<TextAnchor>(initial),callback=useRef(onLocation);callback.current=onLocation;
 const inputs=useRef({suspended,indexStore,onIndexProgress});inputs.current={suspended,indexStore,onIndexProgress};
 const state=useRef<TextLocation>({anchor:initial,page:0,pages:1,fraction:0,pending:true});
 const [location,setLocation]=useState(state.current),[error,setError]=useState(''),[columns,setColumns]=useState<1|2>(1);
 const model=useMemo(()=>textModel(sections,title,format||(pdf?'pdf':'txt'),typography),[sections,title,pdf,format,typography]);
 const blocks=model.blocks;
 const reference=useMemo(()=>referenceTextPages(blocks,pdf?sections.length:undefined),[blocks,pdf,sections.length]);
 const outline=useMemo(()=>mergeTextOutline(model.outline,originalOutline),[model,originalOutline]);
 useEffect(()=>onOutline?.(outline),[outline,onOutline]);
 const source=useMemo(()=>{
  const byKey=passagePositions(blocks),bySection=new Map<number,number>(),offsets=[0];
  blocks.forEach((block,index)=>{if(!bySection.has(block.section))bySection.set(block.section,index);offsets.push(offsets[index]+block.text.length+1);});
  return{byKey,bySection,offsets};
 },[blocks]);
 const lastSheetHit=useRef<TextMatch|undefined>(undefined);
 useEffect(()=>{
  if(!search){lastSheetHit.current=undefined;return;}
  if(!onTableMatch||lastSheetHit.current===search)return;
  const at=source.byKey(search.section,search.paragraph,search.offset);
  const row=at===undefined?undefined:blocks[at]?.markdown?.row;
  if(!row)return;
  const target=sheetAt(row,search.offset,search.length);
  if(target){lastSheetHit.current=search;onTableMatch(target);}
 },[blocks,source,search,onTableMatch]);
 const marks=useMemo(()=>indexPassageMarks(blocks,notes),[blocks,notes]);
 const job=useRef({generation:0,timer:0,paint:0,width:0,height:0,columns:1 as 1|2,ready:false,pages:[] as TextPage[],nearby:[] as TextPage[],current:null as TextPage|null,geometry:"",back:[] as Visit[],forward:[] as Visit[],requested:null as Target|null});
 const shown=useRef<(Visit&{first:number;last:number;atEnd:boolean})|null>(null);
 const toCursor=(target:TextAnchor)=>{
  let block=source.byKey(target.section,target.paragraph,target.offset)??source.bySection.get(target.section);
  // A suppressed blank or folio-only leaf still has a physical page number.
  if(block===undefined&&pdf){
   const next=blocks.findIndex(b=>b.section>target.section);
   return {block:next<0?Math.max(0,blocks.length-1):next,offset:0};
  }
  block??=0;
  if(blocks[block]?.plate||blocks[block]?.markdown?.row)return {block,offset:0};
  return normalizeCursor(blocks,{block,offset:Math.max(0,Math.min(Math.max(0,(blocks[block]?.text.length||1)-1),(target.offset||0)-(blocks[block]?.sourceOffset??0)))});
 };
 const toAnchor=(cursor:TextCursor):TextAnchor=>{
  const block=blocks[Math.min(cursor.block,Math.max(0,blocks.length-1))];
  return{section:block?.section||0,paragraph:block?.paragraph??0,offset:cursor.offset+(block?.sourceOffset??0)};
 };
 // Page indices are relative to a sliding chapter window. Store the actual
 // source boundaries so reversing a turn also works after a window replacement.
 const edgeAnchor=(cursor:TextCursor)=>cursor.block<blocks.length?toAnchor(cursor):
  {...toAnchor(cursor),offset:(blocks.at(-1)?.text.length??0)+(blocks.at(-1)?.sourceOffset??0)};
 const visitCursor=(a:TextAnchor)=>{
  const block=source.byKey(a.section,a.paragraph,a.offset);
  if(block===undefined)return null;
  const offset=a.offset-(blocks[block].sourceOffset??0);
  return offset>blocks[block].text.length?null:normalizeCursor(blocks,{block,offset});
 };
 // Detached neighbors never enter the reading tree or affect selection.
 const warm=useRef(new Map<string,HTMLElement>());
 const warmTask=useRef(0),lastTurn=useRef(0);
 const keyOf=(p:TextPage)=>[p.start.block,p.start.offset,p.end.block,p.end.offset].join(':');
 const clearWarm=()=>{clearTimeout(warmTask.current);warm.current.clear();};
 const warmNeighbors=(page:TextPage)=>{
  clearTimeout(warmTask.current);
  const c=job.current;
  if(!c.ready||pdf||format==='md'||format==='markdown')return;
  const targets=[1,-1].map(d=>relativeTextPage(c.pages,page,d));
  const generation=c.generation;
  const prepare=()=>{
   if(!visible.current||!c.ready||generation!==c.generation||document.hidden)return;
   const target=targets.shift();
   if(target&&!warm.current.has(keyOf(target))){
    const copy=visible.current.cloneNode(false) as HTMLElement;
    paintTextPage(copy,blocks,marks,target,search);
    if(warm.current.size>=2)warm.current.delete(warm.current.keys().next().value!);
    warm.current.set(keyOf(target),copy);
   }
   if(targets.length)warmTask.current=window.setTimeout(prepare,35);
  };
  warmTask.current=window.setTimeout(prepare,85);
 };
 const publish=(page:TextPage,preserve=false,repaint=true,fill:1|-1|0=0)=>{
  if(!visible.current)return;
  const c=job.current;
  if(repaint){
   const article=visible.current,container=frame.current;
   if(container)delete container.dataset.singleLeaf;
   const cached=warm.current.get(keyOf(page));
   if(cached){
    article.replaceChildren(...Array.from(cached.childNodes));warm.current.delete(keyOf(page));
   }else paintTextPage(article,blocks,marks,page,search);
   if(pdf&&fill&&strip.current){
    const filled=fillPdfPage(article,strip.current,blocks,marks,page,c.columns,fill<0);
    if(filled!==page){page=filled;paintTextPage(article,blocks,marks,page,search);}
   }
   // Center a lone opening or closing leaf. The visual offset never changes its page
   // boundaries or the content coordinates used for notes and resuming.
   if(container&&c.columns===2&&(page.end.block>=blocks.length||page.start.block===0&&page.start.offset===0)){
    const range=document.createRange();range.selectNodeContents(article);
    const middle=article.getBoundingClientRect().left+article.clientWidth/2;
    const rects=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
    if(rects.length&&rects.every(rect=>rect.right<=middle+1))container.dataset.singleLeaf='left';
   }
  }
  if(!preserve)anchor.current=toAnchor(page.start);
  c.current=page;
  shown.current={start:edgeAnchor(page.start),end:edgeAnchor(page.end),first:blocks[0]?.section,last:blocks.at(-1)?.section??0,atEnd:page.end.block>=blocks.length};
  warmNeighbors(page);
  const target=toCursor(anchor.current),index=c.ready?pageAt(c.pages,page.start):state.current.page;
  const total=c.ready?Math.max(1,c.pages.length):state.current.pages;
  const fraction=c.ready?(total>1?index/(total-1):1):(source.offsets[target.block]+target.offset)/Math.max(1,source.offsets.at(-1)||1);
  const section=anchor.current.section;
  const boundary=source.bySection.get(section+1)??blocks.length;
  const end=!c.ready||boundary===blocks.length?total-1:pageAt(c.pages,{block:boundary-1,offset:Math.max(0,blocks[boundary-1].text.length-1)});
  const chapterScreens=c.ready?Math.max(0,end-index):undefined;
  const remainingChars=Math.max(0,source.offsets[boundary]-source.offsets[page.end.block]-page.end.offset);
  const lastBlock=Math.max(page.start.block,page.end.block-(page.end.offset===0?1:0));
  const sourceSpan=(blocks[lastBlock]?.section??section)-(blocks[page.start.block]?.section??section)+1;
  const next={sourceSpan,chapterScreens,remainingChars,anchor:{...anchor.current},page:index,pages:total,screenKey:[page.start.block,page.start.offset,page.end.block,page.end.offset].join(':'),referencePage:referencePageAt(reference,preserve?target:page.start),referencePages:reference.length,fraction,pending:!c.ready,canPrevious:compareCursor(page.start,{block:0,offset:0})>0,canNext:compareCursor(page.end,{block:blocks.length,offset:0})<0,singleLeaf:!!frame.current?.dataset.singleLeaf};
  state.current=next;setLocation(next);callback.current(next);
 };
 const capacity=()=>{
  const c=job.current,font=prefs.fontSize||20;
  return Math.max(1000,Math.ceil(c.width/Math.max(6,font*.65))*Math.ceil(c.height/(font*(prefs.lineHeight||1.9))));
 };
 const measure=(start:TextCursor,budget=Math.max(8000,capacity()*6))=>{
  const c=job.current;
  return measureReaderWindow(strip.current!,blocks,noMarks,start,c.width,c.columns,budget);
 };
 const preview=(target:TextCursor)=>{
  if(!job.current.width||!strip.current)return;
  const window=measure(beforeCursor(blocks,target,capacity()*2),Math.max(4000,capacity()*4));job.current.nearby=window.eof?window.pages:window.sealed;
  const page=window.pages[pageAt(window.pages,target)];if(page)publish(page,true);
 };
 const seek=(target:Target)=>{
  const c=job.current;if(inputs.current.suspended||!c.width||target.kind==='fraction'&&!c.ready){c.requested=target;return;}
  c.back=[];c.forward=[];
  if(target.kind==='page'){
   const start=Number.isSafeInteger(target.value)?reference[target.value]:undefined;
   if(!start){notify(`请输入 1 至 ${reference.length} 的页码。`);if(c.current)publish(c.current,true,false);return;}
   const result=measure(pdf?pdfJumpStart(blocks,start):blocks[start.block]?.markdown?.row?{block:start.block,offset:0}:start),page=result.pages[0];
   if(page){
    c.nearby=result.eof?result.pages:result.sealed;
    if(pdf)anchor.current=toAnchor(start);
    publish(page,pdf,true,1);
   }
   return;
  }
  const raw=target.value*(c.pages.length-1);
  const index=Math.max(0,Math.min(c.pages.length-1,Math.round(raw))),page=c.pages[index];if(page)publish(page);
 };
 const turn=(direction:number)=>{
  const c=job.current;if(!c.current)return;
  lastTurn.current=performance.now();
  const traveled=direction>0?c.back:c.forward,revisit=direction>0?c.forward:c.back;
  const display=c.current;
  const turnTo=(page:TextPage,replay=false)=>{traveled.push({start:edgeAnchor(display.start),end:edgeAnchor(display.end)});if(traveled.length>256)traveled.shift();publish(page,false,true,replay?0:direction>0?1:-1);};
  const known=revisit.pop();
  if(known){
   const start=visitCursor(known.start),end=visitCursor(known.end);
   if(start&&end&&compareCursor(start,end)<0&&compareCursor(direction>0?display.end:display.start,direction>0?start:end)===0){
    turnTo({start,end},true);return;
   }
   revisit.length=0;
  }
  // An anchored preview, a jump and a shifted content window can all start
  // between indexed spreads. Reuse only a whole spread with a matching edge:
  // cutting off the start of an indexed spread can leave its right leaf empty.
  for(const pages of [c.nearby,c.pages]){
   const edge=direction>0?display.end:display.start;
   const index=pageAt(pages,edge);
   const next=direction>0?pages[index]:pages[index-1];
   if(next&&compareCursor(direction>0?next.start:next.end,edge)===0){turnTo(next);return;}
  }
  if(direction>0&&display.end.block<blocks.length){
   const sample=measure(display.end);
   c.nearby=sample.eof?sample.pages:sample.sealed;
   if(c.nearby.length)turnTo(c.nearby[0]);
  }
  else if(direction<0&&compareCursor(c.current.start,{block:0,offset:0})>0){
   // Pair physical columns from the visible start backwards. Cutting a
   // pre-paired spread here can produce a one-paragraph previous screen.
   const end=display.start,from=beforeCursor(blocks,end,capacity()*3,96);
   const sample=measureTextWindow(strip.current!,blocks,noMarks,from,c.width/c.columns,capacity()*4);
   const leaves=sample.pages.filter(p=>compareCursor(p.start,end)<0);
   const start=leaves[Math.max(0,leaves.length-c.columns)]?.start;
   if(start)turnTo({start,end});
  }
 };
 const fail=(reason:unknown)=>{setError(reason instanceof Error?reason.message:'文字分页未完成，请调整字号后重试。');};
 const repaginate=()=>{
  const view=frame.current,host=measurement.current,article=strip.current;if(!view||!host||!article||!view.clientWidth||!view.clientHeight)return;
  if(inputs.current.suspended)return;
  clearWarm();
  const c=job.current;clearTimeout(c.timer);cancelAnimationFrame(c.paint);const generation=++c.generation;
  c.width=view.clientWidth;c.height=view.clientHeight;
  c.columns=allowSpread?2:1;
  // The new column geometry must be in place before painting its first page.
  view.dataset.columns=String(c.columns);
  view.style.setProperty('--leaf-width',c.width/c.columns+'px');
  lastTurn.current=0;
  const flow=pageFlow(c.width,c.height,prefs,c.columns);
  Object.assign(article.dataset,flow);
  if(visible.current)Object.assign(visible.current.dataset,flow);
  const geometry=textIndexSignature('',c.width,c.height,prefs,c.columns);
  const sameGeometry=c.geometry===geometry;
  if(!sameGeometry){c.back=[];c.forward=[];c.geometry=geometry;}
  setColumns(c.columns);c.ready=false;c.pages=[];c.nearby=[];setError('');
  const store=inputs.current.indexStore,signature=store?textIndexSignature(store.source,c.width,c.height,prefs,c.columns):'';
  store?.profile?.({width:c.width,height:c.height,columns:c.columns,windowWidth:innerWidth,windowHeight:innerHeight});
  const report=(percent:number)=>{inputs.current.onIndexProgress?.(percent);store?.report?.(percent);};
  report(0);
  host.style.width=c.width+'px';host.style.height=c.height+'px';host.style.display='block';
  // Paint a small nearby sample first. Build the exact page index in separate
  // tasks so another zoom, toolbar action or page turn can interrupt it.
  try{
   const here=toCursor(anchor.current);
   // Loading neighboring sections renumbers blocks. An already visible
   // spread must retain both source edges, especially after jumping or going
   // backwards. Extend it only if we had run out of loaded text.
   const old=shown.current;
   const shifted=old&&sameGeometry&&(old.first!==blocks[0]?.section||old.last!==blocks.at(-1)?.section);
   const start=shifted?visitCursor(old.start):null,end=shifted?visitCursor(old.end):null;
   if(start&&end&&compareCursor(start,end)<0&&!(old?.atEnd&&old.last<(blocks.at(-1)?.section??0))){
    publish({start,end},true);
   }else if(sameGeometry&&(start||c.back.length||c.forward.length)){
    const sample=measure(start??here);
    c.nearby=sample.eof?sample.pages:sample.sealed;
    if(sample.pages[0])publish(sample.pages[0],true);
   }else preview(here);
  }catch(error){fail(error);return;}
  let cursor:TextCursor={block:0,offset:0};
  const narrow=c.width<=760;
  let budget=narrow?3200:Math.max(6000,capacity()*5);
  const minBudget=narrow?1800:4000;
  const complete=(pages:TextPage[],cached=false)=>{
   c.pages=pages;c.ready=true;report(100);
   if(!cached&&store&&pages.length)void store.save(signature,pages).catch(()=>{});
   if(c.requested&&!inputs.current.suspended){const target=c.requested;c.requested=null;seek(target);}
   else if(c.current)publish(c.current,true,false);
  };
  const step=()=>{
   if(generation!==job.current.generation||!view.isConnected)return;
   // Input and the current leaf win over speculative full-window layout.
   if(performance.now()-lastTurn.current<115&&c.nearby.length>1){
    c.timer=window.setTimeout(step,125);return;
   }
   try{
    const started=performance.now(),sample=measure(cursor,budget);
    const elapsed=performance.now()-started;
    if(elapsed>14)budget=Math.max(minBudget,Math.floor(budget*.7));
    else if(elapsed<6)budget=Math.min(narrow?5200:12000,Math.floor(budget*1.2));
    if(!sample.eof&&compareCursor(cursor,sample.next)>=0){fail('当前窗口无法完成分页，请切换栏数或调整字号。');return;}c.pages.push(...sample.sealed);cursor=sample.next;
    if(!sample.eof){
     const total=source.offsets.at(-1)||1,offset=(source.offsets[cursor.block]??total)+cursor.offset;
     report(Math.min(99,Math.floor(offset/total*100)));c.timer=window.setTimeout(step,elapsed>14?18:4);return;
    }
    complete(c.pages);
   }catch(error){fail(error);}
  };
  const start=()=>{if(generation===c.generation&&view.isConnected)c.timer=window.setTimeout(step,narrow?145:85);};
  if(!store){start();return;}
  void store.load(signature).then(pages=>{
   if(generation!==c.generation||!view.isConnected)return;
   if(pages?.length)complete(pages,true);else start();
  }).catch(start);
 };
 const locate=(target:TextAnchor&{align?:'start'})=>{
  anchor.current={section:target.section,paragraph:target.paragraph,offset:target.offset};const c=job.current;c.back=[];c.forward=[];
  if(target.align==='start'&&c.width){
   const cursor=toCursor(target),sample=measure(pdf?pdfJumpStart(blocks,cursor):cursor);
   c.nearby=sample.eof?sample.pages:sample.sealed;
   if(sample.pages[0])publish(sample.pages[0],true,true,1);
   return;
  }
  if(c.ready){const page=c.pages[pageAt(c.pages,toCursor(target))];if(page)publish(page,true);}else preview(toCursor(target));
 };
 const footnote=(target:TextAnchor)=>footnotePreview(blocks,source.byKey(target.section,target.paragraph,target.offset));
 const actions=useRef({repaginate,turn,seek,locate,footnote});actions.current={repaginate,turn,seek,locate,footnote};
 useImperativeHandle(ref,()=>({footnote:target=>actions.current.footnote(target),turn:direction=>actions.current.turn(direction),seek:fraction=>actions.current.seek({kind:'fraction',value:fraction}),page:index=>actions.current.seek({kind:'page',value:index}),locate:target=>actions.current.locate(target),location:()=>state.current}),[]);
 useLayoutEffect(()=>{
  const c=job.current;clearTimeout(c.timer);cancelAnimationFrame(c.paint);c.generation++;
  if(!suspended)c.paint=requestAnimationFrame(()=>actions.current.repaginate());
 },[blocks,prefs.chapterPage,prefs.letterSpacing,prefs.fontWeight,prefs.paragraphSpacing,prefs.fontSize,prefs.font,prefs.lineHeight,prefs.margin,prefs.textWidth,prefs.textWidthMode,suspended,allowSpread]);
 // A docked panel can resize the leaf without changing the column count.
 // Reconcile it at commit time, before the next page turn can use the
 // previous width. Overlay panels leave the geometry unchanged.
 useLayoutEffect(()=>{
  const view=frame.current,c=job.current;
  if(!view||!c.width||suspended)return;
  if(view.clientWidth!==c.width||view.clientHeight!==c.height)actions.current.repaginate();
 },[panel,suspended]);
 useLayoutEffect(()=>{
  clearWarm();
  // Highlight backgrounds do not need a new pagination job.
  const page=job.current.current;
  if(page&&visible.current&&page.start.block<blocks.length&&page.end.block<=blocks.length)
   paintTextPage(visible.current,blocks,marks,page,search);
 },[marks,search]);
 useEffect(()=>{
  const view=frame.current;if(!view)return;
  const observer=new ResizeObserver(()=>{const c=job.current;if(view.clientWidth===c.width&&view.clientHeight===c.height)return;cancelAnimationFrame(c.paint);c.paint=requestAnimationFrame(()=>actions.current.repaginate());});observer.observe(view);
  let active=true;if(document.fonts?.status==='loading')void document.fonts.ready.then(()=>{if(active)actions.current.repaginate();});
  return()=>{clearWarm();active=false;observer.disconnect();const c=job.current;c.generation++;clearTimeout(c.timer);cancelAnimationFrame(c.paint);};
 },[]);
 const measureStyle=textIndexStyles(prefs) as CSSProperties;
 return <><div ref={frame} className="text-page-window" data-columns={columns} data-page={location.page+1} data-pages={location.pages} data-pagination-state={location.pending?'updating':'ready'} aria-label={location.pending?'文字分页，正在更新页数':`文字分页，第 ${location.page+1} 页，共 ${location.pages} 页`}><article ref={visible} className={'reading-text text-page-content text-page-visible'+(pdf?' pdf-continuous':'')} aria-label="本页文字"/>
  {prefs.runningHead&&<div aria-hidden="true" className="paper-folio">
   <span>{title}</span><span>{chapter?.replace(/^#{1,6}\s+/,'')}</span><small>{pageLabel}</small>
  </div>}
  {error&&<p className="error text-pagination-error" role="alert">{error}</p>}</div>{createPortal(<div ref={measurement} className="reader-refined text-pagination-measure-host" style={measureStyle} aria-hidden="true"><article ref={strip} className={'reading-text text-page-content text-page-measure'+(pdf?' pdf-continuous':'')}/></div>,document.body)}</>;
});
