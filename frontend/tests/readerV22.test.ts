import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTextStructure} from '../src/textStructure.ts';
import {sheetAt} from '../src/markdownBook.ts';
import {pdfScreen,pdfScreenLabel} from '../src/pdfLayout.ts';
import {epubStyleSheets} from '../src/epubAppearance.ts';

test('old and partially loaded Markdown keep headings in fenced code literal',()=>{
 const first={n:0,title:'',text:'说明\n~~~sh\n'};
 const next={n:1,title:'# 示例',text:'# 示例\ncat notes.txt\n~~~\n\n普通正文'};
 for(const sections of [[first,next],[{...first,unloaded:true,text:''},{...next,fenceStart:'~~~'}]]){
  const {blocks,outline}=buildTextStructure(sections,'书','md');
  assert.equal(blocks.find(b=>b.text==='# 示例')?.kind,'code');
  assert.equal(blocks.at(-1)?.kind,'paragraph');
  assert.ok(!outline.some(item=>item.label.includes('示例')));
 }
});

test('wide table result resolves the exact occurrence, even with identical values and UTF-16 offsets',()=>{
 const line='| 2016 | 📈 | '+('8364 | '.repeat(10)).trim();
 const text='| 年度 | 指标 | '+'数据 | '.repeat(10)+'\n|'+' --- |'.repeat(12)+'\n'+line;
 const row=buildTextStructure([{n:0,title:'',text}],'表','md').blocks.at(-1)?.markdown?.row;
 assert.ok(row);
 const target=sheetAt(row,line.lastIndexOf('8364'),4);
 assert.equal(target?.column,11);
 assert.equal(target?.row,1);
 assert.equal(target?.matrix[1][0],'2016');
 assert.equal(sheetAt(row,0,1),undefined);
});

test('the PDF screen counter tracks the same stops as forward and reverse turns',()=>{
 let top=0;
 for(const step of [1,2,3]){
  assert.equal(pdfScreenLabel(top,774,1922),step+' / 3 屏');
  top=pdfScreen(top,774,1922,1)??top;
 }
 assert.equal(pdfScreenLabel(pdfScreen(top,774,1922,-1)!,774,1922),'2 / 3 屏');
 assert.equal(pdfScreenLabel(0,780,630),'');
});

test('publisher type can use reader colours; publisher colours survive type overrides',()=>{
 const [,dark]=epubStyleSheets({theme:'dark',epubTypography:'publisher'});
 assert.match(dark,/#20242c/);
 assert.doesNotMatch(dark,/font-size/);
 const [,type]=epubStyleSheets({theme:'dark',epubColors:'publisher',epubTypography:'custom',fontSize:25});
 assert.match(type,/25px/);
 assert.doesNotMatch(type,/#20242c/);
});
