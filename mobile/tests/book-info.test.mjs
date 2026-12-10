import assert from 'node:assert/strict';
import test from 'node:test';
import {bookInfoChanges,readingSummary} from '../src/book-info.mjs';

test('only changed book fields are submitted and blank numeric fields clear their values',()=>{
 const values={title:' 书名 ',author:' 新作者 ',publisher:'',year:'',print_pages:'123'};
 assert.deepEqual(bookInfoChanges({title:'书名',author:'旧作者',publisher:'',year:2020,print_pages:80},values),
  {author:'新作者',year:null,print_pages:123});
 assert.throws(()=>bookInfoChanges({}, {...values,title:'  '}),/请输入书名/);
 assert.throws(()=>bookInfoChanges({}, {...values,year:'20.5'}),/出版年份/);
});

test('local edits preserve omitted metadata and allow tags and new text fields to be cleared',()=>{
 assert.deepEqual(bookInfoChanges({title:'书名',isbn:'9780374533557',series:'原系列',tags:['旧标签']},
  {title:'书名',series:'',description:' 短简介\n另一段 ',tags:'金融，投资,金融'}),
  {series:'',description:'短简介\n另一段',tags:['金融','投资']});
});

test('pending phone progress wins and a newer NAS reading position can replace a cached one',()=>{
 const progress={updated:'2026-12-09T08:00:00Z',position:{fraction:.86}};
 const book={status:'reading',progress};
 const state={status:'reading',position:{fraction:.18},base:'2026-12-09T07:00:00Z'};
 assert.equal(readingSummary(book,state).percent,86);
 assert.deepEqual(readingSummary(book,{...state,draft:{}}),{status:'reading',label:'在读',percent:18});
 assert.equal(readingSummary({status:'finished'}).percent,100);
 assert.equal(readingSummary({status:'reading'},{position:{section:2}}).percent,null);
});
