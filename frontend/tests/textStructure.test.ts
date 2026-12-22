import assert from 'node:assert/strict';
import {test} from 'node:test';
import {footnotePreview} from '../src/markdownBook.ts';
import {buildTextStructure,mergeTextOutline} from '../src/textStructure.ts';

test('native directory labels replace inferred headings at the same source destination',()=>{
 const inferred=[{label:'Chapter One',section:0,paragraph:1,offset:0,level:1},{label:'Subheading',section:0,paragraph:43,offset:0,level:2},{label:'Extra heading',section:0,paragraph:60,offset:0,level:2}];
 const native=[{label:'Native chapter label',section:0,paragraph:1,level:1,href:'OPS/chapter.xhtml#chapter'},{label:'Native subtitle label',section:0,paragraph:43,level:2,href:'OPS/chapter.xhtml#sub'}];
 const result=mergeTextOutline(inferred,native);
 assert.deepEqual(result.map(item=>item.label),['Native chapter label','Native subtitle label','Extra heading']);
 assert.equal(result[1].href,'OPS/chapter.xhtml#sub');
 assert.deepEqual(mergeTextOutline(inferred,undefined),inferred);
});

test('native outline fallback resolves heading offsets and retains distinct same-paragraph targets',()=>{
 const inferred=[{label:'Heading',section:0,paragraph:4,offset:3,level:2}];
 const result=mergeTextOutline(inferred,[{label:'Heading',section:0,level:2},{label:'Subtarget',section:0,paragraph:4,offset:20,level:3}]);
 assert.deepEqual(result.map(item=>[item.paragraph,item.offset]),[[4,3],[4,20]]);
});

test('repeated heading labels at different source positions remain independent directory entries',()=>{
 const inferred=[{label:'Summary',section:0,paragraph:4,offset:3,level:2},{label:'Summary',section:0,paragraph:40,offset:0,level:2}];
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,paragraph:4,offset:3,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,paragraph:40,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
});

const section = (text: string, n = 0) => ({n, title: '', text});
const source = (text: string, format = 'txt') => buildTextStructure([section(text)], 'Book', format).blocks.filter(block => block.paragraph >= 0);

test('the supported markdown extension keeps the same document structure as md', () => {
  const text='# Source title\n\n## Chapter\n\n- A list item\n\n```text\nsource code\n```';
  assert.deepEqual(buildTextStructure([section(text)],'Book','markdown'),buildTextStructure([section(text)],'Book','md'));
});

test('native inline separators preserve joined words and heading labels', () => {
 const sections=[{...section('Hyper\nText\ninter\nnational\ntrade'),structure:[
  {paragraph:0,kind:'heading' as const,level:1,group:'title'},
  {paragraph:1,kind:'heading' as const,level:1,group:'title',separator:''},
  {paragraph:2,kind:'paragraph' as const,group:'body'},
  {paragraph:3,kind:'paragraph' as const,group:'body',separator:''},
  {paragraph:4,kind:'paragraph' as const,group:'body',separator:' '},
 ]}];
 const model=buildTextStructure(sections,'Book','epub');
 assert.equal(model.outline.find(item=>item.paragraph===0)?.label,'HyperText');
 assert.deepEqual(model.blocks.filter(block=>block.paragraph>=2).map(block=>(block as any).separator),[undefined,'',' ']);
});

test('a Markdown source title does not get a duplicate synthetic book title', () => {
 const model=buildTextStructure([section('# Source Title\n\n## Chapter\n\nBody.')],'Source Title','md');
 assert.equal(model.blocks[0].paragraph,0);
 assert.equal(model.outline.filter(item=>item.label==='Source Title').length,1);
});

test('canonical source strings and paragraph identities survive structural analysis', () => {
  const text = '  开头  \n\n第二段\n \n第三段\r\n末段';
  const result = buildTextStructure([section(text, 7)], 'Book', 'txt');
  assert.deepEqual(result.blocks.filter(block => block.paragraph >= 0).map(({section, paragraph, text}) => ({section, paragraph, text})), text.split(/\n+/).filter(Boolean).map((text, paragraph) => ({section: 7, paragraph, text})));
  assert.equal(result.blocks[0].paragraph, -1);
  assert.equal(result.blocks[0].text, 'Book');
});

test('printed book titles are not duplicated and empty sections keep the reader placeholder', () => {
  assert.equal(buildTextStructure([section('Book\n正文')], 'Book', 'txt').blocks[0].paragraph, 0);
  const pdf=buildTextStructure([section('Book\n正文')], 'Book', 'pdf');
  assert.deepEqual(pdf.blocks.map(b=>b.paragraph),[0,1]);
  assert.deepEqual(pdf.outline.map(h=>h.label),['Book']);
  const running=buildTextStructure([0,1,2].map(n=>section('Book\n正文第一行。\n正文第二行。',n)),'Book','pdf');
  assert.deepEqual(running.outline.map(h=>h.label),['Book']);
  const missing = buildTextStructure([section('', 3)], 'Book', 'epub').blocks[1];
  assert.equal(missing.missing, true);
  assert.equal(missing.text, '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。');
  assert.deepEqual([missing.section, missing.paragraph], [3, 0]);
});

test('Chinese chapter and subheading hierarchy supplies a short real outline', () => {
  const result = buildTextStructure([section('第一部 起点\n第一章 初见\n第一节 约定\n一、背景\n（一）起因\n1.2 方法\n1.2.3 细节\n这是正文，第一章介绍的事情还没有结束。\n1. 这是编号项目。')], 'Book', 'txt');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => [item.label, item.level, item.paragraph]), [['第一部 起点', 1, 0], ['第一章 初见', 2, 1], ['第一节 约定', 3, 2], ['一、背景', 3, 3], ['（一）起因', 4, 4], ['1.2 方法', 2, 5], ['1.2.3 细节', 3, 6]]);
  assert.equal(result.blocks.at(-2)?.kind, 'paragraph');
  assert.equal(result.blocks.at(-1)?.kind, 'list');
});

test('long body sentences and numeric lists never become TOC entries', () => {
  const text = '第一章介绍了许多内容，这句话是正文而不是章节标题。\n1. 购买牛奶\n2. 带回家\n1.2 这是一个相当长的正文句子，包含许多细节，并且显然不是一个适合出现在目录中的简短标题。\n普通正文';
  assert.equal(buildTextStructure([section(text)], 'Book', 'txt').outline.filter(item => item.paragraph >= 0).length, 0);
});

test('Markdown markers are hidden by offsets while every original source string stays intact', () => {
  const text = '  ## 标题\n- 项目\n12. 有序项目\n> 引用文字\n普通段落';
  const result = buildTextStructure([section(text)], 'Book', 'md');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.deepEqual(blocks.map(block => block.text), text.split(/\n+/));
  assert.deepEqual(blocks.map(block => [block.kind, block.hiddenPrefix ?? 0]), [['heading', 5], ['list', 2], ['list', 4], ['quote', 2], ['paragraph', 0]]);
  assert.deepEqual(result.outline.find(item => item.paragraph === 0), {label: '标题', section: 0, paragraph: 0, offset: 5, level: 2});
});

test('Markdown code fences hide only delimiters and protect their contents from heading heuristics', () => {
  const blocks = source('```ts\n# not a heading\nconst n = 1;\n```\n## Actual heading', 'md');
  assert.deepEqual(blocks.map(block => block.kind), ['code', 'code', 'code', 'code', 'heading']);
  assert.equal(blocks[0].hidden, true);
  assert.equal(blocks[3].hidden, true);
  assert.equal(blocks[1].hiddenPrefix ?? 0, 0);
  assert.equal(blocks[1].group, blocks[2].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
});

test('Markdown soft lines reflow inside paragraphs while blank lines and hard breaks survive', () => {
  const blocks = source('A Markdown soft line\ncontinues in the same paragraph.\n\nA separate paragraph  \nAn explicit hard break\n## Heading\nBody', 'md');
  assert.equal(blocks[0].group, blocks[1].group);
  assert.notEqual(blocks[1].group, blocks[2].group);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
});

test('PDF hard wraps share a paragraph but explicit blanks, indents, sentences and headings do not', () => {
  const text = 'This is a paragraph whose line\ncontinues on the next line\n\nA separate paragraph starts here\nand finishes here.\nA new sentence starts here.\n  Indented paragraph starts here\nand continues without a new indent\n第一章 标题\nBody following a heading';
  const blocks = source(text, 'pdf');
  assert.equal(blocks[0].group, blocks[1].group);
  assert.notEqual(blocks[1].group, blocks[2].group);
  assert.equal(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
  assert.equal(blocks[5].indent, true);
  assert.equal(blocks[5].group, blocks[6].group);
  assert.notEqual(blocks[6].group, blocks[7].group);
  assert.notEqual(blocks[7].group, blocks[8].group);
});

test('PDF folios follow the printed sequence, not physical indexes or numbers in the body',()=>{
  const pages=[
    section('１７\n正文中列出的数量：\n18\n统计说明。',21),
    section('18\n2.1 技术概述\n第一个例子。',22),
    section('19\n2.1.1 详细定义\n2024',23),
  ];
  const {blocks,outline}=buildTextStructure(pages,'Book','pdf');
  assert.deepEqual(blocks.filter(b=>b.paragraph>=0).map(b=>[b.section,b.paragraph,b.text]),[
    [21,1,'正文中列出的数量：'],[21,2,'18'],[21,3,'统计说明。'],
    [22,1,'2.1 技术概述'],[22,2,'第一个例子。'],[23,1,'2.1.1 详细定义'],[23,2,'2024'],
  ]);
  assert.deepEqual(outline.filter(h=>h.paragraph>=0).map(h=>h.label),['2.1 技术概述','2.1.1 详细定义']);
  assert.equal(source('17\n孤立的数字不一定是页码。','pdf')[0].text,'17');
  assert.equal(buildTextStructure(pages,'Book','txt').blocks.filter(b=>b.paragraph===0).length,3);
});

test('PDF printed footers are omitted without breaking a sentence across adjacent original pages',()=>{
  const pages=[section('在经过足够多次的练习之后，我们终于掌握了这项技\n— 41 —',50),
               section('能。\n接下来讨论实际应用。\n— 42 —',51)];
  const blocks=buildTextStructure(pages,'Book','pdf').blocks.slice(1);
  assert.equal(blocks.length,3);
  assert.equal(blocks[0].group,blocks[1].group);
  assert.notEqual(blocks[1].group,blocks[2].group);
  assert.deepEqual(blocks.map(b=>[b.section,b.paragraph]),[[50,0],[51,0],[51,1]]);
  assert.equal(source('本页内容。\n第 12 页','pdf').length,1);
});

test('PDF generated line IDs allow reflow while indentation, headings, lists and nonadjacent pages stop joins',()=>{
  const text='建立稳定的系统需要逐步改进工具数量\n以及使用方法。\n这是下一段尚未完成的文字内容\n另起一段讨论这个问题的解决方法\n第2章 新的起点\n1. 第一项\n2. 第二项\n这是最后一行尚未结束的内容';
  const structure=text.split('\n').map((_,paragraph)=>({paragraph,group:'p6:'+paragraph,
    spaceBefore:.63,indent:paragraph===0||paragraph===3}));
  const parts=buildTextStructure([{...section(text,6),structure},section('另一页的内容。',8)],'Book','pdf').blocks.slice(1);
  assert.equal(parts[0].group,parts[1].group);
  for(let i=2;i<parts.length;i++)assert.notEqual(parts[i-1].group,parts[i].group);
  assert.deepEqual(parts.slice(0,-1).map(b=>b.text),text.split('\n'));
});

test('numbered PDF emphasis flows across physical lines, retaining highlight addresses and a single outline entry',()=>{
 const lines=['这有三个道理。','1.','比起巨大的回报，财富的安全更重要。只要财务安全，你就知',
   '道你总能得到最大的回报，因为只要你坚持足够长的时间，复','利就会创造奇迹。','接下来是普通正文。','2.','规划很重要，但每项规划中最重要的部分是对意外做好预案。'];
 const structure=lines.map((_,paragraph)=>[2,3,4,7].includes(paragraph)
   ?{paragraph,kind:'heading' as const,level:3,fontScale:1.279}:{paragraph,fontScale:.99});
 const {blocks,outline}=buildTextStructure([{...section(lines.join('\n'),48),structure}],'Book','pdf');
 const parts=blocks.slice(1);
 assert.deepEqual(parts.map(b=>[b.section,b.paragraph,b.text]),lines.map((s,i)=>[48,i,s]));
 assert.deepEqual(parts.map(b=>b.group),[0,1,1,1,1,5,6,6].map(i=>'s48:p'+i));
 assert.ok(parts.slice(1,5).every(b=>b.kind==='heading'&&b.fontScale===1.279));
 assert.equal(parts[2].separator,'\u202f');
 assert.deepEqual(outline.slice(1).map(h=>h.label),['1. '+lines.slice(2,5).join(''),'2. '+lines[7]]);
});

test('PDF markers stay attached across adjacent pages but never consume a different item, figure or chapter',()=>{
 const h={kind:'heading' as const,level:3,fontScale:1.25};
 const pages=[section('上段正文。\n2.\n第 20 页',20),
   {...section('第 21 页\n这里是一个还未说完的长句，需要继\n续说明。\n3.\n4.\n图 1 示例\n5.\n第六章 结语',21),
     structure:[{paragraph:1,...h,group:'p21:1'},{paragraph:2,...h,group:'p21:2'}]}];
 const {blocks,outline}=buildTextStructure(pages,'Book','pdf');
 assert.deepEqual(blocks.slice(1).map(b=>b.group),['s20:p0','s20:p1','s20:p1','s20:p1','s21:p3','s21:p4','s21:p5','s21:p6','s21:p7']);
 assert.equal(outline[1].label,'2. 这里是一个还未说完的长句，需要继续说明。');
 const plain=source('（一）\n正文内容。\n2.\n\n下一段正文。','pdf');
 assert.equal(plain[0].group,plain[1].group);
 assert.notEqual(plain[2].group,plain[3].group);
});

test('a Chinese PDF marker starts its own group and carries unpunctuated bold lines',()=>{
 const lines=['这段正文没有标点也不应该吞掉下一项','（二）','长时间持有可以帮助我们度过市场的',
  '不同阶段并从增长中获得长期的','回报。','正文。'];
 const structure=[2,3,4].map(paragraph=>({paragraph,kind:'heading' as const,level:3,fontScale:1.28}));
 const {blocks}=buildTextStructure([{...section(lines.join('\n')),structure}],'Book','pdf');
 assert.deepEqual(blocks.slice(1).map(b=>b.group),[0,1,1,1,1,5].map(i=>'s0:p'+i));
});

test('PDF display lines preserve separate titles, explicit spacing and deliberate group boundaries',()=>{
 const lines=['第一章 关于学习习惯的养成与保持','下一章的标题需要完整而且独立','独立标题，不能误并','第三个标题，不能误并','短标题','结语'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'heading' as const,level:2,fontScale:1.3,
   ...(paragraph===2?{spaceBefore:2}:paragraph===3?{group:'custom'}:{})}));
 const {outline}=buildTextStructure([{...section(lines.join('\n')),structure}],'Book','pdf');
 assert.deepEqual(outline.slice(1).map(h=>h.label),lines);
});

