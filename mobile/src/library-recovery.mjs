import {clearMatchingProgressConflict,visibleNotes} from './offline-state.mjs';

export const bindingOf=entry=>entry.state?.syncTarget??(entry.local?entry.state?.importTarget:
 {origin:entry.origin,library:entry.library,version:entry.version.id,book:entry.book.id});

export function needsRecovery(entry,destination){
 const old=bindingOf(entry);
 return !!destination?.library&&old?.origin===destination.origin&&(
  !!old.library&&old.library!==destination.library||!!entry.state?.missingVersion&&old.version===entry.state.missingVersion);
}

export const fileHash=entry=>entry.hash??entry.version.hash;
export function catalogByHash(books){
 const matches=new Map();
 for(const book of books)for(const version of book.versions)
  if(version.available&&/^[a-f0-9]{64}$/.test(version.hash))
   matches.set(version.hash,{book:book.id,version:version.id});
 return matches;
}

const noteValue=({kind,quote,note,page,anchor,important})=>({
 kind,quote:quote??'',note:note??'',page:page??1,anchor:anchor??{},important:!!important
});
// Backups and different servers may serialize the same anchor in a different key order.
const signature=note=>JSON.stringify(noteValue(note),(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
 ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);

// Called inside the reading-store transaction. Never reuse another library's
// operation receipts, note revisions, progress timestamps or shelf IDs.
export function reconnectState(entry,state,source,remote,uuid){
 if(remote.library!==source.library||!Array.isArray(remote.notes))throw new Error('书库已切换，未更改本机记录。');
 const old=bindingOf({...entry,state});
 if(old?.origin===source.origin&&old.library===source.library&&old.version===source.version&&old.book===source.book)
  return {...state,missingVersion:null};
 const pending=state.shelfAdds??[];
 const sameShelf=t=>t.origin===source.origin&&t.library===source.library;
 const next={...state,syncTarget:source,missingVersion:null,
  ...(entry.local?{importTarget:{origin:source.origin,library:source.library}}:{}),
  shelfAdds:pending.filter(sameShelf),unlinkedShelves:[...(state.unlinkedShelves??[]),...pending.filter(t=>!sameShelf(t))],
  sending:null,draft:null,conflict:null,base:remote.progress?.updated??null,
  remoteNotes:remote.notes.map(n=>({...n,book_id:entry.book.id,version_id:n.version_id?entry.version.id:null})),notes:[]};
 const known=new Set(remote.notes.map(signature));
 for(const note of visibleNotes(state)){
  const key=signature(note);
  if(known.has(key))continue;
  known.add(key);
  const id=uuid(),value=noteValue(note);
  next.notes.push({id,value,note:{...note,id,book_id:entry.book.id,version_id:entry.version.id,revision:1}});
 }
 const local=state.draft?.value??state.sending?.value??state.position;
 if(!Number.isInteger(local?.section)){
  next.position=remote.progress?.position??{};
  next.status=remote.status??state.status;
 }else if(remote.progress){
  next.conflict={progress:remote.progress,status:remote.status};
  next.position=state.position;
 }else{
  const value={...local};
  if(state.status==='finished'&&!value.restart)value.completed=true;
  next.draft={id:uuid(),value};
 }
 return clearMatchingProgressConflict(next);
}
