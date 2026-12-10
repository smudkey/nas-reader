import {sameReadingLocation} from './reading-location.mjs';

export function newReadingState(remote,preferences={}){
 return {base:remote.progress?.updated??null,position:remote.progress?.position??{},remoteNotes:remote.notes??[],
  notes:[],draft:null,sending:null,conflict:null,preferences,status:remote.status};
}

const progressIntent=value=>value?.restart===true?'restart':value?.completed===true?'completed':null;

export function editProgress(state,value,id){
 const explicit=progressIntent(value),intent=explicit??progressIntent(state.draft?.value)??progressIntent(state.sending?.value);
 const {completed,restart,...position}=value;
 if(!explicit&&JSON.stringify(state.position)===JSON.stringify(position))return state;
 return {...state,position,status:intent==='restart'?'reading':intent==='completed'?'finished':state.status==='finished'?'finished':'reading',
  draft:{id,value:{...position,...(intent?{[intent]:true}:{})}}};
}

export function beginProgress(state){
 if(state.sending||!state.draft||state.conflict)return state;
 return {...state,sending:{...state.draft,base:state.base},draft:null};
}

export function applyProgress(state,id,result){
 if(state.sending?.id!==id)return state;
 if(result.outcome==='conflict'){
  const {id:sent,value}=state.sending;
  const intent=progressIntent(value);
  const draft=state.draft?{...state.draft,value:{...state.draft.value,...(intent&&!progressIntent(state.draft.value)?{[intent]:true}:{})}}:{id:sent,value};
  return clearMatchingProgressConflict({...state,sending:null,draft,conflict:{progress:result.progress??null,status:result.status}});
 }
 if(result.outcome!=='applied'||!result.progress?.updated)throw new Error('NAS 未确认进度。');
 return {...state,sending:null,base:result.progress.updated,status:state.draft?state.status:result.status??state.status,
  position:state.draft?state.position:result.progress.position};
}

export function clearMatchingProgressConflict(state){
 const conflict=state?.conflict;
 if(!conflict||!sameReadingLocation(state.position,conflict.progress?.position,state.status,conflict.status))return state;
 return {...state,base:conflict.progress?.updated??null,status:conflict.status??state.status,draft:null,sending:null,conflict:null};
}

export function reconcileRemoteProgress(state,remote,afterReading=false){
 const current={progress:remote.progress??null,status:remote.status};
 if(state.conflict)return clearMatchingProgressConflict({...state,conflict:{progress:remote.progress??null,status:remote.status}});
 if(afterReading&&!state.sending&&remote.progress?.position&&Object.keys(state.position??{}).length){
  if(sameReadingLocation(state.position,remote.progress.position,state.status,remote.status))
   return clearMatchingProgressConflict({...state,conflict:current});
  if(remote.progress.updated!==state.base)return {...state,conflict:current};
 }
 if(state.draft||state.sending)return state;
 return {...state,position:remote.progress?.position??{},base:remote.progress?.updated??null,status:remote.status??state.status};
}

export function chooseProgress(state,keepPhone,id){
 if(!state.conflict)return state;
 const remote=state.conflict.progress,base=remote?.updated??null;
 if(keepPhone){
  if(!state.draft&&!Object.keys(state.position??{}).length)return state;
  const intent=state.status==='finished'?{completed:true}:state.conflict.status==='finished'?{restart:true}:{};
  return {...state,base,conflict:null,draft:{id,value:state.draft?.value??{...state.position,...intent}}};
 }
 return {...state,base,position:remote?.position??{},status:state.conflict.status??state.status,conflict:null,draft:null,sending:null};
}

export function hasChanges(state){
 return Boolean(state?.draft||state?.sending||state?.conflict||state?.notes.length||state?.shelfAdds?.length||state?.importTarget&&!state.syncTarget);
}

export function visibleNotes(state){
 const current=new Map(state.remoteNotes.map(note=>[note.id,note]));
 for(const entry of [...state.notes].reverse())current.set(entry.note.id,entry.note);
 return [...current.values()];
}

export function editNote(state,target,text,id,updated){
 const note=visibleNotes(state).find(item=>item.id===target);
 if(!note||note.note===text)return state;
 const {kind,quote,page,anchor}=note;
 const revision=note.revision;
 return {...state,notes:[{id,kind:'note-edit',value:{target,revision,kind,quote,page,anchor,note:text,...(note.important?{important:true}:{})},
  note:{...note,note:text,updated,revision:revision+1}},...state.notes]};
}

export function applyNote(state,operation,result){
 if(!state.notes.some(entry=>entry.id===operation.id))return state;
 const target=operation.value.target??operation.id;
 if(result.outcome!=='applied'||result.note?.id!==(result.copied?operation.id:target))
  throw new Error('NAS 未确认笔记。');
 let notes=state.notes.filter(entry=>entry.id!==operation.id);
 if(result.copied){
  let revision=result.note.revision;
  // Replay later local edits in order on the copy, without overwriting the original.
  notes=notes.slice().reverse().map(entry=>entry.kind!=='note-edit'||entry.value.target!==target?entry:
   {...entry,value:{...entry.value,target:result.note.id,revision:revision++},
    note:{...entry.note,id:result.note.id,revision}}).reverse();
 }
 return {...state,notes,remoteNotes:[result.note,...(result.copied&&result.original?[result.original]:[]),
  ...state.remoteNotes.filter(note=>note.id!==target&&note.id!==result.note.id)]};
}

export function downloadedFor(books,source,bookId){
 return books.filter(entry=>{const target=entry.state?.syncTarget;
  return target?target.origin===source.origin&&target.library===source.library&&target.book===bookId:
   entry.origin===source.origin&&entry.library===source.library&&entry.book.id===bookId;
 });
}

export const sourceVersion=entry=>entry.state?.syncTarget?.version??entry.version.id;
export function preferredCopy(downloads,versionId){
 return downloads.find(entry=>sourceVersion(entry)===versionId)??downloads[0];
}
