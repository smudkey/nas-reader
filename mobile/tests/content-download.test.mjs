import {test} from 'node:test';
import assert from 'node:assert/strict';
import {downloadContent} from '../src/content-download.mjs';

test('interrupted chapter download reuses verified parts only in the same library',async()=>{
 const parts=new Map(),cache={read:key=>parts.get(key),write:(key,value)=>parts.set(key,value)};
 const source={origin:'home',library:'a',capabilities:['content-window']};
 const version={id:'original',hash:'file-hash'};
 const calls=[];
 const request=async path=>{
  const start=Number(new URL(path,'http://localhost').searchParams.get('start'));
  calls.push(start);
  if(calls.length===3)throw new Error('offline');
  return {version,total:103,sections:Array.from({length:Math.min(48,103-start)},(_,i)=>({n:start+i}))};
 };
 await assert.rejects(downloadContent(request,source,version,cache),/offline/);
 const result=await downloadContent(request,source,version,cache);
 assert.equal(result.sections.length,103);
 assert.deepEqual(calls,[0,48,96,0,96]);
 await downloadContent(request,{...source,library:'b'},version,cache);
 assert.deepEqual(calls.slice(-3),[0,48,96]);
});

test('missing pages cannot be published as an offline book',async()=>{
 const version={id:'v'};
 await assert.rejects(downloadContent(async()=>({version,total:2,sections:[{n:0}]}),
  {capabilities:['content-window']},version,{}),/不完整/);
});