test('PDF whitespace-only separators and lists prevent accidental paragraph merging', () => {
  const blocks = source('This is a long unfinished paragraph\n \nThe next paragraph starts separately\n- first list item\n- second list item\nBody after the list', 'pdf');
  assert.notEqual(blocks[0].group, blocks[2].group);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
});

test('TXT actual paragraphs stay separate even when text looks hard wrapped', () => {
  const blocks = source('This line is certainly long enough\nto look like a PDF continuation', 'txt');
  assert.notEqual(blocks[0].group, blocks[1].group);
});

test('EPUB source hints preserve semantic groups, hierarchy, spacing and relative font sizes', () => {
  const result = buildTextStructure([{n: 2, title: 'Chapter', text: 'A source title\nAn original paragraph starts\nand continues here\nAnother paragraph', structure: [
    {paragraph: 0, kind: 'heading', level: 2, fontScale: 1.7, spaceBefore: 1.3, spaceAfter: .6},
    {paragraph: 1, kind: 'paragraph', group: 'p7', fontScale: 1.1, indent: true},
    {paragraph: 2, kind: 'paragraph', group: 'p7'},
    {paragraph: 3, kind: 'paragraph', group: 'p8', spaceAfter: .9},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].fontScale, 1.7);
  assert.equal(blocks[0].spaceBefore, 1.3);
  assert.equal(blocks[0].spaceAfter, .6);
  assert.equal(blocks[1].group, blocks[2].group);
  assert.equal(blocks[2].fontScale, 1.1);
  assert.equal(blocks[1].indent, true);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.equal(blocks[3].spaceAfter, .9);
  assert.deepEqual(result.outline.find(item => item.section === 2), {label: 'A source title', section: 2, paragraph: 0, offset: 0, level: 2});
});

test('hint ranges are finite and bounded and explicit paragraph kinds override heading heuristics', () => {
  const result = buildTextStructure([{...section('第一章 这是原文中的普通段落\nSmall\nLarge'), structure: [
    {paragraph: 0, kind: 'paragraph'}, {paragraph: 1, kind: 'heading', level: -4, fontScale: .1}, {paragraph: 2, kind: 'heading', level: 99, fontScale: 99},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].kind, 'paragraph');
  assert.deepEqual(blocks.slice(1).map(block => [block.level, block.fontScale]), [[1, .8], [6, 2.2]]);
});

test('metadata joins do not cross headings or section boundaries and never rewrite text', () => {
  const sections = [{...section('First source fragment\nSecond source fragment\nA heading\nFollowing body'), structure: [
    {paragraph: 1, joinPrevious: true}, {paragraph: 2, kind: 'heading', joinPrevious: true}, {paragraph: 3, joinPrevious: true},
  ]}, {...section('Next section', 1), structure: [{paragraph: 0, joinPrevious: true}]}];
  const blocks = buildTextStructure(sections, 'Book', 'epub').blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].group, blocks[1].group);
  for (let i = 2; i < blocks.length; i++) assert.notEqual(blocks[i - 1].group, blocks[i].group);
});

test('EPUB TOC labels retain section order and are not duplicated by matching real headings', () => {
  const result = buildTextStructure([
    {n: 0, title: 'Opening', text: 'Introductory paragraph\n第一章 开始'},
    {n: 1, title: '第二章 继续', text: '第二章 继续\n正文'},
  ], 'Book', 'epub');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => item.label), ['Opening', '第一章 开始', '第二章 继续']);
  assert.deepEqual(result.outline.find(item => item.label === 'Opening'), {label: 'Opening', section: 0, paragraph: 0, offset: 0, level: 1});
});

test('PDF multiple ideographic indentation starts a new paragraph', () => {
  const blocks = source('这是一段足够长且仍未完成的中文正文\n\u3000\u3000这里开始另一个段落\n这句延续前一段的正文', 'pdf');
  assert.notEqual(blocks[0].group, blocks[1].group);
  assert.equal(blocks[1].indent, true);
});

