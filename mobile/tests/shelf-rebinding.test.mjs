import assert from 'node:assert/strict';
import test from 'node:test';
import {projectShelves,shelfEntries,shelfDisplayRows} from '../src/nas-shelves.mjs';

const source={origin:'https://nas.example.com',library:'latest'};
const version=(id,hash,available=true)=>({id,hash,available,format:'pdf'});
const same='a'.repeat(64),different='b'.repeat(64);
const original={id:'current',title:'Same title',versions:[version('stale-file',different,false),version('latest-file',same)],
 progress:{version_id:'stale-file',position:{fraction:.3}}};
const shelf={id:'shelf1',name:'Reading',book_ids:['current','absent','empty']};
const local=(origin=source.origin,hash=same)=>({origin,library:'before-restore',book:{id:'old',title:'Old title'},version:version('old-file',hash)});

test('a replaced NAS can open the same downloaded file but still uses the new available server version',()=>{
 const snap=projectShelves(source,[shelf],[original,{id:'empty',title:'Missing file',versions:[version('absent-file',different,false)]}]);
 const copy=local(),rows=shelfEntries(snap,snap.shelves[0],[copy]);
 assert.equal(rows[0].copy,copy);
 assert.equal(rows[0].book.id,'current');
 assert.equal(rows[0].version.id,'latest-file');
 assert.equal(rows[1].book.id,'absent');
 assert.equal(rows[1].missing,true);
 assert.equal(rows[1].version,undefined);
 assert.equal(rows[1].copy,undefined);
 assert.equal(rows[2].book.title,'Missing file');
 assert.equal(rows[2].version,undefined);
 assert.equal(rows[2].copy,undefined);
});

test('a missing NAS original can still be read from a verified local copy; matching by title is never enough',()=>{
 const localImport={key:'phone',local:true,hash:same,version:version('device',same),book:{id:'local',title:'Other name'}};
 const lost={...original,versions:[version('current-file',same,false)]};
 const snap=projectShelves(source,[shelf],[lost]);
 const row=shelfEntries(snap,snap.shelves[0],[local('https://other.example.com'),local(source.origin,different),localImport])[0];
 assert.equal(row.version,undefined);
 assert.equal(row.copy,localImport);
 const unmatched=shelfEntries(snap,snap.shelves[0],[local('https://other.example.com'),local(source.origin,different)])[0];
 assert.equal(unmatched.copy,undefined);
});

test('missing titles retain the last known name and slot, then become readable when the authoritative catalog includes the book',()=>{
 const previous=projectShelves(source,[shelf],[original,{id:'absent',title:'Remember this title',status:'finished',versions:[version('restored',same)]}]);
 const next=projectShelves(source,[shelf],[{...original,status:'finished'},{id:'empty',title:'Current remaining',versions:[]}],previous);
 const selected=next.shelves[0],rows=shelfEntries(next,selected,[]);
 assert.equal(rows[1].book.title,'Remember this title');
 assert.equal(rows[1].missing,true);
 assert.deepEqual(shelfDisplayRows(rows,selected.books,false,row=>row.book.status==='finished').map(row=>row.book.id),[
  'empty','absent','current',
 ]);
 const recovered=shelfEntries(previous,selected,[])[1];
 assert.equal(recovered.missing,false);
 assert.equal(recovered.version.id,'restored');
});
