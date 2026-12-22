import {chapterReference} from './chapterReference.ts';
import {parserDiagnostic} from './epubIndex.ts';
import {summaryLevel} from './textStudy.ts';
import type {StructuredTextBlock,StructureHint} from './textStructure';

// A definition lead is not a new navigation target. Exclude ordinary
// transitional clauses, dialogue and an isolated "是" in running prose.
export function definitionLead(text:string){
 const term=/^\s*(?:所谓)?([“「『]?[\p{Script=Han}A-Za-z]{2,12}[”」』]?)(?:[，,]?\s*(?:是指|指的是|又称|也称为|是(?:展示|衡量|反映|描述))|[，,]\s*(?:指|是)(?!否|不|因为|为了)|(?=[：:]))/u.exec(text);
 if(!term||/^(?:这是|至于|而且|其实|所谓的|比如|例如|如果|但是|所以|我们|大家|他们|需要|一般|注意|注释|问题|答案|本章|本节|图表|首先|然后|最后|另外|由此)/u.test(term[1]))return;
 if(/^(?:这|那|有的|只有|在|对于|关于|通过|凡是|值得|所谓的)/u.test(term[1])||
    /[是把让将]/u.test(term[1])||text.slice(term[0].length).trim().length<4)return;
 if(/[：:]/u.test(text[term[0].length]??'')&&!/^(?:关键词|关键字|名词解释|定义|概念|术语|知识链接|计算公式|要点|示例)$/u.test(term[1]))return;
 return term[0].indexOf(term[1])+term[1].length;
}

// Only mark a weak “名词，是…” inside prose when the author has
// already mentioned that term. Keep offsets in the original UTF-16 text.
function inlineDefinitions(text:string){
 const ranges:[number,number][]=[];
 for(const m of text.matchAll(/[。；！？;]\s*(?=(?:所谓)?[“「『]?[\p{Script=Han}A-Za-z]{2,12}[”」』]?[，,]?\s*(?:是|指|又称|也称为))/gu)){
  const start=m.index+m[0].length;
  const sentence=text.slice(start,start+96).split(/[。；！？;]/u,1)[0];
  const end=definitionLead(sentence);
  if(!end)continue;
  if(/^[，,]\s*是(?!指)/u.test(sentence.slice(end))&&
     !text.slice(0,start).includes(sentence.slice(0,end)))continue;
  ranges.push([start,start+end]);
 }
 return ranges;
}

function subtopic(label:string,following:string,illustrated=false){
 if(following.length>=12&&/^“[\p{Script=Han}A-Za-z]{2,10}”[\p{Script=Han}A-Za-z]{2,16}$/u.test(label))return true;
 if((illustrated||following.length>=8)&&/^[（(][一二三四五六七八九十百]{1,5}[）)][\p{Script=Han}A-Za-z]{2,18}[：:]?$/u.test(label))return true;
 if(illustrated&&/^[\p{Script=Han}]{2,14}$/u.test(label))return true;
 if(!/^[\p{Script=Han}]{2,18}$/u.test(label))return false;
 if(/^(?:知识链接|本节要点|本章要点|术语解释|名词解释|关键概念)$/u.test(label))return true;
 return following.length>=20&&following.startsWith(label)||!!labelRank(following)&&/^[^：:]+[：:]/u.test(following);
}

// Match short standalone labels, never a sentence just mentioning a chapter.
export function labelRank(label:string){
 const text=label.trim();
 if(!text||text.length>48||/[。；;！!？?]|\.\.\./u.test(text))return;
 const summary=summaryLevel(text);
 if(summary)return summary;
 const chapter=/^第[ 　]*[一二三四五六七八九十百零〇两0-9０-９]+[ 　]*([章部篇卷节節])(?:[ 　:：—-]+[^，,]+)?$/u.exec(text);
 if(chapter&&!chapterReference(text))return /[节節]/u.test(chapter[1])?3:2;
 if(/^[\u3400-\u9fff]{2,9}[ 　]*[0-9０-９]{1,3}[：:][ 　]*[^，,：:]{2,22}$/u.test(text))return 4;
}

// Distinguish a short table label and its unit from an ordinary
// parenthetical remark. Return a source offset, not a rewritten string.
export function tableUnitAt(text:string){
 if(text.length>64)return;
 const part=/[（(](?:单位|币种|计量单位)[：:][^()（）。，；！？\n]{1,28}[）)]\s*$/u.exec(text);
 if(part&&/^(?:[一二三四五六七八九十百]+、|表[\d一二三四五六七八九十]|[^()（）。，；！？]{1,22}(?:表|明细|统计))[^()（）。，；！？]*$/u.test(text.slice(0,part.index)))return part.index;
}