test('EPUB inline heading fragments share one heading and outline without losing source keys', () => {
  const result = buildTextStructure([{n: 4, title: 'Chapter One', text: 'Chapter \nOne\n正文', structure: [
    {paragraph: 0, kind: 'heading', group: 'h1-9', level: 1, fontScale: 1.7},
    {paragraph: 1, kind: 'heading', group: 'h1-9', level: 1, fontScale: 1.2},
    {paragraph: 2, kind: 'paragraph'},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].group, blocks[1].group);
  assert.deepEqual(blocks.map(block => [block.section, block.paragraph, block.text]), [[4, 0, 'Chapter '], [4, 1, 'One'], [4, 2, '正文']]);
  assert.deepEqual(blocks.slice(0, 2).map(block => block.fontScale), [1.7, 1.2]);
  assert.deepEqual(result.outline.filter(item => item.section === 4), [{label: 'Chapter One', section: 4, paragraph: 0, offset: 0, level: 1}]);
});

test('unrelated headings stay separate without identical explicit source groups and levels', () => {
  const result = buildTextStructure([{...section('第一章 开始\n第二章 继续\nThird\nFourth\n第五章 结束'), structure: [
    {paragraph: 1, joinPrevious: true},
    {paragraph: 2, kind: 'heading', group: 'shared', level: 2},
    {paragraph: 3, kind: 'heading', group: 'shared', level: 3},
    {paragraph: 4, kind: 'heading', group: 'different', level: 3},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  for (let i = 1; i < blocks.length; i++) assert.notEqual(blocks[i - 1].group, blocks[i].group);
  assert.equal(result.outline.filter(item => item.paragraph >= 0).length, 5);
});

test('joined CJK headings add no artificial spaces and long combined headings stay out of the outline', () => {
  const result = buildTextStructure([{...section('第一章\n初见\n' + 'Long source heading '.repeat(4) + '\n' + 'continues beyond the short outline limit'), structure: [
    {paragraph: 0, kind: 'heading', group: 'chinese', level: 2},
    {paragraph: 1, kind: 'heading', group: 'chinese', level: 2},
    {paragraph: 2, kind: 'heading', group: 'long', level: 2},
    {paragraph: 3, kind: 'heading', group: 'long', level: 2},
  ]}], 'Book', 'epub');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => item.label), ['第一章初见']);
});

test('source style hints retain visual emphasis and spacing without changing text anchors',()=>{
 const source={n:0,title:'',text:'题目\n\n\n正文一\n正文二',structure:[
  {paragraph:0,kind:'heading',level:1,align:'center',weight:700},
  {paragraph:1,group:'same',align:'justify',firstIndent:1.25,lineScale:1.2,insetStart:1,insetEnd:2},
  {paragraph:2,group:'same',separator:'\n',italic:true},
 ]} as const;
 const {blocks}=buildTextStructure([{...source,structure:[...source.structure]}],'题目','epub');
 assert.deepEqual(blocks.map(x=>[x.paragraph,x.text]),[[0,'题目'],[1,'正文一'],[2,'正文二']]);
 assert.equal(blocks[0].align,'center');assert.equal(blocks[0].weight,700);
 assert.equal(blocks[1].firstIndent,1.25);assert.equal(blocks[1].lineScale,1.2);
 assert.equal(blocks[1].insetStart,1);assert.equal(blocks[1].insetEnd,2);
 assert.equal(blocks[2].group,blocks[1].group);assert.equal(blocks[2].separator,'\n');assert.equal(blocks[2].italic,true);
});

test('TXT fixed-width lines flow as prose without changing paragraph anchors or blank boundaries',()=>{
 const lines=['把一件事情放到十年的尺度上去看，原本令我们犹豫不决的难','题，往往会呈现出不同的面貌。真正需要衡量的，是每一次决','定背后的理由。'];
 const blocks=source(lines.join('\n')+'\n短期的波动很难预料。\n\n'+lines[0]+'\n\n'+lines[1]+'\n　　另起一段内容。');
 assert.deepEqual(blocks.slice(0,3).map(b=>b.text),lines);
 assert.deepEqual(blocks.slice(0,3).map(b=>b.paragraph),[0,1,2]);
 assert.equal(new Set(blocks.slice(0,3).map(b=>b.group)).size,1);
 assert.ok(blocks.slice(0,3).every(b=>b.indent&&b.align==='justify'));
 assert.equal(new Set(blocks.slice(2).map(b=>b.group)).size,5);
});
test('TXT verse, lists, titles and explicit paragraph hints stop speculative joins',()=>{
 const verse=source('山静似太古，\n日长如小年。\n第一章 启程\n1. 第一项\n2. 第二项');
 assert.equal(new Set(verse.map(b=>b.group)).size,5);
 const left='许多重要的决定，都要放到更长的时间尺度上来重新考量';
 const blocks=buildTextStructure([{...section(left+'\n第二行，单独成段。'),structure:[{paragraph:1,align:'right',joinPrevious:false}]}],'Book','txt').blocks;
 assert.notEqual(blocks[1].group,blocks[2].group);
 assert.equal(blocks[2].align,'right');
});
test('Markdown folds only adjacent soft lines at the same quotation depth',()=>{
 const parts=source('> 今天留下的问题，\n> 也许就是明天的答案。\n\n> 新的引文  \n> 显式换行\n>> 嵌套引用\n正文','md');
 assert.equal(parts[0].group,parts[1].group);
 assert.equal(new Set(parts.slice(1).map(b=>b.group)).size,5);
 assert.equal(parts[1].text,'> 也许就是明天的答案。');
});

test('chapter numbers and short titles keep canonical lines and a single directory anchor',()=>{
 for(const format of ['txt','pdf']){
  const text='第 １２ 章\n河流的方向\n这是开头的一段话。\n第十三章 怎样选择？\n这段文字仍属于下一章。';
  const structure=format==='pdf'?[{paragraph:1,kind:'heading' as const,fontScale:1.35,level:3}]:undefined;
  const {blocks,outline}=buildTextStructure([{...section(text),structure}],'书名',format);
  assert.deepEqual(outline.slice(1).map(h=>[h.label,h.paragraph,h.level]),[['第 １２ 章 河流的方向',0,2],['第十三章 怎样选择？',3,2]]);
  assert.deepEqual(blocks.slice(1).map(b=>b.text),text.split('\n'));
  assert.equal(blocks[1].group,blocks[2].group);
  assert.notEqual(blocks[2].group,blocks[3].group);
  assert.equal(blocks[4].text.slice(0,blocks[4].chapterPrefix),'第十三章');
 }
});

test('a bare heading must not swallow a blank-separated title, prose, poem or list',()=>{
 for(const tail of ['\n短的文字','我们准备出发','　　另起一段','这里风景很好。','1、行李清单','第一节 海岸']){
  const lines=source('第一章\n'+tail);
  assert.notEqual(lines[0].group,lines[1].group);
 }
 assert.equal(source('第二章介绍了常见的方法')[0].kind,'paragraph');
 assert.equal(source('1、第一项\n2）第二项').every(b=>b.kind==='list'),true);
});

test('Markdown setext, trailing syntax and emphasis produce readable outline labels',()=>{
 const text='# **雨后的河岸** ## {#river}\n\n沿岸观察\n---\n\n读到这里。\n\n## **回顾** {#review}';
 const {blocks,outline}=buildTextStructure([section(text)],'雨后的河岸','md');
 assert.deepEqual(outline.map(h=>[h.label,h.level,h.paragraph]),[['雨后的河岸',1,0],['沿岸观察',2,1],['回顾',2,4]]);
 assert.ok(blocks[2].hidden);
 assert.deepEqual(blocks.map(b=>b.text),text.split(/\n+/));
});

test('CRLF prose groups neatly while preserving original offsets and paragraph boundaries',()=>{
 const text='灯光洒在平静的江面上，\r\n河水缓缓向远方流去。\r\n\r\n新的旅程开始了。';
 const parts=source(text);
 assert.equal(parts[0].group,parts[1].group);
 assert.equal(parts[0].hiddenSuffix,1);
 assert.ok(parts[2].hidden);
 assert.equal(parts[3].paragraph,3);
 assert.notEqual(parts[1].group,parts[3].group);
});

test('PDF geometric joins stop after ellipses and full stops inside closing quotation marks',()=>{
 const lines=['码头上的灯火逐渐消失在远方……','新的旅程开始了。','“明天就能见到他们了。”','她拿起桌上的信。'];
 const structure=lines.map((_,paragraph)=>({paragraph,group:'p0:0',joinPrevious:paragraph>0}));
 const {blocks}=buildTextStructure([{...section(lines.join('\n')),structure}],'书','pdf');
 assert.equal(new Set(blocks.slice(1).map(block=>block.group)).size,4);
});

test('chapter separators keep their original selection coordinates, even with generated PDF hints',()=>{
 const text='第 ３ 章： 岛上的树\n第一节 树冠\n第五章介绍了不同的叶片。';
 const model=buildTextStructure([{...section(text),structure:[{paragraph:0,kind:'paragraph',fontScale:1,group:'p0:0'}]}],'','pdf');
 const [heading,sub,body]=model.blocks;
 assert.equal(heading.text.slice(heading.chapterBody),'岛上的树');
 assert.equal(heading.text.slice(0,heading.chapterPrefix),'第 ３ 章');
 assert.ok(heading.fontScale!>sub.fontScale!);
 assert.equal(body.kind,'paragraph');
 assert.deepEqual(model.outline.map(h=>h.label),['第 ３ 章： 岛上的树','第一节 树冠']);
});

test('scene boundaries, dialogue, verse, captions and sources stay independent of body prose',()=>{
 const lines=['“开船吗？”','“再等一会儿。”','＊ ＊ ＊','山色浮窗外，','风声落水中。','一舟穿树去，','两岸暮云红。','图 2-1 河岸剖面','资料来源：沿岸记录','图 1 表明河道在春季更宽。'];
 const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'','txt');
 assert.equal(blocks[0].indent,true);
 assert.deepEqual(blocks.map(b=>b.role),['dialogue','dialogue','scene','verse','verse','verse','verse','caption','note',undefined]);
 assert.ok(blocks[3].spaceAfter!<blocks[6].spaceAfter!);
 assert.equal(new Set(blocks.slice(3,7).map(b=>b.group)).size,1);
 assert.ok(blocks.slice(4,7).every(b=>b.separator==='\n'));
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.equal(outline.length,0);
 assert.ok(blocks.every(b=>!b.figure));
});

test('only artificial TXT seams reconnect, preserving both original source anchors',()=>{
 const left='江'.repeat(23998)+'Re';
 const pair=(a:string,b:string)=>buildTextStructure([section(a),{...section(b),n:1}],'','txt').blocks;
 const [a,b]=pair(left,'ader 沿河漫步。');
 assert.equal(a.group,b.group);
 assert.equal(b.separator,'');
 assert.equal(b.section,1);
 assert.equal(b.paragraph,0);
 assert.equal(a.text+b.text,left+'ader 沿河漫步。');
 for(const [x,y] of [pair(left,'\n新段。'),pair(left,'第二章 流水'),pair('独立篇章','另一段文字。')])assert.notEqual(x.group,y.group);
});

test('do not reinterpret literal code, figure references or publisher-formatted paragraphs',()=>{
 const md=buildTextStructure([section('~~~txt\n***\n图 3 例子\n~~~')],'','md');
 assert.ok(md.blocks.every(b=>!b.role&&b.kind==='code'));
 const epub=buildTextStructure([{...section('资料来源：作者'),structure:[{paragraph:0,kind:'paragraph',align:'center',fontScale:1.12}]}],'','epub');
 assert.equal(epub.blocks[0].align,'center');
 assert.equal(epub.blocks[0].role,undefined);
 const prose=buildTextStructure([section('图 1 说明了过去十年的气温变化。')],'','pdf').blocks[0];
 assert.ok(!prose.figure&&!prose.role);
});

test('printed contents entries stay separate from navigation, including fullwidth numbers',()=>{
 const lines=['目录','前言 ……………… 1','第一章 河岸 ········ ５','第一节 桥 ………… 13','第一章 河岸','第一节 桥','三年前他离开了这里。'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'',format);
  assert.deepEqual(outline.map(o=>o.label),['目录','第一章 河岸','第一节 桥']);
  assert.deepEqual(blocks.filter(b=>b.contents).map(b=>b.text.slice(b.contents!.pageStart)),['1','５','13']);
  assert.equal(blocks[3].contents?.sub,true);
  assert.equal(blocks[5].sectionHeading,true);
  assert.equal(blocks[5].chapter,undefined);
  assert.deepEqual(blocks.map(b=>b.text),lines);
 }
 assert.equal(source('3.14 公里')[0].kind,'paragraph');
 assert.ok(!source('他等了很久……终于看见了灯塔。')[0].contents);
});

test('Markdown ordered items keep their original numbers, nesting and indented continuation lines',()=>{
 const lines=['## **第二章：记录**','1. 第一个步骤，','   从岸上做好记录。','   - 上游','     - 桥下','   - 下游','2. 第二步','普通正文。'];
 const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'','md');
 assert.equal(outline[0].label,'第二章：记录');
 assert.equal(blocks[0].text.slice(blocks[0].chapterBody,blocks[0].chapterBody!+2),'记录');
 assert.deepEqual(blocks.map(b=>b.listItem?.depth),[undefined,0,0,1,2,1,0,undefined]);
 assert.ok(blocks[2].listItem?.continuation);
 assert.equal(blocks[1].group,blocks[2].group);
 assert.notEqual(blocks[3].group,blocks[2].group);
 assert.equal(blocks.at(-1)?.kind,'paragraph');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.equal(source('1. 原项\n\n   新的正文。','md')[1].kind,'paragraph');
});

test('PDF physical lines respect vertical gaps, indents, and short aligned prose',()=>{
 const text='渡船还停泊在对岸\n等最后一个人上船。\n这段文字本来很长并且在这里没有标点\n下一段有明显的段首缩进\n这里有明显的段间空白';
 const boxes=[[.1,.1,.54,.02],[.1,.13,.48,.02],[.1,.16,.68,.02],[.15,.19,.59,.02],[.15,.28,.59,.02]];
 const structure=boxes.map((pdfBox,paragraph)=>({paragraph,pdfBox,group:'p0:'+paragraph,joinPrevious:paragraph>2?true:undefined}));
 const {blocks}=buildTextStructure([{...section(text),structure}],'','pdf');
 assert.equal(blocks[0].group,blocks[1].group);
 assert.notEqual(blocks[2].group,blocks[3].group);
 assert.ok(blocks[3].indent);
 assert.notEqual(blocks[3].group,blocks[4].group);
});

test('a short sentence takes prose indentation only with adjacent body evidence',()=>{
 const blocks=source('天边的乌云渐渐散去，远处的路面泛着一层微光。\n雨停了。\n\n风来了。');
 assert.ok(blocks[1].indent);
 assert.ok(!blocks[2].indent);
 const authored=buildTextStructure([{...section('第一节 海岸'),structure:[{paragraph:0,kind:'heading',level:3,align:'right',fontScale:1.04}]}],'','epub');
 assert.equal(authored.blocks[0].align,'right');
 assert.equal(authored.blocks[0].fontScale,1.04);
});

test('part and chapter are distinct outline entries; bylines are not prose or headings',()=>{
 const lines=['第一部 河流与城市','第三章：在地图上寻找一条已经消失的河流','作者：林川','译者：周汀','第一节 岸与水','道路在此处转了一个弯。','作者：我觉得这很有意思。'];
 const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'','txt');
 assert.ok(blocks[0].partLead&&!blocks[0].chapterPrefix);
 assert.ok(blocks[1].chapterPrefix);
 assert.deepEqual(blocks.slice(2,4).map(b=>b.role),['byline','byline']);
 assert.ok(!blocks.at(-1)?.role);
 assert.deepEqual(outline.map(a=>a.paragraph),[0,1,4]);
 assert.deepEqual(blocks.map(b=>b.text),lines);
 const chapter=source('第一部 远岸\n山城的灯一点点亮起来。\n第一章 初见');
 assert.ok(!chapter[0].partLead);
});

