import {bookTypography,adaptTypography,normalizeEpubBody,type Typography} from './bookTypography.ts';
import {chapterPattern,chapterReference} from './chapterReference.ts';
import {attachNextTable,isPictureLeaf,markPlateLead,pictureBlock,placePdfTable,printedPdfContents,relocateFooterFigures,separatePdfArt,styleCompactRecipes,stylePdfBook,type BookStyle} from './pdfEditorial.ts';
import {styleEpubText,tableUnitAt} from './epubHeadings.ts';
import {sceneTitle,styleSpeeches} from './textSpeeches.ts';
import {startsLetter,styleLetters,type LetterContext,type LetterRole} from './textLetters.ts';
import {studyLabel,summaryLevel,styleAlerts,type StudyBlock} from './textStudy.ts';
import {styleQuestions,stylePdfChoices} from './textQuestions.ts';
import {flowDialogue} from './textDialogue.ts';
import {flowFixedLines,hardBreakSize,latinContinuation,latinTitle,pairedTitle,punctuationSeam} from './textProse.ts';
import {alignNumbers,decimalRank,printedItem,referenceMarker,type Numbering} from './textNumbering.ts';
import {closingPunctuation,fullMeasureSentence,pdfFolios,pdfLines,runningMargins,printedLineRelation} from './pdfFlow.ts';
import {enrichMarkdown,footnoteDefinition,footnoteIndent,type MarkdownData} from './markdownBook.ts';
import type {TextBlock} from './textWindow';

export type TextKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'code';
const textAlignments = ['left','right','center','justify','start','end'] as const;
type BlockAlignment = typeof textAlignments[number];
type OriginalStyle = {pdfLeaf?:'blank'|'visual';figurePrevious?:boolean;figureBelow?:boolean;runningMargin?:boolean;figure?:number[];align?:BlockAlignment;firstIndent?:number;insetStart?:number;insetEnd?:number;lineScale?:number;weight?:number;italic?:boolean};
type EpubImage=string|{path:string;ratio:number};
type EpubImages={imagesBefore?:EpubImage[];imagesAfter?:EpubImage[]};
export type StructureHint = OriginalStyle & EpubImages & {relocated?:boolean;termEnd?:number;pdfFolio?:number;listDepth?:number;listContinuation?:boolean;caption?:boolean;pdfBox?:number[];pdfSplit?:number;pdfSpaces?:number[];paragraph: number; kind?: TextKind; level?: number; fontScale?: number; group?: string; spaceBefore?: number; spaceAfter?: number; joinPrevious?: boolean; indent?: boolean; marker?: string; separator?: string};
// PDF text layers sometimes put ASCII spaces between every Han glyph.
// Store display-only offsets. Isolated spaces, Latin words, figures,
// authored groups and lines containing field separators stay untouched.
function glyphSpaces(text:string){
  if(text.length<9||!text.includes(' ')||/[\t|]/u.test(text))return;
  let offsets:number[]|undefined;
  for(const run of text.matchAll(/[\u3400-\u9fff](?: [\u3400-\u9fff]){4,}/gu)){
    offsets??=[];
    for(let n=1;n<run[0].length;n+=2)offsets.push(run.index+n);
  }
  return offsets;
}

type ContentsLine={labelEnd:number;pageStart:number;sub:boolean};
type ListItem={continuation?:boolean;depth:number;indent:number;markerStart:number;bodyStart:number;ordered:boolean};
export type StructuredTextBlock = TextBlock & OriginalStyle & BookStyle & {epubImage?:string;epubRatio?:number;epubSummary?:boolean;listDepth?:number;listContinuation?:boolean;study?:StudyBlock;codeGap?:number;codeLanguage?:string;numbering?:Numbering;glyphSpaces?:number[];noteKey?:string;notePart?:'start'|'continued';contents?:ContentsLine;listItem?:ListItem;sourceOffset?:number;hiddenSuffix?:number;parallelHeading?:boolean;parallelGap?:[number,number];chapterPrefix?:number;chapterBody?:number;sectionHeading?:boolean;sectionGap?:[number,number];partLead?:boolean;quoteDepth?:number;quoteBefore?:'line'|'paragraph';quoteAfter?:boolean;noteLead?:number;tableUnit?:number;termRanges?:[number,number][];keepReply?:boolean;thematicBreak?:boolean;role?:LetterRole|'speech'|'direction'|'question'|'answer'|'reference'|'subtitle'|'epigraph'|'byline'|'scene'|'caption'|'credit'|'note'|'verseLead'|'verse'|'dialogue';chapter?:boolean;markdown?:MarkdownData;kind: TextKind; level?: number; fontScale?: number; group: string; spaceBefore?: number; spaceAfter?: number; indent?: boolean; hiddenPrefix?: number; hidden?: boolean; marker?: string; separator?: string};
export type TextOutlineItem = {label: string; section: number; paragraph: number; offset: number; level: number; href?: string};
type NativeOutlineItem = Omit<TextOutlineItem,'paragraph'|'offset'> & {paragraph?: number; offset?: number};

export function mergeTextOutline(inferred: readonly TextOutlineItem[], original?: readonly NativeOutlineItem[]): TextOutlineItem[] {
  if (!original?.length) return [...inferred];
  const native = original.map(item => {
    const heading = inferred.find(h => h.section === item.section && (item.paragraph !== undefined
      ? h.paragraph === item.paragraph && (item.offset === undefined || h.offset === item.offset)
      : h.label.trim() === item.label.trim()));
    return {...item, paragraph: item.paragraph ?? heading?.paragraph ?? 0, offset: item.offset ?? heading?.offset ?? 0, level: Math.max(1, Math.min(6, item.level || 1))};
  });
  return [...native, ...inferred.filter(item => !native.some(n => n.section === item.section && n.paragraph === item.paragraph && n.offset === item.offset))]
    .sort((a,b) => a.section-b.section || a.paragraph-b.paragraph || a.offset-b.offset || a.level-b.level);
}
function* sourceLines(text:string,hints:Map<number,StructureHint>){
  let paragraph=0,lastEnd=0;
  for(const match of text.matchAll(/[^\n]+/g)){
    const gap=match.index-lastEnd;
    yield {paragraph,text:match[0],hint:hints.get(paragraph),blank:gap>1,extra:Math.max(0,gap-2),offset:0};
    lastEnd=match.index+match[0].length;
    paragraph++;
  }
}

type StructureSection = {pdfTextState?:string;fenceStart?:string;unloaded?:boolean; n: number; title: string; text: string; structure?: StructureHint[]};

const missingText = '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。';

function visibleRow(b:StructuredTextBlock){
  return b.text.slice(b.hiddenPrefix??0,b.text.length-(b.hiddenSuffix??0)).trim();
}

const pdfMarker=/^(?:[0-9０-９]{1,3}[.．、)）]|[一二三四五六七八九十百]{1,4}、|[（(][0-9０-９一二三四五六七八九十百]{1,4}[）)])$/u;
const numberGap='\u202f'; // Narrow no-break space: the first word travels with its number.
const endOfParagraph=/[.!?。！？；;:：…][”’"')）\]】」』]*$/u;
const pdfGenerated=(hint?:StructureHint)=>!hint?.group||/^p\d+:\d+$/u.test(hint.group);

// PDF display type is inferred from size, so each physical line of an
// emphasized sentence may arrive as a separate heading. Only collapse
// matching, unfinished prose, never chapter labels or authored breaks.
function pdfDisplayJoin(prev:StructuredTextBlock,next:StructuredTextBlock,numbered:boolean,hint?:StructureHint){
  if(prev.paragraph<0||prev.missing||prev.figure||next.figure||hint?.joinPrevious===false||
     next.separator==='\n'||(hint?.spaceBefore??0)>1.5||
     (next.kind!=='paragraph'&&next.kind!=='heading'))return;
  const left=visibleRow(prev),right=visibleRow(next);
  if(!left||!right||pdfMarker.test(right)||headingLevel(right)!==undefined||
     /^(?:\d{1,3}[.．、)）]|[（(][\d一二三四五六七八九十]+[）)]|[一二三四五六七八九十]+、)/u.test(right))return;
  if(pdfMarker.test(left)&&/[\p{L}]/u.test(right)&&
     (prev.kind==='paragraph'||prev.kind==='heading'||prev.kind==='list'))return 'marker';
  if(prev.kind!=='heading'||next.kind!=='heading'||prev.level!==next.level||
     prev.align!==next.align||next.indent||next.firstIndent||Math.abs((prev.fontScale??1)-(next.fontScale??1))>=.1||
     headingLevel(left)!==undefined||endOfParagraph.test(left))return;
  if(/[\u3400-\u9fff]/u.test(left)&&
    (/[，、（“]$/u.test(left)||left.length>=12&&(numbered||/[，。！？；：]/u.test(left+right))))return 'wrap';
}

// Printed tables of contents have page references, not new chapter anchors.
// Require an actual leader, a textual label and a terminal page number.
function printedContents(text:string):ContentsLine|undefined{
  if(text.length>160||!/[.…·．]/u.test(text))return;
  const match=/^(\s*\S.{0,94}?)(\s*(?:[.·．]\s*){3,}|\s*(?:…\s*){2,})([0-9０-９]{1,5}|[ivxlcdm]{1,8})\s*$/iu.exec(text);
  if(!match||!/\p{L}/u.test(match[1])||/[。！？；!?;]$/u.test(match[1].trim()))return;
  return {labelEnd:match[1].trimEnd().length,pageStart:match[1].length+match[2].length,
    sub:/^\s|^第.{1,8}[节節]|^\d+(?:\.\d+)+\s|^[一二三四五六七八九十]+、/u.test(match[1])};
}

function markdownItem(text:string):ListItem|undefined{
  const match=/^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(?=\S)/u.exec(text);
  if(!match)return;
  const indent=match[1].replace(/\t/g,'    ').length;
  return {indent,depth:0,markerStart:match[1].length,bodyStart:match[0].length,ordered:match[2].length>1};
}

