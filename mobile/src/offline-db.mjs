import {topicAfterText} from './auto-topic.mjs';
import {applyPdfPages} from './pdf-text-sync.mjs';
import {canEraseRecords,canReleaseFile} from './offline-state.mjs';

export const partition=typeof localStorage==='undefined'?'':localStorage.getItem('reader:partition')||'';
let open;
const mirrored=new Map();
export const mirroredPdfPage=(key,page)=>mirrored.get(key)?.has(page)??false;
function database(){
 return open??=new Promise((resolve,reject)=>{
  const request=indexedDB.open('nas-reader-offline-v1'+(partition?':'+partition:''),4);
  request.onupgradeneeded=event=>{
   const db=request.result;
   if(event.oldVersion===0){
    db.createObjectStore('books',{keyPath:'key'});
    db.createObjectStore('reading',{keyPath:'key'});
   }
   const contents=event.oldVersion<2?db.createObjectStore('contents',{keyPath:'key'}):null;
   if(event.oldVersion<3)db.createObjectStore('local',{keyPath:'key'});
   if(event.oldVersion<4)db.createObjectStore('text-index',{keyPath:'key'});
   if(event.oldVersion===1){
    const cursor=request.transaction.objectStore('books').openCursor();
    cursor.onsuccess=()=>{
     const row=cursor.result;
     if(!row)return;
     const {content,...meta}=row.value;
     if(content){contents.put({key:meta.key,content});row.update(meta);}
     row.continue();
    };
   }
  };
  request.onerror=()=>{open=undefined;reject(request.error);};
  request.onsuccess=()=>{request.result.onversionchange=()=>{request.result.close();open=undefined;};resolve(request.result);};
 });
}
async function transaction(stores,mode,callback){
 const db=await database();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(stores,mode);
  let value;
  tx.oncomplete=()=>resolve(value);
  tx.onabort=()=>reject(value instanceof Error?value:tx.error??new Error('本机书库未保存，请重试。'));
  try{callback(tx,v=>{value=v;});}catch(error){tx.abort();reject(error);}
 });
}
// Read metadata and progress from one snapshot, without opening a transaction per book.
export const librarySnapshot=()=>transaction(['books','reading'],'readonly',(tx,set)=>{
 const books=tx.objectStore('books').getAll(),states=tx.objectStore('reading').getAll();
 states.onsuccess=()=>{
  const byKey=new Map(states.result.map(row=>[row.key,row]));
  set(books.result.map(book=>({...book,state:byKey.get(book.key)})));
 };
});
export const allBooks=()=>transaction('books','readonly',(tx,set)=>{const get=tx.objectStore('books').getAll();get.onsuccess=()=>set(get.result);});
export const getBook=key=>transaction('books','readonly',(tx,set)=>{
 const get=tx.objectStore('books').get(key);get.onsuccess=()=>set(get.result);
});
const chunkPrefix=key=>'pending:'+key+':';
export const contentCache=key=>({
 read:start=>transaction('contents','readonly',(tx,set)=>{
  const row=tx.objectStore('contents').get(chunkPrefix(key)+start);
  row.onsuccess=()=>set(row.result?.chunk);
 }),
 write:(start,chunk)=>transaction('contents','readwrite',tx=>{
  tx.objectStore('contents').put({key:chunkPrefix(key)+start,chunk,expires:Date.now()+86400000});
 })
});
export function pruneContentCache(){
 return transaction('contents','readwrite',tx=>{
  const rows=tx.objectStore('contents').openCursor(IDBKeyRange.bound('pending:','pending:\uffff'));
  rows.onsuccess=()=>{
   const row=rows.result;if(!row)return;
   if(row.value.expires<Date.now())row.delete();
   row.continue();
  };
 });
}
// Recheck the latest record in the write transaction: recognition and
// manual editing may finish while another book is being classified.
export function setMissingTopic(key,topic){
 return transaction('books','readwrite',(tx,set)=>{
  const table=tx.objectStore('books'),get=table.get(key);
  get.onsuccess=()=>{
   const entry=get.result;
   if(!entry||entry.released||entry.book.topic)return set(false);
   const {topicProbe,...rest}=entry;
   table.put({...rest,book:{...entry.book,topic},metadataOverrides:{...entry.metadataOverrides,topic}});
   set(true);
  };
 });
}