test('each footnote owns its continuation without swallowing adjacent notes or the body',()=>{
 const lines=['看这条记录[^1]。','[^1]: 观察**河水**。','    补充内容见[手册](https://example.org)。','[^2]: 另一条记录。','正文从这里继续。'];
 const {blocks}=buildTextStructure([section(lines.join('\n'))],'','md');
 assert.deepEqual(blocks.map(b=>b.noteKey),[undefined,'1','1','2',undefined]);
 assert.equal(blocks[1].group,blocks[2].group);
 assert.equal(new Set(blocks.map(b=>b.group)).size,4);
 assert.equal(footnotePreview(blocks,1),'观察河水。补充内容见手册。');
 assert.equal(footnotePreview(blocks,3),'另一条记录。');
 assert.equal(footnotePreview(blocks,2),undefined);
 assert.equal(footnotePreview(blocks,undefined),undefined);
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('literal or very long footnotes use normal reading, not an incomplete preview',()=>{
 const {blocks}=buildTextStructure([section('~~~txt\n[^a]: 不是真正的脚注。\n~~~\n[^b]: '+'正文'.repeat(2100))],'','md');
 assert.equal(footnotePreview(blocks,1),undefined);
 assert.equal(footnotePreview(blocks,3),undefined);
});

test('spaced OCR chapter numbers and decimal titles retain the original anchor',()=>{
 const text='第 十 二 章：从 3.5% 开始的长期计划';
 const [chapter]=source(text,'pdf');
 assert.equal(chapter.text,text);
 assert.equal(text.slice(chapter.chapterBody),'从 3.5% 开始的长期计划');
 assert.equal(chapter.text.slice(0,chapter.chapterPrefix),'第 十 二 章');
 assert.deepEqual(chapter.glyphSpaces,[1,3,5]);
 const model=buildTextStructure([section('Part Two: Cities\nChapter One: The Shape of Time\nChapter one describes our method.\nReferences')],'','txt');
 assert.deepEqual(model.outline.map(h=>h.level),[1,2,1]);
 assert.equal(model.blocks[2].kind,'paragraph');
});

test('only long sequences of spaced Han glyphs in PDF body are compacted',()=>{
 const original='数 字 与 时 间 的 关 系，要结合 Net Asset Value 和日期一起看。';
 const [block]=source(original,'pdf');
 assert.equal(block.text,original);
 assert.equal(block.text.split('').filter((_,at)=>!block.glyphSpaces?.includes(at)).join(''),'数字与时间的关系，要结合 Net Asset Value 和日期一起看。');
 for(const sample of ['这句话有一个 间隔，而且英文 Net Asset Value 应当保留。','第 一 组\t第 二 组','图 2-1 河 道 上 的 观 察 位 置']){
  assert.equal(source(sample,'pdf')[0].glyphSpaces,undefined);
 }
 assert.equal(source(original,'txt')[0].glyphSpaces,undefined);
 assert.equal(buildTextStructure([{...section(original),structure:[{paragraph:0,group:'author',align:'center'}]}],'','pdf').blocks[0].glyphSpaces,undefined);
});

test('redundant Chinese prose padding keeps offsets and does not change poetry or code',()=>{
 const text='　　　　　河道的两岸并非静止不动。这些变化往往很慢。';
 const [b]=source(text);
 assert.equal(b.hiddenPrefix,5);
 assert.equal(b.text,text);
 assert.ok(b.indent);
 assert.equal(source('　　白日依山尽，')[0].hiddenPrefix,undefined);
 assert.equal(source('~~~\n    indented\n~~~','md')[1].hiddenPrefix,undefined);
});

test('English line-end abbreviations and discretionary word breaks continue within prose',()=>{
 const parts=source('This old bridge was designed by Dr.\nMorgan and built in 1932.\nThe next paragraph starts here.','pdf');
 assert.equal(parts[0].group,parts[1].group);
 assert.notEqual(parts[1].group,parts[2].group);
 for(const fmt of ['txt','pdf']){
  const [a,b]=source('multi\u00ad\nlingual text',fmt);
  assert.equal(a.group,b.group);
  assert.equal(a.text,'multi\u00ad');
 }
});

test('chapter subtitle and attributed epigraph are not extra outline entries or regular dialogue',()=>{
 const text='第一章：从一棵树开始\n——河岸观察手记\n“记下一棵树的变化，也就记下了四季。”\n——林舟《河岸札记》\n第一节 清晨的码头\n“我今天不出门。”';
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(text)],'',format);
  assert.deepEqual(blocks.map(b=>b.text),text.split('\n'));
  assert.deepEqual(blocks.map(b=>b.role),[undefined,'subtitle','epigraph','credit',undefined,'dialogue']);
  assert.deepEqual(outline.map(o=>o.paragraph),[0,4]);
  assert.equal(blocks[3].align,'end');
  assert.equal(blocks[2].indent,false);
 }
 assert.equal(source('第一章 夜航\n——他为什么不来？')[1].role,undefined);
 assert.equal(source('他走下船。\n“回家吧。”\n——选自《夜航》')[1].role,'dialogue');
});

test('paired verse needs two adjacent rows of matching metre and preserves source coordinates',()=>{
 const a='山色浮窗外，风声落水中。',b='一舟穿树去，两岸暮云红。';
 for(const format of ['txt','pdf']){
  const [first,second]=source(a+'\n'+b,format);
  assert.equal(first.role,'verse');
  assert.equal(first.group,second.group);
  assert.equal(second.separator,'\n');
  assert.equal(second.paragraph,1);
  assert.equal(source(a+'\n\n'+b,format)[0].role,undefined);
  assert.equal(source(a+'\n长风吹过河岸边，晚霞映照渡船头。',format)[0].role,undefined);
  assert.equal(source(a,format)[0].role,undefined);
 }
});

test('Markdown quote paragraphs, attribution and nested depth retain distinct source groups',()=>{
 const text='> 第一行，\n> 继续读。\n>\n> 第二段。  \n> 换行。\n> ——摘自《日志》\n>> 嵌套。\n\n> 新的引文。';
 const q=source(text,'md');
 assert.deepEqual(q.map(b=>b.text),text.split('\n').filter(Boolean));
 assert.equal(q[1].group,q[0].group);
 assert.ok(q[2].hidden);
 assert.ok(q[1].quoteAfter);
 assert.equal(q[3].quoteBefore,'paragraph');
 assert.equal(q[3].hiddenSuffix,2);
 assert.equal(q[4].quoteBefore,'line');
 assert.notEqual(q[5].group,q[4].group);
 assert.equal(q[5].role,'credit');
 assert.equal(q[6].quoteDepth,2);
 assert.equal(q[7].quoteBefore,undefined);
 assert.equal(source('> 一段引文\\\n> 另起一行','md')[0].hiddenSuffix,1);
 assert.equal(source('~~~\n> 原样\n~~~','md')[1].quoteDepth,undefined);
});

test('full-width heading numbers retain their original labels and ignore quantities and TOC rows',()=>{
 const lines=['３．２．１　确定观测基准','1.2 年度资料','12.5 ℃','3.14 公里','3.5 km/h','4.1 章名……42'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'',format);
  assert.deepEqual(outline.map(o=>[o.label,o.level]),[[lines[0],3],[lines[1],2]]);
  assert.equal(blocks[0].text.slice(blocks[0].numbering?.body),'确定观测基准');
  assert.ok(blocks.slice(2).every(b=>!b.numbering));
 }
 const [heading]=source('## **4.1 测量过程**','md');
 assert.equal(heading.text.slice(heading.numbering?.body),'测量过程**');
});

test('sibling numbers share a gutter across 9 to 10, independent of children and later lists',()=>{
 const lines=['9. 先记录','10. 再换算','    核对单位','    1. 子项','11. 复核','说明。','1. 从头开始'];
 const blocks=source(lines.join('\n'),'md');
 const widths=blocks.map(b=>b.numbering?.column.em);
 assert.equal(widths[0],widths[1]);
 assert.equal(widths[1],widths[2]);
 assert.equal(widths[1],widths[4]);
 assert.ok(widths[3]!<widths[1]!&&widths[6]!<widths[1]!);
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.equal(blocks[2].group,blocks[1].group);
});

test('circled and full-width list labels are neither indented body paragraphs nor new headings',()=>{
 const lines=['① 记录时间。','②核对刻度。','１０． 读取水位。','⑴ 对照基准。'];
 for(const format of ['txt','pdf','md']){
  const blocks=source(lines.join('\n'),format);
  assert.deepEqual(blocks.map(b=>b.kind),lines.map(()=>'list'));
  assert.deepEqual(blocks.map(b=>b.text.slice(b.numbering?.body)),['记录时间。','核对刻度。','读取水位。','对照基准。']);
  assert.equal(new Set(blocks.map(b=>b.group)).size,4);
 }
});

test('PDF list continuation accepts matching geometry but respects explicit breaks and new numbers',()=>{
 const lines=['① 先记下水位标尺上的读数并且','在旁边写明当时的风向。','② 记录桥墩上的水位变化','这是另一个段落。','③ 将数据誊写在手册上','④ 从头开始检查。'];
 const structure=lines.map((_,paragraph)=>({paragraph,group:'p0:0',joinPrevious:paragraph>1?true:undefined,pdfBox:[paragraph===1 ? .14 : .1,.1+paragraph*.03+(paragraph>=3 ? .09 : 0),paragraph===1 ? .47 : .62,.02]}));
 const {blocks}=buildTextStructure([{...section(lines.join('\n')),structure}],'','pdf');
 assert.equal(blocks[0].group,blocks[1].group);
 assert.equal(blocks[1].numbering?.column.em,blocks[0].numbering?.column.em);
 assert.equal(blocks[1].paragraph,1);
 assert.equal(blocks[3].kind,'paragraph');
 assert.notEqual(blocks[4].group,blocks[5].group);
 structure[1].joinPrevious=false;
 assert.equal(buildTextStructure([{...section(lines.join('\n')),structure}],'','pdf').blocks[1].kind,'paragraph');
});

test('fixed-width Chinese TXT restores a paragraph, not a series of short captions or unpunctuated lines',()=>{
 const lines=['天还没有亮的时候我们已经沿着','山坡上的石阶慢慢走到旧灯塔的','下面。看守人把那扇褪色的木门','轻轻推开，海风从里面涌了出来。'];
 const blocks=source(lines.join('\n'));
 assert.equal(new Set(blocks.map(b=>b.group)).size,1);
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.ok(blocks.every(b=>b.align==='justify'&&b.indent));
 const boundaries=[lines.slice(0,2).join('\n'),lines.slice(0,3).join('\n'),lines[0]+'\n\n'+lines.slice(1).join('\n'),
  lines[0]+'\n　　'+lines.slice(1).join('\n'),lines[0]+'\n第一节 清晨\n'+lines[2]];
 for(const text of boundaries){
  const [a,b]=source(text);
  assert.notEqual(a.group,b.group);
 }
 const explicit=buildTextStructure([{...section(lines.join('\n')),structure:[{paragraph:1,joinPrevious:false}]}],'','txt');
 assert.notEqual(explicit.blocks[0].group,explicit.blocks[1].group);
});

test('closing punctuation and split book titles reconnect without crossing layout boundaries',()=>{
 const text='海面很安静\n，只有一条小船在雾中慢慢转向。\n他指着那本《\n潮汐笔记》说：“风也会写字。\n”\n“明天就出发。”';
 for(const format of ['txt','pdf']){
  const b=source(text,format);
  assert.deepEqual(b.map(x=>x.text),text.split('\n'));
  assert.equal(b[0].group,b[1].group);
  assert.equal(b[2].group,b[3].group);
  assert.equal(b[3].group,b[4].group);
  assert.ok(b[2].indent);
  assert.notEqual(b[4].group,b[5].group);
  const [left,right]=source('保留明确的段落\n\n，另一行。',format);
  assert.notEqual(left.group,right.group);
 }
 const rows=['海面很安静','，小船停了下来。'];
 const structure=rows.map((_,paragraph)=>({paragraph,pdfBox:[.12,.1+.2*paragraph,.55,.02]}));
 const {blocks}=buildTextStructure([{...section(rows.join('\n')),structure}],'','pdf');
 assert.notEqual(blocks[0].group,blocks[1].group);
});

test('Markdown hard breaks keep source offsets and escaped backslashes without consuming blank lines',()=>{
 const lines=['写信时，  \r','记得落款。\\\r','署名。','路径尾部\\\\','仍是同段。','独立行\\','','另一个自然段。'];
 const b=source(lines.join('\n'),'md');
 assert.deepEqual(b.map(x=>x.text),lines.filter(Boolean));
 assert.equal(b[0].hiddenSuffix,3);
 assert.equal(b[1].hiddenSuffix,2);
 assert.ok(b[1].markdown?.hardBreakBefore&&b[2].markdown?.hardBreakBefore);
 assert.equal(b[3].group,b[4].group);
 assert.equal(b[3].hiddenSuffix,undefined);
 assert.ok(!b.at(-1)?.markdown?.hardBreakBefore);
 assert.equal(source('~~~\n保留\\\n代码\n~~~','md')[1].hiddenSuffix,undefined);
});

