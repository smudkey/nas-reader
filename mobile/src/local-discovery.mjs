import {getContent,getLocalData,updateLocalData} from './offline-db.mjs';
import {readingSummary} from './book-info.mjs';
import {visibleNotes} from './offline-state.mjs';
import {matchesCatalog} from '@reader/catalogFacets.ts';
import {findReaderMatches} from '@reader/readerSearch.ts';

const smartKey='smart-shelves-v1';
const pageSize=24;

export async function localPassages(books,query,after,signal){
 const items=[];
 const [start,key]=after?JSON.parse(after):[0,''];
 const first=key?books.findIndex(entry=>entry.key===key):0;
 if(first<0)throw new Error('本机书库已变化，请重新搜索。');
 for(let i=first;i<books.length;i++){
  const entry=books[i];
  if(signal.aborted)break;
  const content=await getContent(entry.key);
  for(const row of content?.sections??[]){
   if(i===first&&row.n<start)continue;
   if(signal.aborted)return {items:[],next:null};
   if(row.n%32===0)await new Promise(resolve=>setTimeout(resolve,0));
   const blocks=row.text.split(/\n+/).filter(Boolean).map((text,paragraph)=>({text,section:row.n,paragraph}));
   const hit=findReaderMatches(blocks,query,1)[0];
   if(!hit)continue;
   if(items.length===pageSize)return {items,next:JSON.stringify([row.n,entry.key])};
   items.push({...hit,key:entry.key,book:entry.book.id,title:entry.book.title,author:entry.book.author,
    version:entry.version.id,format:entry.version.format,chapter:row.title});
  }
 }
 return {items,next:null};
}

export async function localShelves(books,{action,id,rule,revision,page=1}){
 if(action==='list')return {items:await getLocalData(smartKey)??[]};
 if(action==='match'){
  const selected=books.filter(({book,state,version})=>
   (!rule.status||rule.status===readingSummary(book,state).status)&&
   (!rule.format||rule.format===(version.format==='markdown'?'md':version.format))&&
   (!rule.favorite||book.favorite)&&(!rule.annotated||visibleNotes(state).length>0)&&
   (!rule.topic||rule.topic===(book.topic||'待分类'))&&
   matchesCatalog(book,rule.keyword,rule.tag?{kind:'tag',value:rule.tag}:null));
  const time=entry=>rule.sort==='progress'?entry.state?.openedAt??entry.state?.base:entry.addedAt??entry.book.created;
  selected.sort((a,b)=>rule.sort==='title'?a.book.title.localeCompare(b.book.title,'zh'):
    (time(b)??'').localeCompare(time(a)??'')||a.key.localeCompare(b.key));
  return {total:selected.length,books:selected.slice((page-1)*pageSize,page*pageSize).map(entry=>({
   ...entry.book,localKey:entry.key,status:readingSummary(entry.book,entry.state).status,versions:[entry.version]
  }))};
 }
 const saved={id:id||crypto.randomUUID(),rule,revision:crypto.randomUUID()};
 await updateLocalData(smartKey,(items=[])=>{
  if(id&&!items.some(item=>item.id===id&&item.revision===revision))throw new Error('书单已变化，请刷新后再试。');
  if(action==='save'&&rule.pinned&&items.filter(row=>row.id!==id&&row.rule.pinned).length>=3)
   throw new Error('首页最多固定 3 个智能书单，请先取消其他固定。');
  return action==='delete'?items.filter(item=>item.id!==id):id?items.map(item=>item.id===id?saved:item):[...items,saved];
 });
 return saved;
}
