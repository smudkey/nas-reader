import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activityClock,readingId} from '../src/readingActivity.ts';
import {webProgress} from '../src/webProgress.ts';

test('plain HTTP, short reads and multiple page lifecycle events',()=>{
 const http={getRandomValues:crypto.getRandomValues.bind(crypto)} as Crypto;
 const id=readingId(http);
 assert.match(id,/^[0-9a-f]{32}$/);
 assert.notEqual(id,readingId(http));
 const clock=activityClock(true,0);
 assert.equal(clock.tick(true,5000)?.end,new Date(5000).toISOString());
 assert.equal(clock.tick(true,5100),undefined);
 assert.equal(clock.tick(false,20000),undefined);
 clock.resume(24000);clock.resume(24500);
 assert.equal(clock.tick(false,39000)?.start,new Date(24000).toISOString());
 assert.equal(clock.tick(false,95000),undefined);
});

const at=(fraction:number)=>({section:0,mode:'text',fraction,scroll:0,cfi:''});
const snapshot={library:'lib',status:'reading',progress:{position:at(.2),updated:'A'}};
test('serialized writes replay one operation after a lost response and allow intentional rereading',async()=>{
 const seen:{id:string;base:string|null}[]=[];
 const writer=webProgress('book','v',snapshot,async op=>{
  seen.push(op);
  if(seen.length===1)throw {kind:'network'};
  return {outcome:'applied',status:'reading',progress:{position:op.value,updated:'r'+seen.length}};
 });
 await Promise.all([writer.save(at(.8)),writer.save(at(.12))]);
 assert.deepEqual(seen.map(s=>s.base),['A','A','r2']);
 assert.equal(seen[0].id,seen[1].id);
 assert.notEqual(seen[1].id,seen[2].id);
 assert.equal(await writer.finish(),null);
});
test('a conflict never rebases silently, and another remote change invalidates the choice',async()=>{
 const bases:(string|null)[]=[];
 const writer=webProgress('book','v',snapshot,async op=>{
  bases.push(op.base);
  return {outcome:'conflict',status:'reading',progress:{updated:op.base==='A'?'B':'C',position:at(.8)}};
 });
 await writer.save(at(.3));
 await writer.save(at(.4));
 const choice=await writer.finish();
 assert.equal(choice?.local.fraction,.4);
 assert.equal((await choice?.keepLocal())?.remote.progress?.updated,'C');
 assert.deepEqual(bases,['A','A','B']);
});
test('the same paragraph anchor on different screens silently accepts the current revision',async()=>{
 const anchor={section:0,paragraph:12,offset:3};
 const writer=webProgress('book','v',snapshot,async()=>({
  outcome:'conflict',status:'reading',progress:{updated:'B',position:{...at(.43),textAnchor:anchor}}
 }));
 assert.equal(await writer.save({...at(.41),textAnchor:anchor}),null);
});
