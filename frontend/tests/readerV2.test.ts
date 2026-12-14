import {anchorWithContext,recoverAnchor} from '../src/readingAnchor.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageForAnchor,openingWindow,neighborhood} from '../src/contentWindow.ts';
import {epubSource} from '../src/epubSource.ts';
import {detectPdfGutter,columnBounds,pdfUncropped} from '../src/pdfLayout.ts';
import {buildTextStructure} from '../src/textStructure.ts';
import {referenceTextPages} from '../src/textWindow.ts';
import {sameReadingLocation} from '../src/reading-location.mjs';

test('jumping into a distant chapter loads a bounded neighborhood, with global indices',async()=>{
 const reads:number[]=[];
 const fetch=async(path:string)=>{
  const q=new URL(path,'http://localhost').searchParams;
  const from=Number(q.get('start')),limit=Number(q.get('limit'));
  const sections=Array.from({length:Math.min(limit,500-from)},(_,i)=>({n:from+i,title:'',text:'chapter '+(i+from)}));
  reads.push(...sections.map(row=>row.n));
  return {version:{id:'a'} as any,total:500,sections};
 };
 const book=await openingWindow('a',0,fetch);
 const next=await neighborhood(book,410,fetch);
 assert.equal(next.sections[410].text,'chapter 410');
 assert.ok(reads.length<=14&&next.sections[0].unloaded);
 const {blocks}=buildTextStructure(next.sections,'title','txt');
 assert.ok(blocks.every(b=>b.section>=408&&!b.missing));
 const back=await neighborhood(next,0,fetch,true);
 assert.equal(back.sections[0].text,'chapter 0');
 assert.equal(back.sections[410].unloaded,true);
});

test('jump coordinates round-trip across UTF-16 boundaries and multiple paragraphs',()=>{
 const {blocks}=buildTextStructure([{n:0,title:'',text:'读'.repeat(479)+'📚'+'书'.repeat(478)+'\n\n第二页\n正文'}],'书名','txt');
 const starts:[number,number,number][]=[[0,0,0],[0,0,479],[0,1,0]];
 const refs=referenceTextPages(blocks);
 assert.equal(refs.length,starts.length);
 refs.forEach(({block,offset},i)=>assert.equal(pageForAnchor({titles:[''],starts},{...blocks[block],offset}),i));
});

test('PDF column detection ignores empty pages, splits gutters with overlap and distinguishes positions',()=>{
 const pix=new Uint8ClampedArray(160*200*4).fill(255);
 assert.equal(detectPdfGutter(pix,160,200),null);
 for(let y=25;y<180;y+=2)for(let x=10;x<150;x++)if(x<73||x>87)pix.fill(0,4*(y*160+x),4*(y*160+x)+3);
 const gutter=detectPdfGutter(pix,160,200);
 assert.ok(gutter&&Math.abs(gutter-.5)<.01);
 const a=columnBounds(pdfUncropped,2,0,gutter),b=columnBounds(pdfUncropped,2,1,gutter);
 assert.ok(a.w>b.x&&b.x+b.w===1);
 const left={mode:'original',section:2,pdfView:{columns:2,part:0,ratio:0}};
 assert.equal(sameReadingLocation(left,{...left,pdfView:{...left.pdfView,part:1}}),false);
});

test('Markdown inline styles, table and code preserve the exact source paragraphs',()=>{
 const lines=['正文有**重点**和[链接](#结束)','| 项目 | 值 |','| --- | ---: |','| A | 12 |','~~~txt','**原样**','~~~'];
 const blocks=buildTextStructure([{n:0,title:'',text:lines.join('\n')}],'sample','md').blocks.slice(1);
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.ok(blocks[0].markdown?.runs.some(x=>x.styles?.includes('strong')));
 assert.deepEqual(blocks[1].markdown?.row?.labels,['项目','值']);
 assert.ok(blocks[2].hidden);
 assert.equal(blocks[3].markdown?.row?.align[1],'right');
 assert.equal(blocks[5].markdown,undefined);
});

test('EPUB ZIP slices handle a block boundary and reuse cached remote blocks',async()=>{
 const block=262144,bytes=Uint8Array.from({length:3*block},(_,i)=>i%251);
 let calls=0;
 const source=await epubSource('/book',false,new AbortController().signal,async(_,init)=>{
  calls++;
  const [,a,b]=new Headers(init?.headers).get('Range')!.match(/bytes=(\d+)-(\d+)/)!;
  return new Response(bytes.slice(+a,+b+1),{status:206,headers:{'Content-Range':'bytes '+a+'-'+b+'/'+bytes.length}});
 });
 for(let i=0;i<2;i++)assert.deepEqual(new Uint8Array(await source.slice(block-10,block+23).arrayBuffer()),bytes.slice(block-10,block+23));
 assert.equal(calls,2);
 const full=await epubSource('/book',false,new AbortController().signal,async()=>new Response(bytes));
 assert.equal(full.size,bytes.length);
});

test('a shifted OCR paragraph only restores by context when the match is unique',()=>{
 const a={section:5,paragraph:1,offset:3};
 const sentence='长河边有一座古老的桥梁。';
 const bookmark=anchorWithContext('前言\n'+sentence,a);
 assert.deepEqual(recoverAnchor('新增行\n前言\n'+sentence,bookmark),{...a,paragraph:2});
 assert.deepEqual(recoverAnchor('前言\n新段\n'+sentence+'\n'+sentence,bookmark),a);
 assert.deepEqual(recoverAnchor('文字有变化',a),a);
});
