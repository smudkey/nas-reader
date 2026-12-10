import assert from 'node:assert/strict';
import test from 'node:test';
import {recentReading} from '../src/recent-reading.mjs';
import {queueShelfMembership,removeShelfMembership} from '../src/nas-shelves.mjs';

test('recent reading limits to three in-progress books and prefers the local copy of a NAS book',()=>{
 const origin='nas',library='db';
 const books=[1,2,3,4,5].map(i=>({id:'b'+i,title:'Book '+i,
  status:i===5?'finished':'reading',progress:{updated:'2026-12-0'+i,position:{fraction:.3}},
  versions:[{id:'v'+i}]}));
 const copy={key:'phone',local:true,book:{id:'local',title:'Phone copy'},version:{id:'local-version'},
  state:{status:'reading',openedAt:'2026-12-09',position:{fraction:.5},syncTarget:{origin,library,book:'b1',version:'v1'}}};
 const rows=recentReading([copy],{origin,library,books});
 assert.deepEqual(rows.map(row=>row.book.title),['Phone copy','Book 4','Book 3']);
 assert.equal(rows[0].copy,copy);
});

test('pending shelf additions are deduplicated and acknowledging one shelf preserves other queues',()=>{
 const first={origin:'nas',library:'one',id:'shelf1'},second={origin:'nas',library:'one',id:'shelf2'};
 let state=queueShelfMembership({},first);
 state=queueShelfMembership(state,first);
 state=queueShelfMembership(state,second);
 assert.deepEqual(state.shelfAdds,[first,second]);
 assert.deepEqual(removeShelfMembership(state,first).shelfAdds,[second]);
});