test('prefaces and named appendices become chapter openings without promoting prose or publisher styles',()=>{
 const lines=['前　言','写于春天。','附录 A：潮汐观测记录','附录 A 中另有说明。','后记','Appendix B: Maps','参考文献'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'',format);
  assert.deepEqual(outline.map(o=>o.paragraph),[0,2,4,5,6]);
  assert.ok(outline.every(o=>blocks[o.paragraph].chapter&&o.level===1));
  assert.equal(blocks[2].text.slice(blocks[2].chapterBody),'潮汐观测记录');
  assert.equal(blocks[0].align,'center');
 }
 const {blocks}=buildTextStructure([{...section('前言'),structure:[{paragraph:0,kind:'heading',level:3,align:'right'}]}],'','epub');
 assert.equal(blocks[0].level,3);
 assert.equal(blocks[0].align,'right');
 assert.ok(!blocks[0].chapter);
});

test('bibliography entries hang at a common start and do not become chapter anchors',()=>{
 const lines=['参考文献','[9] 林舟. 潮水的方向[M]. 2020.','[10] Field notes. 2022.','［11］ 叶青. 渡口的记忆[M]. 2023.','附录 A：记录','[1] 这是正文中的标记。'];
 for(const format of ['txt','pdf','md']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'',format);
  const items=blocks.slice(1,4);
  assert.deepEqual(blocks.map(b=>b.text),lines);
  assert.deepEqual(outline.map(o=>o.paragraph),[0,4]);
  assert.equal(new Set(items.map(b=>b.group)).size,3);
  assert.ok(items.every(b=>b.role==='reference'&&!b.indent&&b.numbering));
  assert.equal(new Set(items.map(b=>b.numbering?.column.em)).size,1);
  assert.equal(blocks[5].role,undefined);
 }
});

test('references retain continuation rows and raw offsets but exclude Markdown links, notes and code',()=>{
 const text='## 参考书目\n[1] 第一册的书名\n与副标题[M]. 2020.\n[2] 第二册[M]. 2021.\n[3](https://example.org)\n[^4]: 来源说明\n~~~\n[5] 一行代码\n~~~';
 const b=source(text,'md');
 assert.equal(b[1].group,b[2].group);
 assert.equal(b[2].numbering?.body,0);
 assert.equal(b[2].paragraph,2);
 assert.notEqual(b[3].group,b[2].group);
 assert.ok(b.slice(4).every(row=>row.role!=='reference'));
 assert.equal(source('[1] 本书使用的记号。','txt')[0].numbering,undefined);
});

test('large automatically inferred PDF citations stay out of the outline and retain the next page context',()=>{
 const {blocks,outline}=buildTextStructure([
  {...section('References\n[1] A field guide. 2022.',1),structure:[{paragraph:1,kind:'heading',level:2,fontScale:1.28,group:'p1:1'}]},
  section('[2] Another guide. 2024.',2),section('[3] An unrelated numbered line.',5)
 ],'','pdf');
 assert.deepEqual(outline.map(o=>o.label),['References']);
 assert.equal(blocks[1].role,'reference');
 assert.equal(blocks[2].role,'reference');
 assert.equal(blocks[3].role,undefined);
});

test('captions and note labels survive emphasis and full-width numbering, not ordinary figure references',()=>{
 const rows=['**表 2-1　渡口的观测值**','**注：** 本表以米为单位。','Source: Field log.'];
 const b=source(rows.join('\n'),'md');
 assert.deepEqual(b.map(x=>x.role),['caption','note','note']);
 assert.equal(b[1].text.slice(0,b[1].noteLead),'**注：');
 assert.equal(b[2].text.slice(0,b[2].noteLead),'Source: ');
 assert.equal(source('图３－２ 码头的剖面','pdf')[0].role,'caption');
 for(const line of ['图 2 表明清晨的水位较低','Table 4 shows the differences','Figure 2 illustrates the route']){
  const row=source(line,'pdf')[0];
  assert.ok(!row.role&&!row.figure);
 }
});

test('novel dialogue joins an explicit speech cue and the quoted hard wrap, not the next speaker',()=>{
 const lines=['船要开了。','老人回头喊道：','“小满，你可别忘了','明早把灯塔的钥匙送回来。”','“好。”她点头。','“天一亮就来？”','“嗯。”'];
 for(const format of ['txt','pdf']){
  const b=source(lines.join('\n'),format);
  assert.deepEqual(b.map(x=>[x.paragraph,x.text]),lines.map((s,i)=>[i,s]));
  assert.equal(b[0].indent,true);
  assert.equal(new Set(b.slice(1,4).map(x=>x.group)).size,1);
  assert.equal(new Set(b.slice(3).map(x=>x.group)).size,4);
  assert.equal(b[4].role,'dialogue');
  assert.equal(b[5].keepReply,true);
 }
});

test('short reporting clauses can stay with speech; a new turn or deliberate paragraph stays separate',()=>{
 for(const format of ['txt','pdf']){
  const b=source('「等等，」\n她轻声说，\n「还差一个人。」\n「谁？」\n\n「你。」',format);
  assert.equal(new Set(b.slice(0,3).map(x=>x.group)).size,1);
  assert.notEqual(b[2].group,b[3].group);
  assert.ok(!b[3].keepReply);
  for(const sample of ['他问：\n\n“还有多久？”','他问：\n　　“还有多久？”','“别忘了\n“天要黑了。”','“别忘了\n第一章 起航\n我们的约定。”','“只有半句话\n紧接着是旁白。']){
   const parts=source(sample,format);
   assert.notEqual(parts[0].group,parts[1].group);
  }
 }
 const {blocks}=buildTextStructure([{...section('他问：\n“还有多久？”'),structure:[
  {paragraph:0,pdfBox:[.1,.1,.4,.02]},{paragraph:1,pdfBox:[.1,.3,.5,.02]}
 ]}],'','pdf');
 assert.notEqual(blocks[0].group,blocks[1].group);
});

test('Markdown thematic breaks honor Setext titles, real lists, code and blank lines',()=>{
 const text='归航\n---\n\n---\n\n第一行。\n- - -\n\n___\n\n* * *\n\n- 真实列表\n~~~\n---\n~~~';
 const {blocks,outline}=buildTextStructure([section(text)],'','md');
 assert.deepEqual(outline.map(o=>o.label),['归航']);
 assert.ok(blocks[1].hidden);
 assert.deepEqual(blocks.filter(b=>b.thematicBreak).map(b=>b.text),['---','- - -','___','* * *']);
 assert.ok(blocks.filter(b=>b.thematicBreak).every(b=>b.role==='scene'&&b.kind==='paragraph'&&!b.listItem));
 assert.equal(blocks.find(b=>b.text==='- 真实列表')?.kind,'list');
 assert.equal(blocks.at(-2)?.kind,'code');
 assert.deepEqual(blocks.map(b=>b.text),text.split(/\n+/u));
});

test('indented Markdown sample stays literal and keeps source offsets, internal indentation and blank lines',()=>{
 const lines=['# 记录格式','','    # 日志','    1. 原始值','','        value = 12','    ---','    第一章 数据','','## 真实标题'];
 const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'','md');
 const sample=blocks.slice(1,-1);
 assert.deepEqual(outline.map(o=>o.label),['记录格式','真实标题']);
 assert.ok(sample.every(b=>b.kind==='code'&&!b.role&&!b.heading&&!b.listItem));
 assert.equal(new Set(sample.map(b=>b.group)).size,1);
 assert.equal(sample[2].codeGap,1);
 assert.equal(sample[2].text.slice(sample[2].hiddenPrefix),'    value = 12');
 assert.deepEqual(blocks.map(b=>b.text),lines.filter(Boolean));
 assert.equal(source('\t# 原样','md')[0].hiddenPrefix,1);
 assert.equal(source('正文还没有写完\n    下一行','md')[1].kind,'paragraph');
 assert.ok(source('10. 记录数据\n    检查数值','md')[1].listItem?.continuation);
 assert.equal(source('[^1]: 第一点\n    同一脚注','md')[1].notePart,'continued');
});

test('fenced code removes only the opening indentation and retains literal code and delimiter offsets',()=>{
 const lines=['  ~~~python title','  def read():','      return 2','','  # 说明','  ~~~','## 新的一节'];
 const b=source(lines.join('\n'),'markdown');
 assert.equal(b[0].codeLanguage,'python');
 assert.equal(b[1].text.slice(b[1].hiddenPrefix),'def read():');
 assert.equal(b[2].text.slice(b[2].hiddenPrefix),'    return 2');
 assert.equal(b[3].codeGap,1);
 assert.ok(b[4].hidden&&b[5].heading);
 assert.equal(source('~~~<unknown>\ncode\n~~~','md')[0].codeLanguage,undefined);
 assert.ok(source('    天色微明，渡船离开码头。','txt')[0].kind==='paragraph');
});

test('inline code trims one pair of padding spaces without changing the source string or literal internal spacing',()=>{
 const text='读取 \x60\x60 a  b \x60\x60 和 \x60  \x60 的结果。';
 const [block]=source(text,'md');
 assert.equal(block.text,text);
 const literals=block.markdown!.runs.filter(r=>r.styles?.includes('code'));
 assert.deepEqual(literals.map(r=>block.text.slice(r.from,r.to)),['a  b','  ']);
});

test('English compound chapter numbers and dot separators preserve the correct source boundary',()=>{
 for(const [number,delimiter] of [['Chapter Twenty-One',': '],['CHAPTER THIRTY TWO',' — '],['Chapter Ninety‑Nine',': '],['Chapter 22','. '],['Chapter IV','. ']]){
  const text=number+delimiter+'The Changing Coast';
  const [chapter]=source(text);
  assert.equal(chapter.kind,'heading');
  assert.equal(chapter.text.slice(0,chapter.chapterPrefix),number);
  assert.equal(chapter.text.slice(chapter.chapterBody),'The Changing Coast');
  assert.equal(chapter.text,text);
 }
 for(const prose of ['Chapter 22.5 in the previous edition','Chapter Twenty-One covers the coast','Chapter three discusses tides.','Chapter One hundred pages later']){
  assert.equal(source(prose)[0].kind,'paragraph');
 }
});

test('bilingual chapter headings keep one navigation target and respect authored headings and blank lines',()=>{
 for(const [primary,secondary] of [['第十二章：沿岸的风','The Wind Along the Coast'],['Chapter Twenty-One: Spring Tides','读懂潮汐的节奏']]){
  for(const fmt of ['txt','md','pdf']){
   const {blocks,outline}=buildTextStructure([section(primary+'\n'+secondary+'\n\n清晨的海岸十分安静。')],'',fmt);
   assert.equal(blocks[1].role,'subtitle');
   assert.equal(blocks[1].align,'center');
   assert.deepEqual(outline.map(o=>o.label),[primary]);
   assert.equal(blocks[1].paragraph,1);
   assert.notEqual(source(primary+'\n\n'+secondary,fmt)[1].role,'subtitle');
  }
 }
 const lines='第十二章：沿岸的风\nThe Wind Along the Coast\n天亮时分，轮船靠岸。';
 const structure=[{paragraph:1,kind:'heading' as const,level:3,align:'center',group:'p0:1'}];
 const model=buildTextStructure([{...section(lines),structure}],'','pdf');
 assert.equal(model.blocks[1].role,'subtitle');
 assert.equal(model.outline.length,1);
 const published=buildTextStructure([{...section(lines),structure}],'','epub');
 assert.equal(published.blocks[1].level,3);
 assert.equal(published.outline.length,2);
 assert.equal(source('第二章：黎明\nThe sun was rising\n\n船来了。')[1].role,undefined);
});

test('detached English title lines can be long, but ordinary prose stays out of the directory',()=>{
 const title='A Short History of the Northern Coast';
 const {outline}=buildTextStructure([section('Chapter Twenty-One\n'+title+'\n\nThe tide was rising.')],'','txt');
 assert.equal(outline[0].label,'Chapter Twenty-One '+title);
 assert.equal(source('Chapter One\nWe took the ferry')[1].kind,'paragraph');
});

