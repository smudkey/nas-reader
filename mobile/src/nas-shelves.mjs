import {sourceVersion} from './offline-state.mjs';

const formats=new Set(['pdf','epub','txt','md','markdown']);
export const shelfCacheKey=origin=>'nas-shelves:'+origin;
const sameShelf=(a,b)=>a.origin===b.origin&&a.library===b.library&&a.id===b.id;
export const queueShelfMembership=(state,target)=>state.shelfAdds?.some(item=>sameShelf(item,target))?
 state:{...state,shelfAdds:[...(state.shelfAdds??[]),target]};
export const removeShelfMembership=(state,target)=>({...state,shelfAdds:(state.shelfAdds??[]).filter(item=>!sameShelf(item,target))});
const missingBook=(id,previous)=>({id,title:previous?.title||'书库中缺少此书',author:previous?.author||'',
 status:previous?.status??'to_read',progress:previous?.progress??null,versions:[],missing:true});
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:undefined;
export function projectShelves(source,shelves,books,previous){
 const ordered=shelves.filter(shelf=>typeof shelf.id==='string'&&typeof shelf.name==='string'&&Array.isArray(shelf.book_ids))
  .map(shelf=>({id:shelf.id,title:shelf.name,books:[...new Set(shelf.book_ids.filter(id=>typeof id==='string'))]}));
 const members=new Set(ordered.flatMap(shelf=>shelf.books));
 const current=new Map(books.filter(book=>!book.removed&&members.has(book.id)).map(book=>[book.id,book]));
 const cached=previous?.origin===source.origin&&previous.library===source.library?
  new Map(previous.books.map(book=>[book.id,book])):new Map();
 return {...source,shelves:ordered,books:[...members].map(id=>{
  const book=current.get(id);
  if(!book)return missingBook(id,cached.get(id));
  return {id:book.id,title:book.title,author:book.author,topic:book.topic,tags:book.tags,publisher:book.publisher,year:book.year,print_pages:book.print_pages,
   status:book.status,progress:book.progress,
   versions:(book.versions??[]).filter(version=>formats.has(version.format))
    .map(({id,format,filename,available,pages,hash})=>({id,format,filename,available,pages,hash:digest(hash)}))};
 })};
}

export function moveShelfMember(order,visible,book,direction){
 const current=visible.indexOf(book),other=current<0?undefined:visible[current+direction];
 if(!other)return order;
 const a=order.indexOf(book),b=order.indexOf(other);
 if(a<0||b<0)return order;
 const next=[...order];[next[a],next[b]]=[next[b],next[a]];
 return next;
}

export function shelfEntries(snapshot,shelf,local){
 const books=new Map(snapshot.books.map(book=>[book.id,book]));
 const direct=new Map(),fingerprints=new Map();
 for(const entry of local){
  const link=entry.state?.syncTarget??(!entry.local?{origin:entry.origin,library:entry.library,book:entry.book.id}:null);
  if(link&&link.origin===snapshot.origin&&link.library===snapshot.library){
   if(!direct.has(link.book))direct.set(link.book,[]);
   direct.get(link.book).push(entry);
  }
  const hash=digest(entry.hash??entry.version?.hash);
  // Reuse a phone import or a download from this configured NAS. Do not
  // transfer its notes or sync target to another library as a side effect.
  if(hash&&(entry.local||link?.origin===snapshot.origin)&&!fingerprints.has(hash))
   fingerprints.set(hash,entry);
 }
 return shelf.books.map(id=>{
  const book=books.get(id)??missingBook(id);
  if(book.missing)return {book,missing:true};
  const available=book.versions.filter(candidate=>candidate.available);
  const version=available.find(candidate=>candidate.id===book.progress?.version_id)??available[0];
  const ordered=[version,...book.versions.filter(candidate=>candidate!==version)].filter(Boolean);
  let copy;
  for(const candidate of ordered){
   const exact=direct.get(id)?.find(entry=>{
    const saved=digest(entry.hash??entry.version?.hash);
    return sourceVersion(entry)===candidate.id&&(!saved||!candidate.hash||saved===candidate.hash);
   });
   copy=exact??(candidate.hash?fingerprints.get(candidate.hash):undefined);
   if(copy)break;
  }
  return {book,version,copy,missing:false};
 });
}

export function shelfDisplayRows(members,originalOrder,editing,finished){
 const ordinal=new Map(originalOrder.map((id,i)=>[id,i+1]));
 const rows=members.map(member=>({...member,ordinal:ordinal.get(member.book.id)??0}));
 if(editing)return rows;
 const sortable=rows.filter(row=>!row.missing).sort((a,b)=>Number(finished(a))-Number(finished(b))||a.ordinal-b.ordinal);
 let i=0;
 return rows.map(row=>row.missing?row:sortable[i++]);
}