// Only standalone editorial lines, never an incidental "图 1 表明…" in prose.
const caption=/^(?:附?[图表]|Figure|Table|Fig\.?)\s*(?:[一二三四五六七八九十]+|[0-9０-９]+(?:[.．﹣－\-—–][0-9０-９]+)*)(?:[：:\s　]+|[.、]\s+)(\S.*)$/iu;
const noteLabel=/^(?:图注|表注|注释?|译者注|编者注|资料来源|数据来源|来源|Sources?|Notes?)\s*[：:]\s*(?=\S)/iu;
function captionLine(text:string){
  if(text.length>=100||/[。！？；;!?]$/u.test(text))return false;
  const label=caption.exec(text)?.[1];
  // Cross-references in running text are not requests for a PDF preview.
  return !!label&&!/^(?:表明|显示|反映出|说明了|展示了|列出了|给出了|可以看出|中所示|所示|shows?\b|illustrates?\b|indicates?\b|presents?\b)/iu.test(label);
}
const attribution=/^——\s*(?:(?:摘自|选自|出自|《|[“「『])\S|[\p{L}·]{1,14}\s*《[^》]+》$)/u;
function editorialRole(text:string,afterTitle=false):StructuredTextBlock['role']{
  if(afterTitle&&text.length<=48&&/^(?:(?:作者|译者|编著|主编|撰文|摄影|插图|文|图)\s*[：:/／]\s*|by\s+)[\p{L}][\p{L}\p{M} .·•、，,&'’\-]{0,36}$/iu.test(text))return 'byline';
  if(text.length<=30&&/^(?:[*＊](?:\s*[*＊]){2,4}|[※◆◇✦✧❖●〇](?:\s*[※◆◇✦✧❖●〇]){2,4}|—{3,5})$/u.test(text))return 'scene';
  if(captionLine(text))return 'caption';
  if(text.length<=160&&noteLabel.test(text))return 'note';
  if(text.length<=60&&attribution.test(text))return 'credit';
  if(/^(?:“.+”|「.+」|『.+』)$/u.test(text))return 'dialogue';
}

// NAS EPUB extraction can split the label and the caption across several
// inline runs. Infer secondary material from the whole paragraph before
// applying the same print styles as other text modes.
function epubEditorial(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>){
  for(let i=start;i<blocks.length;){
    const first=blocks[i],previous=i>start?blocks[i-1]:undefined;
    let end=i+1;
    while(end<blocks.length&&blocks[end].group===first.group)end++;
    const hint=hints.get(first.paragraph);
    if(hint&&first.kind==='paragraph'&&!first.hidden&&!first.role&&!first.figure&&!first.study&&
       first.align!=='right'&&first.align!=='end'&&end-i<=24){
      let text='';
      for(let j=i;j<end&&text.length<=160;j++)text+=(j===i?'':blocks[j].separator??'')+blocks[j].text;
      const label=text.trim();
      const intro=!!(previous?.heading||previous?.role==='subtitle'||previous?.role==='byline');
      // A detached figure number may be a separate run with no separator.
      const splitCaption=end>i+1&&/^(?:附?[图表]|Figure|Table|Fig\.?)\s*[一二三四五六七八九十0-9０-９.．﹣－\-—–]+$/iu.test(first.text.trim())&&
        captionLine(first.text.trim()+' '+text.slice(first.text.length).trim());
      const tableUnit=end===i+1?tableUnitAt(first.text):undefined;
      if(tableUnit!==undefined){
        first.tableUnit=tableUnit;first.align='start';first.indent=false;first.firstIndent=0;
        first.fontScale=1;first.spaceAfter=.38;
      }
      const role=tableUnit!==undefined||hint.caption||captionLine(label)||splitCaption?'caption':
        (previous?.role==='caption'||previous?.role==='note')&&label.length<=160&&noteLabel.test(label)?'note':
        intro&&editorialRole(label,true)==='byline'?'byline':
        intro&&/^——\s*[\p{L}\d][^。？！；!?…]{1,35}$/u.test(label)?'subtitle':undefined;
      if(role){
        for(let j=i;j<end;j++){
          blocks[j].role=role;
          delete blocks[j].lineScale;
        }
        if(role==='note'){
          const lead=noteLabel.exec(first.text.trimStart());
          if(lead)first.noteLead=first.text.length-first.text.trimStart().length+lead[0].length;
        }
      }
    }
    i=end;
  }
}

function proseEnd(left:string,right:string){
  if(!endOfParagraph.test(left)||punctuationSeam(left,right))return false;
  // A line ending with a title or a dotted abbreviation need not end a
  // sentence. Do not extend this exception across explicit paragraphs.
  return !(/(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St)\.$/iu.test(left)&&/^[A-Z]/u.test(right)||
    /(?:^|\s)(?:e\.g\.|i\.e\.|(?:[A-Z]\.){2,})$/u.test(left)&&/^[a-z]/u.test(right));
}

// Keep a wrapped list item only with evidence from the original page.
// A second marker, a paragraph gap or another column ends the item.
function printedListWrap(previous:StructuredTextBlock,current:StructuredTextBlock,a?:StructureHint,b?:StructureHint){
  if(previous.kind!=='list'||current.kind!=='paragraph'||previous.figure||current.figure||current.role||
     current.contents||previous.hidden||current.hidden||!pdfGenerated(a)||!pdfGenerated(b)||
     a?.pdfSplit||b?.pdfSplit||b?.joinPrevious===false||current.separator==='\n'||
     previous.align==='center'||current.align==='center'||Math.abs((previous.fontScale??1)-(current.fontScale??1))>=.1||
     (current.spaceBefore??0)>.6||current.firstIndent||/[\t|]/u.test(current.text))return false;
  const left=previous.text.trim(),right=current.text.trim();
  if(!right||left.length<8||proseEnd(left,right)||pdfMarker.test(right)||/^[“「『【—]/u.test(right))return false;
  const relation=printedLineRelation(a,b);
  if(relation==='separate')return false;
  if(relation==='aligned'||b?.joinPrevious&&relation!=='indent')return true;
  if(!a?.pdfBox||!b?.pdfBox||relation!=='indent'||a.pdfBox[2]<.36)return false;
  const dx=b.pdfBox[0]-a.pdfBox[0];
  return dx<=.105&&b.pdfBox[2]+dx<=a.pdfBox[2]+.03&&
    b.pdfBox[1]-a.pdfBox[1]<=1.85*Math.max(a.pdfBox[3],b.pdfBox[3]);
}

// A printed bullet may run through a page boundary. Only carry an
// already established item into unindented, unfinished Chinese prose.
// The next page retains its own section and paragraph addresses.
function carryPdfList(blocks:StructuredTextBlock[],start:number,a?:StructureHint,b?:StructureHint){
  const left=blocks[start-1],right=blocks[start];
  if(!left||!right||left.kind!=='list'||!left.numbering||right.kind!=='paragraph'||
     left.section+1!==right.section||!pdfGenerated(a)||!pdfGenerated(b)||a?.pdfSplit||b?.pdfSplit||
     b?.joinPrevious===false||right.indent||right.firstIndent||right.separator==='\n'||
     (right.spaceBefore??0)>.7||Math.abs((left.fontScale??1)-(right.fontScale??1))>=.1||
     [left,right].some(r=>r.figure||r.missing||r.hidden||r.role||r.study||r.contents||r.bookRow||
       r.align==='center'||r.align==='right'||r.align==='end'||/[\t|]/u.test(r.text)))return;
  const before=visibleRow(left),after=visibleRow(right);
  if(before.length<16||!/\p{Script=Han}/u.test(before)||!/[\p{Script=Han}，、]$/u.test(before)||
     !/^\p{Script=Han}/u.test(after)||!/[，。！？；]/u.test(after)&&blocks[start+1]?.group!==right.group)return;
  if((a?.pdfBox&&(a.pdfBox[1]<.62||a.pdfBox[2]<.46))||(b?.pdfBox&&b.pdfBox[1]>.35))return;
  if(a?.pdfBox&&b?.pdfBox&&Math.abs(a.pdfBox[0]-b.pdfBox[0])>.09)return;
  const original=right.group;
  for(let i=start;i<blocks.length&&blocks[i].group===original&&blocks[i].kind==='paragraph';i++){
    const row=blocks[i];
    row.kind='list';row.group=left.group;row.indent=false;row.firstIndent=0;
    row.spaceBefore=0;row.spaceAfter=left.spaceAfter;
  }
  right.separator='';
}

function pdfContinuation(prev:StructuredTextBlock,next:StructuredTextBlock,hint?:StructureHint,aligned=false){
  if(prev.kind!=='paragraph'||next.kind!=='paragraph'||prev.missing||prev.figure||next.figure||
     next.indent||next.firstIndent||hint?.joinPrevious===false||next.separator==='\n'||
     (next.spaceBefore??0)>1||Math.abs((prev.fontScale??1)-(next.fontScale??1))>=.1||
     [prev.align,next.align].some(a=>a==='center'||a==='right'||a==='end'))return false;
  const left=visibleRow(prev),right=visibleRow(next);
  if(!left||!right||pdfMarker.test(right)||pdfMarker.test(left)||proseEnd(left,right))return false;
  if(/^[“「『【●■◆•★]|^(?:[-+*]|\d{1,3}[.)、])\s/u.test(right))return false;
  if(/^[\d.,，%+\s-]+$/u.test(left)||/^[\d.,，%+\s-]+$/u.test(right))return false;
  if(punctuationSeam(left,right)||prev.section===next.section&&latinContinuation(left,right))return true;
  // A short final fragment can finish an already flowing CJK sentence.
  const chinese=/[\u3400-\u9fff]/u.test(left);
  if(!chinese){
    return (left.length>=20||aligned&&left.length>=10)&&(prev.section===next.section||/^[a-z]/u.test(right));
  }
  if(aligned&&left.length>=7&&/[。！？][”’」』]*$/u.test(right)&&!/[|\t]/u.test(left+right))return true;
  return left.length>=12||/[，、（“]$/u.test(left)||
    (left.length>=4&&/^(?:的|了|着|与|和|或|而|是|为|将|把|并|在|到|及|以|使|这|那|从|对|就|但|也)/u.test(right));
}

// Join only likely hard-wrapped prose in plain text. A visual group keeps the
// source line IDs/offsets used by highlights, search and reading progress.
function txtContinuation(left:string,right:string){
  if(/^\s|^(?:[“「『【●■◆•★—]|[（(][\d一二三四五六七八九十]+[）)]|\d+[、.)）])/u.test(right)||
    /[\t|]/u.test(left)||/[\t|]/u.test(right))return false;
  const line=left.trimEnd();
  if(punctuationSeam(line,right))return true;
  if(latinContinuation(line,right))return true;
  if(line.length<9||/[。！？；：.!?;:…—”’」』】]$/u.test(line))return false;
  if(/[\u3400-\u9fff]/u.test(line)){
    if(!/[\u3400-\u9fff]/u.test(right))return false;
    return /[，、（“]$/u.test(line)||
      line.length>=20&&(/[，、。？！]/u.test(line)||/^[^。！？]{0,40}[。，！？、]/u.test(right));
  }
  return line.length>=42&&/[a-z,]$/iu.test(line)&&/^[a-z]/u.test(right);
}

// In a chapter of a Chinese vernacular novel, the two halves of a 回目
// form one heading. Preserve each line's own source and navigation offsets.
function parallelHeading(blocks:StructuredTextBlock[],i:number,body:string,offset:number,format:string,
                         hints:Map<number,StructureHint>,breaks:Set<number>){
  const first=blocks[i];
  const single=/^\p{Script=Han}{5,11}$/u;
  const pair=/^(\p{Script=Han}{5,11})([ \t　]+)(\p{Script=Han}{5,11})$/u;
  const gap=(s:string,start:number):[number,number]|undefined=>{
    const m=pair.exec(s);
    if(m&&Array.from(m[1]).length===Array.from(m[3]).length)
      return [start+m[1].length,start+m[1].length+m[2].length];
  };
  if(body){
    const cut=gap(body,offset);
    if(cut){first.parallelGap=cut;return true;}
  }
  if((format!=='txt'&&format!=='pdf')||(body&&!single.test(body)))return false;
  const lines:StructuredTextBlock[]=[];
  let upper=body;
  for(let j=i+1;j<=i+2;j++){
    const b=blocks[j];
    if(!b||b.hidden||b.role||b.figure||b.contents||b.noteKey||b.text.length>64||breaks.has(b.paragraph)||
       b.kind!=='paragraph'&&!(format==='pdf'&&b.heading&&!headingLevel(b.text.trim())))return false;
    const hint=hints.get(b.paragraph),prior=hints.get(blocks[j-1].paragraph);
    if(hint&&(format!=='pdf'||!pdfGenerated(hint)||hint.pdfSplit||hint.joinPrevious===false||
        (hint.spaceBefore??0)>1.2||printedLineRelation(prior,hint)==='separate'))return false;
    const label=b.text.trim();
    lines.push(b);
    if(!upper){
      const cut=gap(label,b.text.length-b.text.trimStart().length);
      if(cut){b.parallelGap=cut;break;}
      if(!single.test(label))return false;
      upper=label;
    }else{
      if(!single.test(label)||Array.from(label).length!==Array.from(upper).length)return false;
      const after=blocks[j+1];
      if(after&&!breaks.has(after.paragraph)&&!after.heading&&
         (after.group===b.group||single.test(after.text.trim())))return false;
      break;
    }
  }
  for(const line of lines){
    Object.assign(line,{kind:'heading',heading:true,group:first.group,level:first.level,
      fontScale:first.fontScale,align:'center',indent:false,separator:' ',spaceAfter:first.spaceAfter});
  }
  return true;
}

