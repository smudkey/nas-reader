import {test} from 'node:test';
import assert from 'node:assert/strict';
import {periodDates,localTotals,review} from '../src/reviewMetrics.ts';

test('week starts on Monday across years, comparing only the same elapsed days',()=>{
 assert.deepEqual(periodDates('2026-01-01','week',0),{
  current:{start:'2025-12-29',end:'2026-01-01'},
  previous:{start:'2025-12-22',end:'2025-12-25'}
 });
 assert.deepEqual(periodDates('2026-01-01','week',-1).current,{start:'2025-12-22',end:'2025-12-28'});
});

test('comparison clamps to February and reports include the complete last year',()=>{
 assert.equal(periodDates('2024-03-30','month',0).previous.end,'2024-02-29');
 assert.equal(periodDates('2025-03-30','month',0).previous.end,'2025-02-28');
 assert.deepEqual(periodDates('2025-01-01','year',-1).current,{start:'2024-01-01',end:'2024-12-31'});
 assert.equal(periodDates('2024-02-29','year',0).previous.end,'2023-02-28');
 assert.equal(periodDates('2025-03-01','year',0).previous.end,'2024-03-01');
});

test('local goals aggregate books by day without fabricating word counts',()=>{
 const range={start:'2026-03-01',end:'2026-03-05'};
 const totals=localTotals([
  {title:'上册',days:{'2026-02-28':9000,'2026-03-01':600,'2026-03-02':60,'2026-03-05':1800}},
  {title:'下册',days:{'2026-03-01':1200,'2026-03-03':10}},
  {title:'下一期',days:{'2026-03-06':60}}
 ],range);
 const result=review(totals,range,30);
 assert.equal(result.seconds,3670);
 assert.equal(result.active,4);
 assert.equal(result.longest,3);
 assert.equal(result.achieved,2);
 assert.deepEqual(result.books.map(b=>b.title),['上册','下册']);
 assert.equal(result.words,undefined);
 assert.equal(review(localTotals([],range),range,30).achieved,0);
});
