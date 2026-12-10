import {findWishBooks,fulfillLocalWishes,matchingWish,validateWish} from '@reader/wishPolicy.ts';
import {getLocalData,updateLocalData} from './offline-db.mjs';
import {nasWishlist} from './offline-client.mjs';

const storageKey='reading-wishlist';
const choices=entries=>[...new Map(entries.filter(entry=>!entry.book.removed&&entry.version.available!==false&&!entry.version.error)
 .map(entry=>[entry.book.id,entry.book])).values()];
const view=(wishes,books)=>{
 const byId=new Map(books.map(book=>[book.id,book]));
 return [...wishes].reverse().map(wish=>({...wish,book_visible:byId.has(wish.book_id),book_title:byId.get(wish.book_id)?.title??wish.book_title}));
};

async function settle(entries){
 const current=await getLocalData(storageKey)??[];
 const books=choices(entries),at=new Date().toISOString();
 if(fulfillLocalWishes(current,books,at)===current)return view(current,books);
 const saved=await updateLocalData(storageKey,value=>fulfillLocalWishes(value??[],books,at));
 return view(saved,books);
}

export async function reconcileLocalWishes(entries){await settle(entries);}

export function wishlistAccess(source,entries){
 if(source)return {load:()=>nasWishlist(source),change:action=>nasWishlist(source,action)};
 return {
  load:()=>settle(entries),
  change:async command=>{
   const books=choices(entries),at=new Date().toISOString();
   const saved=await updateLocalData(storageKey,value=>{
    const current=fulfillLocalWishes(value??[],books,at);
    if(command.action!=='add'){
     const existing=current.find(wish=>wish.id===command.id);
     if(!existing)throw new Error('未找到这项心愿。');
     if(existing.fulfilled_at)throw new Error('这项心愿已达成并归档。');
    }
    if(command.action==='delete')return current.filter(wish=>wish.id!==command.id);
    const fields=validateWish(command.data);
    if(command.action==='add'&&findWishBooks(fields,books).length)
     throw new Error('本机书库中已有符合条件的图书。');
    if(current.some(wish=>!wish.fulfilled_at&&wish.id!==command.id&&matchingWish(fields,wish)))
     throw new Error('这本书已在待达成的心愿单中。');
    if(command.action==='add')return [...current,{...fields,id:crypto.randomUUID(),created:at,fulfilled_at:null,book_id:null}];
    return fulfillLocalWishes(current.map(wish=>wish.id===command.id?{...wish,...fields}:wish),books,at);
   });
   return view(saved,books);
  },
 };
}
