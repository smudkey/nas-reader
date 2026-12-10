import assert from 'node:assert/strict';
import test from 'node:test';
import {applyNote,applyProgress,beginProgress,chooseProgress,downloadedFor,editNote,editProgress,newReadingState,preferredCopy,visibleNotes} from '../src/offline-state.mjs';

const initial=()=>newReadingState({progress:{updated:'rev-1',position:{section:1}},notes:[],status:'reading'});
test('restart supersedes completion and survives later progress and an offline conflict',()=>{
 let state=beginProgress(editProgress(initial(),{section:8,completed:true},'finish'));
 state=editProgress(state,{section:0,fraction:0,restart:true},'restart');
 assert.equal(state.status,'reading');
 state=editProgress(state,{section:0,fraction:0.02},'turn');
 assert.deepEqual(state.draft.value,{section:0,fraction:0.02,restart:true});
 state=applyProgress(state,'finish',{outcome:'applied',status:'finished',progress:{updated:'rev-2',position:{section:8}}});
 assert.equal(state.status,'reading');
 state=beginProgress(state);
 state=editProgress(state,{section:1,fraction:0.15},'next');
 state=applyProgress(state,'turn',{outcome:'conflict',status:'finished',progress:{updated:'rev-3',position:{section:9}}});
 assert.equal(chooseProgress(state,true,'retry').draft.value.restart,true);
 assert.equal(chooseProgress(state,false,'unused').status,'finished');
});
test('a failed transmission retries the same operation before sending a newer local location',()=>{
 let state=editProgress(initial(),{section:2},'local-1');
 state=beginProgress(state);
 const first=state.sending;
 state=editProgress(state,{section:3},'local-2');
 assert.deepEqual(beginProgress(state).sending,first);
 state=applyProgress(state,first.id,{outcome:'applied',progress:{updated:'rev-2',position:{section:2}}});
 assert.equal(state.position.section,3);
 assert.deepEqual(beginProgress(state).sending,{id:'local-2',value:{section:3},base:'rev-2'});
});
test('a differing NAS location leaves the mobile location pending until the reader chooses',()=>{
 let state=beginProgress(editProgress(initial(),{section:2,completed:true},'local-1'));
 state=editProgress(state,{section:3},'local-2');
 state=applyProgress(state,'local-1',{outcome:'conflict',progress:{updated:'rev-5',position:{section:9}}});
 assert.equal(state.position.section,3);
 assert.equal(state.draft.value.completed,true);
 assert.equal(beginProgress(state).sending,null);
 let phone=beginProgress(chooseProgress(state,true,'retry'));
 assert.equal(phone.sending.value.section,3);
 assert.equal(phone.sending.base,'rev-5');
 let nas=chooseProgress(state,false,'unused');
 assert.equal(nas.draft,null);
 assert.equal(nas.position.section,9);
});
test('sequenced offline edits follow a conflict copy and keep the NAS original',()=>{
 let state=newReadingState({notes:[{id:'original',kind:'book',note:'old',revision:1}]});
 state=editNote(state,'original','first edit','edit1','first');
 state=editNote(state,'original','next edit','edit2','next');
 assert.deepEqual(visibleNotes(state).map(n=>n.note),['next edit']);
 const older=state.notes.find(n=>n.id==='edit1');
 state=applyNote(state,older,{outcome:'applied',copied:true,original:{id:'original',kind:'book',note:'desktop',revision:2},
  note:{id:'edit1',kind:'book',note:'first edit',revision:1}});
 assert.deepEqual(visibleNotes(state).map(n=>n.note),['next edit','desktop']);
 assert.equal(state.notes[0].value.target,'edit1');
 assert.equal(state.notes[0].value.revision,1);
});
test('choose the selected local version or a downloaded version from the same NAS only',()=>{
 const origin='https://reader.local',library='one',book={id:'book'};
 const local={origin,library,book,version:{id:'local'}};
 const another={...local,library:'two',version:{id:'preferred'}};
 const downloads=downloadedFor([another,local],{origin,library},book.id);
 assert.deepEqual(downloads,[local]);
 assert.equal(preferredCopy(downloads,'preferred'),local);
 const selected={...local,version:{id:'preferred'}};
 assert.equal(preferredCopy([local,selected],'preferred'),selected);
});
