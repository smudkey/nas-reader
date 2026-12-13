import assert from 'node:assert/strict';
import test from 'node:test';
import {pendingPages,prioritizedPdfBooks,summarizeOcr} from '../src/ocr-pages.mjs';
import {projectShelves,shelfEntries,moveShelfMember,shelfDisplayRows} from '../src/nas-shelves.mjs';

test('finished books move last without losing their original shelf ordinals',()=>{
 const entries=['a','b','c'].map(id=>({book:{id,finished:id==='a'||id==='c'}}));
 const order=['a','hidden','b','c'];
 assert.deepEqual(shelfDisplayRows(entries,order,false,row=>row.book.finished).map(row=>[row.book.id,row.ordinal]),
  [['b',3],['a',1],['c',4]]);
 assert.deepEqual(shelfDisplayRows(entries,order,true,row=>row.book.finished).map(row=>row.book.id),['a','b','c']);
});

test('automatic OCR resumes through the last PDF page and skips indexed and attempted pages',()=>{
 const content={sections:[{text:'已有正文'},{text:''},{text:' '},{text:''}]};
 assert.deepEqual(pendingPages(content,[2],1,4),[3,4]);
 assert.deepEqual(pendingPages(content,[],2,4),[2,3,4]);
 assert.deepEqual(pendingPages(content,[2,3,4],1,4),[]);
 assert.deepEqual(summarizeOcr(content,[1,2]),{total:4,processed:2,text:1});
});

test('open PDF and recently read PDFs outrank the unread background queue',()=>{
 const entries=[{key:'a'},{key:'b',state:{status:'reading',openedAt:'2026-03-01'}},
  {key:'c',state:{status:'reading',openedAt:'2026-04-01'}},{key:'d'}];
 assert.deepEqual(prioritizedPdfBooks(entries,'d').map(x=>x.key),['d','c','b','a']);
});

test('moving an available NAS book preserves hidden members at their original indices',()=>{
 const order=['a','hidden','b','c'];
 assert.deepEqual(moveShelfMember(order,['a','b','c'],'b',-1),['b','hidden','a','c']);
 assert.deepEqual(moveShelfMember(order,['a','b','c'],'c',1),order);
 assert.deepEqual(moveShelfMember(order,['a','b','c'],'hidden',1),order);
});

test('NAS shelves preserve missing positions without substituting a copy from another NAS',()=>{
 const source={origin:'https://nas',library:'one'};
 const books=[{id:'a',title:'甲',versions:[{id:'v',format:'pdf',available:true}]},{id:'b',title:'乙',versions:[]}];
 const snapshot=projectShelves(source,[{id:'s',name:'阅读',book_ids:['b','missing','a']}],books);
 const imported={key:'phone',local:true,state:{syncTarget:{...source,book:'a',version:'v'}}};
 const another={key:'other',origin:'https://nas',library:'two',book:{id:'b'},version:{id:'w'}};
 const result=shelfEntries(snapshot,snapshot.shelves[0],[imported,another]);
 assert.deepEqual(result.map(({book,copy,missing})=>[book.id,copy?.key,missing]),[
  ['b',undefined,false],['missing',undefined,true],['a','phone',false]
 ]);
});
