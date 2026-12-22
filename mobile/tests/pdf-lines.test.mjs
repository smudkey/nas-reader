import test from 'node:test';
import assert from 'node:assert/strict';
import {nativePdfLines} from '../src/pdf-lines.mjs';
import {applyPdfPages} from '../src/pdf-text-sync.mjs';

const line=(str,x,y,width,hasEOL=true,height=12)=>({str,transform:[height,0,0,height,x,y],width,height,hasEOL});
test('native PDF geometry uses original offsets and survives background extraction',()=>{
 const rows=[line('章节标题',60,730,108,true,20),line('左栏文字内容尚未结束，',46,660,150,false),line('现在开始右栏的内容。',320,660,150),line('继续左栏的文字。',46,644,100)];
 const parsed=nativePdfLines(rows,[0,0,600,800]);
 assert.equal(parsed.text,'章节标题\n左栏文字内容尚未结束， 现在开始右栏的内容。\n继续左栏的文字。');
 assert.equal(parsed.structure[0].kind,'heading');
 assert.equal(parsed.text.split('\n')[1].slice(parsed.structure[1].pdfSplit),'现在开始右栏的内容。');
 const item={content:{version:{},sections:[{text:'',pdfTextState:'pending'}]}};
 const stored=applyPdfPages(item,[{...parsed,state:'native',page:1}]).item;
 assert.deepEqual(stored.content.sections[0].structure,parsed.structure);
 const ocr=applyPdfPages(stored,[{page:1,state:'ocr',text:'换成 OCR 层的不同内容。'}]);
 assert.equal(ocr.item.content.sections[0].structure,undefined);
 assert.equal(nativePdfLines(rows,[0,0,600,800],90).structure,undefined);
});

test('phone PDF run gaps are visual hints, not edits to note coordinates',()=>{
 const rows=[line('书中',60,660,24,false),line('的图',84,660,24,false),line('。',118,660,12,false),line('另一行',130,660,36),
  line('New',60,644,24,false),line('York',87,644,28),line('上栏',60,628,24,false),line('下栏',170,628,24)];
 const parsed=nativePdfLines(rows,[0,0,600,800]);
 assert.equal(parsed.text,'书中 的图 。 另一行\nNew York\n上栏 下栏');
 assert.deepEqual(parsed.structure[0].pdfSpaces,[2,5,7]);
 assert.equal(parsed.structure[1].pdfSpaces,undefined);
 assert.equal(parsed.structure[2].pdfSpaces,undefined);
 const punct=nativePdfLines([line('前半段的文字',60,580,228,false),line('。这是后半段。',302,580,220)],[0,0,600,800]);
 assert.equal(punct.structure[0].pdfSplit,undefined);
 assert.equal(punct.structure[0].pdfSpaces.length,1);
});

test('phone PDF first-line indent uses repeated body edges and excludes display type',()=>{
 const rows=[line('第二章',84,760,50,true,18),
  line('天亮以前，码头上的小船已经驶离避风港。',84,680,414),
  line('海面上泛起第一缕微光，礁石间还有薄雾。',60,660,438),
  line('他在山顶的灯塔里向远处眺望，等着归船。',60,640,438)];
 const {structure}=nativePdfLines(rows,[0,0,600,800]);
 assert.equal(structure[1].firstIndent,2);
 assert.equal(structure[0].kind,'heading');
 assert.ok([0,2,3].every(i=>structure[i].firstIndent===undefined));
});

test('a centered footer sharing a PDF.js row does not override the title geometry or change the note offset',()=>{
 const rows=[line('13',290,25,20,false),line('第一章',45,720,54,true,18),line('一段足够长的正文，用来判定普通文字尺寸。',45,600,300)];
 const {text,structure}=nativePdfLines(rows,[0,0,600,800]);
 assert.equal(text.split('\n')[0],'13 第一章');
 assert.equal(structure[0].pdfFolio,3);
 assert.equal(structure[0].kind,'heading');
 assert.equal(structure[0].pdfBox[1],.1);
 const item=nativePdfLines([line('13',290,720,20,false),line('公里',315,720,24)],[0,0,600,800]);
 assert.equal(item.structure[0].pdfFolio,undefined);
});

test('photo, blank and chart decisions differ and an image replacing a pending placeholder invalidates pagination',async()=>{
 const {rasterKind}=await import('../src/pdf-page-policy.mjs');
 const {pendingPages}=await import('../src/ocr-pages.mjs');
 const pixels=new Uint8ClampedArray(96*96*4).fill(255);
 assert.equal(rasterKind(pixels),'blank');
 for(let i=0;i<96*72;i++)pixels.set([242,88,52,255],i*4);
 assert.equal(rasterKind(pixels),'scan');
 for(let i=0;i<96*72;i++)pixels.set([i%256,i>>5,(i*7)%211,255],i*4);
 assert.equal(rasterKind(pixels),'photo');
 const result=applyPdfPages({content:{sections:[{text:'',pdfTextState:'pending'}],version:{}}},
  [{page:1,text:'',state:'image'}]);
 assert.deepEqual(result.changed,[1]);
 assert.equal(result.item.content.reflowRevision,1);
 assert.deepEqual(pendingPages(result.item.content,[],1,1),[]);
});
