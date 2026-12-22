import {pdfJumpStart} from '../src/pdfFlow.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTextStructure} from '../src/textStructure.ts';
import {indexPassageMarks,passagePositions,passageKeyOf} from '../src/textPagination.ts';

const left=['从春天到夏天，书桌旁的树叶慢慢变','得茂密。那段时间，我每天清晨都会','坐下来读几页书。渐渐地，早起阅读','成为一天里最安静的时刻。'];
const right=['秋天到来之后，我开始重新翻阅春天','写下的那些笔记，看看自己当时相信','的事情，是否还经得起推敲。每次回','顾，总会带来新的问题。'];
function paired(a:string[],b:string[]){
 const text=a.map((t,i)=>t+' '+b[i]).join('\n');
 const structure=a.map((t,paragraph)=>({paragraph,pdfSplit:t.length+1}));
 return buildTextStructure([{n:0,title:'',text,structure}],'Book','pdf').blocks.slice(1);
}
test('PDF paired lines become two columns; right-side anchors and marks remain at original offsets',()=>{
 const blocks=paired(left,right);
 assert.deepEqual(blocks.map(b=>b.text.trim()),left.concat(right));
 assert.equal(new Set(blocks.map(b=>b.group)).size,2);
 const cut=left[0].length+1;
 const locate=passagePositions(blocks);
 assert.equal(locate(0,0,cut,true),0);
 assert.equal(locate(0,0,cut),4);
 assert.equal(locate(0,0,cut+2),4);
 const marks=indexPassageMarks(blocks,[
  {kind:'highlight',quote:'到来',anchor:{section:0,offset:0,textOffset:cut+2}},
  {kind:'highlight',quote:'写下的那些笔记',anchor:{section:0,offset:1,textOffset:left[1].length+1}},
 ]);
 assert.equal(marks.has(passageKeyOf(blocks[0])),false);
 assert.equal(marks.get(passageKeyOf(blocks[4]))?.[0].start,2);
 assert.equal(marks.get(passageKeyOf(blocks[5]))?.[0].end,7);
});
test('PDF interleaved rows with independent source IDs retain their own addresses',()=>{
 const rows=left.flatMap((l,i)=>[l,right[i]]);
 const structure=rows.map((_,paragraph)=>({paragraph,pdfBox:[paragraph%2 ? .54 : .06,.2+.025*Math.floor(paragraph/2),.34,.016]}));
 const {blocks}=buildTextStructure([{n:0,title:'',structure,text:rows.join('\n')}],'Book','pdf');
 assert.deepEqual(blocks.slice(1).map(b=>b.paragraph),[0,2,4,6,1,3,5,7]);
 assert.deepEqual(blocks.slice(1).map(b=>b.text),left.concat(right));
});
test('PDF short tables and isolated lines are not treated as prose columns',()=>{
 assert.deepEqual(paired(['月份','一月','二月'],['合计','158.50','160.00']).map(b=>b.text),['月份 合计','一月 158.50','二月 160.00']);
 assert.equal(paired(left.slice(0,2),right.slice(0,2)).length,2);
});
test('PDF repeating edge labels do not interrupt a sentence or suppress matched body text',()=>{
 const sections=[0,1,2].map(n=>({n,title:'',text:['读书札记',n?'变化。':'这一段话需要到下一页才能看见完整的','读书札记 · '+(30+n)].join('\n'),
 structure:[{paragraph:0,pdfBox:[.1,.04,.3,.01]},{paragraph:1,pdfBox:[.1,.16,.65,.02],spaceBefore:1.3,joinPrevious:false}]}));
 const {blocks}=buildTextStructure(sections,'Book','pdf');
 assert.deepEqual(blocks.slice(1).map(b=>b.paragraph),[1,1,1]);
 assert.equal(blocks[1].group,blocks[2].group);
 const body=sections.map(s=>({...s,text:'读书札记\n读书札记\n2024'}));
 assert.deepEqual(buildTextStructure(body,'Book','pdf').blocks.slice(1).map(b=>b.text),Array(3).fill(['读书札记','2024']).flat());
});
test('PDF OCR without geometry retains normal headings, page years and manual breaks',()=>{
 const sections=[0,1,2].map(n=>({n,title:'',text:'导读\n第'+(n+1)+'章 记录\n\n独立成段的正文。\n2024'}));
 const {blocks}=buildTextStructure(sections,'Book','pdf');
 assert.equal(blocks.filter(b=>b.text==='导读').length,3);
 assert.equal(blocks.filter(b=>b.kind==='heading'&&b.paragraph===1).length,3);
 assert.equal(blocks.filter(b=>b.text==='2024').length,3);
});

test('a PDF line split just before punctuation is not a paragraph or a second column',()=>{
 const rows=['前面的文字用于解释这个预测的评分',' 。在一个地区有效的判断，换到另外一','个地区未必有效。','另起一段的正文。'];
 const structure=[
  {paragraph:0,group:'p6:0',pdfBox:[.106,.12,.375,.017]},
  {paragraph:1,group:'p6:1',pdfBox:[.514,.12,.375,.017]},
  {paragraph:2,group:'p6:2',pdfBox:[.106,.152,.36,.017]},
  {paragraph:3,group:'p6:3',pdfBox:[.15,.202,.54,.017],indent:true,firstIndent:2},
 ];
 const {blocks}=buildTextStructure([{n:6,title:'',text:rows.join('\n'),structure}],'','pdf');
 assert.deepEqual(blocks.map(b=>b.group),['s6:p0','s6:p0','s6:p0','s6:p3']);
 assert.deepEqual(blocks.map(b=>b.text),rows);
 assert.equal(blocks[1].hiddenPrefix,1);
 assert.equal(blocks[1].separator,'');
 assert.equal(blocks[3].firstIndent,2);
 const marks=indexPassageMarks(blocks,[{kind:'highlight',quote:'在一个地区',anchor:{section:6,offset:1,textOffset:2}}]);
 assert.equal(marks.get('6:1')?.[0].start,2);
});

