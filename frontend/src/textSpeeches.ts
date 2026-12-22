import type {StructuredTextBlock,StructureHint} from './textStructure';
import {printedLineRelation} from './pdfFlow.ts';

export const sceneTitle=/^第[ 　]*[零〇一二三四五六七八九十百两0-9０-９]{1,5}[ 　]*[场場](?:[ 　:：—–-]+[^\n。！？；，,…\.]{1,32})?$/u;
const act=/^第[ 　零〇一二三四五六七八九十百千万两0-9０-９]{1,20}幕/u;
const presenter=/^(?:主持人|主持|记者|記者|采访者|採訪者|访谈者|受访者|嘉宾|嘉賓|旁白|解说员|听众|观众|Host|Guest|Interviewer|Moderator)$/iu;
const fields=/^(?:作者|译者|编者|出版社|出版时间|时间|地点|人物|角色|标题|书名|日期|姓名|地址|电话|邮箱|单位|价格|金额|收入|支出|成本|利率|收益|本金|数量|摘要|结论|问题|答案|回答|备注|说明|来源|示例|例如|理由|原因|结果|小结|注意|提示|资料来源|附注|合计|总计|问|答|[甲乙丙丁]方)$/u;
const named=/^[ \t　]{0,3}(\*\*|__)?(\p{Script=Han}{1,6}|Host|Guest|Interviewer|Moderator)(?:[：:]\1|\1[：:])([ \t　]*)/iu;

function label(b:StructuredTextBlock){
  const source=b.text.slice(0,b.text.length-(b.hiddenSuffix??0));
  const m=named.exec(source.slice(0,32));
  if(!m||(m[1]&&!b.markdown)||fields.test(m[2])||/(?:说道|问道|答道|说|喊道)$/u.test(m[2]))return;
  const name=m[2],body=m[0].length,end=body-m[3].length;
  const width=Array.from(name).length*(/[a-z]/iu.test(name) ? .6 : 1);
  const delimiter=m[1]?m[0].indexOf(m[1]):undefined;
  return {name,body,end,delimiter,detached:body===source.length,em:width+(/：/u.test(m[0])?1.18:.78)};
}
type Turn=NonNullable<ReturnType<typeof label>>&{first:number;last:number};

function separate(b:StructuredTextBlock){
  if(b.markdown)delete b.markdown.hardBreakBefore;
  if(b.separator==='\n')delete b.separator;
}

// A colon alone is not a speaker. Outside a play, require an interview
// role or a recurring alternating exchange, never just two arbitrary fields.
function layoutTurns(blocks:StructuredTextBlock[],turns:Turn[],play:boolean){
  if(!turns.length)return;
  if(!play){
    const different=turns.some(t=>t.name!==turns[0].name);
    const exchange=turns.some((t,i)=>i>=2&&t.name===turns[i-2].name&&t.name!==turns[i-1].name);
    if(!different||(!turns.some(t=>presenter.test(t.name))&&
      !(exchange&&turns.some(t=>/[？?][”」』]?\s*$/u.test(blocks[t.last].text)))))return;
  }
  const column={em:turns.reduce((n,t)=>Math.max(n,t.em),0)};
  for(let i=0;i<turns.length;i++){
    const t=turns[i],next=turns[i+1],head=blocks[t.first];
    separate(head);
    if(t.detached)separate(blocks[t.first+1]);
    // In Chinese transcripts the closing ** often touches the next Han
    // character. Only hide that pair for a confirmed speaker if Markdown
    // left the delimiters literal. The original source offsets still count.
    if(t.delimiter!==undefined&&head.markdown&&!head.markdown.runs.some(r=>r.from<t.end)){
      const open=t.delimiter,close=head.text.lastIndexOf(head.text.slice(open,open+2),t.end-2);
      head.markdown.runs.unshift({from:open,to:open+2,hidden:true},{from:close,to:close+2,hidden:true});
    }
    if(next&&next.first===t.last+1&&t.first===t.last&&next.first===next.last&&
       head.text.length<=30&&blocks[next.first].text.length<=32&&/[？?]\s*$/u.test(head.text)&&
       !/[？?]\s*$/u.test(blocks[next.first].text))head.keepReply=true;
    for(let n=t.first;n<=t.last;n++){
      const b=blocks[n];
      b.group='s'+head.section+':speech'+head.paragraph;
      b.role='speech';b.indent=false;b.firstIndent=0;b.align='start';
      b.spaceBefore=0;b.spaceAfter=.42;
      b.numbering={column,end:n===t.first?t.end:0,body:n===t.first?t.body:0};
    }
  }
}