export function patchBookMetadata(keys,patch,local=false){
 return transaction('books','readwrite',(tx,set)=>{
  const table=tx.objectStore('books');
  for(const key of keys){
   const get=table.get(key);
   get.onsuccess=()=>{
    const entry=get.result;
    if(!entry)return;
    const overrides=entry.metadataOverrides??{};
    const changes=local?patch:{...patch,...overrides};
    table.put({...entry,book:{...entry.book,...changes},...(local?{metadataOverrides:{...overrides,...patch}}:{})});
    set(true);
   };
  }
 });
}
export const getContent=key=>transaction('contents','readonly',(tx,set)=>{
 const get=tx.objectStore('contents').get(key);get.onsuccess=()=>set(get.result?.content);
});
// A re-download or removal while the EPUB was being read wins. Keep the
// original blob and all user data separate from the derived text cache.
export function saveEpubRepairs(key,before,after){
 return transaction(['contents','text-index'],'readwrite',(tx,set)=>{
  const table=tx.objectStore('contents'),read=table.get(key);
  read.onsuccess=()=>{
   const stored=read.result?.content;
   if(!stored||stored.version.id!==before.version.id||stored.version.hash!==before.version.hash||
      stored.reflowRevision!==before.reflowRevision||stored.sections.length!==before.sections.length||
      stored.sections.some((s,i)=>s.n!==before.sections[i].n||s.text!==before.sections[i].text))return;
   const sections=stored.sections.map((s,i)=>after.sections[i]===before.sections[i]?s:
    {...s,text:after.sections[i].text,structure:after.sections[i].structure});
   table.put({...read.result,content:{...stored,sections,epubImagesIndexed:after.epubImagesIndexed,reflowRevision:after.reflowRevision}});
   tx.objectStore('text-index').delete(key);
   set(true);
  };
 });
}
export const getOriginal=key=>transaction('contents','readonly',(tx,set)=>{
 const get=tx.objectStore('contents').get(key);get.onsuccess=()=>set(get.result?.original);
});
export const listLocalData=()=>transaction('local','readonly',(tx,set)=>{
 const get=tx.objectStore('local').getAll();get.onsuccess=()=>set(get.result);
});
export const getLocalData=key=>transaction('local','readonly',(tx,set)=>{
 const get=tx.objectStore('local').get(key);get.onsuccess=()=>set(get.result?.value);
});
export const getOcrState=key=>transaction('contents','readonly',(tx,set)=>{
 const get=tx.objectStore('contents').get(key);get.onsuccess=()=>set(get.result&&{content:get.result.content,attempted:get.result.ocrAttempted??[]});
});
export const getTextIndices=key=>transaction('text-index','readonly',(tx,set)=>{
 const get=tx.objectStore('text-index').get(key);get.onsuccess=()=>set(get.result?.variants??[]);
});
export function saveTextIndex(key,signature,pages){
 if(pages.length>16000)return Promise.resolve();
 return transaction(['contents','text-index'],'readwrite',tx=>{
  const book=tx.objectStore('contents').getKey(key),table=tx.objectStore('text-index');
  book.onsuccess=()=>{
   if(!book.result)return;
   const read=table.get(key);
   read.onsuccess=()=>table.put({key,variants:[{signature,pages},...(read.result?.variants??[]).filter(item=>item.signature!==signature)].slice(0,2)});
  };
 });
}
export function updateLocalData(key,change){
 return transaction('local','readwrite',(tx,set)=>{
  const table=tx.objectStore('local'),get=table.get(key);
  get.onsuccess=()=>{
   try{const value=change(get.result?.value);table.put({key,value});set(value);}
   catch(error){set(error);tx.abort();}
  };
 });
}
export function updateBookCover(key,change){
 return transaction(['books','local'],'readwrite',(tx,set)=>{
  const book=tx.objectStore('books').getKey(key),table=tx.objectStore('local'),coverKey='cover:'+key;
  book.onsuccess=()=>{
   if(!book.result)return;
   const read=table.get(coverKey);
   read.onsuccess=()=>{
    const value=change(read.result?.value);
    if(value)table.put({key:coverKey,value});else table.delete(coverKey);
    set(value);
   };
  };
 });
}
export function storePdfPageResults(key,results,{details=false}={}){
 let newTopic;
 return transaction(['contents','books'],'readwrite',(tx,set)=>{
  const table=tx.objectStore('contents'),get=table.get(key);
  get.onsuccess=()=>{
   if(!get.result?.content.sections)return;
   const {item,changed,updated}=applyPdfPages(get.result,results);
   if(updated)table.put(item);
   if(changed.length&&key.startsWith('phone|')){
    const books=tx.objectStore('books'),read=books.get(key);
    read.onsuccess=()=>{
     const updatedBook=topicAfterText(read.result,item.content.sections);
     if(updatedBook){books.put(updatedBook);newTopic=updatedBook.book.topic;}
    };
   }
   set(details?{content:item.content,changed,attempted:item.ocrAttempted??[]}:item.content);
  };
 }).then(outcome=>{
  if(newTopic)window.dispatchEvent(new CustomEvent('offline-topic',{detail:{key,topic:newTopic}}));
  if(details&&outcome)for(const {page,state} of results){
   if(state==='nas'&&outcome.content.sections[page-1]?.pdfTextState==='nas'){
    if(!mirrored.has(key))mirrored.set(key,new Set());
    mirrored.get(key).add(page);
   }
  }
  return outcome;
 });
}
export const getState=key=>transaction('reading','readonly',(tx,set)=>{const get=tx.objectStore('reading').get(key);get.onsuccess=()=>set(get.result);});
export function updateState(key,change){
 return transaction('reading','readwrite',(tx,set)=>{
  const table=tx.objectStore('reading'),get=table.get(key);
  get.onsuccess=()=>{
   try {
    if(!get.result)throw new Error('此书未下载。');
    const updated=change(get.result);
    if(updated!==get.result)table.put(updated);
    set(updated);
   }catch(error){set(error);tx.abort();}
  };
 });
}
export function saveDownload(book,reading){
 return transaction(['books','reading','contents'],'readwrite',(tx,set)=>{
  const {content,original,...meta}=book;
  const books=tx.objectStore('books'),records=tx.objectStore('reading');
  const prior=books.get(book.key);
  prior.onsuccess=()=>{
   const old=prior.result;
   if(old){
    // Reattach the bytes to the original identity. Never replace its reading
    // state with a snapshot fetched before a pending edit or conflict.
    if(!old.released){set(new Error('这个版本已有本机副本。'));tx.abort();return;}
    const digest=old.hash??old.version.hash;
    const incoming=book.hash??content.version.hash??book.version.hash;
    if(digest&&incoming&&digest!==incoming){set(new Error('文件内容已变化，未覆盖原阅读记录。'));tx.abort();return;}
    const {released,...kept}=old;
    books.put({...kept,file:book.file,textBytes:meta.textBytes,bytes:meta.bytes??kept.bytes});
   }else{
    books.add({...meta,addedAt:new Date().toISOString()});
    records.add({...reading,key:book.key});
   }
   const parts=tx.objectStore('contents'),prefix=chunkPrefix(book.key);
   parts.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));
   parts.add({key:book.key,content,...(original?{original}:{})});
  };
 }).then(()=>{mirrored.delete(book.key);});
}
export function discardDownload(entry,erase=false){
 const {key}=entry;
 return transaction(['books','reading','contents','local','text-index'],'readwrite',(tx,set)=>{
  const books=tx.objectStore('books'),reading=tx.objectStore('reading'),book=books.get(key),get=reading.get(key);
  get.onsuccess=()=>{
   // Recheck inside the same transaction: a sync or note edit may have
   // finished while the confirmation dialog was open.
   const current=book.result,state=get.result;
   if(!current||!state||current.released!==entry.released||current.file?.key!==entry.file?.key||
      !(erase?canEraseRecords(state):canReleaseFile(current,state))){set(false);return;}
   tx.objectStore('contents').delete(key);
   tx.objectStore('text-index').delete(key);
   if(!erase){
    const {file,...meta}=current;
    books.put({...meta,released:true});
    set(true);return;
   }
   reading.delete(key);
   books.delete(key);
   const data=tx.objectStore('local'),shelves=data.get('shelves');
   shelves.onsuccess=()=>{if(shelves.result)data.put({key:'shelves',value:shelves.result.value.map(shelf=>({...shelf,books:shelf.books.filter(book=>book!==key)}))});};
   data.delete('reading:'+key);
   data.delete('cover:'+key);
   set(true);
  };
 }).then(removed=>{if(removed)mirrored.delete(key);return removed;});
}
