import {useEffect,useRef,useState,type Dispatch,type SetStateAction,type RefObject} from 'react';
import {api,notify,type Content} from './api';
import {readingChunk} from './readerParts';
import {completeWindow,neighborhood,pageForAnchor,type ChapterCache,type ReadingMap,type SourceAnchor} from './contentWindow';
import type {TextPagesHandle,TextLocation} from './TextPages';

type Destination={anchor:SourceAnchor;align?:'start'}|{page:number};
type Options={
 content?:Content;setContent:Dispatch<SetStateAction<Content|undefined>>;section:number;
 text:boolean;originalPdf:boolean;directory:boolean;reader:RefObject<TextPagesHandle|null>;
 position:TextLocation;editing:boolean;offline:boolean;
};

// Coordinates are global even when only the current chapter and its neighbors
// are resident. An explicit jump wins over speculative work and can be replaced.
export function useReadingWindow({content,setContent,section,text,originalPdf,directory,reader,position,editing,offline}:Options){
 const [map,setMap]=useState<ReadingMap>(),[legacy,setLegacy]=useState(false);
 const [destination,setDestination]=useState<Destination>(),[error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 const cache=useRef<ChapterCache>(new Map());
 const target=useRef<Destination|undefined>(undefined);
 const partial=content?.windowStart!==undefined;
 const id=content?.version.id;
 const mapNeeded=partial&&(text||directory);
 useEffect(()=>{
  if(!mapNeeded||!content||map||legacy||offline)return;
  let live=true;
  void api<ReadingMap>('/versions/'+id+'/reading-map').then(value=>{
   if(!live)return;
   if(value.titles.length!==content.sections.length||!value.starts.length)throw Error('目录与正文不一致');
   setMap(value);
  }).catch(()=>{if(live)setLegacy(true);});
  return()=>{live=false;};
 },[id,mapNeeded,legacy,map,offline]);
 const request=(next?:Destination)=>{target.current=next;setDestination(next);setError('');};
 const needFull=partial&&legacy&&(text||directory);
 const mapped=destination&&'page' in destination?map?.starts[destination.page]:undefined;
 const wanted=destination&&'anchor' in destination?destination.anchor.section:mapped?.[0]??section;
 const start=content?.windowStart??0,end=content?.windowEnd??0,total=content?.sections.length??0;
 const outside=wanted<start||wanted>=end;
 const span=text&&content?.version.format==='pdf'?Math.min(20,Math.max(4,position.sourceSpan??0)):0;
 const backward=wanted<=start+Math.max(1,span)&&start>0;
 const nearEdge=backward||wanted>=end-Math.max(2,span+1)&&end<total;
 const demand=!!(partial&&(needFull||outside&&(text||originalPdf)||text&&nearEdge));
 useEffect(()=>{
  if(!content||!demand||offline||error)return;
  let live=true;
  const request=new AbortController();
  const fetchChunk=(path:string)=>readingChunk(path,request.signal);
  const timer=setTimeout(()=>{
   const task=needFull?completeWindow(content,fetchChunk,()=>live):
    neighborhood(content,wanted,fetchChunk,backward,content.version.format==='pdf'?undefined:cache.current,span);
   void task.then(next=>{
    if(!live)return;
    setContent(previous=>previous===content?next:previous);
   }).catch(e=>{if(live)setError(e.message||'无法载入目标章节');});
  },outside||destination?0:120);
  return()=>{live=false;clearTimeout(timer);request.abort();};
 },[content,demand,needFull,offline,wanted,backward,span,outside,destination,retry,error,setContent]);
 useEffect(()=>{
  if(!text||!content||!destination||editing||error||needFull)return;
  const page='page' in destination?destination.page:undefined;
  if(page!==undefined&&!map&&partial)return;
  if(page!==undefined&&map&&!mapped){
   notify('请输入 1 至 '+map.starts.length+' 的页码。');request();return;
  }
  if(partial&&outside)return;
  // Let TextPages install its new chapter model and column geometry first.
  const frame=requestAnimationFrame(()=>{
   if(!reader.current||target.current!==destination)return;
   if('anchor' in destination)reader.current.locate({...destination.anchor,align:destination.align});
   else if(mapped&&partial){
    const [section,paragraph,offset]=mapped;
    reader.current.locate({section,paragraph,offset,align:'start'});
   }else reader.current.page(destination.page);
   request();
  });
  return()=>cancelAnimationFrame(frame);
 },[destination,content,text,outside,partial,map,mapped,editing,error,needFull,reader]);
 useEffect(()=>{if(!text&&destination)request();},[text,destination]);
 const here=partial&&map?pageForAnchor(map,position.anchor):position.referencePage??0;
 const pages=partial?map?.starts.length:position.referencePages;
 return {
  partial,map,here,pages,error,loading:needFull||demand&&outside,
  pending:destination&&('page' in destination?'正在定位第 '+(destination.page+1)+' 页':'正在定位章节'),
  retry:()=>{setError('');setRetry(x=>x+1);},cancel:()=>request(),
  page:(page:number)=>request({page}),
  locate:(anchor:SourceAnchor,align?:'start')=>request({anchor,align}),
  seek:(ratio:number)=>{if(pages)request({page:Math.round(ratio*(pages-1))});},
 };
}