export function styleSpeeches(blocks:StructuredTextBlock[],start:number,format:string,
 hints:Map<number,StructureHint>,breaks:Set<number>,play:boolean):boolean{
  if(format!=='txt'&&format!=='pdf'&&format!=='md')return false;
  const eligible=(b:StructuredTextBlock)=>{
    if(b.hidden||b.role||b.figure||b.contents||b.noteKey||b.study||b.markdown?.row||
       b.missing||b.sourceOffset||b.marker)return false;
    const hint=hints.get(b.paragraph);
    return !hint||format==='pdf'&&!hint.pdfSplit&&(!hint.group||/^p\d+:\d+$/u.test(hint.group));
  };
  const turns:Turn[]=[];
  const flush=()=>{layoutTurns(blocks,turns,play);turns.length=0;};
  for(let i=start;i<blocks.length;i++){
    const b=blocks[i],hint=hints.get(b.paragraph);
    if(b.hidden&&b.text==='\r')continue;
    if(b.chapter||b.heading&&b.level===1){
      flush();
      play=act.test(b.text.slice(b.hiddenPrefix??0).replace(/^(?:\*\*|__)/u,'').trimStart());
      continue;
    }
    if(!eligible(b)){flush();continue;}
    const short=play&&b.text.length<=90?b.text.slice(b.hiddenPrefix??0,b.text.length-(b.hiddenSuffix??0)).trim():'';
    if(short&&sceneTitle.test(short)&&(b.kind==='paragraph'||b.heading)){
      flush();separate(b);
      Object.assign(b,{kind:'heading',heading:true,sectionHeading:true,level:b.heading&&format==='md'?b.level:3,
        group:'s'+b.section+':scene'+b.paragraph,align:'center',indent:false,firstIndent:0,
        fontScale:1.16,spaceBefore:1,spaceAfter:.48});
      continue;
    }
    if(b.kind!=='paragraph'){flush();continue;}
    if(short&&/^(?:（[^（）]+）|\([^()]+\))$/u.test(short)){
      flush();separate(b);
      Object.assign(b,{role:'direction',group:'s'+b.section+':direction'+b.paragraph,
        indent:false,firstIndent:0,align:'start',fontScale:.92,spaceBefore:.38,spaceAfter:.48});
      continue;
    }
    const previous=turns.at(-1);
    if(previous&&hint&&printedLineRelation(hints.get(blocks[previous.last].paragraph),hint)==='separate')flush();
    const prefix=label(b);
    if(prefix){
      // A printed speaker label can occupy its own source row. Never
      // attach it to a new scene, another speaker, or a different column.
      if(prefix.detached){
        const next=blocks[i+1],nextHint=next&&hints.get(next.paragraph);
        if(!next||next.kind!=='paragraph'||!eligible(next)||breaks.has(next.paragraph)||
           nextHint?.joinPrevious===false||printedLineRelation(hint,nextHint)==='separate'||
           label(next)||sceneTitle.test(next.text.trim())||/^\s*[（(]/u.test(next.text)){
          flush();continue;
        }
      }
      const last=prefix.detached?i+1:i;
      turns.push({...prefix,first:i,last});
      i=last;
    }else if(turns.length&&previous&&previous.last===i-1&&blocks[i-1].group===b.group&&
            !/^[^：:\n]{1,10}[:：]/u.test(b.text))previous.last=i;
    else flush();
  }
  flush();
  return play;
}