// A detached question or book title needs a positive closing boundary.
// Without that evidence it may be the first sentence or a line of dialogue.
function isolatedChapterName(label:string,isolated:boolean){
 if(!isolated||label.length>30)return false;
 return /^(?:《[^《》。！？]{1,24}》|(?:为何|为什么|如何|怎样|谁|哪|什么|何时|能否|是否|从何|何为)[^，。！？；：]{2,26}[？?])$/u.test(label);
}

function styleChapters(blocks:StructuredTextBlock[],start:number,format:string,hints:Map<number,StructureHint>,breaks:Set<number>){
  for(let i=start;i<blocks.length;i++){
    const block=blocks[i];
    if(block.kind!=='heading'||block.hidden||block.figure)continue;
    const prefix=block.hiddenPrefix??0;
    const raw=block.text.slice(prefix,block.text.length-(block.hiddenSuffix??0));
    // Common Markdown: ## **第三章：小标题**. Split inside the emphasis
    // run and leave every source delimiter in place for highlights.
    const emphasis=format==='md'?/^(\*\*|__)(.+)\1$/u.exec(raw.trim()):null;
    const label=emphasis?.[2]??raw.trim();
    const chapter=chapterParts(label);
    const hint=hints.get(block.paragraph);
    if(!chapter){
      // A printed preface or afterword has no chapter number to split.
      // Do not turn lower-level authored headings into forced page breaks.
      if(divisionLabel(label)&&(block.level===1||format==='pdf'&&pdfGenerated(hint))&&
         (!hint||format==='pdf'&&pdfGenerated(hint))){
        block.chapter=true;block.level=1;block.align??='center';
        block.fontScale=Math.max(block.fontScale??1,1.38);
        block.spaceAfter=Math.max(block.spaceAfter??0,.7);
      }
      continue;
    }
    if(chapter.level===3){
      // Preserve source offsets around a typographic space. A short
      // section name can then wrap as a phrase rather than one glyph at a time.
      const gap=/^[ \t　]+(?=\S)/u.exec(label.slice(chapter.length));
      if(gap&&label.length<=24&&(!hint||format==='pdf'&&pdfGenerated(hint)||block.align==='center')){
        const cut=prefix+raw.length-raw.trimStart().length+(emphasis?.[1].length??0)+chapter.length;
        block.sectionGap=[cut,cut+gap[0].length];
      }
      // A printed 节 and a lower-level 一、 can both use a level-3 TOC
      // anchor. Give the former a separate display rank, not a new chapter.
      if(!hint||format==='pdf'&&pdfGenerated(hint)){
        block.sectionHeading=true;
        // PDF.js ranks headings by relative size on each individual page.
        // A large section title on a page without its chapter is still a section.
        if(format==='pdf')block.level=chapter.level;
        block.align??='center';
        block.fontScale=Math.max(1.23,block.fontScale??1);
        block.spaceBefore=Math.max(.95,block.spaceBefore??0);
        block.spaceAfter=Math.max(.55,block.spaceAfter??0);
      }
      continue;
    }
    block.chapter=true;
    if(format==='epub'&&hint){
      // A section from the NAS may expose each inline span separately.
      // Split only a complete Chinese chapter marker in the first span.
      if(i>start&&blocks[i-1].group===block.group||!/^第/u.test(label)||block.align!=='center')continue;
      const next=blocks[i+1];
      if(chapter.standalone&&next?.group!==block.group)continue;
      const cut=prefix+raw.length-raw.trimStart().length+chapter.length;
      block.chapterPrefix=cut;
      const divider=/^\s*(?:[：:]|——|—|–|-)?\s*/u.exec(block.text.slice(cut))![0];
      if(divider)block.chapterBody=cut+divider.length;
      if(chapter.standalone&&next?.separator==='\n')next.separator=' ';
      continue;
    }
    if(!hint||format==='pdf'&&pdfGenerated(hint))block.align??='center';
    if(format==='pdf'&&pdfGenerated(hints.get(block.paragraph))){
      block.level=chapter.level;
      block.fontScale=Math.max(block.fontScale??1,chapter.level===1?1.48:1.32);
      block.spaceAfter=Math.max(.6,block.spaceAfter??0);
    }
    const next=blocks[i+1];
    // A large chapter name broken into two runs above a subtitle is
    // one heading. Preserve both fragments and the source chapter number.
    if(format==='pdf'&&!chapter.standalone&&chapter.level===2&&next?.heading&&
       next.section===block.section&&pdfGenerated(hint)&&pdfGenerated(hints.get(next.paragraph))&&
       (hint?.fontScale??1)>=1.25&&hint?.fontScale===hints.get(next.paragraph)?.fontScale&&
       /^第/u.test(label)&&!/[。！？]$/u.test(label)&&!headingLevel(next.text.trim())&&
       !breaks.has(next.paragraph)&&!next.figure&&/^[-—]{1,2}/u.test(blocks[i+2]?.text.trim()??'')){
      next.group=block.group;next.level=block.level;next.fontScale=block.fontScale;
      next.align=block.align;next.spaceAfter=block.spaceAfter;next.separator='';
    }
    // A translated line belongs to the opening, not to the navigation
    // tree. Only infer it when isolated from the following prose.
    const nextHint=next&&hints.get(next.paragraph);
    const printed=format==='pdf'&&pdfGenerated(nextHint)&&!nextHint?.pdfSplit&&!nextHint?.joinPrevious;
    if(!chapter.standalone&&chapter.level===2&&next&&!next.hidden&&!next.study&&
       (next.kind==='paragraph'||printed&&next.heading&&!headingLevel(next.text.trim()))&&
       !next.role&&!next.contents&&!next.figure&&!next.noteKey&&!next.indent&&!next.firstIndent&&
       !breaks.has(next.paragraph)&&(!blocks[i+2]?.text.trim()||breaks.has(blocks[i+2].paragraph)||blocks[i+2].heading||
        printed&&nextHint?.align==='center'&&next.group!==blocks[i+2].group)&&
       (!nextHint||printed)&&pairedTitle(label,next.text.trim())){
      next.kind='paragraph';next.heading=undefined;next.level=undefined;next.role='subtitle';
    }
    const cut=prefix+raw.length-raw.trimStart().length+(emphasis?.[1].length??0)+chapter.length;
    if(label[chapter.length-1]==='回'&&format!=='epub'&&(!hint||format==='pdf'&&pdfGenerated(hint))){
      const tail=label.slice(chapter.length);
      const body=tail.replace(/^\s*(?:[：:]|——|—|–|-)?\s*/u,'');
      const bodyAt=cut+tail.length-body.length;
      if(parallelHeading(blocks,i,body,bodyAt,format,hints,breaks)){
        block.parallelHeading=true;block.chapterPrefix=cut;block.chapterBody=bodyAt;block.align='center';
        continue;
      }
    }
    if(chapter.standalone){
      // A detached chapter number may have a short subtitle on the next
      // physical line. Do not absorb prose, another heading or a list.
      const printedTitle=format==='pdf'&&next?.kind==='heading'&&!headingLevel(next.text.trim());
      const after=blocks[i+2];
      const isolated=!!(after&&(after.bookRow==='deck'||breaks.has(after.paragraph)||after.hidden||after.heading||after.firstIndent)||
        printedTitle&&nextHint?.align==='center');
      if(!next||next.contents||next.role||next.study||startsLetter(next.text.trim())||sceneTitle.test(next.text.trim())||label.endsWith('幕')&&/[：:]/u.test(next.text)||breaks.has(next.paragraph)||!['txt','pdf'].includes(format)||next.hidden||next.figure||next.indent||
         (next.kind!=='paragraph'&&!printedTitle)||next.firstIndent||next.group===blocks[i+2]?.group||
         hints.get(next.paragraph)?.joinPrevious===false||(hints.get(next.paragraph)?.spaceBefore??0)>1.2||
         !(printedTitle&&after?.bookRow==='deck'||isolatedChapterName(next.text.trim(),isolated)||latinTitle(next.text.trim())||/^[\p{L}][\p{L}\d 　·:：—–-]{1,21}$/u.test(next.text.trim())&&
           !/^[\p{Script=Latin}]+ [\p{Script=Latin} ]+$/u.test(next.text.trim()))||
         nextHint?.pdfSplit||nextHint?.joinPrevious||after?.bookRow!=='deck'&&printedLineRelation(hint,nextHint)==='separate'||
         !pdfGenerated(hints.get(next.paragraph))||/^(?:这是|我们|在这|当你|如果|因为|所以)/u.test(next.text.trim()))continue;
      next.kind='heading';next.heading=true;next.level=block.level;
      next.group=block.group;next.separator=' ';
      next.spaceAfter=block.spaceAfter;
    }
    if(!chapter.standalone){
      // Keep the delimiter in the original fragment for selections and search.
      const tail=block.text.slice(cut,block.text.length-(block.hiddenSuffix??0));
      const delimiter=/^(?:\s*(?:[：:]|——|—|–|-|\.(?=\s))\s*|\s+)(?=\S)/u.exec(tail);
      if(delimiter)block.chapterBody=cut+delimiter[0].length;
      else if(/^[：:.,—–-]/u.test(tail))continue;
    }
    block.chapterPrefix=cut;
    if(format==='pdf'&&pdfGenerated(hint)&&/^第/u.test(raw.trimStart())){
      const index=prefix+raw.length-raw.trimStart().length;
      const number=block.text.slice(index,cut);
      if(/[ \t　]/u.test(number))
        block.glyphSpaces=Array.from(number.matchAll(/[ \t　]/gu),m=>index+m.index);
    }
    block.align??='center';
    if(!hints.get(block.paragraph)?.fontScale)block.fontScale=chapter.level===1?1.52:1.38;
    if(chapter.standalone)next.fontScale=block.fontScale;
  }
}

function stylePdfPage(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>){
  for(let i=start;i<blocks.length;){
    const first=blocks[i];
    let end=i+1;
    while(end<blocks.length&&first.kind===blocks[end].kind&&first.group===blocks[end].group)end++;
    const hint=hints.get(first.paragraph);
    if(first.bookRow){i=end;continue;}
    if(first.figure&&/^(?:附?[图表]|Figure|Table|Fig\.)\s*[一二三四五六七八九十0-9]+/iu.test(first.text.trim())){
      first.align='center';first.indent=false;first.firstIndent=0;
      first.spaceBefore=.45;first.spaceAfter=.85;first.fontScale=Math.min(1,first.fontScale??1);
    }else if(first.kind==='paragraph'&&!first.figure){
      const text=end===i+1?first.text:blocks.slice(i,end).map(r=>r.text).join('');
      const cjk=/[\u3400-\u9fff]/u.test(text)&&text.trim().length>=12&&!/[\t|]/u.test(text);
      if(cjk){
        for(let j=i;j<end;j++)blocks[j].align??=first.align??'justify';
        if(pdfGenerated(hint)){
          if(first.firstIndent===undefined&&hint?.indent===undefined&&!pdfMarker.test(first.text.trim())&&
             first.align==='justify'&&(text.trim().length>=24||/[。！？][”’」』]*\s*$/u.test(text)))
            first.indent=true;
          if(hint?.spaceBefore!==undefined)first.spaceBefore=Math.min(first.spaceBefore??0,.7);
          if(hints.get(blocks[end-1].paragraph)?.spaceAfter===undefined)blocks[end-1].spaceAfter=.5;
        }
      }
    }else if(first.kind==='list'&&pdfGenerated(hint)){
      first.spaceBefore=Math.min(.25,first.spaceBefore??0);
    }
    i=end;
  }
}

