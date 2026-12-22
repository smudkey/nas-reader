import {printedLineRelation} from './pdfFlow.ts';
import type {StructuredTextBlock,StructureHint} from './textStructure';

const closing:Record<string,string>={'“':'”','「':'」','『':'』'};
const speaker=/[\u3400-\u9fff](?:说|问|答|喊|叫|道|回应|回答|嘱咐|叮嘱|提醒|补充)(?:道|了句|了一句)?[：:]$/u;

// A physical newline in a printed novel need not be a new speaker. Require
// the matching close within a bounded run before changing any group. A
// repeated opening quote starts a new turn, including multi-paragraph speech.
export function flowDialogue(blocks:StructuredTextBlock[],start:number,format:string,
 hints:Map<number,StructureHint>,breaks:Set<number>){
  if(format==='md'){keepExchanges(blocks,start,breaks);return;}
  if(format!=='txt'&&format!=='pdf')return;
  const eligible=(b:StructuredTextBlock)=>{
    if(b.kind!=='paragraph'||b.hidden||b.missing||b.figure||b.contents||
       b.role&&b.role!=='dialogue'||b.insetStart||b.firstIndent||b.align&&b.align!=='justify'&&b.align!=='start'&&b.align!=='left')return false;
    const hint=hints.get(b.paragraph);
    return !hint||format==='pdf'&&!hint.pdfSplit&&(!hint.group||/^p\d+:\d+$/u.test(hint.group));
  };
  const adjacent=(index:number)=>{
    const a=blocks[index-1],b=blocks[index],hint=hints.get(b.paragraph);
    if(!eligible(b)||breaks.has(b.paragraph)||/^\s/u.test(b.text)||b.separator==='\n'||
       hint?.joinPrevious===false||hint?.indent||(hint?.spaceBefore??b.spaceBefore??0)>.7||
       Math.abs((a.fontScale??1)-(b.fontScale??1))>=.1)return false;
    const relation=printedLineRelation(hints.get(a.paragraph),hint);
    return relation!=='separate'&&relation!=='indent';
  };
  for(let i=start;i<blocks.length;i++){
    const first=blocks[i];
    if(!eligible(first)||i>start&&blocks[i-1].group===first.group)continue;
    const line=first.text.trim();
    const cue=line.length<=64&&speaker.test(line);
    const quote=cue?i+1:i;
    if(cue&&(quote>=blocks.length||!adjacent(quote)))continue;
    const opening=cue?blocks[quote].text:line;
    const mark=closing[opening[0]];
    if(!mark||/[\t|]/u.test(opening))continue;
    let end=quote,length=opening.length;
    while(!blocks[end].text.includes(mark)&&end+1<blocks.length&&end-quote<7&&length<=600){
      const next=blocks[end+1];
      if(!adjacent(end+1)||closing[next.text[0]]||/[\t|]/u.test(next.text))break;
      length+=next.text.length;
      end++;
    }
    if(!blocks[end].text.includes(mark))continue;
    // A reporting clause set off by commas belongs to the same turn.
    // Do not infer this across a full stop or a new speaker paragraph.
    if(end+2<blocks.length&&/，[”」』]\s*$/u.test(blocks[end].text)&&
       /^[\u3400-\u9fff]{1,9}(?:说|问|回答|笑道|说道)，\s*$/u.test(blocks[end+1].text)&&
       blocks[end+2].text.startsWith(opening[0])&&blocks[end+2].text.includes(mark)&&
       adjacent(end+1)&&adjacent(end+2))end+=2;
    const last=blocks[end];
    if(last.group===blocks[end+1]?.group||!cue&&first.role!=='dialogue'&&
       !/[。？！…，、,!?]/u.test(opening)&&!/[。？！…，、,!?]/u.test(last.text))continue;
    for(let n=i;n<=end;n++){
      const part=blocks[n];
      part.group=first.group;
      part.role='dialogue';
      part.align='justify';
      part.indent=hints.get(first.paragraph)?.indent??true;
    }
    i=end;
  }
  for(let i=start;i<blocks.length;i++){
    const b=blocks[i],next=blocks[i+1];
    if(b.role==='dialogue'&&eligible(b)){
      if(next?.role==='credit')continue;
      b.spaceAfter=next?.role==='dialogue'&&!breaks.has(next.paragraph) ? .26 : .48;
    }else if(!b.role&&eligible(b)&&!hints.has(b.paragraph)&&/^[\u3400-\u9fff]{1,6}[。！？]$/u.test(b.text.trim())&&
       (i>start&&blocks[i-1].role==='dialogue'&&!breaks.has(b.paragraph)||
        next?.role==='dialogue'&&!breaks.has(next.paragraph))){
      b.indent=true;b.spaceAfter=.48;
    }
  }
  keepExchanges(blocks,start,breaks);
}

function keepExchanges(blocks:StructuredTextBlock[],start:number,breaks:Set<number>){
  for(let i=start;i+1<blocks.length;i++){
    const a=blocks[i],b=blocks[i+1];
    if(a.role!=='dialogue'||b.role!=='dialogue'||breaks.has(b.paragraph)||
       a.group===b.group||blocks[i-1]?.group===a.group||blocks[i+2]?.group===b.group)continue;
    if(a.text.length<=24&&b.text.length<=24&&/[？?][”」』]\s*$/u.test(a.text)&&
       !/[？?][”」』]\s*$/u.test(b.text))a.keepReply=true;
  }
}
