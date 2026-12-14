import {chooseProgress,clearMatchingProgressConflict} from './offline-state.mjs';
export {progressLocation,progressComparison} from '../../frontend/src/reading-location.mjs';

export const progressConflicts=entries=>entries.filter(entry=>!entry.book?.removed&&!!clearMatchingProgressConflict(entry.state)?.conflict);

export function progressChoiceHref(conflicts){
 return '#'+new URLSearchParams({progress:conflicts.length===1?String(conflicts[0].key):''});
}

export function readProgressChoice(hash){
 const params=new URLSearchParams(hash.replace(/^#/,'').split('?')[0]);
 return params.has('progress')?{key:params.get('progress')??''}:null;
}

export function progressConflictRevision(state){
 if(!state?.conflict)return '';
 return JSON.stringify([state.draft?.id??null,state.status??null,state.position??null,
  state.conflict.status??null,state.conflict.progress?.updated??null,state.conflict.progress?.position??null]);
}

export function confirmedProgress(state,revision,keepPhone,id){
 if(!revision||revision!==progressConflictRevision(state))return state;
 return chooseProgress(state,keepPhone,id);
}