test('same-row PDF punctuation overrides a false indent but not real column or authored boundaries',()=>{
 const a={paragraph:0,group:'p5:0',pdfBox:[.106,.42,.044,.017]};
 const b={paragraph:1,group:'p5:1',pdfBox:[.178,.42,.706,.017],indent:true,firstIndent:3.25};
 const render=(right:typeof b,breaks='\n')=>buildTextStructure([{n:5,title:'',text:'记忆'+breaks+' 。接下来的句子仍在同一个段落中。',structure:[a,right]}],'','pdf').blocks;
 const pair=render(b);
 assert.equal(pair[1].group,pair[0].group);
 assert.equal(pair[1].firstIndent,0);
 assert.equal(b.firstIndent,3.25);
 assert.deepEqual(pdfJumpStart(pair,{block:1,offset:1}),{block:0,offset:0});
 assert.deepEqual(pdfJumpStart(pair,{block:1,offset:2}),{block:1,offset:2});
 for(const rows of [render({...b,pdfBox:[.58,.42,.29,.017]}),render({...b,pdfBox:[.178,.46,.706,.017]}),
  render({...b,group:'author'}),render(b,'\n\n')])assert.notEqual(rows[1].group,rows[0].group);
});

test('a PDF sentence at the right margin stays in prose only with consistent three-row geometry',()=>{
 const rows=['他站在灯塔上望向远处平静的海面，看到一艘小船',
  '从海湾驶向远处的浅滩，在那里放下了船锚。','天色渐暗，码头上的灯一盏接一盏地亮了起来。'];
 const boxes=[[.15,.12,.68,.02],[.11,.15,.72,.02],[.11,.18,.70,.02]];
 function model(changes:Record<number,object>={},lines=rows){
  const structure=boxes.map((pdfBox,paragraph)=>({paragraph,pdfBox,group:'p6:'+paragraph,...changes[paragraph]}));
  return buildTextStructure([{n:6,title:'',text:lines.join('\n'),structure}],'','pdf').blocks;
 }
 const run=model();
 assert.equal(new Set(run.map(b=>b.group)).size,1);
 assert.deepEqual(run.map(b=>b.text),rows);
 for(const test of [
  model({1:{pdfBox:[.11,.15,.57,.02]}}),model({2:{indent:true}}),
  model({2:{joinPrevious:false}}),model({2:{pdfBox:[.11,.20,.7,.02]}}),
  model({2:{group:'author'}}),model({},[rows[0],rows[1],'最后，夜色笼罩了整片海湾。'])
 ])assert.notEqual(test[1].group,test[2].group);
});

test('mobile PDF punctuation stays attached on both older and newly indexed copies',()=>{
 const text='书中 的图 。另一行 New York';
 for(const pdfSpaces of [undefined,[2,5]]){
  const structure=[{paragraph:0,pdfBox:[.1,.1,.76,.02],pdfSpaces}];
  const [b]=buildTextStructure([{n:0,title:'',text,structure}],'','pdf').blocks;
  assert.equal(b.text,text);
  assert.deepEqual(b.glyphSpaces,pdfSpaces??[5]);
  const start=text.indexOf('另一行');
  const marks=indexPassageMarks([b],[{kind:'highlight',quote:'另一行',anchor:{section:0,offset:0,textOffset:start}}]);
  assert.equal(marks.get('0:0')?.[0].start,start);
 }
});

test('PDF section headings retain their semantic rank even if largest on the phone page',()=>{
 const structure=[{paragraph:0,kind:'heading' as const,fontScale:1.55,level:1}];
 const model=buildTextStructure([{n:3,title:'',text:'第一节 潮汐的刻度',structure}],'','pdf');
 assert.equal(model.outline[0].level,3);
 assert.equal(model.blocks[0].sectionHeading,true);
 assert.equal(model.blocks[0].chapter,undefined);
});

