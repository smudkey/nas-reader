import {downloadedFor,preferredCopy} from './offline-state.mjs';

const formats=new Set(['pdf','epub','txt','md','markdown']);
export const shelfCacheKey=origin=>'nas-shelves:'+origin;
const sameShelf=(a,b)=>a.origin===b.origin&&a.library===b.library&&a.id===b.id;
export const queueShelfMembership=(state,target)=>state.shelfAdds?.some(item=>sameShelf(item,target))?
 state:{...state,shelfAdds:[...(state.shelfAdds??[]),target]};
export const removeShelfMembership=(state,target)=>({...state,shelfAdds:(state.shelfAdds??[]).filter(item=>!sameShelf(item,target))});
export function projectShelves(source,shelves,books){
 const ordered=shelves.filter(shelf=>typeof shelf.id==='string'&&typeof shelf.name==='string'&&Array.isArray(shelf.book_ids))
  .map(shelf=>({id:shelf.id,title:shelf.name,books:[...new Set(shelf.book_ids.filter(id=>typeof id==='string'))]}));
 const members=new Set(ordered.flatMap(shelf=>shelf.books));
 return {...source,shelves:ordered,books:books.filter(book=>members.has(book.id)).map(book=>({
  id:book.id,title:book.title,author:book.author,publisher:book.publisher,year:book.year,print_pages:book.print_pages,
  status:book.status,progress:book.progress,versions:(book.versions??[])
   .filter(version=>version.available&&formats.has(version.format)).map(({id,format,filename,available,pages})=>({id,format,filename,available,pages})),
 }))};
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
 return shelf.books.flatMap(id=>{
  const book=books.get(id);
  if(!book)return [];
  const version=book.versions[0];
  return [{book,version,copy:preferredCopy(downloadedFor(local,snapshot,id),version?.id)}];
 });
}

export function shelfDisplayRows(members,originalOrder,editing,finished){
 const ordinal=new Map(originalOrder.map((id,i)=>[id,i+1]));
 const rows=members.map(member=>({...member,ordinal:ordinal.get(member.book.id)??0}));
 return editing?rows:rows.sort((a,b)=>Number(finished(a))-Number(finished(b))||a.ordinal-b.ordinal);
}
