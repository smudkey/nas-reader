import test from 'node:test';
import assert from 'node:assert/strict';
import {newReadingState,editNote,visibleNotes,chooseProgress,hasChanges} from '../src/offline-state.mjs';
import {catalogByHash,needsRecovery,reconnectState} from '../src/library-recovery.mjs';

const old={origin:'https://library.test',library:'old',version:'old-version',book:'old-book'};
const source={...old,library:'new',version:'new-version',book:'new-book'};
const entry={local:true,key:'phone|digest',book:{id:'local'},version:{id:'local-version'}};
const remote={library:'new',status:'to_read',notes:[],progress:null};
const fixture=()=>({...newReadingState(remote),syncTarget:old,key:entry.key});
const uuid=()=>crypto.randomUUID();

test('clean uploads, interrupted transfers and downloads need confirmation after reinstall, not on unrelated hosts',()=>{
 for(const item of [{...entry,state:fixture()},{...entry,state:{importTarget:old}},
   {...entry,local:false,origin:old.origin,library:old.library,state:{}}]){
  assert.ok(needsRecovery(item,source));
  assert.ok(!needsRecovery(item,old));
  assert.ok(!needsRecovery(item,{...source,origin:'https://another.test'}));
 }
 assert.ok(needsRecovery({...entry,state:{...fixture(),missingVersion:old.version}},old));
});

test('match downloaded files strictly by available content, never by title',()=>{
 const hash='a'.repeat(64),missing='b'.repeat(64);
 const index=catalogByHash([{id:'first',title:'Same',versions:[{hash:missing,id:'missing',available:false}]},
  {id:'second',title:'Same',versions:[{id:'current',hash,available:true}]}]);
 assert.equal(index.has(missing),false);
 assert.deepEqual(index.get(hash),{version:'current',book:'second'});
});

test('reinstall preserves local edits, preferences, completion and excludes obsolete shelf IDs from retries',()=>{
 const note={id:'old-note',kind:'highlight',quote:'line',note:'before',important:1,revision:2,anchor:{end:2,start:1}};
 const state=editNote({...fixture(),base:'old-revision',remoteNotes:[note],preferences:{size:21},status:'finished',
  position:{section:2},shelfAdds:[{...old,id:'shelf'}]},note.id,'edited','old-edit','now');
 const next=reconnectState(entry,state,source,remote,uuid);
 assert.equal(next.base,null);
 assert.deepEqual(next.draft.value,{section:2,completed:true});
 assert.equal(next.key,entry.key);
 assert.equal(next.preferences.size,21);
 assert.equal(next.shelfAdds.length,0);
 assert.equal(next.unlinkedShelves[0].id,'shelf');
 assert.equal(next.notes.length,1);
 assert.equal(next.notes[0].value.important,true);
 assert.equal(visibleNotes(next)[0].note,'edited');
 assert.notEqual(next.notes[0].id,'old-edit');
 const again=reconnectState(entry,next,source,remote,uuid);
 assert.deepEqual(again,next);
 assert.throws(()=>reconnectState(entry,state,source,{...remote,library:'another'},uuid));
});

test('restored notes and equal progress are not replayed; diverging progress needs a choice',()=>{
 const note={id:'prior',kind:'note',note:'keep',page:1,anchor:{section:1,end:3}};
 const state={...fixture(),remoteNotes:[note],position:{section:1},status:'reading'};
 const restored={...remote,notes:[{...note,id:'fresh',anchor:{end:3,section:1}}],status:'reading',
  progress:{updated:'new-revision',position:{section:1}}};
 const same=reconnectState(entry,state,source,restored,uuid);
 assert.equal(hasChanges(same),false);
 assert.equal(same.base,'new-revision');
 assert.equal(visibleNotes(same).length,1);
 const conflict=reconnectState(entry,{...state,position:{section:2}},source,restored,uuid);
 assert.ok(conflict.conflict);
 assert.equal(chooseProgress(conflict,true,'retry').draft.value.section,2);
 assert.equal(chooseProgress(conflict,false,'retry').position.section,1);
});