test('NAS inline folios: preserve source addresses and join Chinese prose at both sides of the first row',()=>{
 const rows=['34 这是上一页的正文内容，已经结束。','35 至此，案例中所说的资金有资\n金，信息有信息。这里说明原因，为',
  '36 什么还要再做一次判断？作者提出了新的指\n导，大家逐渐形成共识。','37 03 另一种方法，新的视角\n正文随之开始，统计数据显示全国占比','38 8.7%，比例保持稳定。'];
 const pages=rows.map((text,n)=>({n:n+7,title:'',text,structure:text.split('\n').map((_,paragraph)=>({
  paragraph,group:'p'+(n+7)+':'+paragraph,fontScale:paragraph?1:.82
 }))}));
 const {blocks,outline}=buildTextStructure(pages,'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),rows.flatMap(row=>row.split('\n')));
 assert.deepEqual(blocks.filter(b=>!b.paragraph).map(b=>b.hiddenPrefix),[3,3,3,3,3]);
 assert.equal(blocks[6].group,blocks[7].group);
 assert.equal(blocks[1].group,blocks[2].group);
 assert.equal(blocks[2].group,blocks[3].group);
 assert.equal(blocks[3].group,blocks[4].group);
 assert.notEqual(blocks[4].group,blocks[5].group);
 assert.equal(outline[0]?.label,'03 另一种方法，新的视角');
 assert.equal(outline[0]?.offset,3);
});

test('printed numbers must not consume quantities, years, chapter IDs, TOC lines or isolated prose',()=>{
 const pages=['2024 年的情况。','2025 年的情况。','2026 年的情况。','100 个工人每人买1台车。','101 个工人每人买1台车。','102 个工人每人买1台车。',
  '01 经济制度','02 供需关系','03 理解未来','8.7%，说明比例。','42 PetaFLOPS','32 我们只知道一页的情况。'];
 const {blocks}=buildTextStructure(pages.map((text,n)=>({n,title:'',text})),'','pdf');
 assert.ok(blocks.every(b=>!b.hiddenPrefix&&!b.hiddenSuffix));
});

test('PDF inline footers are presentation only, and the next line may start with a percentage',()=>{
 const pages=['第一行的内容已经结束。 58','正文里的实际数值是2025年，全国占比 59','8.7%，接下来的数据是有效的。 60'];
 const {blocks}=buildTextStructure(pages.map((text,n)=>({n,title:'',text})),'','pdf');
 assert.deepEqual(blocks.map(b=>b.hiddenSuffix),[3,3,3]);
 assert.equal(blocks[1].group,blocks[2].group);
 assert.equal(blocks[2].text.slice(0,4),'8.7%');
});

test('PDF reflow retains supported numbered subheads and their source positions without promoting measurements',()=>{
 const rows=['一、河岸上的钟声','当第一声钟声响起，最后一盏街灯也熄灭了。','3.1 潮汐的影响','3.5 公里','1.2 万元','二、普通条目','三、手工正文','四、分栏数据','五、图上的标记'];
 const structure=rows.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:paragraph===6?'manual':"p5:"+paragraph,
  fontScale:paragraph===2?1.1:1,spaceBefore:.8,weight:[1,2,5].includes(paragraph)?400:700,
  pdfSplit:paragraph===7?3:undefined,figure:paragraph===8?[0,0,.4,.4]:undefined}));
 const {blocks,outline}=buildTextStructure([{n:5,title:'',text:rows.join('\n'),structure}],'','pdf');
 assert.deepEqual(outline.map(o=>[o.label,o.section,o.paragraph,o.level]),[[rows[0],5,0,3],[rows[2],5,2,2]]);
 assert.ok(blocks[0].fontScale!>blocks[1].fontScale!);
 assert.equal(blocks[0].firstIndent,0);
 assert.equal(blocks[2].chapter,undefined);
 assert.ok(blocks[2].weight!>=600);
});

test('scan noise becomes one original plate while readable OCR, code and ordinary lists remain selectable',()=>{
 const noise='A * ® C | 7\n@ 页 ß\n% 果 H ·\n青 A · Y\n题 # @';
 const prose='请在清晨记录水位。潮汐会随风向和天气改变。';
 const sections=[{n:0,title:'',text:noise,pdfTextState:'ocr'},{n:1,title:'',text:prose,pdfTextState:'ocr'},
  {n:2,title:'',text:noise,pdfTextState:'native'},{n:3,title:'',text:'',pdfTextState:'blank'},
  {n:4,title:'',text:'',pdfTextState:'pending'},{n:5,title:'',text:'',pdfTextState:'image'}];
 const {blocks}=buildTextStructure(sections,'','pdf');
 assert.deepEqual(blocks.filter(b=>b.plate).map(b=>b.section),[0,5]);
 assert.deepEqual(blocks[0].figure,[0,0,1,1]);
 assert.equal(blocks[1].text,prose);
 assert.equal(sections[0].text,noise);
 assert.equal(blocks.some(b=>b.section===3),false);
 assert.match(blocks.find(b=>b.section===4)!.text,/正在处理/);
});