test('print breaks in titles, clock expressions and compounds preserve the hyphen and original anchors',()=>{
 for(const format of ['txt','pdf']){
  for(const [left,right] of [['The log was kept by Dr.','Chen on board.'],['A pocket-','sized map.'],['记录时间为 6:30','a.m. on Monday.'],['They followed the path to the','harbour.']]){
   const [a,b]=source(left+'\n'+right,format);
   assert.equal(a.group,b.group,format+': '+left);
   assert.deepEqual([a.text,b.text],[left,right]);
   assert.equal(b.paragraph,1);
   const broken=source(left+'\n\n'+right,format);
   assert.notEqual(broken[0].group,broken[1].group);
  }
 }
});

test('a CRLF blank separates the chapter translation from prose without renumbering anchors',()=>{
 const b=source('Chapter Twenty-Two. A Coastal Journey\r\n沿海的旅途\r\n\r\nA new day begins.');
 assert.equal(b[1].role,'subtitle');
 assert.equal(b[1].text,'沿海的旅途\r');
 assert.equal(b[2].hidden,true);
 assert.equal(b[3].paragraph,3);
});

test('a 回目 in one, two or three lines has one complete directory entry at the original position',()=>{
 const a='柳岸寻踪逢故友',b='石桥听雨忆前尘';
 for(const fmt of ['txt','pdf']){
  for(const title of ['第十三回　'+a+'　'+b,'第十三回\n'+a+' '+b,'第十三回 '+a+'\n'+b,'第十三回\n'+a+'\n'+b]){
   const lines=title.split('\n');
   const {blocks,outline}=buildTextStructure([section(title+'\n\n清晨，远处的钟声惊起一群白鹭。')],'',fmt);
   assert.deepEqual(outline.map(o=>[o.paragraph,o.label.replace(/\s+/gu,'')]),[[0,'第十三回'+a+b]]);
   assert.ok(blocks[0].parallelHeading);
   assert.deepEqual(blocks.slice(0,lines.length).map(b=>b.text),lines);
   assert.ok(blocks.slice(0,lines.length).every(b=>b.heading&&b.group===blocks[0].group));
   assert.equal(blocks.at(-1)?.kind,'paragraph');
  }
 }
 const md='## **第十三回：'+a+'　'+b+'**';
 const [heading]=source(md,'md');
 assert.equal(md.slice(heading.chapterBody,heading.parallelGap?.[0]),a);
 assert.equal(md.slice(heading.parallelGap?.[1],-2),b);
});

test('parallel title inference respects another chapter, blanks, authored styles and column boundaries',()=>{
 const lines=['第十三回','柳岸寻踪逢故友','石桥听雨忆前尘'];
 for(const text of [lines.join('\n\n'),lines.join('\n')+'来','第十三回\n第一章 开篇\n第二章 新人','第一章 夜泊长桥闻旧事 晨登古塔望归帆']){
  assert.ok(!source(text,'txt')[0].parallelHeading);
 }
 const structure=lines.map((_,paragraph)=>({paragraph,kind:paragraph===0?'heading' as const:'paragraph' as const,group:'p0:'+paragraph,pdfBox:[paragraph===2?.62:.12,.1+.05*paragraph,.3,.04]}));
 for(const fmt of ['pdf','epub']){
  const {blocks}=buildTextStructure([{...section(lines.join('\n')),structure}],'',fmt);
  assert.ok(!blocks[0].parallelHeading);
  assert.equal(blocks[2].kind,'paragraph');
 }
});

test('a verse introduction and four lines survive PDF joins and Markdown hard breaks',()=>{
 const lines=['山静云初散，','江清月正圆。','一舟横古渡，','灯火照归船。'];
 for(const fmt of ['txt','pdf','md']){
  const text='有诗为证：\n\n'+lines.join(fmt==='md'?'  \n':'\n')+'\n\n老船家收起了灯笼，在窗边坐下。';
  const blocks=source(text,fmt);
  assert.equal(source(text.replaceAll('\n','\r\n'),fmt)[0].role,'verseLead');
  assert.equal(blocks[0].role,'verseLead');
  assert.ok(blocks.slice(1,5).every(b=>b.role==='verse'&&b.separator==='\n'&&b.align==='center'&&b.group===blocks[1].group));
  assert.deepEqual(blocks.slice(1,5).map(b=>b.text.trim()),lines);
  assert.notEqual(blocks[5].group,blocks[1].group);
 }
 assert.ok(source(lines.join('\n'),'md').every(b=>!b.role));
});

test('ordinary short sentences, irregular metre, columns and explicit line styles stay outside verse',()=>{
 const lines=['山静云初散，','江清月正圆。','一舟横古渡，','灯火照归船。'];
 for(const fmt of ['txt','pdf']){
  const text='开始读本书。\n拿起一支笔。\n写下第一行。\n记住这一页。';
  assert.ok(source(text,fmt).every(b=>b.role!=='verse'));
  assert.ok(source(lines.join('\n').replace('一舟','一叶扁舟'),fmt).every(b=>b.role!=='verse'));
 }
 const structure=lines.map((_,paragraph)=>({paragraph,group:'p0:'+paragraph,kind:'paragraph' as const,pdfBox:[paragraph>1?.62:.12,.1+.05*paragraph,.3,.04]}));
 const {blocks}=buildTextStructure([{...section(lines.join('\n')),structure}],'','pdf');
 assert.ok(blocks.every(b=>b.role!=='verse'));
});

test('question subheads enter the directory, while the paired questions stay in the text',()=>{
 const lines=['第四章：风险与时间','一、风险从哪里来？','先看这笔钱什么时候要用。','问：时间重要吗？','答：要看用款日期。','4.1 波动越大，风险就越大吗？','价格波动只是其中的一个角度。','4.2 时间与风险','观察的区间也很重要。'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\r\n'))],'',format);
  assert.deepEqual(outline.map(o=>[o.paragraph,o.level]),[[0,2],[1,3],[5,2],[7,2]]);
  assert.ok(blocks[5].fontScale!<blocks[0].fontScale!);
  assert.deepEqual(blocks.slice(3,5).map(b=>b.role),['question','answer']);
  assert.ok(blocks[3].group!==blocks[4].group);
 }
});

test('numbered questions follow the original decimal hierarchy across sections and Markdown keeps explicit levels',()=>{
 const sub='4.2 观察期怎么选？\n选择几个相同的时间区间。';
 const model=buildTextStructure([section('第四章 风险',0),section(sub,1),section(sub,3)],'','txt');
 assert.deepEqual(model.outline.map(o=>o.level),[2,2,2]);
 assert.equal(source('## 4.2 观察期怎么选？\n正文。','md')[0].level,2);
});

test('short questionnaires, quantities and ordinary dialogue do not create extra headings',()=>{
 const text='一、收入多少？\n二、支出多少？\n分别填写上个月的记录。\n3.5 万元够吗？\n还要看预计支出。\n他问：时间到了吗？\n他答：快到了。';
 for(const fmt of ['txt','pdf']){
  const model=buildTextStructure([section(text)],'',fmt);
  assert.equal(model.outline.length,0);
  assert.ok(model.blocks.every(b=>!b.role));
 }
});

test('adjacent Markdown prompts and answers split without losing source offsets or visible emphasis',()=>{
 const lines=['**问：** 为什么？','**答：** 因为份额增加了。','__Q__: Which year?  ','__A__: The first year.'];
 const blocks=source(lines.join('\n'),'md');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.deepEqual(blocks.map(b=>b.role),['question','answer','question','answer']);
 assert.equal(new Set(blocks.map(b=>b.group)).size,4);
 assert.equal(blocks[0].text.slice(blocks[0].numbering?.body),'为什么？');
 assert.equal(blocks[3].text.slice(blocks[3].numbering?.body),'The first year.');
 assert.ok(blocks.every(b=>!b.markdown?.hardBreakBefore));
 assert.equal(blocks[0].numbering?.column,blocks[1].numbering?.column);
});

test('wrapped questions and long answers keep physical source IDs, continuation indent and a single label',()=>{
 const lines=['问题 ２：如果一笔资金要用于未来几个月的生活，','应该怎样考虑？','答案 2：可以先列出接下来每笔支出的时间和金额，','然后按使用日期排列。'];
 const b=source(lines.join('\n'),'pdf');
 assert.deepEqual(b.map(x=>x.role),['question','question','answer','answer']);
 assert.deepEqual(b.map(x=>x.paragraph),[0,1,2,3]);
 assert.equal(b[0].group,b[1].group);
 assert.equal(b[2].group,b[3].group);
 assert.equal(b[3].numbering?.body,0);
 assert.equal(b[3].numbering?.column,b[0].numbering?.column);
});

test('only matching educational labels are paired within the same reading column',()=>{
 const q='例题 12：期末价值是多少？',a='解析 12：先算第一年的金额。';
 assert.deepEqual(source(q+'\n\n'+a,'txt').map(b=>b.role),['question','answer']);
 for(const text of [q+'\n'+a.replace('12','13'),q+'\nA: Twelve.',q+'\n另一段说明。\n'+a,'Q: Which year?\n答：去年。','问：你好吗？']){
  assert.ok(source(text,'txt').every(b=>!b.role));
 }
 const structure=[0,1].map(paragraph=>({paragraph,kind:'paragraph' as const,group:'p1:'+paragraph,pdfBox:[paragraph?.65:.12,.1,.3,.04]}));
 for(const fmt of ['pdf','epub']){
  const {blocks}=buildTextStructure([{...section(q+'\n'+a),structure}],'',fmt);
  assert.ok(blocks.every(b=>!b.role));
 }
 assert.ok(source('~~~\n问：文本？\n答：文本。\n~~~','md').every(b=>b.kind==='code'&&!b.role));
});

test('a short case title does not absorb its explanation or become an extra chapter',()=>{
 const lines=['第五章：成本','【案例 1】两份不同的账单','小周和小林各投入 10,000 元。','本章小结','1. 核对费用。'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\r\n'))],'',format);
  assert.deepEqual(outline.map(o=>[o.label,o.level,o.paragraph]),[[lines[0],2,0],[lines[3],3,3]]);
  assert.notEqual(blocks[1].group,blocks[2].group);
  assert.equal(blocks[1].study?.standalone,true);
  assert.equal(blocks[1].text.slice(0,blocks[1].noteLead),'【案例 1】');
  assert.equal(blocks[2].study,undefined);
  assert.equal(blocks[4].kind,'list');
 }
});

test('generated PDF joins stop at labels, but genuine continuation lines retain their note and anchor',()=>{
 const lines=['【案例 2】同一笔钱的两种用途','今年年底，一笔钱要用来支付学费。','提示：比较前先确认两份账单的统计','期间是否相同。','风险提示：收益存在不确定性。','本节小结','先确认时间。'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'p1:'+paragraph,joinPrevious:paragraph>0}));
 const {blocks,outline}=buildTextStructure([{...section(lines.join('\n')),structure}],'','pdf');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.notEqual(blocks[0].group,blocks[1].group);
 assert.equal(blocks[2].group,blocks[3].group);
 assert.notEqual(blocks[3].group,blocks[4].group);
 assert.deepEqual(blocks.slice(2,5).map(b=>b.study?.tone),['tip','tip','notice']);
 assert.equal(blocks[3].noteLead,undefined);
 assert.deepEqual(outline.map(o=>[o.label,o.level]),[['本节小结',4]]);
});

test('explicit labels retain Markdown runs and do not collapse adjacent notices',()=>{
 const lines=['**案例 1：** 两份账单','先看总金额。','**提示**：核对期间。','重要提示：先检查金额。','结论：两份账单的费用不同。'];
 const b=source(lines.join('\n'),'md');
 assert.deepEqual(b.map(x=>x.study?.tone),['example',undefined,'tip','important','summary']);
 assert.equal(b[0].text.slice(b[0].noteLead).trim(),'两份账单');
 assert.equal(b[2].text.slice(b[2].noteLead),'核对期间。');
 assert.ok(b[2].markdown?.runs.some(run=>run.styles?.includes('strong')));
 assert.equal(new Set(b.map(x=>x.group)).size,5);
});

