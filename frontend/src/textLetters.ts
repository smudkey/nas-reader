import type {StructuredTextBlock,StructureHint} from './textStructure';
import {printedLineRelation} from './pdfFlow.ts';

const greeting=/^(?:(?:亲爱的|親愛的|尊敬的|敬爱的|敬愛的)[\p{Script=Han}· 、]{1,14}|[\p{Script=Han}]{1,8}[，,]\s*(?:你好|您好|你们好|你們好)|(?:爸爸|妈妈|媽媽|父亲|父親|母亲|母親|老师|老師|先生|女士))[：:]$/u;
const farewell=/^(?:敬礼|敬禮|祝(?:你|您|你们|你們)?(?:平安|安好|一切顺利|身体健康|工作顺利)|顺颂商祺|順頌商祺|即颂近安)[！!。]?$/u;
const sender=/^(?:你的|您的|爱你的|愛你的)?[\p{Script=Han}]{1,6}(?:[ 　]?(?:敬上|谨上|謹上|手书|手書))?$/u;
const preface=/^(?:序|自序|序言|前言|后记|後記|跋|译者序|譯者序|致谢|致謝)$/u;
const dated=/^(?:写于|寫於|作于|作於)?(?:[0-9０-９〇○零一二三四五六七八九]{4}年)(?:0?[1-9]|1[0-2]|[一二三四五六七八九十]|十[一二])月(?:0?[1-9]|[12]\d|3[01]|[一二三四五六七八九十]|[一二]?十[一二三四五六七八九]?|三十[一]?)日/u;
const diary=/^(?:[（(]?(?:星期|周|週|礼拜|禮拜)[一二三四五六日天][）)]?)(?:\s*(?:晴|阴|陰|多云|多雲|[小中大雷阵陣]?雨|[小中大]?雪|雾|霧))?$/u;

// A year by itself, an inline date or a column of dates is not a dateline.
// Test a normalized copy; never change the reader's source coordinates.
function dateKind(line:string){
  if(line.length<8||line.length>40||!line.includes('日'))return;
  const compact=line.normalize('NFKC').replace(/[ \t]+/gu,'');
  const match=dated.exec(compact);
  if(!match)return;
  const tail=compact.slice(match[0].length);
  if(diary.test(tail))return 'diary';
  if(!tail||/^[于於]\p{Script=Han}{2,8}$/u.test(tail))return 'date';
}

export function startsLetter(line:string){
  return greeting.test(line)||!!dateKind(line);
}

export type LetterRole='salutation'|'courtesy'|'valediction'|'signature'|'signedDate'|'diaryDate'|'letterDate';
function position(b:StructuredTextBlock,role:LetterRole){
  const right=role==='signature'||role==='signedDate'||role==='letterDate';
  const date=role==='signedDate'||role==='letterDate';
  b.group='s'+b.section+':letter'+b.paragraph;
  b.role=role;b.indent=false;b.firstIndent=role==='courtesy'?2:0;
  b.align=right?'end':'start';
  b.fontScale=date ? .92 : 1;
  b.spaceBefore=role==='diaryDate' ? .95 : role==='signature'||role==='courtesy' ? .48 : 0;
  b.spaceAfter=role==='courtesy'||role==='signature' ? .05 : date ? .78 : .38;
  // Printed alignment spaces are replaced by alignment within this leaf.
  const pad=b.text.length-b.text.trimStart().length;
  if(pad)b.hiddenPrefix=pad;
  if(b.markdown)delete b.markdown.hardBreakBefore;
  if(b.separator==='\n')delete b.separator;
}

// Keep physical rows and their note anchors. Only change the visual groups
// when a salutation, matching closing or explicit diary date identifies them.
export type LetterContext='letter'|'essay'|'diary'|undefined;
export function styleLetters(blocks:StructuredTextBlock[],start:number,format:string,
 hints:Map<number,StructureHint>,breaks:Set<number>,context:LetterContext):LetterContext{
  if(format!=='txt'&&format!=='pdf'&&format!=='md')return;
  const eligible=(b?:StructuredTextBlock)=>{
    if(!b||b.kind!=='paragraph'||b.hidden||b.role||b.study||b.figure||b.noteKey||
       b.markdown?.row||b.contents||b.marker||b.sourceOffset)return false;
    const hint=hints.get(b.paragraph);
    return !hint||format==='pdf'&&!hint.pdfSplit&&(!hint.group||/^p\d+:\d+$/u.test(hint.group));
  };
  const line=(b:StructuredTextBlock)=>{
    const text=b.text.slice(0,b.text.length-(b.hiddenSuffix??0)).trim();
    return b.markdown&&text.length<=48?text.replace(/^(\*\*|__)(.+)\1$/u,'$2'):text;
  };
  // An authored Markdown break is already represented by the new
  // paragraph. Do not let the following body rejoin the heading.
  const detachBody=(b:StructuredTextBlock)=>{
    if(!b.markdown?.hardBreakBefore)return;
    delete b.markdown.hardBreakBefore;
    if(b.separator==='\n')delete b.separator;
  };
  const adjacent=(a:StructuredTextBlock,b:StructuredTextBlock)=>
    printedLineRelation(hints.get(a.paragraph),hints.get(b.paragraph))!=='separate';
  for(let i=start;i<blocks.length;i++){
    const b=blocks[i];
    if(b.heading){
      if(b.chapter||b.level===1){
        const label=b.text.slice(b.hiddenPrefix??0,b.text.length-(b.hiddenSuffix??0)).trim();
        const name=label.replace(/[*_ 　]/gu,'');
        context=/^第.{1,14}封信/u.test(name)?'letter':preface.test(name)?'essay':
          /(?:日记|日記|手记|手記|日志|日誌)$/u.test(name)?'diary':undefined;
      }
      continue;
    }
    if(!eligible(b)||b.text.length>48)continue;
    const text=line(b);
    // CRLF blank rows carry an invisible anchor, unlike an LF-only gap.
    const next=blocks[blocks[i+1]?.text==='\r'?i+2:i+1];
    if(greeting.test(text)&&eligible(next)&&adjacent(b,next)){
      position(b,'salutation');detachBody(next);context='letter';
      continue;
    }
    if(text==='此致'&&eligible(next)&&!breaks.has(next.paragraph)&&adjacent(b,next)&&/^敬[礼禮][！!。]?$/u.test(line(next))){
      position(b,'courtesy');position(next,'valediction');context='letter';
      i++;continue;
    }
    if(context==='letter'&&farewell.test(text)){position(b,'valediction');continue;}
    const kind=dateKind(text);
    if(!kind)continue;
    if(kind==='date'&&eligible(next)&&greeting.test(line(next))&&adjacent(b,next)){
      position(b,'letterDate');
    }else if((kind==='diary'||context==='diary')&&eligible(next)&&adjacent(b,next)&&!dateKind(line(next))){
      position(b,'diaryDate');detachBody(next);
    }else if(kind==='date'&&i>start&&!breaks.has(b.paragraph)){
      const name=blocks[i-1];
      if(!eligible(name)||name.text.length>24||!adjacent(name,b)||!sender.test(line(name)))continue;
      if(name.group===blocks[i-2]?.group&&!breaks.has(name.paragraph)&&!name.markdown?.hardBreakBefore&&
         !/^(?:你的|您的|爱你的|愛你的)/u.test(line(name)))continue;
      if(context!=='letter'&&!(context==='essay'&&(!next||next.heading||breaks.has(next.paragraph))))continue;
      position(name,'signature');position(b,'signedDate');
      context=undefined;
    }
  }
  return context;
}