// Keep separate source groups for hard breaks, blank quote lines and
// attributions. Connect their edges visually without adding a blank box.
function styleQuoteRuns(blocks:StructuredTextBlock[],start:number,breaks:Set<number>){
  let previous:StructuredTextBlock|undefined,blank=false;
  for(let i=start;i<blocks.length;i++){
    const block=blocks[i];
    if(breaks.has(block.paragraph)){previous=undefined;blank=false;}
    if(!block.quoteDepth||block.kind!=='quote'){previous=undefined;blank=false;continue;}
    if(block.hidden){blank=true;continue;}
    if(previous&&previous.group!==block.group&&previous.quoteDepth===block.quoteDepth){
      previous.quoteAfter=true;
      block.quoteBefore=blank?'paragraph':'line';
      const ending=hardBreakSize(previous.text);
      if(ending&&!blank)previous.hiddenSuffix=ending;
    }
    previous=block;blank=false;
  }
}

// Classify at the paragraph level, before pagination. Never infer verse
// from a single short fragment, a list, or an authored EPUB line.
function styleEditorialLines(blocks:StructuredTextBlock[],start:number,format:string,hints:Map<number,StructureHint>,breaks:Set<number>){
  const poeticLine=(b:StructuredTextBlock)=>{
    if(b.kind!=='paragraph'||b.hidden||b.role||b.figure||b.text.length>22||b.contents||b.noteKey||b.markdown?.row)return 0;
    const hint=hints.get(b.paragraph);
    if(hint&&(format!=='pdf'||!pdfGenerated(hint)||hint.pdfSplit||hint.align==='right'||hint.align==='end'||hint.firstIndent))return 0;
    const line=b.text.slice(0,b.text.length-(b.hiddenSuffix??0)).trim();
    // Two complete lines per printed row are common in classical verse.
    // Require identical metre on both sides and on the next physical row.
    const pair=/^([\u3400-\u9fff]{5}|[\u3400-\u9fff]{7})，[ 　]?([\u3400-\u9fff]+)[。？！]$/u.exec(line);
    if(pair&&pair[1].length===pair[2].length)return pair[1].length*2;
    return /^([\u3400-\u9fff]{4,8})[，。？！；、]?$/u.exec(line)?.[1].length??0;
  };
  if(format==='txt'||format==='pdf'||format==='md'){
    for(let i=start;i<blocks.length;){
      const size=poeticLine(blocks[i]);
      if(!size){i++;continue;}
      let end=i+1;
      while(end<blocks.length&&!breaks.has(blocks[end].paragraph)&&poeticLine(blocks[end])===size){
        const hint=hints.get(blocks[end].paragraph);
        if(hint&&(hint.joinPrevious===false||printedLineRelation(hints.get(blocks[end-1].paragraph),hint)==='separate'))break;
        if(format==='md'&&!blocks[end].markdown?.hardBreakBefore)break;
        end++;
      }
      // A sequence of equal-length sentences is not enough to call it a
      // poem. For one verse per line, check the full punctuation pattern.
      let regular=(size===5||size===7)&&end-i>=4&&(end-i)%2===0;
      let unpunctuated=format==='txt'&&end-i>=3;
      for(let j=i;j<end&&(regular||unpunctuated);j++){
        const b=blocks[j],line=b.text.slice(0,b.text.length-(b.hiddenSuffix??0)).trimEnd();
        regular&&=(j-i)%2===0?line.endsWith('，'):/[。？！；]$/u.test(line);
        unpunctuated&&=/[\u3400-\u9fff]$/u.test(line);
      }
      if((regular||unpunctuated||size>8&&end-i>=2)&&
         blocks[i-1]?.group!==blocks[i].group&&blocks[end-1].group!==blocks[end]?.group&&
         !blocks[i].markdown?.hardBreakBefore&&!blocks[end]?.markdown?.hardBreakBefore){
        // With CRLF an empty line is a hidden carriage-return block.
        const introIndex=i-(blocks[i-1]?.text==='\r'?2:1);
        const intro=introIndex>=start?blocks[introIndex]:undefined;
        const lead=intro?.kind==='paragraph'&&!intro.role&&!intro.hidden&&!intro.figure&&!intro.noteKey&&
          intro.group!==blocks[introIndex-1]?.group&&(!hints.has(intro.paragraph)||format==='pdf'&&pdfGenerated(hints.get(intro.paragraph)))&&
          /^(?:诗曰|詩曰|有诗为证|有詩為證|正是|词曰|詞曰)[：:]$/u.test(intro.text.trim());
        if(lead)Object.assign(intro,{role:'verseLead',align:'center',indent:false,firstIndent:0,
          fontScale:.9,spaceBefore:.5,spaceAfter:.22});
        for(let j=i;j<end;j++){
          // Preserve a physical break for every verse line. Grouping makes
          // CSS widow control apply to the stanza rather than to each line.
          Object.assign(blocks[j],{role:'verse',indent:false,firstIndent:0,align:regular?'center':'start',
            insetStart:regular?0:size>8 ? .75 : 1.55,insetEnd:0,
            group:blocks[i].group,separator:'\n',spaceBefore:j===i&&!lead ? .6 : 0,
            spaceAfter:j===end-1 ? .85 : .06});
        }
      }
      i=end;
    }
  }
  for(let i=start;i<blocks.length;i++){
    const block=blocks[i],previous=i>start?blocks[i-1]:undefined;
    if(block.hidden||block.markdown?.row||block.markdown?.footnote)continue;
    if(block.kind==='paragraph'){
      // Reuse the tone on physical continuation rows, including a detached
      // page start, but never repeat a printed label.
      if(!block.study&&previous?.study&&(previous.group===block.group||block.markdown?.hardBreakBefore))block.study={tone:previous.study.tone};
      if(block.study){
        block.firstIndent=0;block.indent=false;block.align='start';
        block.spaceBefore=.52;block.spaceAfter=block.study.standalone ? .26 : .62;
        if(block.study.end)block.noteLead=block.study.end;
        continue;
      }
    }
    if(block.contents){
      Object.assign(block,{indent:false,firstIndent:0,insetStart:block.contents.sub?1:0,insetEnd:0,
        align:'start',spaceBefore:0,spaceAfter:.35,fontScale:block.contents.sub ? .94 : 1,weight:block.contents.sub?400:550});
      continue;
    }
    const hint=hints.get(block.paragraph);
    if(hint&&(format!=='pdf'||!pdfGenerated(hint))&&!(format==='epub'&&block.role))continue;
    if(!block.role&&!block.figure&&block.kind==='paragraph'&&(format==='txt'||format==='pdf')){
      const indent=/^[ \t　]+(?=[“「『\u3400-\u9fff])/u.exec(block.text)?.[0];
      if(indent&&block.indent&&block.firstIndent===undefined&&block.align==='justify'&&
         (indent.length>=3||indent.includes('\t')))block.hiddenPrefix=indent.length;
      if(format==='pdf'&&block.align==='justify'&&!hint?.pdfSplit){
        const spaces=glyphSpaces(block.text);
        if(spaces)block.glyphSpaces=spaces;
      }
    }
    if(format==='pdf'&&hint&&!hint.pdfSplit&&!block.figure&&!block.contents&&
       (block.kind==='heading'||block.kind==='paragraph'&&!block.role)){
      // Existing offline copies predate run offsets. A stray space just
      // before CJK punctuation is still unambiguous in ordinary prose.
      const offsets=Array.isArray(hint.pdfSpaces)?
        hint.pdfSpaces.filter(at=>Number.isSafeInteger(at)&&block.text[at]===' '):[];
      if(!hint.group&&hint.pdfBox&&block.text.includes(' ')){
        for(const m of block.text.matchAll(/[\u3400-\u9fff]( {1,3})(?=[，。、；：？！）》」』”’】])/gu))
          for(let n=1;n<m[0].length;n++)offsets.push(m.index+n);
      }
      if(offsets.length)block.glyphSpaces=[...new Set([...(block.glyphSpaces??[]),...offsets])].sort((a,b)=>a-b);
    }
    // A standalone quotation only becomes an epigraph with both a
    // chapter context and an explicit source. Dialogue stays dialogue.
    if(block.role==='dialogue'&&block.text.length<=200&&blocks[i+1]?.role==='credit'&&
       (previous?.chapter||previous?.role==='subtitle'||previous?.role==='byline')&&
       !breaks.has(blocks[i+1].paragraph))block.role='epigraph';
    if(block.role&&block.role!=='verse'){
      const reset={indent:false,firstIndent:0};
      switch(block.role){
        case 'subtitle':
          Object.assign(block,reset,{align:'center',spaceBefore:0,spaceAfter:.85,fontScale:1.02,weight:500});
          if(previous?.heading)previous.spaceAfter=.24;
          break;
        case 'epigraph':
          Object.assign(block,reset,{align:'start',insetStart:1.4,insetEnd:.85,fontScale:.96,spaceBefore:.5,spaceAfter:.12});
          break;
        case 'byline':
          Object.assign(block,reset,{align:'center',spaceBefore:0,spaceAfter:.75,fontScale:.9,weight:400});
          if(previous?.heading||previous?.role==='byline')previous.spaceAfter=.18;
          break;
        case 'scene':
          Object.assign(block,reset,{align:'center',spaceBefore:.72,spaceAfter:.72,fontScale:.95});
          if(block.thematicBreak){
            if(previous?.kind==='paragraph')previous.spaceAfter=Math.min(previous.spaceAfter??.6,.6);
            const next=blocks[i+1];
            if(next?.heading&&!hints.has(next.paragraph))next.spaceBefore=.32;
          }
          break;
        case 'caption':
          Object.assign(block,reset,{align:'center',spaceBefore:.45,spaceAfter:.65,fontScale:.92});
          break;
        case 'note':
          Object.assign(block,reset,{align:'start',spaceBefore:.12,spaceAfter:.6,fontScale:.9});
          break;
        case 'credit':
          Object.assign(block,reset,{align:'end',spaceBefore:0,spaceAfter:.85,fontScale:.92});
          break;
        case 'dialogue':
          if(format==='md'&&blocks[i+1]?.role==='dialogue'&&!breaks.has(blocks[i+1].paragraph))block.spaceAfter=.28;
          if(!hint&&format!=='md'){
            block.indent=true;
            block.spaceAfter=blocks[i+1]?.role==='dialogue'&&!breaks.has(blocks[i+1].paragraph) ? .26 : .48;
          }
      }
    }
    // Very short Chinese sentences still belong to the surrounding prose.
    // Infer only from an adjacent, independently indented body paragraph.
    if((format==='txt'||format==='pdf')&&!hint&&!block.role&&!block.figure&&block.kind==='paragraph'&&
       !block.indent&&!block.firstIndent&&/^[\u3400-\u9fff]{1,6}[。！？]$/u.test(block.text.trim())){
      const neighbor=(b?:StructuredTextBlock)=>b?.kind==='paragraph'&&!b.role&&!b.figure&&!b.contents&&
        b.group!==block.group&&b.indent&&b.align==='justify';
      const next=blocks[i+1];
      if(previous&&!breaks.has(block.paragraph)&&neighbor(previous)||
         next&&!breaks.has(next.paragraph)&&neighbor(next)){
        block.indent=true;
        block.spaceAfter=.48;
      }
    }
    if(!previous||block.group===previous.group||previous.hidden)continue;
    if(block.role==='note'&&previous.role==='note'&&!breaks.has(block.paragraph)){
      previous.spaceAfter=.12;
    }
    if(breaks.has(block.paragraph)&&format!=='md'&&!(format==='epub'&&block.role==='note'&&previous.role==='caption'))continue;
    if((block.role==='note'&&previous.role==='caption')||
       (block.role==='credit'&&(previous.kind==='quote'||previous.role==='dialogue')))previous.spaceAfter=.12;
    if(previous.kind==='list'&&block.kind==='list'&&!hint)previous.spaceAfter=.16;
    if(block.kind==='heading'&&previous.kind==='heading'&&!hint)block.spaceBefore=.35;
  }
}

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function chapterParts(text:string){
  if(text.length>72||chapterReference(text))return;
  const match=chapterPattern.exec(text)??/^(?:附[ 　]?录(?:[ 　]*[A-ZＡ-Ｚ一二三四五六七八九十\d０-９]{1,3})?|appendix(?: [A-Z0-9]{1,3})?)(?=\s*(?:[：:]|——|—|–)\s*\S)/iu.exec(text);
  if(!match)return;
  const rest=text.slice(match[0].length);
  // Reject running prose and table-of-contents leader dots.
  const english=/^(?:chapter|book|part)\s/iu.test(text);
  const title=english?rest.replace(/^\.\s+(?=[A-ZÀ-ÖØ-Þ\u3400-\u9fff])/u,''):rest;
  const prose=title.trimStart().replace(/(\d)\.(?=\d)/gu,'$1');
  if(/[。；;]|…{2}|\.{3}|[.!?！？]\s*\S/u.test(prose)||/\.$/u.test(prose)||
     /^(?:explains|describes|discusses|shows|covers|introduces|examines|contains|hundred|thousand)\b/iu.test(prose)||
     /^(?:中的|中曾|所述|将会|将说明|将介绍|的内容|介绍|讲述|已经|提到|指出|我们|讨论|分析了|主要)/u.test(rest))return;
  if(/[，,？！!?]/u.test(rest)&&!/^[\s:：—–-]/u.test(rest))return;
  const level=match[1]?(/[部篇卷]/u.test(match[1])?1:/[节節]/u.test(match[1])?3:2):/^chapter/i.test(text)?2:1;
  return {level,length:match[0].length,standalone:!rest.trim()};
}

