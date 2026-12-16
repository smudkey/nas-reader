import test from 'node:test';
import assert from 'node:assert/strict';
import {deviceChange,deviceHistory,deviceKey,notesForVersion} from '../src/device-reading.mjs';
import {accumulate} from '../src/local-collection.mjs';

const source={book:'b'.repeat(32),version:'c'.repeat(32),origin:'https://books.example.org',library:'a'.repeat(32),title:'书名'};
const key=deviceKey(source);
const activity={id:'d'.repeat(32),start:'2026-12-16T08:00:00Z',end:'2026-12-16T08:00:12Z',exposures:[{anchor:'s0:p0',words:9}]};
const note={id:'e'.repeat(32),kind:'annotation',note:'文字',quote:'摘录',book_id:source.book,version_id:source.version,revision:1,updated:activity.end};
const change=event=>deviceChange(source,{book:source.book,version:source.version,...event});

test('streamed activity is device-only and can share a ledger with a later download',()=>{
 const apply=change({type:'activity',activity});
 const row=apply(apply(undefined));
 assert.equal(row.seconds,12);
 const entries=deviceHistory([],[{book:key,...row}]);
 assert.equal(entries.length,1);
 assert.equal(entries[0].onlineOnly,true);
 assert.equal(entries[0].released,true);
 const next=accumulate(row,{...activity,id:'f'.repeat(32)});
 assert.equal(next.seconds,24);
 assert.equal(next.words,9);
 const copy={key,book:{id:source.book},version:{id:source.version},state:{remoteNotes:[note],notes:[]}};
 assert.deepEqual(deviceHistory([copy],[{book:key,...next}]),[copy]);
});

test('saved online notes are readable before a time interval and edits, retries and undo are reflected once',()=>{
 const save=change({type:'note',note});
 const row=change({type:'note',note:{...note,revision:2,note:'修改'}})(save(undefined));
 const read=value=>notesForVersion(deviceHistory([],[{book:key,...value}])[0]);
 assert.equal(row.seconds,0);
 assert.deepEqual(read(save(row)).map(n=>n.note),['修改']);
 assert.deepEqual(read(change({type:'remove',id:note.id})(row)),[]);
});

test('events for another book, version or invalid time range are rejected',()=>{
 assert.equal(change({type:'note',book:'0'.repeat(32),note}),undefined);
 assert.equal(change({type:'note',note:{...note,version_id:'1'.repeat(32)}}),undefined);
 assert.equal(change({type:'activity',activity:{...activity,end:'2026-12-16T10:00:12Z'}}),undefined);
 assert.notEqual(key,deviceKey({...source,library:'0'.repeat(32)}));
});
