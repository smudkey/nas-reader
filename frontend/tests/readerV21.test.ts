import test from 'node:test';
import assert from 'node:assert/strict';
import {pdfScreen} from '../src/pdfLayout.ts';
import {markdownAnchors} from '../src/markdownLinks.ts';
import {textIndexSignature} from '../src/textIndexProfile.ts';

test('PDF turns cover a whole tall column before advancing and can reverse',()=>{
 for(const [h,total] of [[774,1874],[731,732],[310,3110],[735,2190],[470,640]]){
  const stops=[0];
  for(let n=0;n<30;n++){
   const stop=pdfScreen(stops.at(-1)!,h,total,1);
   if(stop===null)break;
   assert.ok(stop>stops.at(-1)!&&stop-stops.at(-1)!<h);
   stops.push(stop);
  }
  assert.ok(total-h-stops.at(-1)!<=1);
  for(let i=stops.length-1;i>=0;i--)assert.equal(pdfScreen(stops[i],h,total,-1),stops[i-1]??null);
 }
 assert.equal(pdfScreen(600,774,1874,1),1100);
 assert.equal(pdfScreen(600,774,1874,-1),550);
});

test('online and offline Markdown links use the same duplicate headings, explicit IDs and note anchors',()=>{
 const sections=[{n:0,title:'',text:'# 估值 方法\n~~~\n[^n]: 错误\n~~~'},
  {n:1,title:'',text:'## 估值 方法\n\n[^n]: 注\n## 附录 {#extra}'}];
 const links=markdownAnchors(sections);
 assert.deepEqual(links,markdownAnchors([],[[0,0,'# 估值 方法'],[1,0,'## 估值 方法'],[1,1,'[^n]: 注'],[1,2,'## 附录 {#extra}']]));
 for(const [key,paragraph] of [['估值-方法-1',0],['fn-n',1],['extra',2]] as const)
  assert.deepEqual(links.get(key),{section:1,paragraph,offset:0});
});

test('only layout edits invalidate a cached text index',()=>{
 const base=textIndexSignature('a',360,720,{});
 for(const change of [{fontWeight:600},{letterSpacing:.1},{paragraphSpacing:1.5}])
  assert.notEqual(base,textIndexSignature('a',360,720,change));
 assert.equal(base,textIndexSignature('a',360,720,{theme:'dark',paperEffect:'book'}));
});
