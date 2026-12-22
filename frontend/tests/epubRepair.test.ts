import {repairEpubSections} from '../src/epubRecovery.ts';
import {labelRank} from '../src/epubHeadings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {repairChapter,recoverIndexed} from '../public/vendor/foliate-js-78914ae-r1/chapter-repair.js';

test('EPUB joins a displaced multibyte ending only when the original bytes decode strictly',async()=>{
 const glyph=Buffer.from('钟');
 const sample=(tail:Buffer)=>Buffer.concat([Buffer.from('<body><div></\n<p>河岸上的座'),glyph.subarray(0,2),
  Buffer.from('<p>太阳渐渐升起。</p>\n'),tail,Buffer.from('。</p>\ndiv></body>')]);
 const raw=sample(glyph.subarray(2));
 const result=await repairChapter(raw.toString(),()=>raw);
 assert.match(result.text,/<p>河岸上的座钟。<\/p>\s*<p>太阳渐渐升起。<\/p>/u);
 const damaged=sample(Buffer.from([0xff]));
 assert.equal((await repairChapter(damaged.toString(),()=>damaged)).join,undefined);
 const row={n:0,text:'河岸上的座�\n太阳渐渐升起。\n�。\ndiv>',structure:[]};
 const book={sections:[{id:'one'}],readChapter:async()=>result};
 const fixed=await recoverIndexed(row,book);
 assert.equal(fixed.text.split('\n')[0],'河岸上的座钟。');
 assert.equal(fixed.structure.find(h=>h.paragraph===2).relocated,true);
 const ambiguous={...row,text:'河岸上的座�\n'+row.text};
 assert.equal(await recoverIndexed(ambiguous,book),ambiguous);
});

test('EPUB leaves valid markup, quoted fragments and author-supplied replacement signs alone',async()=>{
 const text='<body><div><p>示例：�。</p><pre>div&gt;</pre></div></body>';
 assert.equal((await repairChapter(text,()=>{throw Error('unexpected read');})).text,text);
 const source='<body><div></\n<p>潮汐<sup><a href="#n">[<p>海风</p>\n2]</a>\n</sup></p>\ndiv></body>';
 const fixed=await repairChapter(source,()=>Buffer.from(source));
 assert.match(fixed.text,/\[2\]<\/a>\s*<\/sup><\/p><p>海风<\/p>/u);
});

test('only a displaced quotation ending restores the following prose to upright text',async()=>{
 const raw='<body><div></\n<div class="quotation"><p>海面平<p class="content">涨潮。</p>\n静。</p></div>\ndiv></body>';
 const fixed=await repairChapter(raw,()=>Buffer.from(raw));
 assert.match(fixed.text,/海面平静。<\/p><\/div>\s*<p class="content">涨潮。<\/p>/u);
 const structure=[0,1].map(paragraph=>({paragraph,kind:'paragraph',fontScale:1.2,align:'justify',italic:true}));
 const row={n:0,text:'海面平\n涨潮。\n静。\ndiv>',structure};
 const result=await recoverIndexed(row,{sections:[{id:'one'}],readChapter:async()=>fixed});
 assert.deepEqual(result.structure.slice(0,2).map(h=>h.italic),[true,false]);
 const other=raw.replace('quotation','article');
 assert.equal((await repairChapter(other,()=>Buffer.from(other))).join.quoteEnd,false);
});

test('EPUB chapter references with typographic spacing remain part of the introduction',()=>{
 assert.equal(labelRank('第六章 主要介绍了基金投资策略'),undefined);
 assert.equal(labelRank('第六章 和第七章主要介绍基金交易'),undefined);
 assert.equal(labelRank('第六章 基金的投资策略'),2);
});

test('EPUB window repairs use absolute positions, leave good neighbors alone and tolerate a missing member',async()=>{
 const rows=[7,8,9,10].map(n=>({n,title:String(n),text:n===8?'完整的段落。':'正文\ndiv>'}));
 const calls:number[]=[];
 const book={sections:Array.from({length:11},()=>({})),recoverIndexed:async(row:typeof rows[number])=>{
  calls.push(row.n);
  if(row.n===7)throw Error('missing');
  return {...row,text:'已还原的第'+row.n+'节'};
 }};
 assert.equal(await repairEpubSections(rows,12,book),rows);
 const fixed=await repairEpubSections(rows,11,book);
 assert.deepEqual(calls,[7,9,10]);
 assert.equal(fixed[0],rows[0]);
 assert.equal(fixed[1],rows[1]);
 assert.equal(fixed[2].text,'已还原的第9节');
 assert.equal(rows[2].text,'正文\ndiv>');
 const controller=new AbortController();
 controller.abort();
 assert.equal(await repairEpubSections(rows,11,book,controller.signal),rows);
 assert.equal(calls.length,3);
});