// Use existing nodes: changing the element tree would invalidate EPUB CFIs.
export function markEpubHeadings(doc:Document){
 // Keep original DOM paths (bookmarks use CFIs). Only mark independent
 // illustrations, never inline icons, linked navigation or table cells.
 for(const img of doc.querySelectorAll<HTMLImageElement>('body img')){
  if(img.closest('a,button,nav,table,svg,[hidden],[role=button]'))continue;
  const wrap=img.parentElement;
  const plate=img.closest('figure,.picture,.illustration')??
   (wrap?.matches('p,div')&&wrap.childElementCount===1&&!wrap.textContent?.trim()?wrap:null);
  if(!plate||plate.querySelectorAll('img,svg,video').length!==1)continue;
  img.dataset.readerIllustration='';
  plate.setAttribute('data-reader-plate','');
  const after=plate.nextElementSibling,before=plate.previousElementSibling;
  if(after?.matches('.imgIntro,.image-caption,figcaption')||
     after?.matches('p,div')&&/^(?:图|圖|Fig(?:ure)?\.?)\s*[\d一二三四五六七八九十]+(?:[.\-－–]\d+)*\s+[^。！？]{1,60}$/iu.test(after.textContent?.trim()??'')){
   after.setAttribute('data-reader-caption','');
   plate.setAttribute('data-reader-caption-below','');
  }else if(before?.matches('p')&&/^[^。！？]{1,56}[：:]$/u.test(before.textContent?.trim()??'')){
   before.setAttribute('data-reader-figure-lead','');
  }
 }
 // Highlight ranges preserve the publisher's DOM, including CFI paths.
 const win=doc.defaultView;
 const terms=win?.CSS?.highlights&&win.Highlight?new win.Highlight():undefined;
 for(const el of doc.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,p,div[role="heading"],div.title,div.chapter-title,div.chapter_title,div.section-title,div.section_title,div.heading')){
  if(el.closest('nav,aside,figure,table,pre,blockquote,li,svg')||el.querySelector('p,h1,h2,h3,h4,h5,h6'))continue;
  const text=el.textContent?.trim()??'';
  if(!text)continue;
  const native=/^h[1-6]$/i.test(el.localName)?Number(el.localName[1]):undefined;
  const next=el.nextElementSibling;
  const illustrated=!!next?.matches('.picture,figure');
  const following=illustrated?next?.nextElementSibling:next;
  if(el.matches('p.content')&&tableUnitAt(text)!==undefined)el.dataset.readerTableLabel='';
  const topic=el.matches('p.content')&&!chapterReference(text)&&subtopic(text,following?.textContent?.trim().slice(0,80)??'',illustrated);
  const rank=labelRank(text)??native??(topic?4:undefined)??(text.length<=72&&(
   el.matches('[role="heading"]')?Number(el.getAttribute('aria-level'))||3:
   el.matches('.chapter-title,.chapter_title,.title,.contentTitle1')?2:
   el.matches('.section-title,.section_title,.contentTitle2')?3:el.matches('.heading,.contentTitle3')?4:el.matches('.contentTitle4')?5:undefined));
  if(rank)el.dataset.readerHeading=String(Math.min(6,Math.max(1,rank)));
  if(!rank&&el.matches('p.content')&&!chapterReference(text)&&/^[\p{Script=Han}]{2,14}$/u.test(text)&&
     next?.matches('p.content')&&(next.textContent?.length??0)>=28)
   el.dataset.readerHeading='4';
  // Some converted Chinese books put the entire opening conversation
  // in one italic wrapper. Don't flatten an epigraph or a real blockquote.
  if(rank&&rank<=2&&next?.matches('div.quotation')&&next.childElementCount>=5){
   const lines=Array.from(next.children).slice(0,8);
   if(lines.every(p=>p.localName==='p')&&
      lines.filter(p=>/^\s*[“「][^”」]*[\p{Script=Han}][^”」]*[”」]/u.test(p.textContent??'')).length>=3)
    next.setAttribute('data-reader-conversation','');
  }
  const node=el.firstChild;
  if(terms&&!el.dataset.readerHeading&&node?.nodeType===3&&el.matches('p')){
   const value=node.textContent??'',end=definitionLead(value);
   const ranges=inlineDefinitions(value);
   if(end)ranges.unshift([value.length-value.trimStart().length,end]);
   for(const [from,to] of ranges){
    const range=doc.createRange();
    range.setStart(node,from);range.setEnd(node,to);
    terms.add(range);
   }
  }
 }
 if(terms&&terms.size)win!.CSS.highlights.set('reader-term',terms);
}

