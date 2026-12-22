import type {StructuredTextBlock,StructureHint} from './textStructure';
import {decimalRank} from './textNumbering.ts';
import {printedLineRelation} from './pdfFlow.ts';

// Printed quizzes sometimes span two physical pages. Only consecutive
// short options following an actual question override inferred subheads.
export function stylePdfChoices(blocks:StructuredTextBlock[]){
 const option=(b?:StructuredTextBlock)=>{
  if(!b||!b.numbering||b.role||b.figure||b.bookRow||b.hidden||b.contents||b.study||b.sourceOffset||
     b.kind!=='list'&&!(b.heading&&b.level===4))return;
  return /^\s*[（(]([1-9])[）)]\s*[^。；！？\n]{1,34}$/u.exec(b.text)?.[1];
 };
 for(let i=1;i<blocks.length-1;i++){
  const q=blocks[i-1];
  if(q.kind!=='paragraph'||q.figure||q.contents||q.role||q.study||q.hidden||q.bookRow||
     !/[？?]$/u.test(q.text.trim())||blocks[i].section>q.section+1||option(blocks[i])!=='1')continue;
  let end=i+1;
  while(end<blocks.length&&blocks[end].section<=q.section+1&&option(blocks[end])===String(end-i+1))end++;
  if(end-i<2)continue;
  let first=i-1;
  while(first>0&&i-first<3&&blocks[first-1].group===q.group&&blocks[first-1].section===q.section&&
        !/^[◎●]/u.test(blocks[first-1].text.trim()))first--;
  if(blocks.slice(first,i).some(b=>b.role||b.figure||b.study||b.bookRow||b.kind!=='paragraph')||
     blocks.slice(first,i).reduce((n,b)=>n+b.text.length,0)>90)continue;
  const group='quiz:'+q.section+':'+blocks[first].paragraph;
  for(let j=first;j<i;j++)Object.assign(blocks[j],{role:'question',group,weight:650,align:'start',
   indent:false,firstIndent:0,spaceBefore:.6,spaceAfter:.24});
  for(let j=i;j<end;j++){
   Object.assign(blocks[j],{kind:'list',heading:undefined,level:undefined,bookRow:'choice',weight:400,
    fontScale:1,align:'start',indent:false,firstIndent:0,spaceBefore:0,spaceAfter:j===end-1 ? .52 : .14});
   blocks[j].numbering!.column={em:2.9};
  }
  i=end-1;
 }
}

// A question mark normally excludes prose from the outline. Restore only
// numbered subheads followed by explanatory text, not a row of exercises.
function questionRank(b?:StructuredTextBlock){
  if(!b||b.text.length>54)return;
  const text=b.text.trim();
  if(!/[？?]$/u.test(text))return;
  const body=text.slice(0,-1);
  if(/[。？！?!；;…]|\.{2}/u.test(body))return;
  if(/^[一二三四五六七八九十百]{1,5}、\s*\p{L}.{1,32}$/u.test(body))return 3;
  if(/^[（(][一二三四五六七八九十百]{1,5}[）)]\s*\p{L}.{1,32}$/u.test(body))return 4;
  return decimalRank(body);
}

// Match the printed label, including optional Markdown emphasis, without
// changing the source characters counted by selections and highlights.
const label=/^[ \t　]{0,4}(\*\*|__)?(问答题|问题|問題|问|問|例题|例題|解答|回答|答案|解析|答|解|Question|Answer|Q|A)([ 　]?[0-9０-９一二三四五六七八九十]{1,3})?[ 　]?(?:[：:]\1|\1[：:])([ \t　]*)(?=\S)/iu;
function marker(b:StructuredTextBlock){
  const m=label.exec(b.text.slice(0,48));
  if(!m||m[1]&&!b.markdown)return;
  const name=m[2].toLowerCase();
  const question=/^(?:问|問|例|q)/u.test(name);
  const family=/^[qa]/u.test(name)?'english':/^(?:例|解析|解$)/u.test(name)?'exercise':'chinese';
  const end=m[0].length-m[4].length;
  const printed=m[0].trim().replace(/\*\*|__/gu,'');
  let width=0;
  for(const c of printed){
    if(c===' '||c===':')width+=.35;
    else if(/[a-z0-9]/u.test(c))width+=.56;
    else if(/[A-Z]/u.test(c))width+=.78;
    else width++;
  }
  return {question,family,name,id:m[3]?.trim().normalize('NFKC'),end,body:m[0].length,width:width+(family==='english' ? .38 : .18)};
}

