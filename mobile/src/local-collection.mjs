import {listLocalData,updateLocalData} from './offline-db.mjs';
import {shelfCacheKey} from './nas-shelves.mjs';

const shelfKey='shelves';
export const modePreference=()=>localStorage.getItem('reader:mode')==='nas'?'nas':'local';
export const saveMode=mode=>localStorage.setItem('reader:mode',mode==='nas'?'nas':'local');
export async function collection(origin){
 const rows=await listLocalData();
 return {nasShelves:origin?rows.find(row=>row.key===shelfCacheKey(origin))?.value:null,
  stats:rows.filter(row=>row.key.startsWith('reading:')).map(row=>({book:row.key.slice(8),...row.value}))};
}
export function newShelf(name){
 const title=name.trim().slice(0,100);
 if(!title)throw new Error('请输入书单名称。');
 return updateLocalData(shelfKey,(items=[])=>[...items,{id:crypto.randomUUID(),title,books:[]}]);
}
export function renameShelf(id,name){
 const title=name.trim().slice(0,100);
 if(!title)throw new Error('请输入书单名称。');
 return updateLocalData(shelfKey,(items=[])=>items.map(shelf=>shelf.id===id?{...shelf,title}:shelf));
}
export const removeShelf=id=>updateLocalData(shelfKey,(items=[])=>items.filter(shelf=>shelf.id!==id));
export function addToShelf(id,book){
 return updateLocalData(shelfKey,(items=[])=>items.map(shelf=>shelf.id!==id?shelf:{...shelf,books:[...new Set([...shelf.books,book])]}));
}
export const removeFromShelf=(id,book)=>updateLocalData(shelfKey,(items=[])=>items.map(shelf=>shelf.id!==id?shelf:{...shelf,books:shelf.books.filter(key=>key!==book)}));
export const moveInShelf=(id,book,by)=>updateLocalData(shelfKey,(items=[])=>items.map(shelf=>{
 if(shelf.id!==id)return shelf;
 const books=[...shelf.books],index=books.indexOf(book),dest=index+by;
 if(index<0||dest<0||dest>=books.length)return shelf;
 [books[index],books[dest]]=[books[dest],books[index]];
 return {...shelf,books};
}));

const day=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'});
export function accumulate(state,activity){
 const current=state??{seconds:0,words:0,days:{},seen:{},receipts:[]};
 const start=Date.parse(activity.start),end=Date.parse(activity.end);
 if(!Number.isFinite(end)||!Number.isFinite(start)||end<=start||current.receipts.includes(activity.id))return current;
 const seconds=Math.min(30,Math.round((end-start)/1000));
 if(seconds<1)return current;
 const date=day.format(end),seen={...current.seen};
 let words=0;
 for(const exposure of (activity.exposures??[]).slice(0,100)){
  if(typeof exposure.anchor!=='string'||exposure.anchor.length>250||Object.hasOwn(seen,exposure.anchor))continue;
  seen[exposure.anchor]=1;
  if(Number.isFinite(exposure.words))words+=Math.max(0,Math.min(1000,Math.trunc(exposure.words)));
 }
 return {...current,seconds:current.seconds+seconds,words:current.words+words,
  days:{...current.days,[date]:(current.days[date]??0)+seconds},seen,receipts:[...current.receipts.slice(-127),activity.id]};
}
export const recordLocal=(entry,activity)=>updateLocalData('reading:'+entry.key,state=>accumulate(state,activity));
