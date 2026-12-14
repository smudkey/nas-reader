import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openingWindow,completeWindow} from '../src/contentWindow.ts';

test('a deep link loads nearby chapters first, preserving the original section numbers',async()=>{
 const ranges:number[]=[];
 const fetch=async(path:string)=>{
  const q=new URL(path,'http://localhost').searchParams;
  const from=Number(q.get('start')),limit=Number(q.get('limit'));
  ranges.push(from);
  return {total:140,version:{id:'test'} as any,outline:from?[]:[{label:'first',section:0}],
   sections:Array.from({length:Math.min(limit,140-from)},(_,i)=>({n:from+i,text:'section '+(from+i),title:''}))};
 };
 const partial=await openingWindow('test',109,fetch);
 assert.deepEqual(ranges,[108]);
 assert.equal(partial.sections[109].text,'section 109');
 const full=await completeWindow(partial,fetch,()=>true);
 assert.equal(full.outline?.[0].label,'first');
 assert.equal(full.sections.length,140);
 assert.ok(full.sections.every((row,n)=>row.text==='section '+n));
 assert.equal(full.windowStart,undefined);
});

test('interrupted or inconsistent windows are never accepted as a complete book',async()=>{
 const initial={version:{id:'test'} as any,windowStart:0,windowEnd:1,
  sections:[{n:0,title:'',text:'ready'},{n:1,title:'',text:''}]};
 await assert.rejects(completeWindow(initial,async()=>({...initial,sections:[],total:2}),()=>true),/正文已变化/);
});
