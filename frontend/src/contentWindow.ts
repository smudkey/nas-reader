import type {Content} from './api';

type Chunk=Content&{total:number};
type FetchChunk=(path:string)=>Promise<Chunk>;
const path=(id:string,start:number,limit:number)=>'/versions/'+id+'/content?structure=true&start='+start+'&limit='+limit;

// Keep original section numbers: highlights, PDF jumps and progress all use
// absolute anchors. Placeholder rows never participate in completion or saves.
export async function openingWindow(id:string,anchor:number,fetchChunk:FetchChunk){
 const start=Math.max(0,Math.trunc(anchor||0)-1);
 const chunk=await fetchChunk(path(id,start,4));
 if(!Number.isInteger(chunk.total)||chunk.sections.length===chunk.total)return chunk;
 if(start>=chunk.total)return openingWindow(id,0,fetchChunk);
 const sections:Content['sections']=Array.from({length:chunk.total},(_,n)=>({n,title:'',text:'',unloaded:true}));
 for(const row of chunk.sections)sections[row.n]=row;
 return {...chunk,sections,windowStart:start,windowEnd:start+chunk.sections.length};
}

export async function completeWindow(opening:Content,fetchChunk:FetchChunk,live:()=>boolean){
 const {windowStart,windowEnd,...full}=opening;
 if(windowStart===undefined||windowEnd===undefined)return opening;
 const sections=full.sections.slice();
 for(const [start,end] of [[windowEnd,sections.length],[0,windowStart]]){
  for(let n=start;n<end&&live();){
   const part=await fetchChunk(path(full.version.id,n,Math.min(96,end-n)));
   if(part.total!==sections.length||!part.sections.length||part.sections.some((row,i)=>row.n!==n+i))
    throw new Error('正文已变化，请重新打开本书。');
   if(n===0){full.outline=part.outline;full.layout_pending=part.layout_pending;}
   for(const row of part.sections)sections[row.n]=row;
   n+=part.sections.length;
  }
 }
 if(!live())throw new DOMException('已停止读取','AbortError');
 return {...full,sections};
}

export type SourceAnchor={section:number;paragraph:number;offset:number};
export type ReadingMap={continuations?:number[];links?:[number,number,string][];titles:string[];starts:[number,number,number][]};
export function pageForAnchor(map:ReadingMap,anchor:SourceAnchor){
 let lo=0,hi=map.starts.length;
 while(lo<hi){
  const mid=(lo+hi)>>>1,[s,p,o]=map.starts[mid];
  if(s<anchor.section||s===anchor.section&&(p<anchor.paragraph||p===anchor.paragraph&&o<=anchor.offset))lo=mid+1;
  else hi=mid;
 }
 return Math.max(0,lo-1);
}

// Retain a small contiguous neighborhood. Entries outside it remain addressable
// by source section but never take up space in the typeset text.
export type ChapterCache=Map<number,Content['sections'][number]>;
export async function neighborhood(book:Content,target:number,fetchChunk:FetchChunk,backward=false,cache?:ChapterCache,spreadSpan=0){
 const length=book.sections.length;
 // A wide reflow spread may span several short source pages. Retain
 // neighbors on both sides so a turn never lands on a temporary window edge.
 const margin=Math.min(40,spreadSpan*2);
 let start=Math.max(0,target-Math.max(margin,backward?6:2)),end=Math.min(length,target+Math.max(margin+1,backward?3:7));
 const rows=book.sections.slice();
 let outline=book.outline,layout_pending=book.layout_pending;
 if(cache)for(let n=start;n<end;n++){
  const cached=cache.get(n);
  if(rows[n].unloaded&&cached)rows[n]=cached;
 }
 for(let i=start;i<end;){
  if(!rows[i].unloaded){i++;continue;}
  let right=i+1;
  while(right<end&&rows[right].unloaded)right++;
  const chunk=await fetchChunk(path(book.version.id,i,right-i));
  if(chunk.total!==length||chunk.sections.length!==right-i||chunk.sections.some((r,k)=>r.n!==i+k))
   throw new Error('正文已变化，请重新打开本书。');
  if(i===0){outline=chunk.outline;layout_pending=chunk.layout_pending;}
  for(const row of chunk.sections)rows[row.n]=row;
  i=right;
 }
 // Avoid moving the boundary for every turn, especially around short chapters.
 while(start>0&&target-start<8&&!rows[start-1].unloaded)start--;
 while(end<length&&end-target<9&&!rows[end].unloaded)end++;
 for(let i=0;i<length;i++)if((i<start||i>=end)&&!rows[i].unloaded){
  if(cache&&rows[i].text.length<=32000){
   cache.delete(i);cache.set(i,rows[i]);
   if(cache.size>16)cache.delete(cache.keys().next().value!);
  }
  rows[i]={n:i,title:'',text:'',unloaded:true};
 }
 return {...book,outline,layout_pending,sections:rows,windowStart:start===0&&end===length?undefined:start,windowEnd:end};
}
