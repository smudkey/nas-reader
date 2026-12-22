import test from 'node:test';
import assert from 'node:assert/strict';
import {localHome,localMetrics,localSelection} from '../src/local-home.mjs';

const entry=(id,status='to_read')=>({
 key:'phone|'+id,local:true,book:{id,title:id,topic:'科学通识',status},
 version:{id:'version-'+id,available:true},state:{status,remoteNotes:[],notes:[]}
});

test('多版本不重复推荐或重复计为读完，移除的副本不参与选书',()=>{
 const rows=[entry('a'),entry('a','finished'),entry('b'),entry('b'),entry('c','reading'),{...entry('d'),released:true}];
 assert.deepEqual(localSelection(rows,{section:'recommend'}).books.map(b=>b.id),['b']);
 for(const e of rows.slice(0,2))e.state.completedDays=['2026-01-05','2026-05-04'];
 assert.deepEqual(localMetrics(rows,[{days:{'2026-05-05':20,'2026-05-04':40}},{days:{'2026-05-05':55}}],
  new Date(2026,4,5)),{minutes:1,streak:2,month:1,year:1});
});
test('本机重点笔记可以单独启用且原文定位保留本机版本',async()=>{
 const b=entry('sample');
 b.state.remoteNotes=[{id:'one',kind:'highlight',quote:'一条高亮',important:true}];
 const review=await localHome([b],[],{section:'review'});
 assert.equal(review.entry.localKey,b.key);
 assert.equal(review.entry.readable,b.version.id);
 assert.equal(review.featured.length,0);
 const notes=await localHome([b],[],{section:'review',include_daily:false});
 assert.equal(notes.featured[0].quote,'一条高亮');
});
