import {applyPdfPages} from './pdf-text-sync.mjs';

let open;
const mirrored=new Map();
export const mirroredPdfPage=(key,page)=>mirrored.get(key)?.has(page)??false;
function database(){
 return open??=new Promise((resolve,reject)=>{
  const request=indexedDB.open('nas-reader-offline-v1',4);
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
export const allBooks=()=>transaction('books','readonly',(tx,set)=>{const get=tx.objectStore('books').getAll();get.onsuccess=()=>set(get.result);});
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
 return transaction(['books','text-index'],'readwrite',tx=>{
  const book=tx.objectStore('books').getKey(key),table=tx.objectStore('text-index');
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
 return transaction('contents','readwrite',(tx,set)=>{
  const table=tx.objectStore('contents'),get=table.get(key);
  get.onsuccess=()=>{
   if(!get.result?.content.sections)return;
   const {item,changed,updated}=applyPdfPages(get.result,results);
   if(updated)table.put(item);
   set(details?{content:item.content,changed,attempted:item.ocrAttempted??[]}:item.content);
  };
 }).then(outcome=>{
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
   }catch(error){tx.abort();}
  };
 });
}
export function saveDownload(book,reading){
 return transaction(['books','reading','contents'],'readwrite',tx=>{
  const {content,original,...meta}=book;
  tx.objectStore('books').add(meta);
  tx.objectStore('contents').add({key:book.key,content,...(original?{original}:{})});
  tx.objectStore('reading').add({...reading,key:book.key});
 }).then(()=>{mirrored.delete(book.key);});
}
export function discardDownload(key,hasChanges){
 return transaction(['books','reading','contents','local','text-index'],'readwrite',(tx,set)=>{
  const reading=tx.objectStore('reading'),get=reading.get(key);
  get.onsuccess=()=>{
   if(hasChanges(get.result)){set(false);return;}
   reading.delete(key);
   tx.objectStore('books').delete(key);
   tx.objectStore('contents').delete(key);
   tx.objectStore('text-index').delete(key);
   const data=tx.objectStore('local'),shelves=data.get('shelves');
   shelves.onsuccess=()=>{if(shelves.result)data.put({key:'shelves',value:shelves.result.value.map(shelf=>({...shelf,books:shelf.books.filter(book=>book!==key)}))});};
   data.delete('reading:'+key);
   data.delete('cover:'+key);
   set(true);
  };
 }).then(removed=>{if(removed)mirrored.delete(key);return removed;});
}
