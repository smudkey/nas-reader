import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newReadingState,undoHighlight} from '../src/offline-state.mjs';

test('retract only an unsynced, unedited highlight, preserving the rest of the queue',()=>{
 const base=newReadingState({status:'reading'});
 const mark={id:'m',note:{id:'m',kind:'highlight',note:'',revision:1}};
 const other={id:'a',note:{id:'a',kind:'annotation',note:'keep'}};
 const state={...base,notes:[other,mark]};
 assert.deepEqual(undoHighlight(state,'m').notes,[other]);
 assert.throws(()=>undoHighlight(state,'a'));
 assert.throws(()=>undoHighlight({...state,remoteNotes:[mark.note]},'m'));
 assert.throws(()=>undoHighlight({...state,notes:[mark,{value:{target:'m'}}]},'m'));
});
