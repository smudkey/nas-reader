import type {StructuredTextBlock} from './textStructure';

type Tone='tip'|'notice'|'important'|'example'|'summary'|'note';
export type StudyBlock={tone:Tone;end?:number;standalone?:boolean;alert?:string};

export function summaryLevel(text:string){
  if(text.length>12)return;
  const name=text.replace(/[ 　]/gu,'');
  if(/^本章(?:小结|小結|要点|要點|总结|總結|回顾|回顧)$/u.test(name))return 3;
  if(/^本[节節](?:小结|小結|要点|要點|总结|總結|回顾|回顧)$/u.test(name))return 4;
}

// Match only a delimited label at the start. In particular, "注意到" and
// "案例分析表明" are prose. Never strip the label from the source string.
const prefix=/^[ \t　]{0,4}(\*\*|__)?(【)?(案例|实例|實例|提示|小贴士|小貼士|核心提示|重要提示|注意事项|注意事項|注意|风险提示|風險提示|警告|要点|要點|结论|結論)([ 　]?[0-9０-９一二三四五六七八九十]{1,3}(?:[-.．－][0-9０-９]{1,3})?)?(】)?(?:\1[：:]|[：:]\1|\1)/u;
export function studyLabel(text:string,markdown:boolean):StudyBlock|undefined{
  const match=prefix.exec(text.slice(0,40));
  if(!match||(match[1]&&!markdown)||!!match[2]!==!!match[5])return;
  const [raw,,,name,number,bracket]=match;
  const example=/^(案例|实例|實例)$/u.test(name);
  if((!bracket&&!/[：:]/u.test(raw))||(number&&!example))return;
  const end=raw.length;
  const content=text.slice(end).trim();
  const tone=example?'example':/^(注意|风险|風險|警告)/u.test(name)?'notice':
    /^(重要|核心)/u.test(name)?'important':/^(要|结论|結論)/u.test(name)?'summary':'tip';
  const standalone=!content||example&&content.length<=36&&!/[。！？；;!?,，]/u.test(content);
  return {tone,end,standalone};
}

const alerts:Record<string,[Tone,string]>={
  NOTE:['note','说明'],TIP:['tip','提示'],IMPORTANT:['important','重要'],
  WARNING:['notice','警告'],CAUTION:['notice','注意']
};

// GitHub alerts are top-level quotes. The hidden syntax retains its own
// source anchor. Attach the caption to the first real row so it cannot
// occupy a page by itself or repeat when a long quote continues.
export function styleAlerts(blocks:StructuredTextBlock[],start:number,breaks:Set<number>){
  let active:Tone|undefined;
  for(let i=start;i<blocks.length;i++){
    const b=blocks[i];
    if(breaks.has(b.paragraph))active=undefined;
    if(b.kind!=='quote'||b.quoteDepth!==1){active=undefined;continue;}
    if(active){
      if(!b.hidden)b.study={tone:active};
      continue;
    }
    const next=blocks[i+1];
    if(b.hidden||b.text.length>32||!next||next.kind!=='quote'||next.quoteDepth!==1||
       next.hidden||breaks.has(next.paragraph)||b.quoteBefore||i>start&&blocks[i-1].group===b.group)continue;
    const match=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/iu.exec(b.text.slice(b.hiddenPrefix).trim());
    if(!match)continue;
    const [tone,title]=alerts[match[1].toUpperCase()];
    b.hidden=true;b.group+=':alert';
    next.study={tone,alert:title};
    next.quoteBefore=undefined;
    active=tone;
    i++;
  }
}
