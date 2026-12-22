import {useEffect,useRef,useState} from 'react';
import {api,type Book} from './api';
import {matchesCatalog,normalizeIsbn,type Facet,type CatalogBook} from './catalogFacets';
import {libraryPage} from './libraryPagination';

export type Counts={books:number;files:number;archives:number;reading:number;finished:number;to_read:number;favorite:number;removed:number;wish_pending:number};
type IndexItem=CatalogBook&{id:string;status?:string};
type Page={books:Book[];total:number;page:number;topicCounts?:Record<string,number>};

export async function pickBooks(ids:string[],removed=false,signal?:AbortSignal){
 const items:Book[]=[];
 for(let start=0;start<ids.length;start+=500){
  const result=await api<{books:Book[]}>('/catalog/pick'+(removed?'?removed=true':''),'POST',{ids:ids.slice(start,start+500)},signal);
  items.push(...result.books);
 }
 return items;
}

export const facetIndex=(scope:string,topic='',filters?:{q:string;fmt:string;status:string})=>
 api<{books:IndexItem[]}>('/catalog/page?index=true&filenames=false&'+new URLSearchParams({scope,topic,...filters,isbn:normalizeIsbn(filters?.q||'')??''})).then(r=>r.books);

export function useCatalogPage(scope:string,q:string,fmt:string,status:string,sort:string,facet:Facet|null,page:number,size:number,revision:number,topic='',enabled=true){
 const cache=useRef<{key:string;items:IndexItem[];topicCounts?:Page["topicCounts"]}|null>(null);
 const [result,setResult]=useState<Page&{key:string}>();
 const [error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 const params=new URLSearchParams({scope,q,fmt,status,topic,isbn:normalizeIsbn(q)??''});
 if(facet?.kind==="tag")params.set("tag",facet.value);
 const key=JSON.stringify([params.toString(),sort,facet,page,size,revision,retry,enabled]);
 useEffect(()=>{
  if(!enabled)return;
  let current=true;
  const controller=new AbortController(),signal=controller.signal;
  setError('');
  async function load():Promise<Page>{
   if((!facet||facet.kind==='tag')&&sort!=='title')return api('/catalog/page?'+params+'&page='+page+'&size='+size,'GET',undefined,signal);
   // Preserve the exact shared Chinese author splitter and locale collation.
   const indexKey=JSON.stringify([params.toString(),sort,facet,revision,retry]);
   let matched=cache.current?.key===indexKey?cache.current.items:undefined;
   let topicCounts=cache.current?.topicCounts;
   if(!matched){
    const index=await api<{books:IndexItem[];topicCounts?:Page["topicCounts"]}>('/catalog/page?'+params+'&index=true&filenames=false','GET',undefined,signal);
    topicCounts=index.topicCounts;
    matched=facet&&facet.kind!=="tag"?index.books.filter(book=>matchesCatalog(book,'',facet)):index.books;
    if(sort==='title'){
     const collator=new Intl.Collator('zh');
     matched.sort((a,b)=>collator.compare(a.title,b.title)||a.id.localeCompare(b.id));
    }
    if(current)cache.current={key:indexKey,items:matched,topicCounts};
   }
   const slice=libraryPage(matched,page,size);
   const books=current?await pickBooks(slice.items.map(item=>item.id),scope==='removed',signal):[];
   return {books,total:slice.total,page:slice.page,topicCounts};
  }
  const timer=setTimeout(()=>void load().then(value=>{if(current)setResult({...value,key});})
   .catch(e=>{if(current)setError(e.message);}),q?150:0);
  return()=>{current=false;controller.abort();clearTimeout(timer);};
 },[key]);
 const ready=result?.key===key;
 const items=ready?result.books:[],total=ready?result.total:0,actual=ready?result.page:1;
 const offset=(actual-1)*size;
 return {items,total,size,topicCounts:ready?result.topicCounts:undefined,page:actual,pages:Math.max(1,Math.ceil(total/size)),
  start:total?offset+1:0,end:offset+items.length,loading:enabled&&!ready,error,retry:()=>setRetry(n=>n+1)};
}