test('Markdown alert syntax stays in its own source row and only the opening paragraph gets a caption',()=>{
 for(const [code,title] of [['NOTE','说明'],['TIP','提示'],['IMPORTANT','重要'],['WARNING','警告'],['CAUTION','注意']]){
  const lines=['> [!'+code+']','> 第一句','> 的续行。','>','> 下一段。','','> 普通引用。'];
  const b=source(lines.join('\r\n'),'md');
  assert.ok(b[0].hidden);
  assert.equal(b[0].text.trim(),lines[0]);
  assert.equal(b[1].study?.alert,title);
  assert.notEqual(b[0].group,b[1].group);
  assert.equal(b[1].group,b[2].group);
  assert.equal(b[4].study?.tone,b[1].study?.tone);
  assert.equal(b[4].study?.alert,undefined);
  assert.equal(b.at(-1)?.study,undefined);
 }
});

test('preserve ordinary prose, tables, code, nested quotes, invalid alerts and authored EPUB styling',()=>{
 for(const text of ['注意到两次读数不同。','案例分析表明，结果不同。','结论并非如此。','【案例 1 不完整','【提示】……12','本章小结如下：']){
  const [b]=source(text,'txt');
  assert.ok(!b.study&&!b.heading);
 }
 for(const text of ['> [!TIP]','> [!TIP]\n\n> 另起一段。','> [!TIP] 原文','> [!OTHER]\n> 一段正文。','>> [!NOTE]\n>> 内层引用。','~~~\n> [!TIP]\n> 原文。\n~~~','提示：名称 | 数值\n--- | ---\n费用 | 20']){
  const b=source(text,'md');
  assert.ok(b.every(line=>!line.study));
  if(text.startsWith('>'))assert.ok(!b[0].hidden);
 }
 const blocks=source('【案例 1】名称\n提示：核对金额。\n本章小结','epub');
 assert.ok(blocks.every(b=>!b.heading&&!b.study));
});

test('numbered letters have a single chapter entry; greetings and sign-offs keep their own anchors',()=>{
 const lines=['第一封信：给阿宁','亲爱的阿宁：','你昨天寄来的两封信，我都收到了。','此致','敬礼！','你的父亲','二〇二四年五月十八日'];
 for(const format of ['txt','pdf','md']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\r\n'))],'',format);
  assert.deepEqual(outline.map(o=>[o.label,o.paragraph,o.level]),[[lines[0],0,2]]);
  assert.equal(blocks[0].text.slice(0,blocks[0].chapterPrefix),'第一封信');
  assert.deepEqual(blocks.map(b=>b.role),[undefined,'salutation',undefined,'courtesy','valediction','signature','signedDate']);
  assert.deepEqual(blocks.map(b=>b.text),lines.join('\r\n').split('\n'));
  assert.equal(new Set(blocks.map(b=>b.group)).size,lines.length);
  assert.deepEqual(blocks.slice(-2).map(b=>b.align),['end','end']);
 }
});

test('a detached letter number cannot absorb a greeting or opening date into the title',()=>{
 for(const format of ['txt','pdf']){
  for(const opener of ['亲爱的阿宁：','2024年6月12日\n亲爱的阿宁：']){
   const {blocks,outline}=buildTextStructure([section('第二封信\n'+opener+'\n今天清晨收到了你的信。')],'',format);
   assert.equal(outline[0].label,'第二封信');
   assert.equal(blocks[1].role,opener.includes('年')?'letterDate':'salutation');
  }
  for(const ref of ['第一封信中的地址','第二封信是昨天收到的。','第三封信……128']){
   assert.ok(!source(ref,format)[0].chapter);
  }
 }
});

test('letter context survives adjacent PDF pages, but not a gap, chapter boundary or authored layout',()=>{
 const page=section('第一封信：远方\n亲爱的阿宁：\n今天清晨收到了你的信。');
 const end='信中提到的问题，我们改天再聊。\n父亲\n2024年6月12日';
 const pages=(n:number,prefix='')=>buildTextStructure([page,section(prefix+end,n)],'','pdf').blocks;
 assert.equal(pages(1).at(-1)?.role,'signedDate');
 assert.ok(!pages(2).at(-1)?.role);
 assert.ok(!pages(1,'第三章 新的一天\n').at(-1)?.role);
 const structure=[1,2].map(paragraph=>({paragraph,kind:'paragraph' as const,align:'left' as const,group:'native'+paragraph}));
 assert.ok(!buildTextStructure([page,{...section(end,1),structure}],'','pdf').blocks.at(-1)?.role);
});

test('dates in diaries and prefaces require context; ordinary dates and quotations are not bylines',()=>{
 const diary=source('第三章：沿途手记\n2024年6月15日　星期六　晴\n清晨，河面上升起一层薄雾。\n2024年6月16日\n午后，我坐在窗前读书。','txt');
 assert.deepEqual(diary.map(b=>b.role),[undefined,'diaryDate',undefined,'diaryDate',undefined]);
 assert.ok(diary.slice(1).every(b=>!b.heading));
 const essay=source('后记\n最后，感谢大家的帮助。\n林青\n2024年5月18日于上海','txt');
 assert.equal(essay[2].role,'signature');
 assert.equal(essay[3].role,'signedDate');
 for(const fmt of ['txt','pdf']){
  const other=source('观察记录\n2024年5月18日\n2024年5月19日\n这两天的数据相同。\n他问：\n今天是什么日子？',fmt);
  assert.ok(other.every(b=>!b.role));
 }
});

test('Markdown hard line breaks do not merge a letter greeting into its body; EPUB and code retain authored structure',()=>{
 const lines=['**尊敬的老师：**  ','上周的资料我已经收到。','','此致  ','敬礼！','','林青  ','2024年6月12日'];
 const blocks=source(lines.join('\n'),'md');
 assert.equal(blocks[0].role,'salutation');
 assert.ok(!blocks[1].markdown?.hardBreakBefore);
 assert.equal(blocks.at(-2)?.role,'signature');
 assert.ok(!blocks.at(-1)?.markdown?.hardBreakBefore);
 assert.ok(source('~~~\n'+lines.join('\n')+'\n~~~','md').every(b=>!b.role));
 assert.ok(source('亲爱的阿宁：\n来信收到。\n父亲\n2024年6月12日','epub').every(b=>!b.role));
});

test('acts and scenes form distinct directory levels; standalone stage directions are not anchors',()=>{
 const lines=['第一幕','第一场　候车室','（开门声。）','老站长：你来了？','林青：来了。','第二场　站台','林青：车到了。','第二幕：回程'];
 for(const format of ['txt','pdf']){
  const {blocks,outline}=buildTextStructure([section(lines.join('\r\n'))],'',format);
  assert.deepEqual(outline.map(o=>[o.paragraph,o.level]),[[0,2],[1,3],[5,3],[7,2]]);
  assert.ok(blocks[0].chapter&&blocks[1].sectionHeading&&!blocks[1].chapter);
  assert.equal(blocks[2].role,'direction');
  assert.equal(blocks[3].numbering?.column,blocks[4].numbering?.column);
  assert.equal(blocks[3].keepReply,true);
  assert.equal(blocks[4].text.slice(blocks[4].numbering?.body).trim(),'来了。');
 }
});

test('interview lines separate without promoting names or swallowing adjacent Markdown emphasis',()=>{
 const lines=['**主持人：**你还记得吗？','**林青**：记得。','主持人：你记得什么？  ','林青：我记得那本**账簿**。'];
 const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'','md');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.equal(outline.length,0);
 assert.ok(blocks.every(b=>b.role==='speech'&&!b.markdown?.hardBreakBefore));
 assert.equal(new Set(blocks.map(b=>b.group)).size,4);
 assert.deepEqual(blocks[0].markdown?.runs.filter(r=>r.hidden).map(r=>[r.from,r.to]),[[0,2],[6,8]]);
 assert.ok(blocks[3].markdown?.runs.some(r=>r.styles?.includes('strong')));
});

test('separate speaker rows join their own words, with a single gutter and original note anchors',()=>{
 const lines=['主持人：','还记得吗？','林青：','记得。当时我把每一笔收支都记在账簿里。'];
 for(const format of ['txt','pdf','md']){
  const b=source(lines.join('\n'),format);
  assert.deepEqual(b.map(x=>x.paragraph),[0,1,2,3]);
  assert.ok(b.every(x=>x.role==='speech'));
  assert.equal(b[0].group,b[1].group);
  assert.notEqual(b[1].group,b[2].group);
  assert.equal(b[2].group,b[3].group);
  assert.equal(b[3].numbering?.body,0);
  assert.equal(b[3].numbering?.column,b[0].numbering?.column);
 }
});

test('recognize recurring named turns, not ordinary data fields, citations or isolated names',()=>{
 const b=source('林青：车来了吗？\n老站长：还没有。\n林青：那我再等等。','txt');
 assert.ok(b.every(x=>x.role==='speech'));
 for(const text of ['作者：林青\n出版社：河岸\n作者：李明','第一场雪\n（冬天的第一天）\n第一幕中的故事','主持人：\n\n这里是下一段。\n林青：还有一段。','姓名：谁？\n电话：123\n姓名：小林','林青：车来了。\n老站长：快上车。']){
  const model=buildTextStructure([section(text)],'','txt');
  assert.ok(model.blocks.every(x=>x.role!=='speech'&&x.role!=='direction'&&!x.chapter&&!x.sectionHeading));
 }
 assert.ok(source('~~~\n主持人：几点了？\n林青：七点。\n~~~','md').every(x=>x.kind==='code'));
});

test('drama context crosses consecutive PDF pages, never a gap or an unrelated chapter',()=>{
 const model=(n:number,prefix='')=>buildTextStructure([section('第一幕：车站的钟',0),
  section(prefix+'第二场　站台\n（汽笛声。）\n林青：车来了。',n)],'','pdf');
 assert.equal(model(1).blocks.at(-1)?.role,'speech');
 assert.equal(model(1).outline.length,2);
 assert.equal(model(2).outline.length,1);
 assert.ok(!model(1,'第二章：冬天\n').blocks.at(-1)?.role);
 const structure=[0,1].map(paragraph=>({paragraph,kind:'paragraph' as const,group:'p1:'+paragraph,pdfBox:[paragraph?.65:.12,.1,.3,.04]}));
 for(const format of ['pdf','epub']){
  const {blocks}=buildTextStructure([{...section('主持人：何时出发？\n林青：就在今天。'),structure}],'',format);
  assert.ok(blocks.every(x=>!x.role));
 }
});

test('detached question and quoted chapter names form one heading without taking the opening prose',()=>{
 for(const format of ['txt','pdf']){
  for(const name of ['为什么要等到天亮？','《潮汐表》']){
   const lines=['第二章',name,'','雨停以后，屋檐上还有水珠。'];
   const {blocks,outline}=buildTextStructure([section(lines.join('\n'))],'',format);
   assert.deepEqual(outline.map(h=>[h.label,h.paragraph]),[['第二章 '+name,0]]);
   assert.deepEqual(blocks.map(b=>b.text),lines.filter(Boolean));
   assert.equal(blocks[0].group,blocks[1].group);
   assert.equal(blocks[2].kind,'paragraph');
  }
  for(const body of ['为什么要等到天亮？\n他没有回答。','“为什么要等到天亮？”\n\n他说。','\n《潮汐表》\n\n另起一段。']){
   const blocks=source('第二章\n'+body,format);
   assert.notEqual(blocks[0].group,blocks[1].group);
  }
 }
 const structure=[{paragraph:0,pdfBox:[.12,.15,.25,.02]},{paragraph:1,pdfBox:[.58,.15,.29,.02]}];
 const {blocks}=buildTextStructure([{...section('第三章\n《潮汐表》\n\n窗外的海面很平静。'),structure}],'','pdf');
 assert.notEqual(blocks[0].group,blocks[1].group);
});

