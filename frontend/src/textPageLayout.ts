import {pageColumns} from './readerSpread';
import {closingPunctuation} from './pdfFlow';
import {bondedLatinBreak} from './textProse';
import {paintMarkdown,type SheetTarget} from './markdownBook';
import {passageKeyOf,findPageBlock,firstOffsetOnPage,type PassageMark} from './textPagination';
import type {TextMatch} from './readerSearch';
import type {StructuredTextBlock} from './textStructure';
import {compareCursor,normalizeCursor,sealPages,windowSlices,type TextCursor,type TextPage,type TextSlice} from './textWindow';

export type TextMarks=ReadonlyMap<string,readonly PassageMark[]>;
export type WindowLayout={pages:TextPage[];sealed:TextPage[];next:TextCursor;eof:boolean};

// Every offset refers to the original paragraph, including slices beginning
// inside a highlight. Both measurement and visible pages use these fragments.
function visiblePrefix(block:StructuredTextBlock){
 if(block.listItem?.ordered&&!block.listItem.continuation)return block.listItem.markerStart;
 // Ordered markers remain in the text, including Markdown's original number.
 return block.kind==='list'&&/^\s*\d+[.)、]/u.test(block.text)?0:block.hiddenPrefix??0;
}

// CLReq §6.1.2: short, inseparable marks and quantities. A span keeps
// offsets intact (unlike inserting word joiners or non-breaking spaces).
const intact=/……|——|第[一二三四五六七八九十\d]{1,3}[，、：]|\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?!\d)(?:[ \u00a0]?[aApP]\.?[mM]\.?(?![A-Za-z]))?|\b(?:Dr|Mr|Mrs|Ms|Prof|St)\.[ \u00a0][A-Z][a-zA-Z'’\-]{1,14}\b|(?:[¥￥$€£±+−-]?(?:\d{1,3}(?:[,，]\d{3}){1,4}|\d{1,6}))(?:\.\d{1,3})?[ \u00a0]?(?:[％%‰℃℉°]|亿元|万元|万股|亿股|公里|千米|厘米|毫米|公斤|千克|美元|欧元|小时|分钟|毫秒|[元米克吨秒岁]|(?:kg|km\/h|km|cm|mm|mg|mL|MB|GB|kWh|USD|EUR|CNY)\b)|[¥￥$€£±+−-](?:\d{1,3}(?:[,，]\d{3}){1,4}|\d{1,6})(?:\.\d{1,2})?/gu;
function writeProse(parent:HTMLElement,value:string,paragraphEnd:boolean){
 // Avoid leaving a single Han character and its punctuation on the final
 // line. Do not treat every physical PDF row or every page cut as a tail.
 const last=paragraphEnd&&value.length>=4?/[\u3400-\u9fff]{2}[。！？][”’」』】）]?$/u.exec(value.slice(-4))?.[0]:undefined;
 const stop=value.length-(last?.length??0);
 let pos=0;
 const unit=(start:number,token:string)=>{
  if(start>pos)parent.append(value.slice(pos,start));
  const span=parent.ownerDocument.createElement('span');
  span.className=token.length>5?'text-unit long-unit':'text-unit';span.textContent=token;parent.append(span);
  pos=start+token.length;
 };
 if(/[—…第\d.]/u.test(value))for(const match of value.matchAll(intact)){
  const start=match.index;
  if(start>0&&/[\d.,]/u.test(value[start-1])&&/^\d/u.test(match[0]))continue;
  // An inline-block quantity can otherwise leave its comma or full
  // stop alone at the beginning of the next line.
  const closing=match[0].length>5?value.slice(start+match[0].length,start+match[0].length+3).match(/^[，。；：？！）》」』”’】]{1,3}/u)?.[0]:'';
  // A long inline-block otherwise allows a line break just after
  // the opening bracket, even with strict Chinese line breaking.
  const open=match[0].length>5&&start>pos&&/[（(「『【“《]/u.test(value[start-1])?1:0;
  unit(start-open,value.slice(start-open,start)+match[0]+(closing??''));
 }
 if(last&&stop>=pos)unit(stop,last);
 if(pos<value.length)parent.append(value.slice(pos));
}

// Paint emphasis *inside* the existing typography. Splitting the original
// string before shaping it can break a unit in two and move the page edge.
// Offsets include hidden Markdown syntax just as in capturePassage.
function decorate(element:HTMLElement,base:number,notes:readonly PassageMark[],hit?:{start:number;end:number}){
 const doc=element.ownerDocument,walker=doc.createTreeWalker(element,NodeFilter.SHOW_TEXT);
 const nodes:Text[]=[];
 for(let node=walker.nextNode();node;node=walker.nextNode())nodes.push(node as Text);
 let at=base,index=0;
 for(const node of nodes){
  const from=at;
  at+=node.length;
  while(index<notes.length&&notes[index].end<=from)index++;
  if(!node.length||node.parentElement?.closest('.text-source-syntax')||
      (!(notes[index]?.start<at)&&!(hit&&hit.start<at&&hit.end>from)))continue;
  const fragment=doc.createDocumentFragment();
  for(let cursor=from;cursor<at;){
   const note=notes[index],marked=note&&note.start<=cursor;
   const found=hit&&hit.start<=cursor&&cursor<hit.end;
   const end=Math.min(at,note?(marked?note.end:note.start):at,
    hit&&hit.end>cursor?(found?hit.end:hit.start):at);
   let parent:Node=fragment;
   if(marked){
    const mark=doc.createElement('mark');
    if(note.color)mark.dataset.color=note.color;
    if(note.remark)mark.title=note.remark;
    if(note.important)mark.dataset.important='';
    parent=parent.appendChild(mark);
   }
   if(found){
    const result=doc.createElement('span');result.dataset.searchHit='';
    parent=parent.appendChild(result);
   }
   parent.appendChild(doc.createTextNode(node.data.slice(cursor-from,end-from)));
   cursor=end;
   if(note&&cursor===note.end)index++;
  }
  node.replaceWith(fragment);
 }
}

function appendSourceText(target:HTMLElement,doc:Document,block:StructuredTextBlock,slice:TextSlice,marks:TextMarks,search?:TextMatch,paragraphEnd=false){
 const current=search?.section===block.section&&search.paragraph===block.paragraph?search:undefined;
 const offset=current?current.offset-(block.sourceOffset??0):0;
 const hit=current&&offset<slice.end&&offset+current.length>slice.start?{start:offset,end:offset+current.length}:undefined;
 const notes=marks.get(passageKeyOf(block));
 const element=hit||notes?.length?doc.createElement('span'):target;
 const write=(parent:HTMLElement,from:number,to:number)=>{
  const value=block.text.slice(from,to);
  if(block.kind==='code'||block.markdown?.row||block.markdown&&parent.closest('code,.text-source-syntax'))parent.append(value);
  else if(block.heading&&!block.markdown&&!block.glyphSpaces&&to===block.text.length&&
    /^[^：:]{1,18}[：:][\p{Script=Han}、，]{4,14}[？！]?$/u.test(value)){
   // The final clause can be in a separate physical PDF row, e.g.
   // “炎：人为什么会生病、痊愈？”. Keep the question intact when it fits
   // on a fresh line. Do not insert characters into the source range.
   const cut=value.search(/[：:]/u)+1;
   writeProse(parent,value.slice(0,cut),false);
   const phrase=doc.createElement('span');phrase.className='heading-clause';
   phrase.textContent=value.slice(cut);parent.append(phrase);
  }
  else if(block.bookRow==='ingredient'&&!from&&!block.glyphSpaces){
   // Keep a short ingredient and its amount together. Some WebViews
   // treat the end of a numeric span as the preferred line break.
   const lead=/^\d{1,4}(?:[./]\d{1,2})?\s*(?:克|毫[升克]|盎司|杯|茶匙|汤匙|大匙|小匙|根|罐|片|个|瓣|颗|棵|把|勺)[\p{Script=Han}]{1,5}(?:[，、,]|(?=[（(]))/u.exec(value);
   if(lead&&lead[0].length<=10&&lead[0].length<value.length){
    const amount=doc.createElement('span');amount.className='ingredient-name';
    amount.textContent=lead[0];parent.append(amount);
    writeProse(parent,value.slice(lead[0].length),paragraphEnd&&to===slice.end);
   }else writeProse(parent,value,paragraphEnd&&to===slice.end);
  }
  else if(!block.glyphSpaces&&((block.heading||block.bookRow==='tocEntry')&&/[“（]/u.test(value)||block.role==='reference'&&/[\[［]/u.test(value))){
   // Keep short quoted terms in headings and reference type codes intact.
   // Inline wrappers preserve the offsets used by selection and highlights.
   const phrase=block.heading||block.bookRow==='tocEntry'?/“[\p{Script=Han}]{2,5}”|（[\p{Script=Han}]{2,5}）[，、]?/gu:
    /[\u3400-\u9fff]{1,2}[\[［](?:[MJCDRSNPGKAZ]|EB|DB|CP)(?:\/OL)?[\]］][.．。]?/gu;
   let cursor=0;
   for(const match of value.matchAll(phrase)){
    if(match.index>cursor)writeProse(parent,value.slice(cursor,match.index),false);
    const unit=doc.createElement('span');unit.className='text-unit long-unit';unit.textContent=match[0];parent.append(unit);
    cursor=match.index+match[0].length;
   }
   writeProse(parent,value.slice(cursor),false);
  }else if(block.termRanges){
   let cursor=from;
   for(const [start,end] of block.termRanges){
    if(end<=cursor)continue;
    if(start>=to)break;
    if(start>cursor)writeProse(parent,block.text.slice(cursor,start),false);
    const term=doc.createElement('span');term.className='definition-term';
    term.textContent=block.text.slice(Math.max(start,cursor),Math.min(to,end));
    parent.append(term);cursor=Math.min(to,end);
   }
   if(cursor<to)writeProse(parent,block.text.slice(cursor,to),paragraphEnd&&to===slice.end);
  }else if(block.glyphSpaces){
   let cursor=from;
   for(const at of block.glyphSpaces){
    if(at<from)continue;
    if(at>=to)break;
    writeProse(parent,block.text.slice(cursor,at),false);
    const gap=doc.createElement('span');gap.className='text-source-syntax';
    gap.hidden=true;gap.textContent=block.text[at];parent.append(gap);cursor=at+1;
   }
   writeProse(parent,block.text.slice(cursor,to),paragraphEnd&&to===slice.end);
  }else writeProse(parent,value,paragraphEnd&&to===slice.end);
 };
 const prefix=Math.min(slice.end,Math.max(slice.start,visiblePrefix(block)));
 if(prefix>slice.start){
  const syntax=doc.createElement('span');syntax.className='text-source-syntax';syntax.style.display='none';syntax.textContent=block.text.slice(slice.start,prefix);element.append(syntax);
 }
 if(prefix<slice.end){
  if(block.markdown)paintMarkdown(element,block,prefix,slice.end,write);
  else write(element,prefix,slice.end);
 }
 if(element!==target){
  decorate(element,slice.start,notes??[],hit);
  while(element.firstChild)target.appendChild(element.firstChild);
 }
}

function sliceElement(doc:Document,block:StructuredTextBlock,slice:TextSlice,marks:TextMarks,paragraphEnd:boolean,search?:TextMatch){
 const element=doc.createElement('span');
 element.className='text-source-fragment';
 element.dataset.readingBlock='';element.dataset.section=String(block.section);element.dataset.paragraph=String(block.paragraph);
 element.dataset.sourceBlock=String(slice.block);element.dataset.sourceStart=String(slice.start);
 if(block.sourceOffset){
  element.dataset.sourceBase=String(block.sourceOffset);
  element.dataset.wordAnchor='s'+block.section+':p'+block.paragraph+':'+block.sourceOffset;
 }
 if(slice.start)element.dataset.textStart=String(slice.start);
 if(slice.end<block.text.length)element.dataset.textClipped='true';
 if(block.missing)element.classList.add('missing-text');
 if(block.hidden){element.style.display='none';element.setAttribute('aria-hidden','true');}
 const end=Math.max(slice.start,Math.min(slice.end,block.text.length-(block.hiddenSuffix??0)));
 const lead=block.chapterPrefix;
 const tocTitle=block.bookRow==='tocChapter'&&
  /^(第[〇零一二三四五六七八九十百两\d]{1,6}章)[：:][^：:]{5,14}[：:]/u.exec(block.text);
 const appendTitle=(start:number)=>{
  const gap=block.parallelGap;
  if(!gap&&block.chapter&&block.chapterBody===start&&end===block.text.length){
   // A short explanatory subtitle after a double dash stays attached to
   // the chapter, including the original dash and all source offsets.
   const subtitle=/^([\p{Script=Han}A-Za-z0-9]{3,18})——[\p{Script=Han}A-Za-z0-9]{2,14}$/u.exec(block.text.slice(start));
   if(subtitle){
    const cut=start+subtitle[1].length;
    appendSourceText(element,doc,block,{...slice,start,end:cut},marks,search);
    const sub=doc.createElement('span');sub.className='chapter-explanation';
    appendSourceText(sub,doc,block,{...slice,start:cut,end},marks,search,paragraphEnd);
    element.append(sub);
    return;
   }
  }
  if(!gap||start>=gap[1]||end<=gap[0]){
   appendSourceText(element,doc,block,{...slice,start,end},marks,search,paragraphEnd);
   return;
  }
  if(start<gap[0])appendSourceText(element,doc,block,{...slice,start,end:gap[0]},marks,search);
  const space=doc.createElement('span');space.className='text-source-syntax';
  space.textContent=block.text.slice(Math.max(start,gap[0]),Math.min(end,gap[1]));
  element.append(space);
  if(end>gap[1]){
   if(start<gap[0])element.append(doc.createElement('br'));
   appendSourceText(element,doc,block,{...slice,start:gap[1],end},marks,search);
  }
 };
 if(block.valueAt&&slice.start<block.valueAt&&end>block.valueAt){
  const label=doc.createElement('span'),value=doc.createElement('span');
  appendSourceText(label,doc,block,{...slice,end:block.valueAt},marks,search);
  appendSourceText(value,doc,block,{...slice,start:block.valueAt,end},marks,search);
  element.append(label,value);
 }else if(tocTitle&&!slice.start&&tocTitle[0].length<end){
  // Separate the chapter number on narrow paper; prefer the semantic
  // pause between title and subtitle over breaking a Chinese word.
  const number=doc.createElement('span');number.className='toc-chapter-number';
  const cut=tocTitle[1].length,body=tocTitle[0].length;
  appendSourceText(number,doc,block,{...slice,end:cut},marks,search);
  const colon=doc.createElement('span');colon.textContent=block.text[cut];number.append(colon);
  element.append(number);
  appendSourceText(element,doc,block,{...slice,start:cut+1,end:body},marks,search);
  element.append(doc.createElement('br'));
  appendSourceText(element,doc,block,{...slice,start:body,end},marks,search,paragraphEnd);
 }else if(block.tableUnit!==undefined&&end>block.tableUnit){
  const cut=Math.max(slice.start,block.tableUnit);
  if(slice.start<cut)appendSourceText(element,doc,block,{...slice,end:cut},marks,search);
  const unit=doc.createElement('span');unit.className='table-unit';
  appendSourceText(unit,doc,block,{...slice,start:cut,end},marks,search,paragraphEnd);
  element.append(unit);
 }else if(block.contents){
  const {labelEnd,pageStart}=block.contents;
  for(const [cls,from,to] of [['contents-label',0,labelEnd],['contents-leader',labelEnd,pageStart],['contents-page',pageStart,end]] as const){
   const start=Math.max(slice.start,from),stop=Math.min(end,to);
   if(stop<=start)continue;
   const part=doc.createElement('span');part.className=cls;
   appendSourceText(part,doc,block,{...slice,start,end:stop},marks,search);
   element.append(part);
  }
 }else if(block.sectionGap&&!slice.start&&end>block.sectionGap[1]){
  const [cut,body]=block.sectionGap;
  element.classList.add('section-pair');
  for(const [cls,start,stop] of [['section-number',0,cut],['section-space',cut,body],['section-title',body,end]] as const){
   const part=doc.createElement('span');part.className=cls;
   appendSourceText(part,doc,block,{...slice,start,end:stop},marks,search);
   element.append(part);
  }
 }else if(block.role==='verse'&&block.text.includes('，')){
  // Fit a couplet on one line where possible. If it wraps, prefer
  // the caesura over an arbitrary mid-phrase break at the column edge.
  const pause=block.text.indexOf('，')+1;
  for(const [a,b] of [[slice.start,Math.min(end,pause)],[Math.max(pause,slice.start),end]]){
   if(b<=a)continue;
   const phrase=doc.createElement('span');phrase.className='verse-phrase';
   appendSourceText(phrase,doc,block,{...slice,start:a,end:b},marks,search);
   element.append(phrase);
  }
 }else if(block.noteLead&&slice.start<block.noteLead&&!(block.bookRow==='step'&&block.numbering)){
  const cut=Math.min(end,block.noteLead);
  const label=doc.createElement('span');label.className=block.role||block.study?'source-note-label':'definition-term';
  appendSourceText(label,doc,block,{...slice,end:cut},marks,search);
  element.append(label);
  if(cut<end)appendSourceText(element,doc,block,{...slice,start:cut,end},marks,search,paragraphEnd);
 }else if(block.numbering&&slice.start<block.numbering.body){
  const cut=Math.min(end,block.numbering.end),body=Math.min(end,block.numbering.body);
  const labelEnd=block.bookRow==='step'&&block.noteLead?Math.min(end,block.noteLead):0;
  if(labelEnd>slice.start){
   const label=doc.createElement('span');label.className='recipe-step-label';
   appendSourceText(label,doc,block,{...slice,end:labelEnd},marks,search);
   element.append(label);
  }
  const markerStart=Math.max(slice.start,labelEnd);
  if(cut>markerStart){
   const marker=doc.createElement('span');marker.className='item-number';
   // Trim the side bearings of full-width brackets, not the source text.
   const wide=block.role==='reference'&&block.text.slice(0,cut).includes('［');
   const label=wide?marker.appendChild(doc.createElement('span')):marker;
   if(wide)label.className='wide-brackets';
   appendSourceText(label,doc,block,{...slice,start:markerStart,end:cut},marks,search);
   element.append(marker);
  }
  // The gutter replaces visual whitespace, but selections still count it.
  if(body>Math.max(cut,slice.start)){
   const gap=doc.createElement('span');gap.className='item-gap';
   gap.textContent=block.text.slice(Math.max(cut,slice.start),body);element.append(gap);
  }
  if(body<end)appendSourceText(element,doc,block,{...slice,start:body,end},marks,search,paragraphEnd);
 }else if(lead&&slice.start<lead){
  const number=doc.createElement('span');
  number.className='chapter-number';
  if(/\b(?:chapter|book|part|appendix)\b/iu.test(block.text.slice(0,lead)))number.lang='en';
  appendSourceText(number,doc,block,{...slice,end:Math.min(end,lead)},marks,search);
  element.append(number);
  const body=block.chapterBody??lead;
  if(!block.text.slice(body,block.text.length-(block.hiddenSuffix??0)).trim())element.classList.add('number-only');
  if(end>lead&&body>lead){
   const divider=doc.createElement('span');
   divider.className='text-source-syntax';
   divider.textContent=block.text.slice(lead,Math.min(end,body));
   element.append(divider);
  }
  if(end>=body&&!block.parallelHeading)element.append(doc.createElement('br'));
  if(end>body)appendTitle(body);
 }else if(block.parallelGap)appendTitle(slice.start);
 else appendSourceText(element,doc,block,{...slice,end},marks,search,paragraphEnd);
 if(end<slice.end){
  const gap=doc.createElement('span');gap.className='text-source-syntax';gap.hidden=true;
  gap.textContent=block.text.slice(end,slice.end);element.append(gap);
 }
 return element;
}

function sameGroup(left:StructuredTextBlock|undefined,right:StructuredTextBlock|undefined){
 return !!left&&!!right&&left.kind===right.kind&&
  (left.group===right.group||right.markdown?.hardBreakBefore&&left.section===right.section)&&
  (left.section===right.section||(left.kind==='paragraph'||left.kind==='heading'||left.kind==='list')&&right.section===left.section+1)&&
  (left.kind!=='heading'||left.level===right.level);
}

// Keep a short address, letter closing or verse together when it fits.
// Bound the lookahead so a long document with forced breaks can paginate.
function shortLineGroup(blocks:readonly StructuredTextBlock[],start:number){
 let chars=0,breaks=0;
 for(let i=start;i<blocks.length;i++){
  const block=blocks[i];
  chars+=block.text.length;
  if(chars>100)return false;
  if(block.markdown?.hardBreakBefore&&++breaks>5)return false;
  if(!sameGroup(block,blocks[i+1]))break;
 }
 return breaks>0;
}

// A short procedure under a heading is easier to scan as one unit.
// Limit lookaround to four physical items, leaving longer lists free to split.
function keepStep(blocks:readonly StructuredTextBlock[],index:number){
 const item=(b?:StructuredTextBlock)=>b?.kind==='list'&&!b.hidden&&!b.listItem?.depth&&!b.listItem?.continuation&&!b.listDepth&&!b.listContinuation;
 if(!item(blocks[index])||!item(blocks[index+1]))return false;
 let start=index;
 while(start>index-3&&item(blocks[start-1]))start--;
 if(!blocks[start-1]?.heading)return false;
 let count=0,length=0;
 for(let i=start;item(blocks[i]);i++){
  length+=blocks[i].text.length;
  if(++count>4||length>120||blocks[i].section!==blocks[start].section)return false;
 }
 return true;
}

// Count the whole visual paragraph, not a single PDF row or EPUB span.
// Stop early for long paragraphs and preserve intentional hard breaks.
function shortOpening(blocks:readonly StructuredTextBlock[],start:number,remaining:number){
 for(let i=start;i<blocks.length&&i<start+12;i++){
  const b=blocks[i];
  if(b.hidden||b.missing||b.role||b.study||b.figure||b.contents||b.markdown?.row||
     b.markdown?.hardBreakBefore||b.separator==='\n')return false;
  remaining-=b.text.length*Math.max(1,b.fontScale??1);
  if(remaining<0)return false;
  if(!sameGroup(b,blocks[i+1]))return true;
 }
 return false;
}

function sourceGap(block:StructuredTextBlock,value:number){
 return block.kind==='paragraph'&&value>0?`min(${value}em, var(--source-gap-limit, 6em))`:`${value}em`;
}

function styleWrapper(element:HTMLElement,target:HTMLElement,blocks:readonly StructuredTextBlock[],slice:TextSlice){
 const block=blocks[slice.block],previous=blocks[slice.block-1];
 // A hidden opening fence may have been counted at the end of the prior
 // page. Restore the heading and top inset on the first *visible* line.
 const startsCode=block.kind==='code'&&previous?.hidden&&sameGroup(previous,block);
 const continued=slice.start>0||!startsCode&&sameGroup(previous,block);
 const endsGroup=slice.end===block.text.length&&!sameGroup(block,blocks[slice.block+1]);
 const scale=block.fontScale??1;
 // Large print PDF headings can leave a lone glyph before a colon on a
 // tablet spread. Cap by the available line, not the two-page viewport.
 element.style.fontSize=block.chapter&&scale>1.5&&target.classList.contains('pdf-continuous')?
  'min('+scale+'em,max(1.3em,calc((var(--leaf-width,100vw) - 2 * min(var(--reading-margin,36px),12vw)) / 12.5)))':
  scale+'em';
 // Forced column breaks retain a leading margin in Chromium. A chapter
 // starting on the right leaf should sit at the same top as a detached page.
 const leading=sourceGap(block,continued?0:block.spaceBefore??0);
 element.style.marginTop=element.classList.contains('chapter-start')?
  'calc(var(--chapter-leading,1) * '+leading+')':leading;
 element.style.marginBottom=`calc(${sourceGap(block,endsGroup?block.spaceAfter??.8:0)} * var(--paragraph-scale,1))`;
 element.style.textIndent='0';
 if(block.align)element.style.textAlign=block.align;
 // Avoid stretching CJK prose on narrow screens. Apply to the whole
 // source block so visible slices and measured columns wrap identically.
 if(block.align==='justify'&&block.kind==='paragraph'&&!block.role&&
    (target.classList.contains('pdf-continuous')||/[\u3400-\u9fff]/u.test(block.text)||/[（(￥¥$€£]\s*\d|\d+[.,]\d+|\d+(?:亿元|万元|美元|千米|公里|公斤|小时|分钟)/u.test(block.text)))
  element.classList.add('flow-prose');
 // A full-width thousands separator is part of the amount. Stretching
 // the preceding label across the column makes the amount hard to scan.
 if(block.align==='justify'&&block.kind==='paragraph'&&!block.role&&/\d(?:[,，]\d{3}){2,}/u.test(block.text))
  element.style.textAlign='start';
 if(block.insetStart)element.style.marginInlineStart=`min(${block.insetStart}em, 12%)`;
 if(block.insetEnd)element.style.marginInlineEnd=`min(${block.insetEnd}em, 12%)`;
 if(block.lineScale!==undefined)element.style.lineHeight=`calc(var(--reading-line, 1.9) * ${block.lineScale})`;
 if(block.kind==='code'&&!continued){
  const language=startsCode?previous.codeLanguage:block.codeLanguage;
  if(language)element.dataset.language=language;
 }
 if(block.kind==='list'&&!continued&&keepStep(blocks,slice.block))element.style.breakAfter='avoid-column';
 if(block.role)element.dataset.prose=block.role;
 if(block.tableUnit!==undefined)element.classList.add('table-label');
 if(block.bookRow){
  element.dataset.bookRow=block.bookRow;
  if(block.tableContext)element.dataset.context=block.tableContext;
  if(block.bookRow==='nutrient'&&blocks[slice.block+1]?.bookRow!=='nutrient')element.dataset.factEnd='';
 }
 if(block.study){
  element.dataset.study=block.study.tone;
  if(block.study.standalone)element.dataset.studyTitle='';
  else{
   element.setAttribute('role','note');
   if(!continued&&endsGroup&&block.text.length<=48&&!block.quoteAfter&&!block.quoteBefore)
    element.dataset.studyShort='';
  }
  if(block.study.alert&&!continued){
   element.dataset.alertLabel=block.study.alert;
   element.setAttribute('aria-label',block.study.alert);
  }
 }
 if(block.keepReply&&!continued)element.style.breakAfter='avoid-column';
 if(block.thematicBreak){
  element.classList.add('thematic-break');
  element.setAttribute('role','separator');
 }
 if(block.role==='subtitle'||block.role==='epigraph')element.setAttribute('role','doc-'+block.role);
 if(block.quoteDepth){
  element.dataset.quoteDepth=String(block.quoteDepth);
  if(block.quoteDepth>1)element.style.marginInlineStart='min(18%, '+(block.quoteDepth-1)*1.1+'em)';
  if(block.quoteBefore)element.dataset.quoteBefore=block.quoteBefore;
 }
 if(block.contents)element.classList.add('printed-contents');
 // Keep a short opening paragraph with its heading. Otherwise Chromium may
 // relax widows before moving the heading, stranding a few words on page 2.
 let prior=previous;
 for(let i=slice.block-2;i>=0&&i>=slice.block-4&&prior?.hidden;i--)prior=blocks[i];
 if(!continued&&block.kind==='paragraph'&&(prior?.heading||prior?.bookRow==='deck'||prior?.role==='subtitle'||prior?.role==='byline')&&
    shortOpening(blocks,slice.block,Number(target.dataset.openingLimit??48)))element.dataset.openingShort='';
 if(!continued&&block.markdown&&block.role!=='verse'&&block.kind==='paragraph'&&shortLineGroup(blocks,slice.block)){
  element.style.breakInside='avoid-column';
  element.style.textAlign='start';
 }
 if(continued)element.dataset.textContinued='true';
 // TXT preserves leading whitespace. PDF collapses ASCII indentation, while
 // ideographic spaces still occupy their original visible width.
 const originalIndent=!block.hiddenPrefix&&(/^\s*\u3000/u.test(block.text)||(!target.classList.contains('pdf-continuous')&&/^[\t ]/u.test(block.text)));
 if(block.kind==='paragraph'&&!continued&&!originalIndent&&(block.firstIndent!==undefined||block.indent)){
  const indent=block.firstIndent;
  element.style.textIndent=indent===undefined?'clamp(1em, calc(100% - 13em), 2em)':
   indent>1&&!block.role?'min('+indent+'em, var(--source-indent-limit, 4em))':indent+'em';
 }
 if(block.listItem){
  const {depth,ordered}=block.listItem;
  element.dataset.listDepth=String(depth);
  element.style.marginInlineStart='min(22%, '+depth*1.35+'em)';
  if(!ordered){
   element.style.paddingInlineStart='1.35em';
   if(!continued)element.dataset.marker=['•','◦','▪','–'][depth];
  }
 }
 if(block.listDepth!==undefined){
  element.dataset.listDepth=String(block.listDepth);
  if(block.listDepth)element.style.marginInlineStart='min(22%, '+block.listDepth*1.35+'em)';
 }
 if(block.numbering){
  element.dataset.numbered='';
  if(block.numbering.column.bulletsOnly){
   element.dataset.dotList='';
   if(!continued&&endsGroup&&block.text.length<=28)element.style.breakInside='avoid-column';
  }
  element.style.setProperty('--number-width',block.numbering.column.em.toFixed(2)+'em');
  element.style.paddingInlineStart='var(--item-width)';
  if(!continued&&!block.listContinuation){
   element.style.textIndent='calc(-1 * var(--item-width))';
   if(block.marker)element.dataset.marker=block.marker;
  }
 }else if(block.kind==='list'&&!block.listItem){
  // Keep the original marker inside the selectable source span. Continued
  // lines align with the item body, including a continuation on a new page.
  const explicit=/^\s*(?:\d+[.)、）]|[-+*•·●▪◦①-⑳]|[（(]\d+[）)])\s*/u.exec(block.text)?.[0];
  if(explicit&&!visiblePrefix(block)){
   const wide=explicit.match(/[、（）\u3000]/gu)?.length??0;
   const offset='min(32%, '+(explicit.length-wide)+'ch + '+wide+'em)';
   element.style.paddingInlineStart=offset;
   if(!continued)element.style.textIndent='calc(-1 * '+offset+')';
  }else if(!continued&&!block.listContinuation)element.dataset.marker=block.marker||'•';
 }
}

export const tableData=new WeakMap<HTMLButtonElement,SheetTarget>();

function sheetAction(cell:HTMLElement,target:SheetTarget){
 const action=cell.ownerDocument.createElement('button');
 action.type='button';action.className='sheet-open';
 action.setAttribute('aria-label','查看全表'+(target.row?'，第 '+target.row+' 行':''));
 action.title='展开完整表格';
 tableData.set(action,target);
 cell.append(action);
}

// A page jump or a new measurement window can start midway through a
// table. Restore the header before layout, never as an overlay. It owns
// no source coordinates, so it cannot duplicate highlights or narration.
function repeatTableHead(table:HTMLTableElement,blocks:readonly StructuredTextBlock[],index:number){
 const row=blocks[index].markdown!.row!;
 const source=index-row.index-1,header=blocks[source],head=header?.markdown?.row;
 if(!head?.heading||head.key!==row.key)return;
 const tr=table.createTHead().insertRow();
 tr.className='table-continuation';
 const doc=table.ownerDocument,empty:TextMarks=new Map();
 head.cells.forEach(([start,end],i)=>{
  const th=doc.createElement('th');th.scope='col';
  th.style.textAlign=head.align[i]??'left';
  if(i===0)sheetAction(th,{matrix:row.matrix,row:row.index});
  appendSourceText(th,doc,header,{block:source,start,end},empty);
  tr.append(th);
 });
}

// Keep a small table with its caption and notes when the group fits.
// If the full group exceeds a leaf, prefer a break before the notes over
// a break in the middle of a source. No duplicate data-reading-blocks.
function groupTableNotes(table:HTMLTableElement){
 const caption=table.previousElementSibling;
 const head=caption?.matches('[data-prose=caption]')?caption:undefined;
 const note=table.nextElementSibling;
 if(!head&&!note?.matches('[data-prose=note]'))return;
 const doc=table.ownerDocument,group=doc.createElement('div');
 group.className='compact-table-group';
 (head??table).before(group);
 if(head)group.append(head);
 group.append(table);
 if(!note?.matches('[data-prose=note]'))return;
 const notes=doc.createElement('div');
 notes.className='compact-table-notes';
 const source=note.nextElementSibling;
 notes.append(note);
 if(source?.matches('[data-prose=note]'))notes.append(source);
 group.append(notes);
}

function paintSlices(target:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,slices:readonly TextSlice[],search?:TextMatch){
 const fragment=target.ownerDocument.createDocumentFragment();
 const compact:HTMLTableElement[]=[];
 const pictures:HTMLElement[]=[];
 const doc=target.ownerDocument;
 let wrapper:HTMLElement|undefined,previous:TextSlice|undefined,lastVisible:TextSlice|undefined,hasVisible=false,wrapperScale=1;
 // At a column break the browser discards the leading margin. A detached
 // page must do the same, including when it starts with hidden Markdown syntax.
 let atTop=true;
 const finish=()=>{
  if(!wrapper)return;
  if(!hasVisible){wrapper.style.display='none';return;}
  if(atTop)wrapper.style.marginTop='0';
  atTop=false;
 };
 for(const slice of slices){
  const block=blocks[slice.block],row=block.markdown?.row;
  if(block.epubImage){
   finish();atTop=false;wrapper=undefined;previous=undefined;
   const box=doc.createElement('div'),cue=doc.createElement('button');
   box.className='epub-picture';
   box.dataset.readingBlock='';box.dataset.sourceBlock=String(slice.block);box.dataset.sourceStart='0';
   box.dataset.section=String(block.section);box.dataset.paragraph=String(block.paragraph);
   box.style.setProperty('--illustration-height',Math.max(72,(Number(target.dataset.leafHeight)||560)*.36)+'px');
   if(block.epubRatio&&Number.isFinite(block.epubRatio)&&block.epubRatio>0){
    box.style.height='auto';
    box.style.aspectRatio=String(block.epubRatio);
    box.style.maxHeight='var(--illustration-height)';
    box.style.minHeight='44px';
   }
   const marker=doc.createElement('span');
   marker.className='text-source-syntax';marker.textContent=block.text;
   cue.type='button';cue.dataset.epubImage=block.epubImage;
   cue.setAttribute('aria-label','正在载入插图');
   box.append(marker,cue);fragment.append(box);pictures.push(box);
   continue;
  }
  if(row){
   finish();atTop=false;wrapper=undefined;previous=undefined;
   const last=fragment.lastElementChild;
   const table=last?.tagName==='TABLE'&&(last as HTMLElement).dataset.group===row.key?
    last as HTMLTableElement:doc.createElement('table');
   if(!table.parentNode){
    table.className='md-table';table.dataset.group=row.key;fragment.append(table);

    table.setAttribute('aria-label','展开完整表格，共 '+(row.matrix.length-1)+' 行');
    if(!row.heading&&row.labels.length<=4)repeatTableHead(table,blocks,slice.block);
    table.dataset.columns=String(row.labels.length);
    if(row.matrix.length<=5&&row.labels.length<=4){
     table.classList.add('md-compact');compact.push(table);
    }
    if(row.labels.length>4)table.classList.add('md-wide');
    if(row.labels.length>10)table.classList.add('md-extra-wide');
    table.style.setProperty('--md-columns',String(row.labels.length));
   }
   const tr=(row.heading?table.createTHead():table.tBodies[0]??table.createTBody()).insertRow();
   tr.dataset.readingBlock='';tr.dataset.sourceBlock=String(slice.block);tr.dataset.sourceStart=String(slice.start);
   tr.dataset.section=String(block.section);tr.dataset.paragraph=String(block.paragraph);
   let pos=0;
   row.cells.forEach(([from,to],i)=>{
    const cell=doc.createElement(row.heading?'th':'td');
    if(row.heading)cell.setAttribute('scope','col');
    cell.dataset.label=row.labels[i];cell.style.textAlign=row.align[i]??'left';tr.append(cell);
    const syntax=(a:number,z:number)=>{
     const text=block.text.slice(Math.max(slice.start,a),Math.min(slice.end,z));
     if(text){const span=doc.createElement('span');span.className='text-source-syntax';span.hidden=true;span.textContent=text;cell.append(span);}
    };
    if(i===0&&(row.heading||row.labels.length>4))sheetAction(cell,{matrix:row.matrix,row:row.index});
    syntax(pos,from);
    const start=Math.max(from,slice.start),end=Math.min(to,slice.end);
    if(end>start)appendSourceText(cell,doc,block,{block:slice.block,start,end},marks,search);
    pos=to;
    if(i===row.cells.length-1)syntax(to,block.text.length);
   });
   continue;
  }
  if(block.hidden&&blocks[slice.block-1]?.markdown?.row)continue;
  const paragraphEnd=(block.kind==='paragraph'||block.kind==='list'||!!block.study&&block.kind==='quote')&&
    (!block.role||block.role==='question'||block.role==='answer'||block.role==='speech')&&!block.contents&&
    slice.end===block.text.length&&!sameGroup(block,blocks[slice.block+1]);
  const source=sliceElement(doc,block,slice,marks,paragraphEnd,search);
  const joined=wrapper&&previous&&previous.block+1===slice.block&&sameGroup(blocks[previous.block],block);
  if(!joined){
   finish();hasVisible=false;lastVisible=undefined;wrapperScale=block.fontScale??1;
   if(block.kind==='heading'){
    wrapper=doc.createElement(`h${Math.max(1,Math.min(6,block.level??1))}`);
    wrapper.className='text-reflow-heading';
    if(block.chapter)wrapper.classList.add('chapter-heading');
    if(block.sectionHeading)wrapper.classList.add('section-heading-text');
    if(block.partLead)wrapper.classList.add('part-lead');
    if(block.parallelHeading)wrapper.classList.add('parallel-heading');
    else if(block.chapterPrefix&&(block.text.length>(block.chapterBody??block.chapterPrefix)+(block.hiddenSuffix??0)||
            sameGroup(block,blocks[slice.block+1])))
     wrapper.classList.add('chapter-titled');
    if(block.group==='book-title'||block.section===0&&block.paragraph===0&&block.level===1&&
       !block.chapter&&slice.block===0&&blocks[1]?.chapter){
     wrapper.classList.add('front-title');
     if(blocks[slice.block+1]?.heading)wrapper.classList.add('before-chapter');
    }
    const before=blocks[slice.block-1];
    // A PDF's large type alone is not evidence of a chapter boundary.
    const semanticChapter=block.chapter||!target.classList.contains('pdf-continuous')&&
      (block.level===1||block.level===2&&block.paragraph===0);
    if(semanticChapter&&block.paragraph>=0&&!slice.start&&!sameGroup(before,block)&&before&&!before.heading&&!block.figure)
      wrapper.classList.add('chapter-start');
   }else{
    wrapper=doc.createElement(block.kind==='quote'?'blockquote':block.kind==='code'?'pre':'p');
    wrapper.className=block.kind==='paragraph'?'text-source-paragraph':`text-reflow-${block.kind}`;
   }
   if(block.noteKey){
    wrapper.classList.add('md-footnote');
    wrapper.setAttribute('role','doc-footnote');
   }
   styleWrapper(wrapper,target,blocks,slice);fragment.append(wrapper);
  }else{
   const endsGroup=slice.end===block.text.length&&!sameGroup(block,blocks[slice.block+1]);
   wrapper!.style.marginBottom=`calc(${sourceGap(block,endsGroup?block.spaceAfter??.8:0)} * var(--paragraph-scale,1))`;
  }
  if(lastVisible&&!block.hidden){
    // CRLF carries a hidden carriage return in the source coordinates.
    // Infer a space from printed letters, not that invisible character.
    const before=blocks[lastVisible.block].text.slice(lastVisible.start,lastVisible.end).replace(/\r$/u,'');
    const after=block.text.slice(Math.max(slice.start,visiblePrefix(block)),slice.end);
    if(block.kind==='code'){
     // Each decoded code row is a block. Only empty source lines need
     // extra separators. Never add whitespace above a detached page.
     if(block.codeGap)wrapper!.append(doc.createTextNode('\n'.repeat(block.codeGap)));
    }
    else if(block.separator==='\n')wrapper!.append(doc.createElement('br'));
    else if(block.separator!==undefined)wrapper!.append(doc.createTextNode(block.separator));
    else if(bondedLatinBreak(before,after))
      wrapper!.append(doc.createTextNode('\u00a0'));
    else if(/[A-Za-z0-9\u00c0-\u024f,;:!?.)\]”’"']$/u.test(before)&&/^[A-Za-z0-9\u00c0-\u024f(\[“‘"']/u.test(after))wrapper!.append(doc.createTextNode(' '));
  }
  source.style.fontSize=`${(block.fontScale??1)/wrapperScale}em`;
  if(block.weight!==undefined)source.style.fontWeight=String(block.weight);
  if(block.italic!==undefined)source.style.fontStyle=block.italic?'italic':'normal';
  if(!slice.start&&(block.figure||block.missing&&target.classList.contains('pdf-continuous'))){
   const cue=doc.createElement('button');
   cue.className='inline-figure';cue.type='button';
   const page=block.figurePage??block.section+1;
   cue.dataset.originalPage=String(page);
   cue.dataset.bounds=JSON.stringify(block.figure??[0,0,1,1]);
   if(block.scanBox)cue.dataset.scanBox=JSON.stringify(block.scanBox);
   cue.setAttribute('aria-label','放大原第 '+page+' 页图表');
   const image=doc.createElement('canvas');image.setAttribute('aria-hidden','true');cue.append(image);
   cue.dataset.caption='原第 '+page+' 页 · 点按放大';
   if(block.bookRow==='inlineArt'){
    const marker=doc.createElement('span');
    marker.className='text-source-syntax';marker.textContent=block.text;
    source.style.display='block';
    cue.style.height=Math.max(54,Math.min((Number(target.dataset.leafHeight)||560)*.34,340))+'px';
    cue.style.margin='0';
    source.replaceChildren(marker,cue);
   }else if(block.plate||block.bookRow==='entryPhoto'){
    // Give the visible leaf and both measurement hosts identical dimensions.
    const height=Number(target.dataset.leafHeight)||560;
    const lead=wrapper!.previousElementSibling;
    if(block.bookRow==='entryPhoto'){
     // Reserve the title, serving and short table before scaling the photo.
     // Large type still gets a usable image and a continued table.
     let nutrients=0;
     for(let j=slice.block+1;j<Math.min(slice.block+16,blocks.length);j++){
      const row=blocks[j].bookRow;
      if(row==='nutrient')nutrients++;
      else if(row!=='entryTitle'&&row!=='deck'&&row!=='nutrition'&&row!=='serving')break;
     }
     const cap=Math.max(68,Math.min(height*.38,320));
     const reserve=14+nutrients*1.8;
     cue.style.height=nutrients?'clamp('+Math.min(cap,152)+'px, calc('+height+'px - '+reserve+'em), '+cap+'px)':cap+'px';
     wrapper!.style.breakAfter='avoid-column';
    }else if(blocks[slice.block-1]?.plateLead&&lead&&!lead.hasAttribute('data-text-continued')){
     // Keep both source anchors in DOM order. The title takes its actual
     // wrapped height; the canvas uses the rest of the column, even offline.
     const group=doc.createElement('div');
     group.className='captioned-plate';
     if((lead.textContent?.length??0)>24)group.classList.add('long-lead');
     group.dataset.lead=blocks[slice.block-1].plateLead;
     lead.before(group);
     group.append(lead,wrapper!);
    }else cue.style.height=Math.max(50,Math.min(height*.865,height-88))+'px';
    cue.dataset.caption='原第 '+(block.section+1)+' 页 · 正在载入图表…';
    source.classList.add('plate-anchor');
    const label=doc.createElement('span');
    label.className='text-source-syntax';label.textContent=source.textContent;
    // A retry is separate from the figure's touch area. Keep its label
    // out of textContent so pagination and selection offsets stay stable.
    const retry=doc.createElement('button');
    retry.type='button';retry.className='figure-retry';
    retry.setAttribute('aria-label','原第 '+(block.section+1)+' 页图表载入失败，点击重试');
    source.replaceChildren(label,cue,retry);
    wrapper!.classList.add('picture-page');
   }else if(block.figureBelow){
    const height=Number(target.dataset.leafHeight)||560;
    cue.style.height=Math.max(68,Math.min(height*(height<300 ? .4 : .5),440))+'px';
    cue.style.marginBlock='.4em 0';
    wrapper!.append(source,cue);
   }else{
    if(block.role==='caption'&&block.figure&&block.figure[3]>=.55&&block.figure[2]<1){
     cue.style.height=Math.max(68,Math.min((Number(target.dataset.leafHeight)||560)*.54,480))+'px';
    }
    wrapper!.append(cue);
   }
   wrapper!.classList.add('with-figure');
  }
  if(block.kind==='code'){
   if(!block.hidden&&block.text.length<=96)source.classList.add('code-short-line');
   if(!block.hidden&&block.text==='\r')source.append(doc.createElement('br'));
   const more=slice.end<block.text.length||sameGroup(block,blocks[slice.block+1]);
   if(more)wrapper!.dataset.codeMore='true';
   else delete wrapper!.dataset.codeMore;
  }
  if(block.quoteAfter)wrapper!.dataset.quoteAfter='true';
  if(!source.parentNode)wrapper!.append(source);
  if(block.epubSummary&&slice.end===block.text.length){
   const open=doc.createElement('button');
   open.type='button';open.dataset.epubSummary=String(block.section);
   open.dataset.label=block.text.trim();open.textContent='查看原书';
   open.setAttribute('aria-label','在原书中查看'+block.text.trim());
   wrapper!.classList.add('epub-summary');
   wrapper!.append(open);
  }
  if(!block.hidden){hasVisible=true;lastVisible=slice;}
  previous=slice;
 }
 finish();
 compact.forEach(groupTableNotes);
 for(const picture of pictures){
  const prev=picture.previousElementSibling,next=picture.nextElementSibling;
  const index=Number(picture.dataset.sourceBlock);
  const same=(other?:StructuredTextBlock)=>other?.section===blocks[index].section;
  const caption=next?.matches('[data-prose=caption]')&&same(blocks[index+1]);
  const lead=prev?.matches('p:not([data-text-continued]),.epub-summary')&&same(blocks[index-1])&&
    (prev.textContent?.length??0)<=56&&(/[：:]\s*$/u.test(prev.textContent??'')||prev.matches('.epub-summary'));
  if(!caption&&!lead)continue;
  const group=doc.createElement('div');
  group.className='epub-picture-group';
  picture.before(group);
  if(caption)group.append(picture,next!);
  else group.append(prev!,picture);
 }
 // A CRLF blank or a Setext underline may follow the final visible row.
 // Trim the printed paragraph's trailing margin, retaining hidden anchors.
 if(target.classList.contains('text-page-visible')){
  let tail=fragment.lastElementChild as HTMLElement|null;
  while(tail?.style.display==='none')tail=tail.previousElementSibling as HTMLElement|null;
  if(tail&&tail!==fragment.lastElementChild)tail.style.marginBottom='0';
 }
 target.replaceChildren(fragment);
}

export function paintTextPage(target:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,page:TextPage,search?:TextMatch){
 const slices:TextSlice[]=[];
 for(let block=page.start.block;block<blocks.length&&block<=page.end.block;block++){
  const start=block===page.start.block?page.start.offset:0,end=block===page.end.block?page.end.offset:blocks[block].text.length;
  if(end>start)slices.push({block,start,end});
 }
 paintSlices(target,blocks,marks,slices,search);
}

// A jump or a change of window can cut through a measured column. Keep
// the edge touching the screen we came from fixed. Only probe ordinary PDF
// prose on the other side; never pull a figure, title or verse into the gap.
export function fillPdfPage(article:HTMLElement,strip:HTMLElement,blocks:readonly StructuredTextBlock[],
 marks:TextMarks,page:TextPage,columns:1|2,backward:boolean){
 const edge=backward?page.start:page.end;
 if(backward?edge.block===0&&edge.offset===0:edge.block>=blocks.length)return page;
 const tail=article.lastElementChild;
 if(!tail?.classList.contains('text-source-paragraph')||tail.matches('[data-prose],.with-figure'))return page;
 const rect=tail.lastElementChild?.getClientRects();
 const last=rect?.[rect.length-1];
 if(!last)return page;
 const bounds=article.getBoundingClientRect();
 if(last.left>=bounds.right-bounds.width/columns-1&&last.bottom>=bounds.top+bounds.height*.74)return page;

 const candidates:TextCursor[]=[];
 const prose=(b:StructuredTextBlock)=>b.kind==='paragraph'&&!b.hidden&&!b.missing&&!b.figure&&!b.plateLead&&
  !b.role&&!b.study&&!b.contents&&!b.numbering&&!b.markdown&&!b.bookRow?.startsWith('toc');
 // Use complete physical rows when possible. A single long OCR row may
 // itself span an entire screen, so include interior CJK character boundaries.
 let budget=2400;
 for(let i=edge.block-(backward&&!edge.offset?1:0);i>=0&&i<blocks.length&&budget>0&&Math.abs(i-edge.block)<=64;i+=backward?-1:1){
  const block=blocks[i];
  if(!prose(block))break;
  const text=block.text,at=i===edge.block?edge.offset:backward?text.length:0;
  const limit=backward?Math.max(0,at-budget):Math.min(text.length,at+budget);
  const add=(offset:number)=>{
   const cursor=normalizeCursor(blocks,{block:i,offset});
   const next=blocks[cursor.block];
   if(next&&(/\s/u.test(next.text[cursor.offset])||closingPunctuation.test(next.text[cursor.offset])))return;
   candidates.push(cursor);
  };
  if(text.length>48){
   for(let j=at+(backward?-8:8);backward?j>limit:j<limit;j+=backward?-8:8)
    if(/[\u3400-\u9fff]/u.test(text[j])&&!/[（《「『“‘【]/u.test(text[j-1]))add(j);
  }
  if(limit===0||limit===text.length)add(limit);
  budget-=Math.abs(at-limit);
 }
 // The measurement strip already has the same padding, leaf width and
 // line spacing. Probe it off screen, never mutating the displayed notes.
 let low=0,high=candidates.length;
 let result=page;
 while(low<high){
  const mid=(low+high)>>>1,cursor=candidates[mid];
  const trial=backward?{start:cursor,end:page.end}:{start:page.start,end:cursor};
  paintTextPage(strip,blocks,marks,trial);
  if(strip.scrollWidth>article.clientWidth+1)high=mid;
  else{result=trial;low=mid+1;}
 }
 return result;
}

// The background index uses the very same paired leaves as a live turn.
// A single sealed leaf is not enough to advance a non-final spread.
export function measureReaderWindow(article:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,
 start:TextCursor,width:number,columns:1|2,budget:number):WindowLayout{
 const sample=measureTextWindow(article,blocks,marks,start,width/columns,budget,columns);
 if(columns===1)return sample;
 const sealed=pageColumns(sample.sealed,columns,sample.eof);
 return {...sample,pages:pageColumns(sample.pages,columns,true),sealed,next:sealed.at(-1)?.end??start};
}

export function measureTextWindow(article:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,start:TextCursor,width:number,charBudget=8000,minLeaves=1):WindowLayout{
 const originStart=normalizeCursor(blocks,start);
 // The portal is one leaf even when the visible surface is two pages.
 article.style.setProperty('--leaf-width',width+'px');
 let budget=charBudget,nodeLimit=96;
 // Wider/taller screens may need a larger sample before two trailing pages
 // can be carried into the next task without an artificial paragraph ending.
 for(let attempt=0;attempt<12;attempt++,budget*=2,nodeLimit*=2){
  const window=windowSlices(blocks,originStart,budget,nodeLimit);
  paintSlices(article,blocks,marks,window.slices);
  const style=getComputedStyle(article),gap=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
  article.style.width=width+'px';article.style.columnWidth=Math.max(1,width-gap)+'px';article.style.columnGap=gap+'px';
  const count=Math.max(1,Math.ceil((article.scrollWidth-1)/width)),origin=article.getBoundingClientRect().left;
  const column=(rect:DOMRect)=>Math.max(0,Math.floor((rect.left-origin+1)/width));
  const entries=Array.from(article.querySelectorAll<HTMLElement>('[data-reading-block]')).flatMap(element=>{
   const box=element.getBoundingClientRect(),block=Number(element.dataset.sourceBlock),start=Number(element.dataset.sourceStart);
   if(blocks[block].hidden||!box.height||!box.width)return[];
   const slice={block,start,end:start+(element.textContent?.length??0)};
   return[{element,slice,first:column(box),last:Math.max(0,Math.floor((box.right-origin-1)/width))}];
  });
  const runs=new WeakMap<HTMLElement,{node:Node;start:number;length:number}[]>();
  const rangeAt=(element:HTMLElement,offset:number)=>{
   const sourceBlock=blocks[Number(element.dataset.sourceBlock)],sourceStart=Number(element.dataset.sourceStart);
   offset=Math.max(offset,visiblePrefix(sourceBlock)-sourceStart);
   let texts=runs.get(element);
   if(!texts){
    texts=[];let offset=0;const walker=article.ownerDocument.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    for(let node=walker.nextNode();node;node=walker.nextNode()){const length=node.textContent?.length||0;if(length)texts.push({node,start:offset,length});offset+=length;}
    runs.set(element,texts);
   }
   const displayed=(run:{node:Node})=>!run.node.parentElement?.closest('.text-source-syntax');
   const run=texts.find(run=>offset<run.start+run.length&&displayed(run))||texts.filter(displayed).at(-1);if(!run)return null;
   const at=Math.max(0,Math.min(run.length-1,offset-run.start)),range=article.ownerDocument.createRange();range.setStart(run.node,at);range.setEnd(run.node,at+1);return range;
  };
  const starts:TextCursor[]=[originStart];
  for(let page=1;page<count;page++){
   const entry=findPageBlock(entries,page);if(!entry)continue;
   const offset=(entry.element.tagName==='TR'||blocks[entry.slice.block].plate||blocks[entry.slice.block].epubImage)&&entry.first===page?0:firstOffsetOnPage(entry.slice.end-entry.slice.start,page,offset=>{
    const range=rangeAt(entry.element,offset);return range?column(range.getBoundingClientRect()):page;
   });
   const cursor=normalizeCursor(blocks,{block:entry.slice.block,offset:entry.slice.start+offset});
   if(compareCursor(cursor,starts[starts.length-1])>0&&compareCursor(cursor,window.end)<0)starts.push(cursor);
  }
  const sealed=sealPages(starts,window.end,window.eof);
  if(sealed.needsMore||!window.eof&&sealed.pages.length<minLeaves)continue;
  return{pages:sealPages(starts,window.end,true).pages,sealed:sealed.pages,next:sealed.next,eof:window.eof};
 }
 throw new Error('当前窗口无法完成文字分页，请调整字号或窗口大小后重试。');
}
