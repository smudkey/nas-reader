import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildTextStructure,type StructureHint} from '../src/textStructure.ts';
import {collectTypography} from '../src/bookTypography.ts';

const prose='在不同的季节里，河流的流向与水位都会发生变化，需要结合沿岸的地形来观察。';
const labels=['山间的雨水','融雪与河流','入海的支流','平原的湖泊'];
function sample(format:string){
 return labels.map((label,n)=>{
  const rows=[label,prose.repeat(2),'1.记录水位：','2.测量水温：','3.记录时间','图1-1 水流方向'];
  const structure:StructureHint[]=rows.map((_,paragraph)=>({
   paragraph,group:(format==='epub'?'e':'p')+n+':'+paragraph,kind:'paragraph',
   fontScale:paragraph===0?1.12:1,weight:paragraph===0?700:400,
   ...(paragraph===5?{caption:true}:{})
  }));
  return {n,title:'',text:rows.join('\n'),structure};
 });
}
for(const format of ['epub','pdf']){
 test(format+' learns from the whole book; a window cannot train itself or change source coordinates',()=>{
  const sections=sample(format),before=structuredClone(sections);
  const stats=collectTypography(sections,format);
  const partial=sections.map(s=>s.n===2?s:{n:s.n,text:'',title:'',unloaded:true});
  const full=buildTextStructure(sections,'',format).blocks.filter(b=>b.section===2);
  const window=buildTextStructure(partial,'',format,stats).blocks;
  assert.deepEqual(window,full);
  assert.equal(window[0].kind,'heading');
  assert.equal(window[0].weight,700);
  assert.equal(window[4].kind,'list');
  assert.equal(window[4].fontScale,1);
  assert.equal(window[5].role,'caption');
  assert.deepEqual(window.map(b=>b.paragraph),[0,1,2,3,4,5]);
  assert.deepEqual(window.map(b=>b.text),sections[2].text.split('\n'));
  assert.deepEqual(sections,before);
  const isolated=buildTextStructure(partial,'',format).blocks;
  assert.equal(isolated[4].kind,'paragraph');
  if(format==='epub')assert.notEqual(isolated[0].kind,'heading');
 });
}
test('explanatory numbered subsections override a repeated list style but not adjacent entries',()=>{
 const sections=sample('epub');
 const lines=['1.净利润',prose,'2.盈余公积金',prose,'3.一般风险准备',prose];
 sections.push({n:4,title:'',text:lines.join('\n'),structure:lines.map((_,paragraph)=>({
  paragraph,kind:'paragraph',fontScale:1,group:'e4:'+paragraph,
 }))});
 const {blocks}=buildTextStructure(sections,'','epub');
 assert.deepEqual(blocks.filter(b=>b.section===4&&b.heading).map(b=>b.text),[lines[0],lines[2],lines[4]]);
 assert.equal(blocks[2].kind,'list');
});
test('only infer an unnumbered caption next to an image and with a recurring caption style',()=>{
 const sections=sample('epub');
 for(const row of sections){
  Object.assign(row.structure[5],{fontScale:.85,align:'center',imagesBefore:['images/diagram.jpg']});
 }
 const last=sections[3];
 last.text=last.text.replace('图1-1 水流方向','上游与下游');
 delete last.structure[5].caption;
 const identify=()=>buildTextStructure(sections,'','epub').blocks.at(-1)?.role;
 assert.equal(identify(),'caption');
 delete last.structure[5].imagesBefore;
 assert.notEqual(identify(),'caption');
});
test('one repeated running label, a title in a single section and explicit markup are not style training',()=>{
 const sections=sample('epub');
 for(const s of sections)s.text=s.text.replace(labels[s.n],'相同的短行');
 const blocks=buildTextStructure(sections,'','epub').blocks;
 assert.ok(blocks.filter(b=>b.paragraph===0).every(b=>!b.heading));
 const original=sample('epub');
 original[3].structure[0].kind='quote';
 original[3].structure[4].kind='heading';
 original[3].structure[4].level=2;
 const result=buildTextStructure(original,'','epub').blocks.filter(b=>b.section===3);
 assert.equal(result[0].kind,'quote');
 assert.equal(result[4].kind,'heading');
});
test('two nested body scales normalize while a distinct publisher heading retains its hierarchy',()=>{
 const sections=labels.map((title,n)=>{
  const text=[title,prose.repeat(3),'普通短段'].join('\n');
  const structure:StructureHint[]=[{paragraph:0,kind:'heading',level:2,fontScale:1.55},
   ...[1,2].map(paragraph=>({paragraph,kind:'paragraph' as const,indent:true,fontScale:n%2?1.2:1.44}))];
  return {n,title,text,structure};
 });
 const {blocks}=buildTextStructure(sections,'','epub');
 for(const b of blocks){
  if(b.paragraph===0)assert.ok(b.heading&&b.fontScale!>1.2);
  else assert.equal(b.fontScale,1);
 }
});
