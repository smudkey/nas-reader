import {accumulate} from './local-collection.mjs';
import {visibleNotes} from './offline-state.mjs';

const validId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export const deviceKey=({origin,library,version})=>[origin,library,version].join('|');

// Only the trusted mobile shell chooses the storage key, book and library.
// Online activity and a future download of the same version share that key.
export function deviceChange(source,event){
 if(!validId(source.book)||!validId(source.version)||!validId(source.library)||
    event?.book!==source.book||event.version!==source.version)return;
 const attach=row=>({...row,stream:source});
 if(event.type==='activity'){
  const activity=event.activity;
  if(!validId(activity?.id)||!Array.isArray(activity.exposures)||activity.exposures.some(e=>!e||typeof e.anchor!=='string'))return;
  const length=Date.parse(activity.end)-Date.parse(activity.start);
  if(!Number.isFinite(length)||length<1000||length>35000)return;
  return row=>attach(accumulate(row,activity));
 }
 if(event.type==='remove'&&validId(event.id)){
  return row=>row?.deviceNotes?{...row,deviceNotes:row.deviceNotes.filter(n=>n.id!==event.id)}:row;
 }
 const n=event.note;
 if(event.type!=='note'||!validId(n?.id)||n.book_id!==source.book||n.version_id&&n.version_id!==source.version||
    typeof n.note!=='string'||typeof n.quote!=='string'||typeof n.updated!=='string'||
    !['bookmark','annotation','highlight','region','book'].includes(n.kind))return;
 return row=>{
  const notes=row?.deviceNotes??[];
  if(notes.some(old=>old.id===n.id&&old.revision>=n.revision))return row;
  return attach({seconds:0,words:0,days:{},receipts:[],seen:{},...row,deviceNotes:[n,...notes.filter(old=>old.id!==n.id)]});
 };
}

export function notesForVersion(entry){
 return visibleNotes(entry.state).filter(n=>!n.version_id||n.version_id===entry.version.id);
}

// Project metadata for Notes and Stats only. Never put streamed books into
// downloads, offline availability, OCR, upload queues or NAS synchronization.
export function deviceHistory(records,rows){
 const index=new Map(records.map(entry=>[entry.key,entry]));
 for(const row of rows){
  const source=row.stream;
  if(!source||row.book!==deviceKey(source))continue;
  const current=index.get(row.book);
  if(current&&!current.released)continue;
  const notes=new Map((current?notesForVersion(current):[]).map(n=>[n.id,n]));
  for(const n of row.deviceNotes??[]){
   if(!notes.has(n.id)||notes.get(n.id).revision<n.revision)notes.set(n.id,n);
  }
  index.set(row.book,{key:row.book,onlineOnly:true,released:true,origin:source.origin,library:source.library,
   book:{id:source.book,title:source.title,author:source.author},version:{id:source.version},
   state:{notes:[],remoteNotes:[...notes.values()]}});
 }
 return [...index.values()];
}
