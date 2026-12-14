import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durationAxis,trendPeriod} from '../src/chartScale.ts';
import {groupNoteBooks,searchNotebooks} from '../src/noteBooks.ts';

test('chart labels distinguish a fifteen second session, minute and hour totals',()=>{
 const scale=durationAxis([0,15,0]);
 assert.equal(scale.unit,'秒');
 assert.ok(scale.ceiling>=15&&scale.ratio(15)>.5&&scale.ratio(15)<=1);
 assert.equal(durationAxis([130]).unit,'分钟');
 assert.equal(durationAxis([4000]).unit,'小时');
 const days=Object.fromEntries(Array.from({length:110},(_,n)=>[new Date(Date.UTC(2026,0,1+n)).toISOString().slice(0,10),1]));
 const {unit,points}=trendPeriod(days);
 assert.equal(unit,'月');assert.equal(points[0][1],31);
 assert.equal(points.reduce((sum,row)=>sum+row[1],0),110);
});

test('searching a phrase across books returns only matching highlights for export',()=>{
 const groups=groupNoteBooks([
  {bookKey:'one',title:'投资',author:'陈某',note:{id:'a',kind:'highlight',quote:'长期复利'}},
  {bookKey:'one',title:'投资',note:{id:'b',kind:'bookmark',note:'无关'}},
  {bookKey:'two',title:'理财',note:{id:'c',kind:'annotation',note:'复利 ABC'}}
 ]);
 assert.deepEqual(searchNotebooks(groups,'复利','all').flatMap(g=>g.rows.map(r=>r.note.id)).sort(),['a','c']);
 assert.equal(searchNotebooks(groups,'ＡＢＣ','annotated')[0].key,'two');
 assert.equal(searchNotebooks(groups,'陈某','bookmark')[0].rows[0].note.id,'b');
 assert.equal(searchNotebooks(groups,'复利','highlight')[0].rows.length,1);
});
