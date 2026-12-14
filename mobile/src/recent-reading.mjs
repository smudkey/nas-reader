import {readingSummary} from './book-info.mjs';

const timestamp=value=>Date.parse(value??'')||0;
export function recentReading(local,source,limit=3){
 const remotes=new Map([...(source?.recent??[]),...(source?.books??[])].map(book=>[book.id,book])),copies=new Set(),rows=new Map();
 const add=(key,row)=>{
  if(readingSummary(row.remote??row.book,row.copy?.state).status!=='reading')return;
  const time=Math.max(timestamp(row.copy?.state?.openedAt),timestamp(row.copy?.state?.base),
   timestamp((row.remote??row.book).progress?.updated));
  if(!rows.has(key)||rows.get(key).time<time)rows.set(key,{...row,time});
 };
 for(const copy of local){
  const target=copy.state?.syncTarget??{origin:copy.origin,library:copy.library,book:copy.book.id};
  const matched=source&&target.origin===source.origin&&target.library===source.library?remotes.get(target.book):undefined;
  if(matched)copies.add(matched.id);
  add(matched?'nas:'+matched.id:copy.key,{book:copy.book,copy,version:copy.version,remote:matched,source:matched?source:undefined});
 }
 for(const book of remotes.values()){
  if(copies.has(book.id))continue;
  const version=book.versions.find(item=>item.id===book.progress?.version_id)??book.versions[0];
  if(version)add('nas:'+book.id,{book,version,source});
 }
 return [...rows.values()].sort((a,b)=>b.time-a.time).slice(0,limit);
}