// OCR and display typography often space the characters of a short
// heading. Compare a compact label but retain the canonical source.
function divisionLabel(text:string){
  if(text.length>32)return false;
  return /^(?:preface|prologue|foreword|introduction|afterword|epilogue|acknowledg[e]?ments|appendix(?: [A-Z0-9]{1,3})?|bibliography|references|contents)$/iu.test(text)||
    /^(?:目录|序|序言|序章|自序|译序|译者序|推荐序|前言|引言|导言|导读|绪论|绪言|楔子|引子|后记|跋|终章|尾声|结语|结论|致谢|(?:主要)?参考(?:文献|资料|书目)|附录[A-ZＡ-Ｚ一二三四五六七八九十\d０-９]{0,3})$/u.test(text.replace(/[ \t　]/gu,''));
}

/** Heading recognition is deliberately limited to short, standalone labels. */
function headingLevel(text: string): number | undefined {
  if (!text || text.length > 72 || printedContents(text)) return;
  if(divisionLabel(text))return 1;
  const chapter=chapterParts(text);
  if(chapter)return chapter.level;
  if (/[。！？!?；;，,]/u.test(text)) return;
  if (/^[一二三四五六七八九十百]{1,5}、\s*\S.{0,32}$/u.test(text)) return 3;
  if (/^[（(][一二三四五六七八九十百\d]{1,5}[）)]\s*\S.{0,32}$/u.test(text)) return 4;
  const rank=decimalRank(text);
  if(rank)return rank;
}

function defaults(kind: TextKind, level?: number): Pick<StructuredTextBlock, 'fontScale' | 'spaceBefore' | 'spaceAfter' | 'indent'> {
  if (kind === 'heading') {
    const rank=level??1;
    return {fontScale:[1.45,1.3,1.16,1.1,1.05,1][rank-1],spaceBefore:rank<=2?1.15:.9,spaceAfter:rank<=2 ? .65 : .45,indent:false};
  }
  if (kind === 'list') return {fontScale: 1, spaceBefore: 0, spaceAfter: .35, indent: false};
  if (kind === 'quote') return {fontScale: 1, spaceBefore: .4, spaceAfter: .65, indent: false};
  if (kind === 'code') return {fontScale: .9, spaceBefore: .15, spaceAfter: .15, indent: false};
  return {fontScale: 1, spaceBefore: 0, spaceAfter: .8, indent: false};
}

function outlineLabel(block: StructuredTextBlock): string {
  const start=block.hiddenPrefix??0,end=block.text.length-(block.hiddenSuffix??0);
  let label='',cursor=start;
  for(const run of block.markdown?.runs??[]){
    if(!run.hidden)continue;
    label+=block.text.slice(cursor,Math.min(end,run.from));cursor=run.to;
  }
  return (label+block.text.slice(cursor,end)).trim();
}

function bibliographyTitle(title:string){
  return title.length<32&&/^(?:(?:主要)?参考(?:文献|资料|书目)|references|bibliography)$/iu.test(title.replace(/[ \t　]/gu,''));
}

// Some sources put one citation on several physical rows, while Markdown
// may join an entire bibliography as one paragraph. Preserve the detected
// continuations, but start a new display group at every numbered entry.
function styleReferences(blocks:StructuredTextBlock[],start:number,active:boolean,format:string,hints:Map<number,StructureHint>){
  let original='',entry='';
  for(let i=start;i<blocks.length;i++){
    const block=blocks[i];
    if(!active&&!block.heading)continue;
    const hint=hints.get(block.paragraph);
    const eligible=active&&(block.kind==='paragraph'||format==='pdf'&&block.heading)&&
      !block.hidden&&!block.contents&&!block.figure&&!block.role&&!block.noteKey&&!block.markdown?.row&&
      (!hint||format==='pdf'&&pdfGenerated(hint));
    if(eligible&&referenceMarker.test(block.text.trimStart())){
      original=block.group;
      entry='s'+block.section+':ref'+block.paragraph+':'+(block.sourceOffset??0);
      if(block.markdown)delete block.markdown.hardBreakBefore;
    }else if(!eligible||!entry||block.group!==original||block.heading||/^\s*\[\d+\](?:\(|:)/u.test(block.text)){
      entry='';
      if(block.heading)active=bibliographyTitle(outlineLabel(block));
      continue;
    }
    block.kind='paragraph';block.role='reference';block.group=entry;
    block.heading=undefined;block.level=undefined;
    block.indent=false;block.firstIndent=0;block.align='start';
    block.spaceBefore=0;block.spaceAfter=.58;block.fontScale=.96;
  }
  return active;
}

/** A source heading can contain several canonical fragments from inline HTML. */
function appendHeadingOutline(blocks: readonly StructuredTextBlock[], start: number, end: number, target: TextOutlineItem[]): void {
  for (let index = start; index < end; index++) {
    const first = blocks[index];
    if (first.kind !== 'heading') continue;
    let label = outlineLabel(first);
    while (index + 1 < end) {
      const next = blocks[index + 1];
      if (next.kind !== 'heading' || next.group !== first.group || next.level !== first.level) break;
      if (label.length <= 100) {
        const part = outlineLabel(next);
        const inferredSpace = /[A-Za-z0-9\u00c0-\u024f,;:!?.)\]”’"']$/u.test(label) && /^[A-Za-z0-9\u00c0-\u024f(\[“‘"']/u.test(part) ? ' ' : '';
        label += (next.separator===numberGap?' ':next.separator??inferredSpace) + part;
      }
      index++;
    }
    if (label && label.length <= 100) target.push({label, section: first.section, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.level ?? 1});
  }
}

/**
 * Source blocks retain the old newline-based identity used by notes, search and
 * cursors. Groups describe visual paragraphs without changing any source text.
 * Spacing values are em; fontScale multiplies the reader's chosen base size.
 */