test('printed chapter label, title, deck, item and sidehead keep independent typography and source anchors',()=>{
 const rows=['13 第一章','春天在哪里？','从河流中找答案','1 清晨的河岸','春风为什么会吹来？从温差说起','早晨和傍晚的气温变化，使我们观察到了不同的水面。'];
 const structure=rows.map((_,paragraph)=>({paragraph,...(paragraph===0?{pdfFolio:3}:{}),
  ...([1,2,3].includes(paragraph)?{kind:'heading' as const,fontScale:1.28,level:3}:{})}));
 const {blocks,outline}=buildTextStructure([{n:3,title:'',text:rows.join('\n'),structure}],'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),rows);
 assert.equal(blocks[0].hiddenPrefix,3);
 assert.equal(blocks[0].group,blocks[1].group);
 assert.equal(blocks[2].bookRow,'deck');
 assert.equal(blocks[3].level,3);
 assert.equal(blocks[4].level,4);
 assert.notEqual(blocks[4].group,blocks[5].group);
 assert.deepEqual(outline.map(o=>o.paragraph),[0,3,4]);
});

test('nutrition and recipe groups retain units, source offsets and continuation boundaries',()=>{
 const rows=['蔬菜','-春季食材-','营养成分','每份约100克','热量 32千卡','蛋白质 1.8克','钙 20 毫克',
  '制作方法','1.先将蔬菜放入碗中，','再放入蘑菇。','2.搅拌均匀。','所需食材','100克蔬菜','两勺调味料'];
 const {blocks}=buildTextStructure([{n:6,title:'',text:rows.join('\n')}],'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),rows);
 assert.equal(blocks[1].bookRow,'deck');
 assert.equal(blocks[5].text.slice(blocks[5].valueAt),'1.8克');
 assert.equal(blocks[6].text.slice(blocks[6].valueAt),'20 毫克');
 assert.equal(blocks[6].tableContext,'蔬菜 · 每份约100克');
 assert.equal(blocks[8].group,blocks[9].group);
 assert.notEqual(blocks[8].group,blocks[10].group);
 assert.equal(blocks[12].bookRow,'ingredient');
 const plain=buildTextStructure([{n:1,title:'',text:'营养成分\n这个概念需要结合原文解释。'}],'','pdf');
 assert.ok(plain.blocks.every(b=>!b.bookRow));
});

test('definition emphasis is confined to the term, not its continued explanation or ordinary colon prose',()=>{
 const rows=['术语表','潮差：高潮与低潮之间的水位差，','可以用标尺测量。','潮位（H）：相对基准面的高度。'];
 const {blocks}=buildTextStructure([{n:0,title:'',text:rows.join('\n')}],'','pdf');
 assert.equal(blocks[1].noteLead,2);
 assert.equal(blocks[1].group,blocks[2].group);
 assert.equal(blocks[3].noteLead,5);
 assert.equal(buildTextStructure([{n:1,title:'',text:'他回答：明天出发。'}],'','pdf').blocks[0].noteLead,undefined);
});

test('PDF isolated short heading at a page edge stays separate from the next paragraph and bullet text hangs',()=>{
 const first={n:0,title:'',text:'很久以前，渡口附近有一座老灯塔。\n清晨的潮汐，傍晚的潮汐',structure:[
  {paragraph:0,pdfBox:[.1,.71,.64,.017]},{paragraph:1,pdfBox:[.1,.75,.35,.017]}]};
 const next={n:1,title:'',text:'提到潮汐的时候，人们总会想起那座老灯塔。\n● 观察风向\n● 留意水面'};
 const {blocks}=buildTextStructure([first,next],'','pdf');
 assert.equal(blocks[1].heading,true);
 assert.notEqual(blocks[1].group,blocks[2].group);
 assert.ok(blocks[3].numbering&&blocks[4].numbering);
 assert.equal(blocks[3].text,'● 观察风向');
 first.structure[1].pdfBox[1]=.732;
 assert.ok(!buildTextStructure([first,next],'','pdf').blocks[1].heading);
});

test('PDF contents retain hierarchy across leaves without joining unrelated labels or adding navigation targets',()=>{
 const first=['目 录','第一章：潮水','1 海港','风从哪里来','2 航行'];
 const second=['航船为何起伏？','第二章：记一次清晨的出航：我们何时能抵达渡','口？','1 观察风向','海图的符号'];
 const rows=(n:number,lines:string[])=>({n,title:'',text:lines.join('\n'),structure:lines.map((_,paragraph)=>({
  paragraph,group:'p'+n+':'+paragraph,pdfBox:paragraph===2?[.12,.23,.09,.02]:[.18,.1+.1*paragraph,.66,.02]
 }))});
 const {blocks,outline}=buildTextStructure([rows(0,first),rows(1,second),{n:2,title:'',text:'船长推开舱门，开始了一天的航行。'}],'','pdf');
 assert.deepEqual(blocks.slice(0,10).map(b=>b.text),first.concat(second));
 assert.notEqual(blocks[4].group,blocks[5].group);
 assert.equal(blocks[5].bookRow,'tocDetail');
 assert.equal(blocks[6].bookRow,'tocChapter');
 assert.equal(blocks[6].group,blocks[7].group);
 assert.equal(blocks[8].bookRow,'tocEntry');
 assert.equal(blocks[10].bookRow,undefined);
 assert.ok(!outline.some(o=>o.label.includes('出航')||o.label==='口？'));
 const list=rows(8,Array.from({length:12},(_,i)=>(i+1)+' 记录风向'));
 assert.ok(buildTextStructure([list],'','pdf').blocks.every(b=>!b.bookRow?.startsWith('toc')));
});

test('split PDF chapter and numbered title keep a single style and a distinct lead-in',()=>{
 const rows=['第二章：走进山谷探访','清晨的林间小路？','——出发前的准备','2 雨后的山路（湿滑路面）需要特别留意，遇到落','石要避开',' 当你走进山谷的时候……','第一场雨过去了，林子里的溪流涨了起来。'];
 const structure=rows.map((_,paragraph)=>paragraph===2||paragraph===6?{paragraph}:{paragraph,kind:'heading' as const,level:paragraph<2?1:2,fontScale:paragraph<2?1.8:1.3});
 const {blocks,outline}=buildTextStructure([{n:8,title:'',text:rows.join('\n'),structure}],'','pdf');
 assert.equal(blocks[0].group,blocks[1].group);
 assert.equal(blocks[3].group,blocks[4].group);
 assert.equal(blocks[3].fontScale,blocks[4].fontScale);
 assert.equal(blocks[5].bookRow,'sectionLead');
 assert.ok(blocks[5].fontScale!<blocks[3].fontScale!);
 assert.ok(outline.some(o=>o.label===rows[3]+rows[4]));
});

const printedRows=[
 '有一个古老的故事，讲的是很久以前，印度有一群盲人',
 '走在路上，遇到了一头大象。每个盲人都走上前去摸大象，',
 '分别摸到大象身体上不同的部位，有的人摸到的是象牙，有',
 '的人摸到的是象腿，有的人摸到的是象尾，有的人摸到的是',
 '象耳，结果每个人都根据自己摸到的大象身体的那一小部分',
 '的形状，断定大象的整个身体就是这种形状。'
];

test('NAS PDF full-width lines with repeated indents, double spacing or tall leading reflow without changing anchors',()=>{
 for(const mode of ['indent','blank','leading','crlf']){
  const structure=printedRows.map((_,paragraph)=>({paragraph,group:'p55:'+paragraph,
   pdfBox:[.12,.08+paragraph*(mode==='leading'?.046:.03),.7,.02],
   ...(mode==='leading'?{spaceBefore:1.04,joinPrevious:false}:mode==='indent'?{indent:true,firstIndent:1.9}:{})}));
  const text=printedRows.join(mode==='blank'?'\n\n':mode==='crlf'?'\r\n\r\n':'\n');
  const {blocks}=buildTextStructure([{n:55,title:'',text,structure:mode==='crlf'?undefined:structure}],'','pdf');
  assert.equal(new Set(blocks.map(b=>b.group)).size,1,mode);
  assert.deepEqual(blocks.map(b=>b.text.trim()),printedRows);
  assert.deepEqual(blocks.map(b=>b.paragraph),printedRows.map((_,i)=>mode==='crlf'?i*2:i));
  assert.equal(blocks[5].section,55);
 }
});

test('one true gap, different column, explicit break or new indent overrides a full printed measure',()=>{
 const model=(extra:object,sep='\n')=>{
  const structure=printedRows.map((_,paragraph)=>({paragraph,group:'p55:'+paragraph,
   pdfBox:[.12,.08+paragraph*.03,.68,.02],...(paragraph===3?extra:{})}));
  const text=printedRows.slice(0,3).join('\n')+sep+printedRows.slice(3).join('\n');
  return buildTextStructure([{n:55,title:'',text,structure}],'','pdf').blocks;
 };
 for(const rows of [model({},'\n\n'),model({indent:true,firstIndent:2}),model({joinPrevious:false}),
    model({pdfBox:[.58,.17,.3,.02]}),model({pdfBox:[.12,.26,.68,.02]}),model({separator:'\n'}),
    model({kind:'heading',level:2}),model({figure:[.1,.1,.8,.5]})]){
  assert.notEqual(rows[2].group,rows[3].group);
 }
});

test('printed bullets keep one hanging indent through broken words and end before the next item',()=>{
 const rows=['· 当事物如钟摆一般摆向一个极端时，这样的运动给自',
  '身带来了能量，并在摆动中把这些能量储存起来，令其重量',
  '持续增加。事物的重量越大，就越难大幅度摆动，这样摆幅',
  '会越来越小，很难离中心点更远，直到最终到达一个极端。',
  '· 最终事物停止运动，沿着这个方向的摆动就到了尽',
  '头。一旦如此，其自身重量所产生的重力，会把它拉回到大',
  '趋势或者中心点。'];
 const {blocks}=buildTextStructure([{n:56,title:'',text:rows.join('\n\n')}],'','pdf');
 assert.equal(new Set(blocks.map(b=>b.group)).size,2);
 assert.ok(blocks.every(b=>b.kind==='list'&&b.numbering));
 assert.deepEqual(blocks.filter(b=>b.numbering?.end).map(b=>b.paragraph),[0,4]);
 assert.equal(blocks[4].group,blocks[6].group);
});

test('a zero-padded PDF opener needs a title and a following paragraph, not a date or a measurement',()=>{
 const body='观察市场变化时，先确认自己所处的位置，再考虑下一步行动。';
 const model=(title:string,following=body)=>buildTextStructure([{n:55,title:'原第 56 页',text:title+'\n'+following}],'','pdf');
 const {blocks,outline}=model('02 周期的特征');
 assert.equal(blocks[0].sectionHeading,true);
 assert.deepEqual(blocks[0].sectionGap,[2,3]);
 assert.equal(blocks[0].weight,700);
 assert.deepEqual(outline.map(o=>[o.label,o.section,o.paragraph]),[['02 周期的特征',55,0]]);
 assert.equal(model('03 时间的价值').blocks[0].sectionHeading,true);
 for(const other of ['02 年后的背景','02 公里','02 个月的记录','02 这里是普通正文。','2025 年度总结']){
  assert.ok(!model(other).blocks[0].heading,other);
 }
 assert.ok(!model('02 周期的特征','03 海湾的变化').blocks[0].heading);
});

test('a PDF item keeps its marker and original anchors when the printed page cuts a word',()=>{
 const previous='· 每次记录潮汐时，先观察水位变化的趋';
 const next='势，再把观察的结果填写到记录本上。';
 const model=(before=previous,after=next,n=11,hint={})=>buildTextStructure([
  {n:10,title:'',text:before,structure:[{paragraph:0,pdfBox:[.12,.87,.72,.02]}]},
  {n,title:'',text:after+'\n· 再核对日期。',structure:[{paragraph:0,pdfBox:[.16,.11,.62,.02],...hint}]}
 ],'','pdf').blocks;
 const [a,b,c]=model();
 assert.deepEqual([a.group===b.group,b.group===c.group],[true,false]);
 assert.deepEqual([a.numbering?.end,b.numbering?.end,c.numbering?.end],[1,0,1]);
 assert.equal(a.numbering?.column,b.numbering?.column);
 assert.deepEqual([b.section,b.paragraph,b.text],[11,0,next]);
 assert.equal(c.numbering?.column.bulletsOnly,true);
 for(const rows of [model(previous+'。'),model(previous,'第二节　潮汐'),model(previous,next,12),
  model(previous,next,11,{indent:true}),model(previous,next,11,{joinPrevious:false}),
  model(previous,next,11,{pdfBox:[.61,.12,.35,.02]}),model(previous,'· 重新开始，每日记录。')]){
  assert.notEqual(rows[0].group,rows[1].group);
 }
 const mixed=model(previous,next+'\n10. 核对温度。');
 assert.equal(mixed[0].numbering?.column.bulletsOnly,false);
});

test('a PDF page jump includes the chart lead without changing either source anchor',()=>{
 const image={n:130,title:'',text:'',pdfTextState:'image'};
 for(const [text,kind] of [['脂肪酸可分成两种：','intro'],['EPA 消耗量与动脉硬化性疾病死亡率的关系','title']]){
  const {blocks}=buildTextStructure([{n:129,title:'',text:'上一个完整的段落。\n\n'+text},image],'','pdf');
  assert.deepEqual(blocks.map(b=>[b.section,b.paragraph,b.plateLead]),[[129,0,undefined],[129,1,kind],[130,0,undefined]]);
  assert.equal(blocks[1].text,text);
  assert.deepEqual(pdfJumpStart(blocks,{block:2,offset:0}),{block:1,offset:0});
 }
 for(const text of ['这里是已经结束的一句。','◎ 一项没有句号的列表','很长的段落'.repeat(14)+'：','第一章 如何选择食物']){
  const {blocks}=buildTextStructure([{n:129,title:'',text},image],'','pdf');
  assert.equal(blocks[0].plateLead,undefined,text);
  assert.deepEqual(pdfJumpStart(blocks,{block:1,offset:0}),{block:1,offset:0});
 }
 const skipped=buildTextStructure([{n:128,title:'',text:'另一页的图题'},image],'','pdf').blocks;
 assert.equal(skipped[0].plateLead,undefined);
});

test('fragmented OCR with long merged chart labels keeps a single original-page anchor',()=>{
 const rows=['海 水 高 度','-6 计 量 。','f iT 1am','EPA','o-6 Eli pAaG he','(AA 站 色 滋',
  '- 亚 2),','让 于 和','让 D7E,','-8 二 … 提交 多 …','RENRSEERS JED INAZBONHE)','WEL, THE. HHSPE. 。 质 及'];
 const text=rows.join('\n');
 const section={n:17,title:'原第 18 页',text,structure:[]};
 const after={n:18,title:'',text:'回到岸边\n海面渐渐恢复平静。',structure:[{paragraph:0,kind:'heading' as const}]};
 for(const pdfTextState of [undefined,'ocr','nas']){
  const {blocks,outline}=buildTextStructure([{n:16,title:'',text:'水位有什么变化呢？'},{...section,pdfTextState},after],'','pdf');
  assert.deepEqual(blocks.map(b=>b.text),['水位有什么变化呢？','原第 18 页','回到岸边','海面渐渐恢复平静。']);
  assert.deepEqual(blocks[1].figure,[0,0,1,1]);
  assert.ok(blocks[1].plate);
  assert.equal(outline[0].section,18);
 }
 assert.equal(section.text,text);
 for(const safe of [
  {...section,pdfTextState:'native'},
  {...section,structure:[{paragraph:0,kind:'heading' as const}]},
  {...section,text:text+'\n潮汐变化，随时记录。'},
  {...section,text:text.replace('iT','IT').replace('pAaG','PAAG').replace('D7E','DHA')},
  {...section,text:text.replace('海 水 高 度','1. 观察水位')},
 ]){
  assert.ok(!buildTextStructure([safe],'','pdf').blocks.some(b=>b.plate));
 }
});

test('PDF repeated short overruns join at the printed rhythm but never cross a real indent',()=>{
 const lines=['远处的群山在晨光中慢慢露出轮廓我们走','在','溪水旁边的小路上偶尔会停下来听山林','里','传来的鸟鸣然后继续沿着小路向前走去'];
 const build=(indent:boolean)=>buildTextStructure([{n:0,title:'',text:lines.join('\n'),
  structure:lines.map((_,i)=>({paragraph:i,group:'p0:'+i,joinPrevious:i%2===1,indent:indent&&i===4,
   pdfBox:[.1,[.1,.122,.16,.182,.22][i],i%2?.02:.78,.017]}))}],'','pdf').blocks;
 const merged=build(false);
 assert.equal(merged[0].group,merged[4].group);
 assert.deepEqual(merged.map(b=>b.text),lines);
 const separate=build(true);
 assert.notEqual(separate[3].group,separate[4].group);
});

test('PDF table crop stays with label and unit; following sentence can continue across lines',()=>{
 const text='表2-1 流量汇总\n（单位：万元）\n通过分析各项资金流动可以看出管理团\n队在去年采取了新的措施。';
 const build=(y:number)=>buildTextStructure([{n:0,title:'',text,structure:[
  {paragraph:0,pdfBox:[.1,.16,.4,.017]},{paragraph:1,pdfBox:[.6,.16,.2,.017]},
  {paragraph:2,pdfBox:[.14,.8,.71,.017],figure:[.1,y,.8,.3],indent:true,firstIndent:2},
  {paragraph:3,pdfBox:[.1,.83,.5,.017],spaceBefore:.5}
 ]}],'','pdf').blocks;
 const [title,unit,start,end]=build(.19);
 assert.ok(!title.figure&&unit.figureBelow&&!start.figure);
 assert.equal(title.group,unit.group);
 assert.deepEqual(unit.figure,[.1,.19,.8,.3]);
 assert.equal(start.group,end.group);
 assert.notEqual(unit.group,start.group);
 assert.ok(build(.42)[2].figure);
});

test('PDF smaller type alone does not turn prose into a code listing',()=>{
 const lines=['def sample(x):','    return len(x)','result = sample(items)','这里开始解释。','注意事项','示例仅供参考'];
 const blocks=buildTextStructure([{n:0,title:'',text:lines.join('\n'),structure:lines.map((_,paragraph)=>({paragraph,fontScale:.83}))}],'','pdf').blocks;
 assert.ok(blocks.slice(0,3).every(b=>b.kind==='code'&&b.group===blocks[0].group));
 assert.ok(blocks.slice(3).every(b=>b.kind!=='code'));
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('EPUB masks a damaged lesson separator only under a chapter heading, retaining the original anchor',()=>{
 const read=(heading:string)=>buildTextStructure([{n:0,title:'',text:heading+'\n?第三课：阅读方法\n正文内容。',
  structure:[{paragraph:0,kind:'heading',level:1},{paragraph:1,kind:'paragraph'}]}],'','epub').blocks[1];
 const lesson=read('第三章');
 assert.equal(lesson.kind,'heading');
 assert.equal(lesson.text,'?第三课：阅读方法');
 assert.equal(lesson.hiddenPrefix,1);
 assert.ok(!read('前言').hiddenPrefix);
});

test('compact recipes keep first-step offsets and wrapped words even when a page opens mid-list',()=>{
 const lines=['2. 加入少许红','糖。','材料 水两杯。','做法 1. 加入清水。','2. 煮开后倒入一个小','碗里。','Tips1.小心烫伤。'];
 const {blocks}=buildTextStructure([{n:7,title:'',text:lines.join('\n')}],'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.equal(blocks[0].group,blocks[1].group);
 assert.equal(blocks[2].noteLead,3);
 assert.equal(blocks[3].text.slice(blocks[3].numbering?.body),'加入清水。');
 assert.equal(blocks[3].numbering?.column,blocks[4].numbering?.column);
 assert.equal(blocks[4].group,blocks[5].group);
 assert.notEqual(blocks[5].group,blocks[6].group);
 assert.equal(blocks[6].noteLead,4);
 const plain=buildTextStructure([{n:7,title:'',text:'材料 有很多来源。\n2. 其他分类'}],'','pdf');
 assert.ok(plain.blocks.every(b=>!b.bookRow));
});

test('PDF quiz options crossing an original page boundary do not enter the chapter list',()=>{
 const quiz=(question:string)=>buildTextStructure([{n:1,title:'',text:question+'\n（1）清蒸'},
  {n:2,title:'',text:'（2）煎炒\n下面是更为详细的说明。'}],'','pdf');
 const {blocks,outline}=quiz('哪种做法更合适？');
 assert.equal(blocks[0].role,'question');
 assert.ok(blocks.slice(1,3).every(b=>b.kind==='list'&&b.bookRow==='choice'&&!b.heading));
 assert.ok(!outline.some(o=>o.label.includes('煎炒')));
 assert.ok(!quiz('烹饪方法').blocks.some(b=>b.bookRow==='choice'));
});

test('food photo placeholders require an adjacent entry; explicit scan status stays visible',()=>{
 const text='蔬菜汤\n-双人份-\n营养成分\n每份\n热量 30千卡\n蛋白质 3克\n脂肪 1克';
 const read=(pdfTextState?:string,n=1)=>buildTextStructure([{n:0,title:'',text:'',pdfTextState},{n,title:'',text}],'','pdf').blocks[0];
 assert.equal(read().bookRow,'entryPhoto');
 assert.ok(read('pending').missing&&!read('pending').figure);
 assert.ok(!read(undefined,3).figure);
});

test('table above a page break points to the actual next leaf, retaining the note and jump anchors',()=>{
 const title={n:7,title:'',text:'表 3-2 本季度交易量'};
 const page={n:8,title:'',text:'注：单位为万元。\n正文另起。',structure:[
  {paragraph:0,figure:[.1,.08,.8,.42],pdfBox:[.1,.55,.3,.02]}]};
 const {blocks}=buildTextStructure([title,page],'','pdf');
 assert.deepEqual(blocks[0].figure,page.structure[0].figure);
 assert.equal(blocks[0].figurePage,9);
 assert.ok(blocks[0].figureBelow&&!blocks[1].figure);
 assert.equal(blocks[1].section,8);
 assert.deepEqual(pdfJumpStart(blocks,{block:1,offset:0}),{block:0,offset:0});
 assert.equal(page.structure[0].figure[2],.8);
 for(const unrelated of [{...page,n:9},{...page,structure:[{paragraph:0,figure:[.1,.5,.8,.35]}]}]){
  const rows=buildTextStructure([title,unrelated],'','pdf').blocks;
  assert.ok(rows[1].figure&&!rows[0].figurePage);
 }
});

test('table sequences retain both captions, skip only verified whitespace and keep chapter art',()=>{
 const {blocks}=buildTextStructure([
  {n:0,title:'',text:'表1 月度统计'},
  {n:1,title:'',text:'表2 年度统计',structure:[{paragraph:0,figure:[.1,.1,.7,.7],pdfBox:[.3,.87,.3,.02]}]},
  {n:2,title:'',text:'',structure:[{paragraph:0,pdfLeaf:'visual'}]},
  {n:3,title:'',text:'',structure:[{paragraph:0,pdfLeaf:'blank'}]},
  {n:4,title:'',text:'',structure:[{paragraph:0,pdfLeaf:'visual'}]},
  {n:5,title:'',text:'实际的正文内容。',structure:[{paragraph:0,pdfLeaf:'blank'}]}
 ],'','pdf');
 assert.deepEqual(blocks.map(b=>b.section),[0,1,2,4,5]);
 assert.equal(blocks[0].figurePage,2);
 assert.ok(!blocks[1].figure&&blocks[1].plateLead&&blocks[2].plate&&blocks[3].plate);
});

test('PDF explicit prompts retain their quoted style across printed lines, not subsequent instructions',()=>{
 const lines=['>“请修改以下文章的语','气，使它更加通顺自然，表达清','楚。”','【结果展示】'];
 const structure=lines.map((_,paragraph)=>({paragraph,group:'p0:0',joinPrevious:paragraph>0,pdfBox:[.1,.2+paragraph*.03,.72,.02]}));
 const read=()=>buildTextStructure([{n:0,title:'',text:lines.join('\n'),structure}],'','pdf').blocks;
 const blocks=read();
 assert.ok(blocks.slice(0,3).every(b=>b.kind==='quote'&&b.group===blocks[0].group));
 assert.notEqual(blocks[3].kind,'quote');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 structure[1].joinPrevious=false;
 assert.notEqual(read()[1].kind,'quote');
});

test('a footer is not the caption for a second table at the foot of the same leaf',()=>{
 const first=[.12,.08,.72,.24],second=[.12,.7,.72,.17];
 const page={n:12,title:'',text:'12\n本节说明。\n表2 收支统计',structure:[
  {paragraph:0,pdfBox:[.48,.96,.04,.018],figure:second},
  {paragraph:1,pdfBox:[.12,.4,.5,.018],figure:first},{paragraph:2,fontScale:1}]};
 const {blocks}=buildTextStructure([{n:11,title:'',text:'表1 月度统计'},page],'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),['表1 月度统计','本节说明。','表2 收支统计']);
 assert.deepEqual(blocks.filter(b=>b.figure).map(b=>b.figure),[first,second]);
 assert.ok(blocks[2].figureBelow);
 assert.equal(page.structure[0].figure,second);
});

test('a chapter illustration does not share the pagination or annotation anchor of a bullet',()=>{
 const lines=['第二章','四个问题','・ 第一个问题是什么？','・ 第二个问题是什么？'];
 const figure=[.12,.2,.76,.11];
 const {blocks}=buildTextStructure([{n:5,title:'',text:lines.join('\n'),structure:[
  {paragraph:1,kind:'heading',level:2},{paragraph:2,figure}
 ]}],'','pdf');
 const locate=passagePositions(blocks);
 const first=locate(5,2)!;
 assert.equal(blocks[first-1].bookRow,'inlineArt');
 assert.deepEqual(blocks[first-1].figure,figure);
 assert.ok(blocks[first-1].paragraph>=lines.length);
 assert.deepEqual(blocks.slice(first).map(b=>b.text),lines.slice(2));
 assert.ok(blocks.slice(first).every(b=>b.numbering?.body===2&&b.kind==='list'&&!b.figure));
});

test('a trailing drawing stays after the last line and does not interrupt a sentence',()=>{
 const figure=[.12,.65,.64,.19];
 const page={n:11,title:'',text:'清晰的图示帮助理解复杂的表达方\n式，下面是详细的图解。',structure:[
  {paragraph:0,pdfBox:[.12,.57,.72,.02]},{paragraph:1,pdfBox:[.12,.6,.4,.02],figure,joinPrevious:true}
 ]};
 const [left,right,art]=buildTextStructure([page],'','pdf').blocks;
 assert.equal(left.group,right.group);
 assert.ok(!right.figure&&art.bookRow==='inlineArt');
 assert.deepEqual(art.figure,figure);
 assert.equal(page.structure[1].figure,figure);
});

test('a full height image and its next-page caption precede a separate continuation crop',()=>{
 const tall=[.2,.08,.56,.82],next=[.1,.13,.8,.31];
 const pages=[{n:40,title:'',text:'40',structure:[{paragraph:0,pdfBox:[.48,.96,.04,.018],figure:tall}]},
  {n:41,title:'',text:'41\n图2-4 操作示范\n图2-4（续）',structure:[
   {paragraph:0,pdfBox:[.48,.96,.04,.018]},{paragraph:1,pdfBox:[.34,.09,.3,.018]},
   {paragraph:2,pdfBox:[.44,.48,.12,.018],figure:next}]}];
 const {blocks}=buildTextStructure(pages,'','pdf');
 assert.deepEqual(blocks.map(b=>b.figure),[tall,next]);
 assert.equal(blocks[0].figurePage,41);
 assert.equal(blocks[1].role,'caption');
 assert.equal(blocks[1].figurePage,undefined);
 assert.equal(pages[0].structure[0].figure,tall);
});

test('a title with no geometry uses surrounding rows to locate its table, never a distant image',()=>{
 const table=(top:number)=>buildTextStructure([{n:3,title:'',text:'这里是对比说明。\n表1 月度汇总\n数据来源：月报。',structure:[
  {paragraph:0,pdfBox:[.12,.18,.7,.018]},{paragraph:1,fontScale:1},
  {paragraph:2,pdfBox:[.12,top+.34,.4,.018],figure:[.12,top,.76,.3]}
 ]}],'','pdf').blocks;
 assert.equal(table(.24).filter(b=>b.figure).length,1);
 assert.equal(table(.24)[1].figureBelow,true);
 assert.equal(table(.5)[1].figureBelow,undefined);
});
