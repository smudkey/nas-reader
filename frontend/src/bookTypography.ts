import type {StructureHint,StructuredTextBlock} from './textStructure';
import {chapterReference} from './chapterReference.ts';

type Sample={n:number;text:string;unloaded?:boolean;structure?:StructureHint[]};
type Counts={count:number;sections:number;short:number;distinct:number;body:number;numbers:number;entries:number;captions:number};
export type Typography=Record<string,Counts>;
const number=/^(?:[0-9０-９]{1,3}[.．、)）]|[（(][0-9０-９]{1,3}[）)])(?![0-9０-９])\s*(?=\S)/u;
const caption=/^(?:附?[图表圖]\s*[0-9０-９一二三四五六七八九十]|图注|表注|资料来源|数据来源|来源[:：]|Fig(?:ure)?\.?\s*\d|Table\s*\d)/iu;
const ending=/[。！？；：.!?;:][”」』]?$/u;
const scaleKey=(h:StructureHint)=>Math.round((h.fontScale??1)*20);
function keyOf(h:StructureHint,text=''){
 const key=scaleKey(h)+':'+Number((h.weight??400)>=600)+':'+Number(h.align==='center');
 // "1. Section", "1、step" and "(1) note" can coexist at the same size.
 const prefix=number.exec(text)?.[0];
 if(!prefix)return key;
 return key+(/^[（(]/u.test(prefix)?':pair':/[.．]/u.test(prefix)?':dot':prefix.includes('、')?':comma':':close');
}
const short=(s:string)=>s.length>=2&&s.length<=23&&!/[，。；：！？,;:!?…]|\.$/u.test(s);
const eligible=(h:StructureHint,fmt:string)=>!h.figure&&!h.pdfSplit&&!h.caption&&!h.marker&&
 (!h.kind||h.kind==='paragraph'||fmt==='pdf'&&h.kind==='heading');
const useful=(s:string)=>!!s&&!caption.test(s)&&!/[|\t]/u.test(s)&&/[a-zA-Z\u3400-\u9fff]/u.test(s);

// Same compact histogram as backend/app/book_typography.py. Never train
// on a partial window: its styles would change while turning pages.
export function collectTypography(sections:readonly Sample[],format:string):Typography{
 const stats:Typography={},labels=new Map<string,Set<string>>();
 if(sections.some(s=>s.unloaded))return stats;
 for(const section of sections){
  const hints=section.structure;
  if(!hints?.length)continue;
  const lines=section.text.match(/[^\n]+/gu)??[],seen=new Set<string>();
  for(const [i,h] of hints.entries()){
   const illustration=format==='epub'&&!!h.imagesBefore?.length&&h.align==='center'&&h.kind==='paragraph';
   if(!eligible(h,format)&&!(illustration&&h.caption))continue;
   const p=h.paragraph,y=h.pdfBox?.[1];
   if(format==='pdf'&&y!==undefined&&lines.length>=3&&(h.fontScale??1)<=1.05&&h.kind!=='heading'&&
      (p===0&&y<=.105||p===lines.length-1&&y>=.895))continue;
   const text=lines[p]?.trim()??'';
   const named=illustration&&(h.caption||caption.test(text));
   if(!named&&!useful(text))continue;
   const key=keyOf(h,text),row=stats[key]??={count:0,sections:0,short:0,distinct:0,body:0,numbers:0,entries:0,captions:0};
   if(!seen.has(key)){row.sections++;seen.add(key);}
   row.count++;
   if(named)row.captions++;
   else if(number.test(text)){
    row.numbers++;
    if(ending.test(text)||text.length>=36)row.entries++;
   }else if(text.length>=24&&h.align!=='center'&&h.align!=='right'&&h.align!=='end'){
    row.body+=Math.min(160,text.length);
   }else if(short(text)&&!h.joinPrevious&&(!h.group||h.group!==hints[i+1]?.group)){
    row.short++;
    if(row.distinct<3){
     const set=labels.get(key)??new Set<string>();
     set.add(text);labels.set(key,set);row.distinct=set.size;
    }
   }
  }
 }
 return stats;
}

// Estimate the body from prose, not covers or the number of short labels.
// One large paragraph or a mixture of unrelated layouts is insufficient.
export function bookTypography(sections:readonly Sample[],format:string,stats?:Typography){
 if(format!=='epub'&&format!=='pdf')return;
 stats??=collectTypography(sections,format);
 const sizes=new Map<number,number>();
 let total=0;
 for(const [key,row] of Object.entries(stats)){
  if(!row?.body||row.sections<2)continue;
  const size=Number(key.split(':')[0]);
  sizes.set(size,(sizes.get(size)??0)+row.body);
  total+=row.body;
 }
 const [body,chars]=[...sizes].sort(([a,x],[b,y])=>y-x||Math.abs(a-20)-Math.abs(b-20))[0]??[0,0];
 if(chars<180||chars<total*.45||body<16||body>44)return;
 const headings=new Set<string>(),numbering=new Map<string,'list'|'mixed'>(),bodyStyles=new Set<string>(),captions=new Set<string>();
 for(const [key,row] of Object.entries(stats)){
  if(!row||row.sections<2)continue;
  const [size,bold,center]=key.split(':').map(Number);
  if(!bold&&!center&&row.body>=Math.max(180,total*.15))bodyStyles.add(key);
  if(center&&size<body&&row.captions>=3&&row.captions*2>=row.count)captions.add(key);
  if(row.sections>=3&&row.distinct>=3&&row.short>=row.count*.8&&!row.body&&
     (size>=body*1.12||bold&&size>=body*.95||center&&size>body))headings.add(key);
  if(row.numbers>=4)numbering.set(key,row.entries*3>=row.numbers*2?'list':'mixed');
 }
 return {body,headings,numbering,bodyStyles,captions};
}

type Profile=NonNullable<ReturnType<typeof bookTypography>>;

// A numbered label followed by an explanation is not the same as a
// consecutive list. Require a second matching, sequential label with
// intervening prose, inside the same source section.
function numberedSubhead(lines:string[],p:number,hints:Map<number,StructureHint>){
 const read=(index:number)=>{
  const text=lines[index]?.trim()??'',marker=number.exec(text)?.[0];
  if(!marker)return;
  const label=text.slice(marker.length);
  const h=hints.get(index);
  if(!h||h.kind&&h.kind!=='paragraph'||h.caption||h.figure||h.imagesBefore||h.imagesAfter||
     !short(label)||!useful(label)||/[、；;]|[.·]{2}/u.test(label))return;
  return {value:Number(marker.normalize('NFKC').match(/\d+/u)?.[0]),type:keyOf(h,text).split(':')[3]};
 };
 const here=read(p);
 if(!here||(lines[p+1]?.trim().length??0)<20||number.test(lines[p+1].trim())||
    number.test(lines[p-1]?.trim()??'')||hints.get(p+1)?.imagesBefore)return false;
 for(const direction of [1,-1]){
  for(let d=1;d<=12;d++){
   const index=p+direction*d,line=lines[index]?.trim();
   if(!line||hints.get(index)?.kind==='heading'||/^第.{1,8}[章节節篇]/u.test(line))break;
   if(!number.test(line))continue;
   const other=read(index);
   if(d>=2&&other?.type===here.type&&other.value===here.value+direction&&
      (lines[index+1]?.trim().length??0)>=20&&!number.test(lines[index+1].trim()))return true;
   break;
  }
 }
 return false;
}

export function adaptTypography(profile:Profile,section:Sample,format:string,hints:Map<number,StructureHint>){
 if(!hints.size)return;
 const lines=section.text.match(/[^\n]+/gu)??[];
 const original=new Map(hints);
 for(const [p,h] of original){
  if(!eligible(h,format)||h.relocated||h.runningMargin||h.pdfFolio||h.termEnd||
     h.align==='right'||h.align==='end'||h.italic||h.separator!==undefined||
     h.joinPrevious||h.group&&(h.group===hints.get(p-1)?.group||h.group===hints.get(p+1)?.group))continue;
  // Preserve explicit publisher markup and hand-authored groups.
  if(h.group&&!(format==='pdf'?/^p\d+:\d+$/u:/^(?:e\d+|local):\d+$/u).test(h.group))continue;
  const text=lines[p]?.trim()??'';
  if(!useful(text)||/^(?:第.{1,12}[章节節篇卷部]|[“「『《]|[①-⑳•●◎])|[.·…]{3}/u.test(text))continue;
  const key=keyOf(h,text),size=scaleKey(h);
  if(format==='epub'&&h.imagesBefore?.length&&profile.captions.has(key)&&short(text)){
   hints.set(p,{...h,caption:true});
   continue;
  }
  if(number.test(text)){
   const pattern=profile.numbering.get(key);
   if(pattern&&numberedSubhead(lines,p,original)){
    hints.set(p,{...h,kind:'heading',level:4,fontScale:1.1,weight:700,firstIndent:0,
     indent:false,align:'start',spaceBefore:.85,spaceAfter:.4,joinPrevious:false});
   }else if((pattern==='list'||pattern==='mixed'&&ending.test(text))&&h.align!=='center'&&(h.weight??400)<600){
    hints.set(p,{...h,kind:'list',level:undefined,fontScale:1,lineScale:1,firstIndent:0,
     indent:false,align:'start',spaceBefore:.15,spaceAfter:.35});
   }
   continue;
  }
  if(profile.headings.has(key)&&short(text)&&!chapterReference(text)&&
     !h.indent&&!h.firstIndent&&!h.insetStart&&!h.insetEnd&&
     (h.align==='center'||(h.spaceBefore??0)>=.4||p===0)&&
     (lines[p+1]?.trim().length??0)>=12){
   const rank=size>=profile.body*1.32?2:size>=profile.body*1.12?3:4;
   hints.set(p,{...h,kind:'heading',level:rank,weight:700,fontScale:rank===2?1.32:rank===3?1.19:1.1,
    spaceBefore:.85,spaceAfter:.4,joinPrevious:false});
  }else if(format==='pdf'&&profile.bodyStyles.has(key)&&size!==20&&text.length>=24&&ending.test(text)){
   hints.set(p,{...h,kind:'paragraph',level:undefined,fontScale:1,lineScale:1});
  }
 }
}

// Converted books can apply the base em twice in just some chapters.
// Normalize only intact body paragraphs, after explicit headings, terms,
// figure captions, footnotes and inline runs have been identified.
export function normalizeEpubBody(profile:Profile,blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>){
 for(let i=start;i<blocks.length;i++){
  const b=blocks[i],h=hints.get(b.paragraph);
  if(!h||b.kind!=='paragraph'||h.kind!=='paragraph'||b.hidden||b.role||b.study||b.contents||
     b.heading||b.noteKey||b.italic||b.noteLead||b.insetStart||b.insetEnd||b.fontScale===1||
     b.group===blocks[i-1]?.group||b.group===blocks[i+1]?.group||
     b.align==='center'||b.align==='right'||b.align==='end'||
     h.group&&!/^(?:e\d+|local):\d+$/u.test(h.group))continue;
  if(profile.bodyStyles.has(keyOf(h))&&(b.indent||b.firstIndent||h.align==='justify'||number.test(b.text.trim()))){
   b.fontScale=1;b.lineScale=1;
  }
 }
}