export function buildTextStructure(sections: readonly StructureSection[], title: string, format: string, stats?:Typography): {blocks: StructuredTextBlock[]; outline: TextOutlineItem[]} {
  if(format==='markdown')format='md';
  if(format==='pdf')sections=relocateFooterFigures(sections);
  const blocks: StructuredTextBlock[] = [];
  const outline: TextOutlineItem[] = [];
  const firstText = sections[0]?.text.match(/\S[^\n]*/u)?.[0].trim();
  const firstTitle=format==='md'?firstText?.replace(/^#{1,6}\s+/u,'').replace(/\s+\{#[^{}]+\}$/u,'')
    .replace(/\s+#+\s*$/u,'').replace(/^(\*\*|__)(.+)\1$/u,'$2').trim():firstText;
  const profile=bookTypography(sections,format,stats);
  const margins=format==='pdf'?runningMargins(sections,title):undefined;
  const suppressedTitle=margins?.has(sections[0]?.n+':0');
  if (title.trim() && !sections[0]?.unloaded && (firstTitle !== title.trim() || suppressedTitle)) {
    const block: StructuredTextBlock = {section: 0, paragraph: -1, text: title, heading: true, kind: 'heading', level: 1, group: 'book-title', ...defaults('heading', 1), fontScale: 1.6, spaceBefore: 0, spaceAfter: 1.1};
    blocks.push(block);
    appendHeadingOutline(blocks, 0, blocks.length, outline);
  }
  const folios=format==='pdf'?pdfFolios(sections):undefined;
  const hasBody=folios&&sections.some(p=>!p.unloaded&&/\p{L}/u.test(p.text));
  let numberedGroup:string|undefined;
  let previousHint: StructureHint | undefined;
  let fence: {marker: string; length: number; group: string;indent?:number} | undefined;
  let lastSection:StructureSection|undefined;
  let bibliography=false;
  let letterContext:LetterContext;
  let play=false;
  for (const section of sections) {
    if(section.unloaded){lastSection=undefined;bibliography=false;continue;}
    if(format==='pdf'){
      // Suppress an otherwise empty separator only with confirmed blank
      // state or corroborating running counters on neighboring leaves.
      const leaf=!section.text.trim()&&section.structure?.[0]?.pdfLeaf;
      const counter=/^\s*\d{1,5}\s*$/u.test(section.text)&&section.structure?.[0];
      if(hasBody&&(leaf==='blank'||section.pdfTextState==='blank'||counter&&counter.runningMargin||
         folios?.get(section.n+':0')?.whole&&/^\s*\d+\s*$/u.test(section.text))){
        lastSection=undefined;previousHint=undefined;continue;
      }
      const last=blocks.at(-1);
      const contentsPage=printedPdfContents(section,!!last&&last.section+1===section.n&&!!last.bookRow?.startsWith('toc'));
      if(contentsPage){
        blocks.push(...contentsPage);
        lastSection=undefined;previousHint=undefined;numberedGroup=undefined;continue;
      }
      const imageCounter=counter&&counter.figure&&counter.pdfBox&&counter.pdfBox[1]>.92&&
        counter.figure[2]*counter.figure[3]>.2&&[section.n,section.n+1].includes(Number(section.text));
      if(isPictureLeaf(section)||imageCounter||leaf==='visual'&&last?.role==='caption'){
        markPlateLead(blocks,section.n);
        blocks.push(pictureBlock(section));
        lastSection=undefined;previousHint=undefined;continue;
      }
    }
    bibliography=bibliographyTitle(section.title)||!!(bibliography&&lastSection&&lastSection.n+1===section.n);
    const sectionOutline: TextOutlineItem[] = [];
    const hints = new Map((section.structure ?? []).map(hint => [hint.paragraph, hint]));
    if(profile)adaptTypography(profile,section,format,hints);
    let previous: StructuredTextBlock | undefined;
    if(section.fenceStart)fence={marker:section.fenceStart[0],length:section.fenceStart.length,group:'continued:'+section.n};
    const sectionStart = blocks.length;
    const precedingHint=previousHint;
    const paragraphBreaks=new Set<number>();
    const listIndents:number[]=[];
    let indentedCode:string|undefined;
    const lines=folios&&margins?pdfLines(section,hints,folios,margins):sourceLines(section.text,hints);
    let tailArt:number[]|undefined;
    if(format==='pdf'&&Array.isArray(lines)){
      const end=lines.at(-1),hint=end?.hint,rect=hint?.figure,box=hint?.pdfBox;
      if(end&&!end.offset&&hint&&rect&&box&&!hint.pdfSplit&&pdfGenerated(hint)&&!hint.kind&&
         rect.length===4&&rect.every((v:number)=>Number.isFinite(v)&&v>=0&&v<=1)&&
         rect[2]>.1&&rect[3]>.07&&rect[1]>box[1]+box[3]*.6&&!captionLine(end.text.trim())){
        tailArt=rect;
        end.hint={...hint,figure:undefined};
        hints.set(end.paragraph,end.hint);
      }
    }
    for(const row of lines){
      const {text,paragraph,offset,blank,extra=0}=row;
      let hint=row.hint;
      const folio='folio' in row?row.folio:undefined;
      const trimmed=text.slice(folio?.prefix??0,text.length-(folio?.suffix??0)).trim();
      if(format==='pdf'&&hint?.kind==='heading'&&pdfGenerated(hint)&&!hint.figure&&chapterReference(trimmed)){
        hint={...hint,kind:'paragraph',level:undefined,weight:400,fontScale:1,align:'start',spaceBefore:0,spaceAfter:.5};
        hints.set(paragraph,hint);
      }
      const printedWrap='printedWrap' in row&&row.printedWrap===true;
      const blankBefore=!!previous&&(blank&&!printedWrap||!previous.text.trim());
      if(blankBefore)paragraphBreaks.add(paragraph);
      const group = 's'+section.n+':p'+paragraph+(offset?':'+offset:'');
      let kind: TextKind = 'paragraph';
      let level: number | undefined;
      let hiddenPrefix: number | undefined=folio?.prefix;
      let hidden: boolean | undefined;
      let codeGroup: string | undefined;
      let codeLanguage:string|undefined;
      let listItem:ListItem|undefined;
      let noteKey:string|undefined,notePart:StructuredTextBlock['notePart'];
      if (format === 'md') {
        const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
        if (fence) {
          kind = 'code';
          codeGroup = fence.group;
          if(fence.indent)hiddenPrefix=Math.min(fence.indent,text.match(/^ */u)![0].length)||undefined;
          if (delimiter && delimiter[1][0] === fence.marker && delimiter[1].length >= fence.length && !delimiter[2].trim()) {
            hidden = true;
            fence = undefined;
          }
        } else if (delimiter) {
          kind = 'code';
          hidden = true;
          fence = {marker: delimiter[1][0], length: delimiter[1].length, group,indent:text.indexOf(delimiter[1])};
          codeGroup = group;
          codeLanguage=/^([A-Za-z][A-Za-z0-9+#_.-]{0,23})(?:\s|$)/u.exec(delimiter[2].trim())?.[1];
        } else if(!hint&&/^(?: {4}| {0,3}\t)/u.test(text)&&
                  (indentedCode||!previous||blankBefore||previous.heading||previous.thematicBreak)&&
                  !previous?.listItem&&!previous?.noteKey){
          // CommonMark: four columns introduce literal code only at a
          // block boundary, not in the middle of prose or a list item.
          kind='code';
          codeGroup=indentedCode??=group;
          hiddenPrefix=/^(?: {4}| {0,3}\t)/u.exec(text)![0].length;
        } else {
          const heading = /^ {0,3}(#{1,6})[\t ]+/u.exec(text);
          const list = markdownItem(text);
          const definition=footnoteDefinition.exec(text);
          const continuation=previous?.noteKey&&!blankBefore&&footnoteIndent.exec(text);
          const quote = /^ {0,3}(?:>[\t ]?)+/u.exec(text);
          if (heading) {kind = 'heading'; level = heading[1].length; hiddenPrefix = heading[0].length;}
          else if(definition){noteKey=definition[2];notePart='start';}
          else if(continuation){
            noteKey=previous?.noteKey;notePart='continued';hiddenPrefix=continuation[0].length;
          }
          else if (list&&(list.indent<=3||previous?.listItem)){
            while(listIndents.length&&list.indent<listIndents[listIndents.length-1])listIndents.pop();
            if(list.indent!==listIndents.at(-1))listIndents.push(list.indent);
            list.depth=Math.min(3,listIndents.length-1);
            listItem=list;kind='list';hiddenPrefix=list.bodyStart;
          }
          else if (quote) {kind = 'quote'; hiddenPrefix = quote[0].length;}
        }
      }
      if(codeGroup!==indentedCode&&trimmed)indentedCode=undefined;
      if(format==='md'&&kind==='paragraph'&&previous&&!previous.noteKey&&!noteKey&&!blankBefore&&!previous.hidden&&
         (previous.kind==='paragraph'||previous.kind==='heading'&&!previous.hiddenPrefix)&&
         previous.text.trim()&&!previous.text.includes('|')&&/^ {0,3}(?:=+|-+)\s*$/u.test(text)){
        const rank=trimmed.startsWith('=')?1:2;
        Object.assign(previous,defaults('heading',rank),{heading:true,kind:'heading',level:rank,group:'s'+section.n+':p'+previous.paragraph});
        hidden=true;
      }
      if (kind === 'paragraph'&&!hidden&&!noteKey) {
        level = headingLevel(trimmed);
        if (level !== undefined) kind = 'heading';
        else if (printedItem.test(trimmed)||/^(?:(?:[-+*•·]|[0-9０-９]{1,9}[.．)）])[ \t　]+|[•●▪])\S/u.test(trimmed)) kind = 'list';
        else if (/^>[\t ]?\S/u.test(trimmed)) kind = 'quote';
      }
      // A printed counter and a zero-padded section number can arrive in one run.
      const numberedTitle=folio?.prefix&&/^0[1-9][ 　]+(?=.{2,40}$)[^。！？；：]+$/u.test(trimmed);
      const contents=!hidden&&!codeGroup&&!listItem&&!hiddenPrefix&&
        (format==='txt'||format==='pdf'&&pdfGenerated(hint)&&!hint?.figure)?printedContents(text):undefined;
      const editorialText=format==='md'&&trimmed.length<=180?
        trimmed.replace(/^(\*\*|__)(.+?)\1/u,'$2'):trimmed;
      // Underlined (Setext) headings are resolved above. Otherwise a
      // thematic break takes precedence over a list or inline emphasis.
      const thematic=format==='md'&&!hidden&&!codeGroup&&!noteKey&&!hint&&
        /^ {0,3}(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*\r?$/u.test(text);
      const role=thematic?'scene':!hidden&&!noteKey&&(kind==='paragraph'||kind==='list')&&
        (!hint||format==='pdf'&&pdfGenerated(hint))?editorialRole(editorialText,previous?.heading||previous?.role==='byline'||!previous&&section.n===0):undefined;
      if(role==='scene'){kind='paragraph';hiddenPrefix=thematic?text.length:undefined;listItem=undefined;}
      if (paragraph === 0 && section.n === sections[0]?.n && trimmed && trimmed === title.trim() && !codeGroup && kind==='paragraph') {kind = 'heading'; level = 1;}
      const inferredStudy=!hint||format==='pdf'&&pdfGenerated(hint)&&!hint.pdfSplit&&!hint.figure;
      const summary=kind==='paragraph'&&!hidden&&!noteKey&&!contents&&inferredStudy&&
        (format==='txt'||format==='pdf')?summaryLevel(trimmed):undefined;
      if(summary){kind='heading';level=summary;}
      // A same-size bold subhead may be tagged as plain body by PDF extraction.
      // Require a numbered title and independent typographic evidence.
      const printedSubhead=format==='pdf'&&hint&&inferredStudy&&kind==='heading'&&
        (!hint.kind||hint.kind==='paragraph')&&level!==undefined&&level>=2&&level<=5&&
        !hint.joinPrevious&&hint.separator!=='\n'&&!hint.marker&&!contents&&!role&&
        !(hint.group&&hint.group===previousHint?.group)&&trimmed.length<=36&&
        !/[：:。．.]$/u.test(trimmed)&&!/[\t|]/u.test(trimmed)&&
        (/^[一二三四五六七八九十百]{1,5}、/u.test(trimmed)||decimalRank(trimmed)!==undefined)&&
        ((hint.weight??0)>=600||(hint.fontScale??1)>=1.08&&(hint.spaceBefore??0)>=.4);
      if (hint?.kind&&!codeGroup) {
        const printedChapter=format==='pdf'&&pdfGenerated(hint)&&hint.kind==='paragraph'&&
          kind==='heading'&&(summary||chapterParts(trimmed)||divisionLabel(trimmed))&&(!hint.joinPrevious||summary)&&!hint.figure;
        if(!printedChapter&&!printedSubhead)kind = hint.kind;
      }
      if(format==='pdf'&&pdfGenerated(hint)&&kind==='paragraph'&&
         /^(?:[•●▪]\s*|[·・]\s+)\p{Script=Han}/u.test(trimmed))kind='list';
      if(numberedTitle){kind='heading';level=3;}
      if(format==='pdf'&&pdfGenerated(hint)&&(role==='caption'||role==='byline'||role==='note'))kind='paragraph';
      // Only carry an explicit quote across a proven physical wrap. End
      // at a real paragraph, closing quote or new editorial label.
      const quoteContinues=format==='pdf'&&previous?.kind==='quote'&&kind==='paragraph'&&!role&&!contents&&!blankBefore&&
         !hidden&&!previous.hidden&&!previous.figure&&!hint?.figure&&!hint?.pdfSplit&&!previousHint?.pdfSplit&&
         pdfGenerated(hint)&&pdfGenerated(previousHint)&&hint&&hint.joinPrevious!==false&&!hint.indent&&!hint.firstIndent&&
         (hint.joinPrevious||printedLineRelation(previousHint,hint)==='aligned'&&!proseEnd(previous.text.trim(),trimmed))&&
         hint.separator!=='\n'&&!/[”」』]$/u.test(previous.text.trimEnd())&&!/^[【◎●>]/u.test(trimmed)&&
         (!hint.group||hint.group===previousHint?.group)&&printedLineRelation(previousHint,hint)!=='separate'&&
         Math.abs((hint.fontScale??1)-(previousHint?.fontScale??1))<.1;
      if(quoteContinues)kind='quote';
      if(contents)kind='paragraph';
      // A hanging continuation starts at or beyond the item body. Do not
      // absorb a new paragraph, explicit heading, code block or table.
      const parent=previous?.listItem;
      const hanging=parent&&!noteKey&&!blankBefore&&!hidden&&kind==='paragraph'&&!hint&&!role&&
        !text.includes('|')&&!!trimmed&&/^[ \t]/u.test(text)&&
        text.match(/^[ \t]+/u)![0].replace(/\t/g,'    ').length>=parent.indent+parent.bodyStart-parent.markerStart;
      if(hanging){
        kind='list';listItem={...parent,continuation:true};hiddenPrefix=text.length-text.trimStart().length;
      }
      if(!listItem)listIndents.length=0;
      if (kind === 'heading') level = Math.round(bounded(hint?.level, level ?? 1, 1, 6));
      else level = undefined;
      const style = defaults(kind, level);
      const block: StructuredTextBlock = {section: section.n, paragraph, text, kind, level, group: codeGroup ?? group, ...style};
      if(role&&kind==='paragraph'&&!(role==='dialogue'&&hint?.joinPrevious))block.role=role;
      if(!role&&kind==='paragraph'&&!noteKey&&!hidden&&!contents&&previous?.heading&&!blankBefore&&
         (!hint||format==='pdf'&&pdfGenerated(hint)&&!hint.joinPrevious&&!hint.figure&&!hint.pdfSplit)&&
         (previous.level??6)<=2&&/^——\s*[\p{L}\d][^。？！；!?…]{1,35}$/u.test(trimmed))block.role='subtitle';
      if(inferredStudy&&!role&&!hidden&&!noteKey&&!contents&&!listItem&&kind==='paragraph'&&
         (format==='txt'||format==='pdf'||format==='md'&&!text.includes('|'))){
        const label=studyLabel(text,format==='md');
        if(label)block.study=label;
      }
      if(thematic)block.thematicBreak=true;
      if(codeLanguage)block.codeLanguage=codeLanguage;
      if(kind==='code'&&!hidden&&blank&&previous?.group===codeGroup)
        block.codeGap=Math.min(2,1+extra);
      if(block.role==='note'){
        const offset=text.length-text.trimStart().length+(format==='md'&&/^(?:\*\*|__)/u.test(trimmed)?2:0);
        const lead=noteLabel.exec(text.slice(offset));
        if(lead)block.noteLead=offset+lead[0].length;
      }
      if(contents)block.contents=contents;
      if(noteKey){
        block.noteKey=noteKey;block.notePart=notePart;
        if(notePart==='continued'&&previous){
          block.group=previous.group;
          const ending=hardBreakSize(previous.text);
          if(ending){previous.hiddenSuffix=ending;block.separator='\n';}
        }
      }
      if(listItem)block.listItem=listItem;
      if(offset)block.sourceOffset=offset;
      if(folio?.suffix)block.hiddenSuffix=folio.suffix;
      if(format==='pdf'&&hint?.pdfSplit&&!offset&&text.length===hint.pdfSplit&&text.trimEnd().length<text.length)
        block.hiddenSuffix=text.length-text.trimEnd().length;
      if (kind === 'heading') block.heading = true;
      if (hiddenPrefix !== undefined) block.hiddenPrefix = hiddenPrefix;
      if(format==='md'&&kind==='quote'&&hiddenPrefix&&!hint){
        const body=text.slice(hiddenPrefix).trim();
        block.quoteDepth=Math.min(4,text.slice(0,hiddenPrefix).split('>').length-1);
        if(!body)block.hidden=true;
        else if(body.length<=60&&attribution.test(body))block.role='credit';
      }
      if (hidden || (!trimmed && kind!=='code')) block.hidden = true;
      if(text.endsWith('\r'))block.hiddenSuffix??=1;
      if(format==='md'&&kind==='heading'){
        const suffix=/(?:[ \t]+#+)?(?:[ \t]+\{#[^{}\s]+\})?[ \t]*\r?$/u.exec(text);
        if(suffix?.[0]&&suffix.index>(hiddenPrefix??0))block.hiddenSuffix=suffix[0].length;
      }
      if(format==='pdf'){
        const rect=hint?.figure;
        if(rect?.length===4&&rect.every(value=>Number.isFinite(value)&&value>=0&&value<=1)&&rect[2]>.05&&rect[3]>.05)
          block.figure=rect;
        else if(block.role==='caption')
          block.figure=[0,0,1,1];
        const scanLabel=hint?.pdfBox&&!hint.pdfSplit&&/^(?:请|請)?(?:扫[描]?码|掃[描]?碼|扫描二维码|掃描二維碼)(?:看|观看|觀看|阅读|閱讀|获取|獲取|下载|下載|收听|收聽|学习|學習|播放|查看|访问|訪問|听|聽).{1,14}$/u.test(trimmed.replace(/\s/gu,''));
        if(block.figure&&hint?.figureBelow)block.figureBelow=true;
        if(block.figure&&hint?.figurePrevious&&section.n>0)block.figurePage=section.n;
        if(block.figure&&/^(?:图|表)\s*\d+(?:[.．\-—]\d+)*\s*[（(]续[）)]$/u.test(trimmed))block.role='caption';
        if(scanLabel&&hint){
          block.role='caption';
          if(!block.figure){
            block.scanBox=hint.pdfBox;
            block.figure=[0,0,1,1];
          }
        }else if(!previous&&block.figure&&!block.figurePage&&!block.figureBelow)attachNextTable(blocks,block,hint);
      }
      if (hint?.marker) block.marker = String(hint.marker).slice(0,16);
      if(format==='epub'&&kind==='list'&&hint){
        block.listDepth=Math.round(bounded(hint.listDepth,0,0,3));
        if(hint.listContinuation)block.listContinuation=true;
        // Don't print both a CSS counter and an authored list label.
        if(block.marker&&/^\s*(?:\d+[.．、）)](?!\d)|[•●▪◦①-⑳])/u.test(text))block.marker=undefined;
      }
      if(hint?.separator!==undefined)block.separator=hint.separator==='\n'?'\n':hint.separator===' '?' ':'';
      if(hint?.align&&textAlignments.includes(hint.align))block.align=hint.align;
      for(const field of ['firstIndent','insetStart','insetEnd','lineScale','weight'] as const){
        const value=hint?.[field];
        if(value===undefined||!Number.isFinite(value))continue;
        block[field]=field==='lineScale'?bounded(value,1,.7,1.5):field==='weight'?Math.round(bounded(value,400,400,900)):bounded(value,0,0,4);
      }
      if(typeof hint?.italic==='boolean')block.italic=hint.italic;
      block.fontScale = bounded(hint?.fontScale, style.fontScale!, .8, 2.2);
      // Some extractors report the small counter's font for the entire
      // row. It must not split an otherwise continuous body paragraph.
      if(folio&&kind==='paragraph'&&!block.role&&block.fontScale<1)block.fontScale=1;
      if(numberedTitle){
        block.fontScale=Math.max(block.fontScale,1.2);block.weight=700;block.align='center';
      }
      if(kind==='heading'&&previous?.heading&&!blankBefore&&hint?.spaceBefore===undefined)style.spaceBefore=.45;
      const extraBlankSpace=(format==='txt'||format==='md')&&previous?Math.min(1.6,extra*.4):0;
      block.spaceBefore = bounded(hint?.spaceBefore, style.spaceBefore!+extraBlankSpace, 0, 6);
      block.spaceAfter = bounded(hint?.spaceAfter, style.spaceAfter!, 0, 6);
      block.indent = hint?.indent ?? (kind === 'paragraph' && /^(?:[\t\u3000][\t \u3000]*| {2,})\S/u.test(text));
      if(printedSubhead){
        block.indent=false;block.firstIndent=0;
        block.fontScale=Math.max(block.fontScale,level!>=4?1.08:1.13);
        block.weight=Math.max(block.weight??0,650);
        block.spaceBefore=previous?.heading ? .45 : Math.max(.75,Math.min(block.spaceBefore,1.1));
        block.spaceAfter=.35;
      }
      const explicitGroup = hint?.group !== undefined && hint.group.length > 0 && hint.group === previousHint?.group;
      if(noteKey){
        block.indent=false;block.fontScale=.9;block.spaceAfter=.42;
        block.spaceBefore=previous?.noteKey?0:.6;
      }
      if(hanging&&previous){
        block.group=previous.group;
        const ending=hardBreakSize(previous.text);
        if(ending){previous.hiddenSuffix=ending;block.separator='\n';}
      }
      const priorPage=format==='pdf'&&!previous&&sectionStart>0?blocks[sectionStart-1]:undefined;
      const prior=previous??(priorPage&&priorPage.section+1===section.n?priorPage:undefined);
      if(format==='pdf'&&prior&&!block.study&&!prior.study&&!block.contents&&!prior.contents&&!block.role&&!prior.role&&!blankBefore&&pdfGenerated(previousHint)&&pdfGenerated(hint)&&
         (kind==='heading'||pdfMarker.test(prior.text.trim()))){
        const join=pdfDisplayJoin(prior,block,prior.group===numberedGroup,hint);
        if(join==='marker'){
          // Keep the marker as a separate source span for saved annotations.
          // It takes the following line's typography and cannot end a column.
          prior.kind=kind;
          prior.heading=block.heading;
          prior.level=level;
          prior.fontScale=block.fontScale;
          prior.weight=block.weight;
          prior.align=block.align;
          prior.spaceBefore=block.spaceBefore;
          block.separator=numberGap;
          numberedGroup=prior.group;
        }
        if(join)block.group=prior.group;
      }
      const wrapped=printedWrap&&previous&&!blankBefore&&!block.role&&!previous.role&&!block.study&&!previous.study&&
        !block.contents&&!previous.contents&&!block.figure&&!previous.figure&&!block.hidden&&!previous.hidden&&
        kind==='paragraph'&&(previous.kind==='list'||previous.kind==='paragraph')&&!proseEnd(visibleRow(previous),trimmed);
      if(wrapped&&previous){
        block.indent=false;block.firstIndent=0;block.spaceBefore=0;
        block.separator='';
        const prefix=text.length-text.trimStart().length;
        if(prefix)block.hiddenPrefix=prefix;
        const suffix=previous.text.length-previous.text.trimEnd().length;
        if(suffix)previous.hiddenSuffix=suffix;
      }
      if(format==='pdf'&&previous&&!block.study&&!blankBefore&&
         (wrapped&&previous.kind==='list'||printedListWrap(previous,block,previousHint,hint))){
        block.kind=kind='list';
        block.group=previous.group;
        block.indent=false;
        block.spaceAfter=previous.spaceAfter;
      }
      const relation=format==='pdf'&&previous&&kind==='paragraph'&&previous.kind==='paragraph'&&
        pdfGenerated(previousHint)&&pdfGenerated(hint)?printedLineRelation(previousHint,hint):undefined;
      if(relation==='indent'&&!block.role&&!contents&&hint?.indent===undefined&&block.firstIndent===undefined)
        block.indent=true;
      const compatible = prior && !block.study && !prior.study?.standalone && !block.noteKey && !prior.noteKey && !prior.contents && !block.contents && !prior.role && !block.role && !prior.hidden && !block.hidden && prior.kind === kind && (kind !== 'heading' || explicitGroup && prior.level === level) && !!trimmed && !!prior.text.trim() && !blankBefore;
      if (compatible && prior && !block.figure&&!prior.figure) {
        // Geometric PDF joins are estimates, not author-defined paragraphs.
        // Some extractors ignore terminal punctuation followed by a quote.
        const before=blocks[blocks.length-2];
        const fullLine=relation==='aligned'&&previous&&before?.group===previous.group&&
          before.section===section.n&&prior.text.trimEnd().endsWith('。')&&
          /^[\u3400-\u9fff]/u.test(trimmed)&&!/[|\t]/u.test(prior.text+text)&&
          !/^(?:首先|其次|再次|最后|另外|总之|然而)[，：]/u.test(trimmed)&&
          fullMeasureSentence(hints.get(before.paragraph),previousHint,hint);
        const printedBreak=format==='pdf'&&kind==='paragraph'&&pdfGenerated(hint)&&
          (relation==='separate'||relation==='indent'||!fullLine&&proseEnd(visibleRow(prior),trimmed)||/^[“「『]/u.test(trimmed)||block.indent||block.firstIndent);
        const explicitJoin = previous && !printedBreak && !(format==='pdf'&&kind==='list'&&pdfGenerated(hint)) && (explicitGroup || kind !== 'heading' && hint?.joinPrevious === true);
        // The NAS assigns p<page>:<line> even to ordinary physical line breaks.
        // Preserve authored group boundaries, but infer flow for these generated IDs.
        const hardWrap = wrapped||quoteContinues||
          (format === 'pdf' && !printedBreak && pdfGenerated(hint) &&
          (fullLine||pdfContinuation(prior,block,hint,relation==='aligned')));
        const markdownLine=format==='md'&&kind==='paragraph'&&!block.indent&&hint?.joinPrevious!==false;
        const markdownSoftLine=markdownLine&&!hardBreakSize(prior.text);
        const plainWrap=format==='txt'&&kind==='paragraph'&&!hint&&!previousHint&&txtContinuation(prior.text,text);
        const quoteWrap=format==='md'&&kind==='quote'&&!hint&&!previousHint&&
          !!prior.hiddenPrefix&&!!block.hiddenPrefix&&
          prior.text.slice(0,prior.hiddenPrefix)===text.slice(0,block.hiddenPrefix)&&
          !!prior.text.slice(prior.hiddenPrefix).trim()&&!!text.slice(block.hiddenPrefix).trim()&&
          !hardBreakSize(prior.text);
        if (explicitJoin || hardWrap || markdownSoftLine || plainWrap || quoteWrap) {
          block.group = prior.group;
          if(format==='pdf'&&kind==='paragraph'&&pdfGenerated(hint)&&pdfGenerated(previousHint)&&
             closingPunctuation.test(trimmed)){
            // Keep the PDF's synthetic spaces in the offset map, not on screen.
            const prefix=text.length-text.trimStart().length;
            const suffix=prior.text.length-prior.text.trimEnd().length;
            if(prefix)block.hiddenPrefix??=prefix;
            if(suffix)prior.hiddenSuffix??=suffix;
            block.separator='';
          }
          // A fragment without its own style uses its original paragraph's style.
          if (hint?.fontScale === undefined) block.fontScale = prior.fontScale;
          if (!wrapped&&hint?.indent === undefined) block.indent = prior.indent;
          for(const field of ['firstIndent','insetStart','insetEnd','lineScale'] as const)
            if(hint?.[field]===undefined&&!(wrapped&&field==='firstIndent'))block[field]=prior[field];
          if(!hint?.align)block.align=prior.align;
        }
      }
      blocks.push(block);
      // Free the body line before deciding whether its next line continues it.
      if(format==='pdf'&&block.figure)placePdfTable(blocks,hints);
      previous = block;
      previousHint = hint;
    }
    if(format==='epub')styleEpubText(blocks,sectionStart,hints,section.title,paragraphBreaks);
    if(format==='pdf'){
      stylePdfBook(blocks,sectionStart,hints);
      // Older libraries have no image flag on the photo before a food entry.
      // Do not suppress explicit OCR status messages or unknown scan pages.
      const photo=blocks[sectionStart-1];
      if(photo&&lastSection?.n===section.n-1&&!lastSection.text.trim()&&blocks[sectionStart]?.bookRow==='entryTitle'&&
         (photo.missing&&photo.text===missingText&&!lastSection.pdfTextState||
          photo.plate&&lastSection.structure?.[0]?.pdfLeaf==='visual'&&!blocks[sectionStart-2]?.plateLead)){
        delete photo.plate;
        photo.bookRow='entryPhoto';
        photo.figure=[0,0,1,1];
      }
    }
    styleChapters(blocks,sectionStart,format,hints,paragraphBreaks);
    if(format==='txt')flowFixedLines(blocks,sectionStart,hints,paragraphBreaks);
    if(format==='pdf'){
      const first=blocks[sectionStart];
      if(first&&lastSection?.n===section.n-1&&!section.text.startsWith('\n'))
        carryPdfList(blocks,sectionStart,precedingHint,hints.get(first.paragraph));
      stylePdfPage(blocks,sectionStart,hints);
    }
    if(format==='md'){
      enrichMarkdown(blocks,sectionStart);
      // A hard line break is not a paragraph break. Keep separate source
      // groups for navigation, and let the renderer insert a single br.
      for(let j=sectionStart+1;j<blocks.length;j++){
        const left=blocks[j-1],right=blocks[j],size=hardBreakSize(left.text);
        if(!size||left.kind!=='paragraph'||right.kind!=='paragraph'||right.indent||
           paragraphBreaks.has(right.paragraph)||left.hidden||right.hidden||left.noteKey||right.noteKey||
           left.markdown?.row||right.markdown?.row||left.role||right.role||right.study||left.study?.standalone||
           hints.has(left.paragraph)||hints.has(right.paragraph))continue;
        if(!right.markdown)continue;
        left.hiddenSuffix=size;
        right.separator='\n';
        right.markdown.hardBreakBefore=true;
      }
      styleQuoteRuns(blocks,sectionStart,paragraphBreaks);
      styleAlerts(blocks,sectionStart,paragraphBreaks);
    }
    // Calculate prose rhythm from the whole visual paragraph, not each
    // fixed-width source line. Carry alignment across page and column breaks.
    if(format==='txt'||format==='md'||format==='epub'){
      for(let i=sectionStart;i<blocks.length;){
        const first=blocks[i];
        let end=i+1;
        while(end<blocks.length&&blocks[end].group===first.group)end++;
        if(first.kind==='paragraph'&&!first.markdown?.row&&!first.markdown?.footnote){
          let length=0,han=false,authored=false,inlineCode=false;
          for(let j=i;j<end;j++){
            const item=blocks[j];
            length+=item.text.trim().length;
            han||=/[\u3400-\u9fff]/u.test(item.text);
            authored||=hints.has(item.paragraph);
            inlineCode||=!!item.markdown?.runs.some(run=>run.styles?.includes('code'));
          }
          const last=blocks[end-1].text.trimEnd();
          const tail=end>i+1&&/^[”’」』]+$/u.test(last)?blocks[end-2].text.trimEnd().slice(-3)+last:last;
          if(!authored&&han&&(length>=24||length>=8&&/[。！？][”’」』]*$/u.test(tail))){
            for(let j=i;j<end;j++){
              // A long literal must not justify two adjacent Han glyphs
              // across the entire line when the token wraps.
              blocks[j].align=inlineCode?'start':'justify';
              if(format!=='md'){
                blocks[j].indent=true;
                blocks[j].spaceAfter=.48;
              }
            }
          }
        }
        i=end;
      }
    }
    if(format==='epub')epubEditorial(blocks,sectionStart,hints);
    styleEditorialLines(blocks,sectionStart,format,hints,paragraphBreaks);
    bibliography=styleReferences(blocks,sectionStart,bibliography,format,hints);
    letterContext=styleLetters(blocks,sectionStart,format,hints,paragraphBreaks,
      lastSection&&lastSection.n+1===section.n?letterContext:undefined);
    flowDialogue(blocks,sectionStart,format,hints,paragraphBreaks);
    styleQuestions(blocks,sectionStart,format,hints,rank=>defaults('heading',rank));
    play=styleSpeeches(blocks,sectionStart,format,hints,paragraphBreaks,!!lastSection&&lastSection.n+1===section.n&&play);
    if(profile&&format==='epub')normalizeEpubBody(profile,blocks,sectionStart,hints);
    if(format==='pdf')styleCompactRecipes(blocks,sectionStart,hints,paragraphBreaks);
    if(format==='pdf'&&(tailArt||section.structure?.some(h=>h.figure)))
      separatePdfArt(blocks,sectionStart,(section.text.match(/[^\n]+/g)??[]).length,tailArt);
    alignNumbers(blocks,sectionStart);
    // NAS and phone split long TXT at 24,000 code points or UTF-16 units.
    // Reconnect only the exact artificial seam; preserve source anchors.
    if(format==='txt'&&lastSection&&lastSection.n+1===section.n&&!lastSection.structure?.length&&!hints.size&&
       (lastSection.text.length===24000||lastSection.text.length>24000&&Array.from(lastSection.text).length===24000)&&
       !/[\r\n]$/u.test(lastSection.text)&&!/^[\r\n]/u.test(section.text)){
      const left=blocks[sectionStart-1],right=blocks[sectionStart];
      if(left?.kind==='paragraph'&&right?.kind==='paragraph'&&!left.hidden&&!right.hidden&&!left.missing&&
         !left.role&&!right.role&&!left.study?.standalone&&!right.study&&!left.contents&&!right.contents){
        const original=right.group;
        for(let i=sectionStart;i<blocks.length&&blocks[i].group===original;i++){
          blocks[i].group=left.group;
          if(left.study)blocks[i].study={tone:left.study.tone};
          blocks[i].align=left.align??blocks[i].align;
        }
        right.separator='';
      }
    }
    lastSection=section;
    if(format==='epub'&&section.structure?.some(h=>h.imagesBefore||h.imagesAfter)){
      // Separate pagination anchors, outside the range of source paragraphs.
      // Do not insert markup into the text searched, selected or annotated.
      const rows=blocks.splice(sectionStart);
      let serial=rows.length?rows[rows.length-1].paragraph+1:0;
      const insert=(paths?:EpubImage[])=>{
        if(!Array.isArray(paths))return;
        for(const ref of paths){
          const path=typeof ref==='string'?ref:ref?.path;
          const ratio=typeof ref==='string'?undefined:ref?.ratio;
          if(typeof path!=='string'||!path||/^(?:[\w+.-]+:|\/)|\\|(?:^|\/)\.\.(?:\/|$)/u.test(path))continue;
          blocks.push({kind:'paragraph',section:section.n,paragraph:serial,text:'\ufffc',
            group:'image:'+section.n+':'+serial++,epubImage:path,epubRatio:ratio});
        }
      };
      for(const row of rows){
        const hint=hints.get(row.paragraph);
        insert(hint?.imagesBefore);
        if(row.epubSummary&&hint?.imagesAfter)delete row.epubSummary;
        blocks.push(row);
        insert(hint?.imagesAfter);
      }
      if(!rows.length){insert(hints.get(0)?.imagesBefore);insert(hints.get(0)?.imagesAfter);}
    }
    const paragraph=blocks.length-sectionStart;
    const placeholder=section.pdfTextState==='pending'||section.pdfTextState==='scan'?'正在处理本页，点按上方预览可读原页。':
      section.pdfTextState==='empty'?'本页未识别出文字，可查看原页或重试。':missingText;
    if(!paragraph&&format==='pdf'&&!section.text.trim()&&section.structure?.[0]?.pdfLeaf==='visual'){
      blocks.push(pictureBlock(section));
    }else if (!paragraph) blocks.push({section: section.n, paragraph: 0, text: placeholder, missing: true, kind: 'paragraph', group: `s${section.n}:missing`, ...defaults('paragraph')});
    if(format==='pdf')continue;
    appendHeadingOutline(blocks, sectionStart, blocks.length, sectionOutline);
    // EPUB section labels come from the source TOC even when its destination is
    // a body paragraph. Generated PDF page labels are not chapter headings.
    const label = section.title.trim();
    if (format === 'epub' && label && label.length <= 100 && paragraph && !blocks[sectionStart].hidden && !sectionOutline.some(item => item.paragraph === 0 || item.label === label)) {
      const first = blocks[sectionStart];
      outline.push({label, section: section.n, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.kind === 'heading' ? first.level ?? 1 : 1});
    }
    for (const item of sectionOutline) outline.push(item);
  }
  // A part heading immediately introducing a chapter is a running label,
  // not a second full-size title. Keep both separate navigation targets.
  for(let i=0;i<blocks.length-1;i++){
    const part=blocks[i],next=blocks[i+1];
    if(!part.chapterPrefix||!part.chapter||!next.chapter||part.group===next.group||
       next.section>part.section+1||part.text.length>48||format==='epub')continue;
    const label=outlineLabel(part),following=outlineLabel(next);
    if(chapterParts(label)?.level!==1||chapterParts(following)?.level!==2)continue;
    part.partLead=true;
    part.chapterPrefix=undefined;part.chapterBody=undefined;
    part.fontScale=.92;part.spaceAfter=.45;part.weight=500;
    next.spaceBefore=.12;
  }
  // A numbered heading can begin on the preceding physical PDF page.
  if(format==='pdf'){
    stylePdfChoices(blocks);
    appendHeadingOutline(blocks,blocks[0]?.paragraph===-1?1:0,blocks.length,outline);
  }
  return {blocks, outline};
}