test('EPUB plain reading distinguishes nested titles and avoids miniature paragraphs in financial prose',()=>{
 const lines=['第二节 经营相关资产','官样文章4：内部控制','建议同上。','本节要点','这一节中介绍投资者如何分辨报告中的现金流量和营业收入。','年度实际可分配的利润为15，136，639，784.35元。'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:paragraph===0?'heading' as const:'paragraph' as const,
  level:paragraph===0?2:undefined,firstIndent:2,fontScale:[1,1,1,1,.8,1.18][paragraph]}));
 const {blocks,outline}=buildTextStructure([{n:3,title:'资产',text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(outline.map(x=>x.label),[lines[0],lines[1],lines[3]]);
 assert.ok(blocks[0].fontScale!>blocks[1].fontScale!&&blocks[1].fontScale!>blocks[2].fontScale!);
 assert.equal(blocks[3].weight,700);
 assert.deepEqual(blocks.slice(-2).map(b=>b.fontScale),[1,1]);
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('EPUB downloaded heading keeps its source address and separates the printed chapter marker only once',()=>{
 const lines=['海风的方向','第三章','海风的','方向','这是一段独立的文字，交代了故事发生的时间和地点。','第一节　出海之前','我们出发了。'];
 const structure=lines.slice(1).map((_,i)=>({paragraph:i+1,kind:i<3?'heading' as const:'paragraph' as const,
  group:i<3?'e3:0':'e3:'+i,level:i<3?2:undefined,separator:i===1?'\n':undefined}));
 const {blocks,outline}=buildTextStructure([{n:3,title:'海风的方向',text:lines.join('\n'),structure}],'','epub');
 assert.ok(blocks[0].hidden);
 assert.equal(blocks[1].chapterPrefix,3);
 assert.equal(blocks[2].group,blocks[3].group);
 assert.equal(blocks[2].separator,' ');
 assert.ok(blocks[4].indent);
 assert.ok(blocks[5].sectionHeading);
 assert.deepEqual(outline.map(x=>[x.paragraph,x.label]),[[1,'第三章 海风的方向'],[5,'第一节　出海之前']]);
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('EPUB old phone cache hides a repeated quotation only if its paragraphs match exactly',()=>{
 const lines=['天色将晚，船队一直沿着','    昨晚标好的航线回港。','风平。浪静。','风平。','浪静。','好天气。'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:paragraph===2?'quote' as const:'paragraph' as const,fontScale:1}));
 const read=(text:string)=>buildTextStructure([{n:2,title:'',text,structure}],'','epub').blocks;
 const blocks=read(lines.join('\n'));
 assert.equal(blocks[0].group,blocks[1].group);
 assert.equal(blocks[1].hiddenPrefix,4);
 assert.ok(blocks[2].hidden);
 assert.equal(blocks[3].kind,'quote');
 assert.equal(blocks[4].separator,'\n');
 assert.equal(blocks[5].kind,'paragraph');
 assert.deepEqual(blocks.map(b=>[b.paragraph,b.text]),lines.map((s,i)=>[i,s]));
 const distinct=read(lines.join('\n').replace('风平。浪静。','风平。天晴。').replace('沿着\n','沿着\n\n'));
 assert.notEqual(distinct[0].group,distinct[1].group);
 assert.ok(!distinct[2].hidden);
 assert.equal(distinct[3].kind,'paragraph');
});

test('EPUB list numbers use a common gutter across nested items without editing the text',()=>{
 const lines=['选择观测点','早晚各记录一次','记录天气','10. 原文已有序号'];
 const structure=['9.','◦','10.','11.'].map((marker,paragraph)=>({paragraph,kind:'list' as const,marker,listDepth:paragraph===1?1:0}));
 const {blocks}=buildTextStructure([{n:0,title:'',text:lines.join('\n\n'),structure}],'','epub');
 assert.deepEqual(blocks.map(b=>b.text),lines);
 assert.deepEqual(blocks.map(b=>b.marker),['9.','◦','10.',undefined]);
 assert.ok(blocks[0].numbering);
 assert.equal(blocks[0].numbering.column,blocks[2].numbering?.column);
 assert.notEqual(blocks[0].numbering.column,blocks[1].numbering?.column);
 assert.equal(blocks[3].numbering?.end,3);
});

test('EPUB grouped figure labels and credits are secondary text; prose cross-references remain body',()=>{
 const lines=['图 5-1','海湾风向与潮汐变化','资料来源：沿岸观测站。','图 5-1 显示了不同时间的风向变化','海湾记录手稿'];
 const structure=lines.map((_,paragraph)=>({paragraph,group:paragraph<2?'label':'line'+paragraph,
  kind:'paragraph' as const,caption:paragraph===4,indent:true,fontScale:1}));
 const {blocks}=buildTextStructure([{n:2,title:'',text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.map(b=>b.role),['caption','caption','note',undefined,'caption']);
 assert.equal(blocks[0].align,'center');
 assert.ok(blocks[2].noteLead);
 assert.equal(blocks[3].indent,true);
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('section number and short title have a natural break without changing the source or the directory',()=>{
 for(const [format,line] of [['txt','第一节　雾中的渡口'],['pdf','第一節　霧中的渡口'],['epub','第一节  雾中的渡口'],['md','### **第一节　雾中的渡口**']]){
  const structure=format==='epub'?[{paragraph:0,kind:'heading' as const,level:3}]:undefined;
  const {blocks,outline}=buildTextStructure([{n:5,title:'',text:line+'\n\n清晨的渡口还没有船。',structure}],'',format);
  const title=blocks[0];
  assert.ok(title.sectionGap,format);
  const [cut,body]=title.sectionGap;
  assert.equal(title.text,line);
  assert.match(line.slice(0,cut),/第一[节節]$/u);
  assert.match(line.slice(cut,body),/^\s+$/u);
  assert.match(line.slice(body),/^[雾霧]中的渡口/u);
  assert.deepEqual(outline.map(o=>[o.section,o.paragraph,o.level]),[[5,0,3]]);
  assert.equal(blocks[1].sectionGap,undefined);
 }
});

test('indexed EPUB title duplicates, conversion fragments and definition leads preserve the visible heading anchor',()=>{
 const title='第二节　港口的变化';
 const lines=[title,title,'潮差，是指相邻高低潮的水位差。','如果这样，是因为我们还没有等到退潮。','div>'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'e9:'+paragraph}));
 const {blocks,outline}=buildTextStructure([{n:9,title,text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.filter(b=>!b.hidden).map(b=>b.text),lines.slice(1,4));
 assert.deepEqual(outline.map(o=>[o.label,o.paragraph]),[[title,1]]);
 assert.ok(blocks[1].weight!>=700);
 assert.equal(blocks[2].noteLead,2);
 assert.equal(blocks[3].noteLead,undefined);
 const normal=buildTextStructure([{n:9,title,text:'示例\n示例\ndiv>',structure}],'','epub');
 assert.ok(normal.blocks.every(b=>!b.hidden));
});

test('EPUB preserves short subheads and repeated definitions without promoting quotations or connective clauses',()=>{
 const lines=['“潮汐”的基本概念','观察海面的高度随时刻变化，记录各次涨落。','（一）潮差','根据测站记录计算。','“潮差”','潮位和潮差均有记录。潮位，是水面的高度；潮差，是高低潮的水位差。如果这样，是因为我们刚刚涨潮。','海风吹过。潮期是指两次高潮的间隔。'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'e9:'+paragraph}));
 const {blocks}=buildTextStructure([{n:9,title:'沿岸',text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.filter(b=>b.heading).map(b=>[b.paragraph,b.weight]),[[0,700],[2,700]]);
 assert.deepEqual(blocks.flatMap(b=>b.termRanges?.map(([a,z])=>b.text.slice(a,z))??[]),['潮位','潮差','潮期']);
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('EPUB printed contents do not add navigation links back to the contents page',()=>{
 const lines=['目录','目　录','第一章　海岸','第一节　潮汐','第二章　河流'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'e1:'+paragraph}));
 const {blocks,outline}=buildTextStructure([{n:1,title:'目录',text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.filter(b=>!b.hidden).map(b=>b.text),lines.slice(1));
 assert.equal(blocks[2].weight,700);
 assert.ok(blocks[3].insetStart!>0);
 assert.ok(!outline.some(o=>o.label.includes('章')||o.label.includes('节')));
});

test('EPUB unit captions keep their own source offsets and stay out of navigation',()=>{
 const lines=['一、各地降水统计（单位：毫米）','表2 水位变化（计量单位：米）','价格如何换算（单位：元）','二、读表方法（单位不同）'];
 const structure=lines.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'e5:'+paragraph,firstIndent:2,fontScale:1.2,align:'justify' as const}));
 const {blocks,outline}=buildTextStructure([{n:5,title:'实测',text:lines.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.map(b=>b.tableUnit===undefined?null:b.text.slice(b.tableUnit)),['（单位：毫米）','（计量单位：米）',null,null]);
 assert.equal(blocks[0].role,'caption');
 assert.equal(blocks[0].firstIndent,0);
 assert.ok(!outline.some(o=>o.label.includes('毫米')));
 assert.deepEqual(blocks.map(b=>b.text),lines);
});

test('PDF chapter references flow across physical rows even with a false positive font hint',()=>{
 for(const opening of ['第6章和第7章主要介绍了指数基金投资入门知识和投资技','第八章至第十章分别讲解关于投资的技','第 ８ 章 主要介绍了具体操作的技']){
  const text=opening+'\n巧，下一章会讲到定投。\n第9章 介绍信的写法';
  for(const structure of [undefined,[{paragraph:0,kind:'heading' as const,align:'center' as const,weight:800,fontScale:1.55,group:'p6:0'}]]){
   const {blocks,outline}=buildTextStructure([{n:6,title:'',text,structure}],'','pdf');
   assert.equal(blocks[0].kind,'paragraph');
   assert.equal(blocks[0].group,blocks[1].group);
   assert.deepEqual(outline.map(o=>o.label),['第9章 介绍信的写法']);
  }
 }
});

test('legacy EPUB diagnostics and incomplete indexes do not become headings or duplicate body text',()=>{
 const message='This page contains the following errors:\n\nBelow is a rendering of the page up to the first error.';
 const title='第二节　潮汐的影响';
 const text=[title,title,'（3）潮汐往往会对海面产生很大影�','本节要点','�。','div>'].join('\n');
 const {blocks}=buildTextStructure([{n:0,title:'',text:message},{n:1,title,text},{n:2,title:'',text:'示例：\n'+message}],'','epub');
 assert.ok(blocks[0].missing);
 assert.deepEqual(blocks.filter(b=>!b.hidden&&b.section===1).map(b=>b.text),[title,'（3）潮汐往往会对海面产生很大影…。','本节要点']);
 assert.equal(blocks.find(b=>b.text===title&&!b.hidden)?.weight,700);
 assert.deepEqual(blocks.filter(b=>b.epubSummary).map(b=>b.text),['本节要点']);
 assert.ok(blocks.filter(b=>b.section===2).every(b=>!b.hidden&&!b.missing));
});
test('EPUB image anchors preserve paragraph numbers and numbered table leads respect reader size',()=>{
 const labels=['查询后如图所示。','图1-1　查询结果','1.应收账款按种类披露：','2.按组合计提坏账准备应收款项：'];
 const structure=labels.map((_,paragraph)=>({paragraph,kind:'paragraph' as const,group:'e8:'+paragraph,
  fontScale:1.44,align:'justify' as const,indent:true,
  imagesBefore:paragraph===1?['OPS/diagram.jpg']:paragraph===3?['OPS/table.jpg','OPS/detail.jpg']:undefined,
  imagesAfter:paragraph===3?['OPS/end.png']:undefined}));
 const {blocks}=buildTextStructure([{n:8,title:'',text:labels.join('\n'),structure}],'','epub');
 assert.deepEqual(blocks.map(b=>b.epubImage??b.paragraph),[0,'OPS/diagram.jpg',1,2,'OPS/table.jpg','OPS/detail.jpg',3,'OPS/end.png']);
 assert.equal(new Set(blocks.map(b=>b.paragraph)).size,blocks.length);
 assert.deepEqual(blocks.filter(b=>!b.epubImage).map(b=>b.text),labels);
 assert.equal(blocks[2].role,'caption');
 assert.equal(blocks[3].fontScale,1);
 assert.equal(blocks[6].fontScale,1);
});