// Old phone imports indexed both the entire blockquote and each child.
// Require an exact multi-paragraph echo from the legacy extractor. Keep
// the original paragraph IDs so existing text anchors still resolve.
function legacyQuote(blocks:StructuredTextBlock[],index:number,hints:Map<number,StructureHint>){
 const quote=blocks[index],hint=hints.get(quote.paragraph);
 if(quote.kind!=='quote'||hint?.kind!=='quote'||hint.group||quote.text.length>4096)return;
 let rest=quote.text.trim();
 for(let j=index+1;j<blocks.length&&j<=index+32;j++){
  const b=blocks[j],part=hints.get(b.paragraph);
  if(b.kind!=='paragraph'||part?.kind!=='paragraph'||part.group||b.hidden||b.figure||b.role||b.study||
     !b.text.trim()||!rest.startsWith(b.text.trim()))return;
  rest=rest.slice(b.text.trim().length).trimStart();
  if(rest)continue;
  if(j===index+1)return;
  quote.hidden=true;
  const group=blocks[index+1].group;
  for(let k=index+1;k<=j;k++){
   const child=blocks[k];
   child.kind='quote';child.group=group;
   if(k!==index+1)child.separator='\n';
  }
  return;
 }
}

function restoreEpubRows(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>,breaks:Set<number>){
 for(let i=start;i<blocks.length;i++){
  const b=blocks[i];
  legacyQuote(blocks,i,hints);
  if(i===start||b.kind!=='paragraph'||b.hidden||b.role||breaks.has(b.paragraph))continue;
  const prev=blocks[i-1],a=hints.get(prev.paragraph),h=hints.get(b.paragraph);
  // Old phones separated real paragraphs with two newlines. Join a
  // single indented XML source newline only with matching prose styles.
  if(prev.kind!=='paragraph'||prev.hidden||prev.role||prev.study||b.study||
     a?.kind!=='paragraph'||h?.kind!=='paragraph'||a.group||h.group||
     h.joinPrevious===false||h.separator!==undefined||a.fontScale!==h.fontScale||
     a.align!==h.align||a.firstIndent!==h.firstIndent||a.weight!==h.weight||
     !/[\u3400-\u9fff，、]$/u.test(prev.text.trimEnd())||prev.text.trim().length<10)continue;
  const pad=/^(?: {3,}|\t+)(?=[\u3400-\u9fff])/u.exec(b.text);
  if(!pad||labelRank(b.text))continue;
  b.group=prev.group;b.hiddenPrefix=pad[0].length;b.separator='';
  const suffix=prev.text.length-prev.text.trimEnd().length;
  if(suffix)prev.hiddenSuffix=suffix;
 }
}