export function styleQuestions(blocks:StructuredTextBlock[],start:number,format:string,
 hints:Map<number,StructureHint>,headingStyle:(rank:number)=>Partial<StructuredTextBlock>){
  if(!['txt','pdf','md'].includes(format))return;
  const eligible=(b?:StructuredTextBlock)=>{
    if(!b||b.kind!=='paragraph'||b.hidden||b.role||b.contents||b.figure||b.noteKey||
       b.markdown?.row||b.marker||b.missing||b.align==='right'||b.align==='end')return false;
    const hint=hints.get(b.paragraph);
    return !hint||format==='pdf'&&!hint.pdfSplit&&(!hint.group||/^p\d+:\d+$/u.test(hint.group));
  };
  const separated=(a:StructuredTextBlock,b:StructuredTextBlock)=>
    printedLineRelation(hints.get(a.paragraph),hints.get(b.paragraph))==='separate';
  for(let i=start;i<blocks.length;i++){
    const first=blocks[i];
    if(!eligible(first))continue;
    const rank=format!=='md'&&questionRank(first);
    if(rank){
      const before=blocks[i-1]?.text==='\r'?i-2:i-1;
      const next=blocks[blocks[i+1]?.text==='\r'?i+2:i+1];
      if((before<start||!questionRank(blocks[before])&&first.group!==blocks[before].group)&&
         next&&eligible(next)&&!questionRank(next)&&next.text.trim().length>=8&&
         first.group!==next.group&&!separated(first,next)&&!hints.get(first.paragraph)?.joinPrevious){
        // Keep existing numeric TOC levels (4.1 = level 2), but use
        // subhead proportions so the question cannot rival a chapter.
        Object.assign(first,headingStyle(Math.max(3,rank)),{kind:'heading',heading:true,level:rank,align:'start',firstIndent:0});
      }
      continue;
    }
    const q=marker(first);
    if(!q?.question)continue;
    // Allow a wrapped question spanning a few physical rows. A new
    // paragraph, different column, or unpaired label ends the search.
    let j=i+1;
    while(j<blocks.length&&j-i<5&&blocks[j].group===first.group&&eligible(blocks[j])&&
          !marker(blocks[j])&&!separated(blocks[j-1],blocks[j]))j++;
    const last=j-1;
    if(blocks[j]?.text==='\r')j++;
    const reply=blocks[j];
    if(!eligible(reply)||separated(blocks[last],reply))continue;
    const a=marker(reply);
    if(!a||a.question||(q.id&&a.id&&q.id!==a.id))continue;
    if((q.family==='english')!==(a.family==='english'))continue;
    if(q.family==='exercise'&&!/^(解|解答|解析|答案)$/u.test(a.name))continue;
    if(q.family==='chinese'&&a.name==='解')continue;
    let end=j+1;
    while(end<blocks.length&&blocks[end].group===reply.group&&eligible(blocks[end])&&!marker(blocks[end]))end++;
    const column={em:Math.max(q.width,a.width)};
    for(const [from,to,m] of [[i,last+1,q],[j,end,a]] as const){
      const group='s'+first.section+':qa'+blocks[from].paragraph;
      const question=from===i;
      for(let n=from;n<to;n++){
        const part=blocks[n];
        part.role=question?'question':'answer';
        part.group=group;
        part.indent=false;part.firstIndent=0;part.align='start';
        part.spaceBefore=question ? .6 : 0;part.spaceAfter=question ? .18 : .6;
        part.numbering={column,end:n===from?m.end:0,body:n===from?m.body:0};
        if(n===from&&part.markdown)delete part.markdown.hardBreakBefore;
      }
    }
    i=end-1;
  }
}