// Work on whole visual paragraphs. An inline bold phrase or a reference
// fragment must not change the hierarchy of its containing paragraph.
export function styleEpubText(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>,title:string,breaks:Set<number>){
 if(start===blocks.length)return;
 const firstHint=hints.get(blocks[start].paragraph);
 const generated=/^e\d+:0$/u.test(firstHint?.group??'');
 // A failed XML parse may be the entire cached chapter. Do not show
 // the browser's diagnostic as prose, or erase any following body rows.
 const initial=blocks[start];
 if(initial.kind!=='code'&&initial.text.trimStart().startsWith('This page contains the following errors:')){
  let end=start;
  for(;end<Math.min(start+3,blocks.length);end++){
   if(!parserDiagnostic(blocks.slice(start,end+1).map(b=>b.text).join('\n')))continue;
   for(let j=start;j<=end;j++){
    const b=blocks[j];
    b.kind='paragraph';b.heading=undefined;b.hidden=true;
   }
   if(end===blocks.length-1)Object.assign(initial,{hidden:false,missing:true,weight:400,fontScale:1,
    text:'本节缓存不完整，请打开原书排版或重新下载本书。'});
   break;
  }
 }
 const duplicate=title.trim()&&blocks[start].text.trim()===title.trim()&&blocks[start+1]?.text.trim()===title.trim();
 const last=blocks.length-1;
 const debris=blocks[last].text.trim()==='div>'&&blocks[last].kind==='paragraph'&&duplicate&&
  (generated||!firstHint&&!!labelRank(title));
 // With no chapter bytes, never guess a lost glyph. A single split UTF-8
 // seam and a matching displaced tail can still be shown in place, with
 // an ellipsis for the unreadable glyph. Never persist this approximation.
 const tail=blocks[debris?last-1:last];
 if(duplicate&&(generated||debris)&&!hints.get(tail.paragraph)?.relocated&&
    tail.kind==='paragraph'&&/^�[\p{Script=Han}]{0,8}[。！？]$/u.test(tail.text.trim())){
  const lost=blocks.slice(start+2,debris?last-1:last).filter(b=>(b.kind==='paragraph'||b.kind==='list'||b.heading&&!hints.has(b.paragraph))&&/[\p{Script=Han}]�$/u.test(b.text.trimEnd()));
  if(lost.length===1){
   const line=lost[0];
   line.text=line.text.trimEnd().slice(0,-1)+'…'+tail.text.trim().slice(1);
   if(line.heading)Object.assign(line,{kind:'paragraph',heading:undefined,level:undefined,fontScale:1});
   tail.hidden=true;
  }
 }
 for(let i=start;i<blocks.length;i++){
  const b=blocks[i];
  if(hints.get(b.paragraph)?.relocated||i===last&&debris){
   b.hidden=true;b.heading=undefined;b.kind='paragraph';b.group='hidden:'+b.section+':'+b.paragraph;
  }
 }
 restoreEpubRows(blocks,start,hints,breaks);
 // A printed table of contents is not a second set of chapter anchors.
 const entry=/^第[一二三四五六七八九十百零〇两0-9０-９]{1,6}([章节節])[ 　]/u;
 const contents=/^目\s*[录錄]$/u.test(title.trim())&&
  blocks.slice(start).filter(b=>b.text.length<=48&&entry.test(b.text.trim())).length>=3;
 let duplicateTitle=false;
 for(let i=start;i<blocks.length;){
  const first=blocks[i];
  let end=i+1;
  while(end<blocks.length&&blocks[end].group===first.group)end++;
  const group=blocks.slice(i,end);
  i=end;
  if(first.align==='right'||first.align==='end'||first.hidden||first.role||first.figure||first.contents||first.study||
     first.kind!=='paragraph'&&first.kind!=='heading')continue;
  const label=group.map(b=>b.text).join('').trim();
  if(!/[\u3400-\u9fff]/u.test(label))continue;
  const hint=hints.get(first.paragraph);
  // Some NAS imports include <head><title> as an extra line immediately
  // above the same visible heading. Never hide an unrelated introduction.
  if(first===blocks[start]&&(!hint||generated)&&group.length===1&&end<blocks.length&&label.length<=72&&
     label===title.trim()&&!breaks.has(blocks[end].paragraph)){
   const next=blocks[end];
   let heading=next.text;
   for(let j=end+1;j<blocks.length&&heading.length<=100&&blocks[j].group===next.group;j++)heading+=blocks[j].text;
   const body=heading.replace(/^第[一二三四五六七八九十百零〇两0-9０-９]+[章節节篇部卷][\s：:—-]*/u,'');
   const compact=(s:string)=>s.replace(/\s+/gu,'');
   if(!next.hidden&&(generated&&compact(heading)===compact(label)||
      (next.heading||labelRank(heading))&&[compact(heading),compact(body)].includes(compact(label)))){
    duplicateTitle=true;
    first.hidden=true;first.heading=undefined;first.kind='paragraph';
    continue;
   }
  }
  const item=contents&&label.length<=48&&entry.exec(label);
  if(item){
   const section=item[1]!=='章';
   for(const b of group){
    b.kind='paragraph';b.heading=undefined;b.level=undefined;b.weight=section?400:700;
    b.fontScale=1;b.indent=false;b.firstIndent=0;b.align='start';b.insetStart=section?1.5:0;
    b.spaceBefore=section?0:.65;b.spaceAfter=.25;
   }
   continue;
  }
  const opening=duplicateTitle&&first===blocks[start+1];
  // Publisher paragraph sizes (often 1.44em) must not turn a numbered
  // table lead into a title larger than its parent section at reader zoom.
  if(first.kind==='paragraph'&&/^(?:\d{1,3}[.．、](?!\d)|[^。！？]{1,54}[：:]$)/u.test(label)&&
     !labelRank(label)&&!first.chapter&&first.align!=='center'){
   for(const b of group){
    b.fontScale=Math.min(1,b.fontScale??1);
    b.lineScale=1;
    b.spaceBefore=Math.min(.35,b.spaceBefore??0);
    b.spaceAfter=Math.min(.45,b.spaceAfter??.45);
   }
  }
  const topic=group.length===1&&!chapterReference(label)&&(generated||hint?.group?.startsWith('local:'))&&
   (subtopic(label,blocks[end]?.text.trim().slice(0,80)??'')||
    generated&&hint?.indent&&first.align==='justify'&&(hint.fontScale??1)>1&&
    /^[\p{Script=Han}]{2,14}$/u.test(label)&&blocks[end]?.kind==='paragraph'&&
    blocks[end].text.length>=28&&blocks[end].group!==first.group);
  // A converted chapter opener may put a damaged separator immediately
  // before the lesson number. Mask only this prefix, keeping all offsets.
  const lesson=first.kind==='paragraph'&&group.length===1&&end<=start+3&&
   blocks[end-2]?.heading&&/^第[一二三四五六七八九十百〇零\d]+章$/u.test(blocks[end-2].text.trim())&&
   /^\??第[一二三四五六七八九十百〇零\d]+[课課讲講][：:　 ]\s*[^。；！？]{2,36}$/u.test(label);
  if(lesson&&label.startsWith('?'))first.hiddenPrefix=first.text.indexOf('?')+1;
  const semantic=labelRank(label)??(opening?2:lesson?3:topic?4:undefined);
  const rank=semantic??(first.heading?first.level:undefined);
  const section=semantic===3&&/^第/u.test(label);
  const labelEvidence=opening||lesson||topic||!!summaryLevel(label)&&!!hint?.indent||label===title.trim()||first.align==='center'||(first.weight??400)>=600||
   (first.fontScale??1)>1.05||(!hint||rank===4||section&&/^第[^节節]{1,6}[节節][ 　:：]/u.test(label))&&end<blocks.length;
  if(!rank&&first.kind==='paragraph'&&!first.noteLead&&!first.marker&&first.align!=='center'){
   const explicit=hint?.termEnd;
   const lead=explicit&&Number.isInteger(explicit)&&explicit>0&&explicit<=Math.min(32,first.text.length)?
    explicit:definitionLead(first.text);
   if(lead)first.noteLead=lead;
   const ranges=inlineDefinitions(first.text).filter(([start])=>start>=(lead??0));
   if(ranges.length)first.termRanges=ranges;
  }
  if(rank&&(first.heading||labelEvidence)){
   // Some chapter summaries consist entirely of an illustration. Offer
   // the original at this heading rather than attaching it to the next chapter.
   if(group.length===1&&summaryLevel(label)&&blocks.slice(end).every(b=>b.hidden))first.epubSummary=true;
   const minimum=rank<=2?1.32:rank===3?1.19:1.1;
   for(const b of group){
    b.kind='heading';b.heading=true;b.level=rank;
    b.fontScale=Math.max(minimum,Math.min(rank<=2?1.6:rank===3?1.25:1.15,b.fontScale??1));
    b.weight=Math.max(700,b.weight??0);
    b.indent=false;b.firstIndent=0;delete b.lineScale;
    b.align=rank<=2||section?'center':'start';
    if(section)b.sectionHeading=true;
    b.spaceBefore=rank<=2?1.05:.82;b.spaceAfter=.42;
   }
  }else if(first.kind==='paragraph'&&(label.length>=18&&/[。！？；，]/u.test(label)||(label.length>=8||generated&&hint?.indent&&first.align==='justify')&&/[。！？][”」』]?$/.test(label))&&
     !group.some(b=>b.align==='center'||b.align==='end'||b.align==='right'||b.separator==='\n'||b.insetStart||b.insetEnd)){
   if(hint?.indent===undefined&&first.firstIndent===undefined&&!/^[\s“「『]/u.test(first.text))first.indent=true;
   for(const b of group){
    b.fontScale=1;b.lineScale=1;
    b.spaceBefore=Math.min(.35,b.spaceBefore??0);
    b.spaceAfter=Math.max(.35,Math.min(.55,b.spaceAfter??.5));
   }
  }
 }
}
