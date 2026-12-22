import type {TextCursor} from './textWindow';
import type {StructuredTextBlock,StructureHint} from './textStructure';

type Page={n:number;text:string;unloaded?:boolean;structure?:StructureHint[]};
type Line={printedWrap?:boolean;wideGap?:boolean;folio?:Folio;text:string;paragraph:number;offset:number;blank:boolean;extra?:number;hint?:StructureHint};
const letters=/[\p{L}]/u;

type Folio={prefix?:number;suffix?:number;whole?:boolean};
type Edge={value:number;side:number;line:number;mask:Folio;label?:boolean;evidence:boolean};

// Some NAS text layers concatenate the running number with a body row.
// Match the offset against physical pages, never against a screen number.
// Keep the original row and use an invisible range for inline counters.
export function pdfFolios(sections:readonly Page[]){
 const edges=new Map<number,Edge[]>(),result=new Map<string,Folio>();
 for(const page of sections){
  if(page.unloaded)continue;
  if(!letters.test(page.text)){
   const box=page.structure?.[0]?.pdfBox;
   if(!box||box[1]>.11&&box[1]<.87||!/^\s*\d{1,5}\s*$/u.test(page.text))continue;
  }
  const lines=page.text.match(/[^\n]+/g)??[];
  const first=lines.findIndex(s=>!!s.trim());
  let last=lines.length-1;
  while(last>first&&!lines[last].trim())last--;
  const candidates:Edge[]=[];
  for(const [side,line] of [[0,first],[1,last]]){
   const raw=lines[line],s=raw.trim().normalize('NFKC');
   const label=/^(?:第\s*(\d{1,5})\s*页(?:\s*共\s*\d+\s*页)?|page\s+(\d{1,5})(?:\s+of\s+\d+)?)$/iu.exec(s);
   const bare=/^(?:[-—–·•]\s*)?(\d{1,5})(?:\s*[-—–·•]|\s*\/\s*\d{1,5})?$/u.exec(s);
   const hint=page.structure?.find(h=>h.paragraph===line);
   if(hint?.figure||hint?.pdfSplit||hint?.group&&!/^p\d+:\d+$/u.test(hint.group))continue;
   if(label||bare){
    const value=Number(label?.[1]??label?.[2]??bare?.[1]);
    if(!label&&(!value||value>=1800&&value<=2199))continue;
    if(!hint?.kind||hint.kind==='paragraph')
     candidates.push({value,side,line,label:!!label,mask:{whole:true},evidence:true});
    continue;
   }
   if(/[\t|]|[.·…]{3}/u.test(raw)||!/\p{Script=Han}/u.test(raw))continue;
   const hit=side===0?/^\s*([1-9１-９][0-9０-９]{0,3})(?:[ 　\u00a0]*(?=[\p{L}（「“《])|[ 　\u00a0]+(?=0\d\s|\d+(?:\.\d+)?[%％]))/u.exec(raw):
    /([1-9１-９][0-9０-９]{0,3})\s*$/u.exec(raw);
   if(!hit||side===1&&!/[\p{Script=Han}。？！）”]$/u.test(raw.slice(0,hit.index).trimEnd()))continue;
   const value=Number(hit[1].normalize('NFKC'));
   if(value>=1800&&value<=2199)continue;
   const rest=side===0?raw.slice(hit[0].length):raw.slice(0,hit.index);
   if(side===0&&/^(?:个|位|名|台|种|项|岁|年|月|日|天|小时|分钟|秒|元|万元|亿元|万|亿|次|倍|公斤|公里|章|节|页|人(?:[，。]|参加))/u.test(rest))continue;
   if(side===1&&/(?:第|编号|为数|共计|达到|超过|约为|总计|版本|型号)$/u.test(rest))continue;
   const mask=side===0?{prefix:hit[0].length}:{suffix:raw.length-rest.trimEnd().length};
   const evidence=hint?.kind!=='heading'&&/[，。？！；、]/u.test(rest)&&
    (rest.length>=12||page.text.length>=80);
   candidates.push({value,side,line,mask,evidence});
  }
  if(candidates.length)edges.set(page.n,candidates);
 }
 for(const [n,items] of edges)for(const item of items){
  let nearby=0,prose=0;
  for(let d=-5;d<=5;d++){
   if(!d)continue;
   const match=edges.get(n+d)?.find(e=>e.side===item.side&&e.value===item.value+d);
   if(match){nearby++;if(match.evidence)prose++;}
  }
  if(item.label||item.mask.whole&&nearby>0||nearby>=2&&prose+Number(item.evidence)>=2)
   result.set(pageKey(n,item.line),item.mask);
 }
 return result;
}
const pageKey=(n:number,id:number)=>n+':'+id;

// Require a recurring label at a consistent edge. On OCR-only pages, also
// require a page counter or an exact book-title match. Never remove body hits.
export function runningMargins(sections:readonly Page[],title:string){
 const bookName=title.normalize('NFKC').replace(/\s+/gu,'');
 const groups=new Map<string,{n:number;paragraph:number;counter?:number;located:boolean}[]>();
 const hidden=new Set<string>();
 for(const page of sections){
  if(page.unloaded)continue;
  const lines=page.text.match(/[^\n]+/g)??[];
  if(lines.length<3)continue;
  const first=lines.findIndex(s=>!!s.trim());
  let last=lines.length-1;
  while(last>=0&&!lines[last].trim())last--;
  if(last-first<2)continue;
  for(const paragraph of [first,last]){
   const top=paragraph===first;
   const hint=page.structure?.find(h=>h.paragraph===paragraph);
   if(hint?.figure||hint?.kind==='heading'||(hint?.fontScale??1)>1.05)continue;
   const y=hint?.pdfBox?.[1];
   if(y!==undefined&&(top?y>.105:y<.895))continue;
   const text=lines[paragraph].normalize('NFKC').trim();
   if(text.length>64||!letters.test(text)||/[。？！!?；;]$/u.test(text))continue;
   const count=/^(\d{1,5})[\s·|—–-]+(.+)$|^(.+?)[\s·|—–-]+(\d{1,5})$/u.exec(text);
   const name=(count?.[2]??count?.[3]??text).replace(/\s+/gu,'');
   const counter=count?Number(count[1]??count[4]):undefined;
   if(!letters.test(name)||name.length<2||counter!==undefined&&counter>=1800&&counter<=2199)continue;
   const key=(top?'top:':'bottom:')+name;
   const rows=groups.get(key)??[];
   rows.push({n:page.n,paragraph,counter,located:y!==undefined||name===bookName});
   groups.set(key,rows);
  }
 }
 for(const rows of groups.values()){
  if(rows.length<3)continue;
  const offsets=new Map<number,number>();
  for(const row of rows)if(row.counter!==undefined){
   const offset=row.counter-row.n;offsets.set(offset,(offsets.get(offset)??0)+1);
  }
  for(const row of rows){
   if(row.counter===undefined?row.located:(offsets.get(row.counter-row.n)??0)>=3)
    hidden.add(row.n+':'+row.paragraph);
  }
 }
 return hidden;
}

// Same coordinate system for mobile extraction and NAS PDFs. Use geometry
// only on a single page: a wide vertical gap or a new column is a boundary.
// A short line is not enough on its own to infer a paragraph continuation.
export function printedLineRelation(previous?:StructureHint,current?:StructureHint){
 const a=previous?.pdfBox,b=current?.pdfBox;
 if(!a||!b||a.length!==4||b.length!==4||previous?.pdfSplit||current?.pdfSplit||
    !a.every(Number.isFinite)||!b.every(Number.isFinite)||a[3]<=0||b[3]<=0)return;
 const height=Math.max(a[3],b[3]),step=(b[1]-a[1])/height,shift=b[0]-a[0];
 if(step>=2.15||step<-.4||Math.abs(shift)>.25)return 'separate';
 if(shift>=Math.max(.024,1.3*height)&&step>.65)return 'indent';
 if(step>=.75&&step<=1.85&&Math.abs(shift)<=.012&&a[2]>=.32&&
    Math.min(a[3],b[3])/height>=.92&&a[2]>=b[2]-.025)return 'aligned';
}

// A full line finishing in 。 can be an ordinary sentence in a paragraph.
// Require three rows, two matching right edges and a stable baseline rhythm.
// A short last line, a new indent or another column is not evidence.
export function fullMeasureSentence(before:StructureHint|undefined,left:StructureHint|undefined,right:StructureHint|undefined){
 const a=before?.pdfBox,b=left?.pdfBox,c=right?.pdfBox;
 if(!a||!b||!c||!before||!left||!right||before.figure||before.pdfSplit||right.joinPrevious===false||
    right.indent||right.firstIndent||right.separator==='\n'||(right.spaceBefore??0)>.7)return false;
 const step=b[1]-a[1],next=c[1]-b[1];
 return b[2]>=.55&&Math.abs(a[0]+a[2]-b[0]-b[2])<=.018&&
  Math.abs(b[0]-c[0])<=.009&&a[0]>=b[0]-.009&&a[0]-b[0]<=.09&&
  step>0&&Math.abs(step-next)<=step*.12&&Math.abs(a[3]-b[3])<=b[3]*.09&&
  Math.abs((left.fontScale??1)-(right.fontScale??1))<.08&&
  printedLineRelation(left,right)==='aligned';
}

function prose(text:string){
 const s=text.trim();
 return s.length>=7&&letters.test(s)&&!/[|\t]|\.{3}|…{2}/u.test(s)&&!/^(?:表|图|第.{1,6}章|\d+[.)、])/u.test(s);
}
function plausibleColumn(lines:Line[]){
 const chars=lines.reduce((n,r)=>n+r.text.trim().length,0);
 return lines.length>=3&&chars>=lines.length*11&&lines.every(r=>prose(r.text))&&
   lines.some(r=>/[，。！？、,.;!?]/u.test(r.text));
}
function columnLine(line:Line,i:number):Line{
 // Discard joins inferred from row-major PDF order, not the original style.
 const hint={...line.hint,paragraph:line.paragraph,group:undefined,joinPrevious:i?undefined:false,
  spaceBefore:0,indent:false,firstIndent:undefined};
 return {...line,hint,blank:!i};
}

// A PDF generator can put two distinct text runs on the same baseline.
// Only reorder a continuous, well-supported prose band. Headings, figures,
// small tables and uncertain layouts retain the indexed order.
function columns(lines:Line[]){
 const out:Line[]=[];
 for(let i=0;i<lines.length;){
  const first=lines[i],left:Line[]=[],right:Line[]=[];
  let j=i;
  if(first.hint?.pdfSplit){
   for(;j<lines.length;j++){
    const row=lines[j],cut=row.hint?.pdfSplit;
    if(!cut||!Number.isInteger(cut)||cut>=row.text.length||cut<1||row.hint?.figure||row.hint?.kind||j>i&&row.blank)break;
    left.push({...row,text:row.text.slice(0,cut)});
    right.push({...row,text:row.text.slice(cut),offset:cut});
   }
  }else if(first.hint?.pdfBox){
   for(;j<lines.length;j++){
    const row=lines[j],box=row.hint?.pdfBox;
    if(row.hint?.pdfSplit||!box||row.hint?.figure||row.hint?.kind||j>i&&row.blank||!prose(row.text))break;
    const [x,y,w]=box;
    const col=x<.32&&x+w<=.53?left:x>.46&&x<.73&&x+w<=1.03?right:null;
    if(!col)break;
    const last=col.at(-1)?.hint?.pdfBox;
    if(last&&(y<=last[1]||Math.abs(last[0]-x)>.07||y-last[1]>.08))break;
    col.push(row);
   }
   if(left.length&&right.length){
    const l=left[0].hint!.pdfBox!,r=right[0].hint!.pdfBox!;
    if(Math.abs(l[1]-r[1])>.06||r[0]-l[0]<.31||left.some(v=>v.hint!.pdfBox![0]+v.hint!.pdfBox![2]>r[0]-.01))right.length=0;
   }
  }
  if(plausibleColumn(left)&&plausibleColumn(right)){
   for(const col of [left,right])col.forEach((line,index)=>out.push(columnLine(line,index)));
  }else for(let k=i;k<Math.max(j,i+1);k++)out.push(lines[k]);
  i=Math.max(j,i+1);
 }
 return out;
}

export const closingPunctuation=/^[，。、；：？！）》」』”’】]/u;

// A bookmark or page jump can point directly at the punctuation run.
// Include its preceding word for display only. The saved target stays exact.
export function pdfJumpStart(blocks:readonly StructuredTextBlock[],cursor:TextCursor){
 const row=blocks[cursor.block],prev=blocks[cursor.block-1];
 if(row&&prev?.figurePage===row.section+1&&cursor.offset===0)return {block:cursor.block-1,offset:0};
 if(row?.plate&&prev?.plateLead){
  let block=cursor.block-1;
  while(block>0&&blocks[block-1].plateLead)block--;
  return {block,offset:0};
 }
 if(!row||!prev||row.kind!=='paragraph'||prev.kind!=='paragraph'||prev.group!==row.group||
    cursor.offset>(row.hiddenPrefix??0)||!closingPunctuation.test(row.text.trimStart()))return cursor;
 const word=/[\u3400-\u9fff]{1,2}$|[a-zA-Z0-9]{1,20}$/u.exec(prev.text.trimEnd());
 return word?{block:cursor.block-1,offset:word.index}:cursor;
}

// A superscript or a font change can split a single printed row into
// several text runs. Its second x coordinate is not a paragraph indent.
// Restore the row's left edge for comparison with the *following* line too.
// Never rewrite the source string or the source paragraph coordinates.
function repairRowSeams(lines:Line[]){
 for(let i=1;i<lines.length;i++){
  const prev=lines[i-1],row=lines[i],a=prev.hint,b=row.hint;
  const left=a?.pdfBox,right=b?.pdfBox;
  if(!a||!b||!left||!right||row.blank||row.offset||prev.offset||
     !closingPunctuation.test(row.text.trimStart())||
     !/[\p{L}\d]/u.test(prev.text)||/[\t|]/u.test(prev.text+row.text))continue;
  if([a,b].some(h=>h.figure||h.pdfSplit||h.kind&&h.kind!=='paragraph'||
      h.group&&!/^p\d+:\d+$/u.test(h.group)||h.separator==='\n'||h.align==='center'||h.align==='right'||h.align==='end'))continue;
  const height=Math.max(left[3],right[3]),gap=right[0]-left[0]-left[2];
  if(!(height>0&&Math.abs(left[1]-right[1])<=height*.25&&
       Math.min(left[3],right[3])>=height*.85&&right[0]>left[0]&&gap>=-.018&&gap<=.045))continue;
  row.hint={...b,joinPrevious:true,indent:false,firstIndent:0,spaceBefore:0,separator:'',
   pdfBox:[left[0],left[1],right[0]+right[2]-left[0],height]};
 }
 return lines;
}

// Some NAS text layers give every full line a first-line indent, an
// empty separator or the same large baseline step. Infer the printed
// measure on this page only. Keep the original line IDs for annotations.
function printedWraps(lines:Line[]){
 if(lines.length<3)return lines;
 const rows=lines.filter(r=>r.text.trim());
 const widths=rows.map(({text,offset,hint:h})=>{
  const s=text.trim();
  if(offset||h?.pdfSplit||h?.figure||h?.separator==='\n'||h?.kind&&h.kind!=='paragraph'||
     h?.group&&!/^p\d+:\d+$/u.test(h.group)||h?.align&&!['start','left','justify'].includes(h.align)||
     s.length>80||/[\t|]|[.·…]{3,}|^第.{1,6}[章节篇卷]\s/u.test(s)||
     !/\p{Script=Han}/u.test(s))return 0;
  // Approximate half-width digits and Latin text, without counting PDF
  // extraction spaces as extra Han characters.
  const compact=s.replace(/ /gu,'');
  return compact.length-(compact.match(/[\x21-\x7e]/gu)?.length??0)*.5;
 });
 const full=widths.filter(w=>w>=16&&w<=56).sort((a,b)=>a-b);
 if(full.length<3)return lines;
 // Final lines tend to be short. Sample the upper half rather than a single longest row.
 const measure=full[Math.floor(full.length*.65)];
 if(full.filter(w=>Math.abs(w-measure)<=2).length<3)return lines;
 const steps=rows.map((row,i)=>{
  const left=rows[i-1]?.hint?.pdfBox,right=row.hint?.pdfBox;
  if(!left||!right)return 0;
  return (right[1]-left[1])/Math.max(left[3],right[3]);
 });
 // A converted PDF can emit a full row, a 1–5 character overrun and
 // another full row at paragraph spacing. Require the same two-step
 // pattern repeatedly; never use a single short line as evidence.
 const tails:number[]=[];
 const tinyBoxes:number[]=[];
 for(let i=1;i<rows.length;i++){
  const prev=rows[i-1],row=rows[i],a=prev.hint,b=row.hint;
  const x=a?.pdfBox,y=b?.pdfBox;
  if(!x||!y||!widths[i]||Math.abs(widths[i-1]-measure)>2.5||
     row.blank||row.offset||prev.offset||row.paragraph!==prev.paragraph+1||
     Math.abs(x[0]-y[0])>.01||Math.abs((a?.fontScale??1)-(b?.fontScale??1))>.05||
     b?.indent||b?.firstIndent||/^\s/u.test(row.text)||
     !/[\p{Script=Han}，、]$/u.test(prev.text.trim())||!/^\p{Script=Han}/u.test(row.text))continue;
  if(x[3]>0&&x[3]<.004&&y[3]>0&&y[3]<.004&&x[2]<.2&&measure>=28&&
     y[1]-x[1]>.01&&y[1]-x[1]<.032&&b?.joinPrevious===false)tinyBoxes.push(i);
  const next=rows[i+1],c=next?.hint,z=c?.pdfBox;
  if(widths[i]>5||!z||!widths[i+1]||x[2]<.55||y[2]>.16||!b?.joinPrevious||
     steps[i]<.9||steps[i]>1.65||steps[i+1]<1.8||steps[i+1]>2.65||
     Math.abs(z[0]-x[0])>.01||c?.indent||c?.firstIndent||next.blank||
     next.paragraph!==row.paragraph+1||Math.abs((c?.fontScale??1)-(b.fontScale??1))>.05||
     !/[\p{Script=Han}，、]$/u.test(row.text.trim())||!/^\p{Script=Han}/u.test(next.text))continue;
  tails.push(i);
 }
 if(tails.length>=2)for(const i of tails){
  if(tails.some(j=>j!==i&&Math.abs(steps[i]-steps[j])<.12&&Math.abs(steps[i+1]-steps[j+1])<.12))
   rows[i+1].printedWrap=true;
 }
 // Some Word exports report font metrics in a different coordinate
 // space from the baselines. Compare actual leading, not the bogus em.
 if(tinyBoxes.length>=3){
  const gap=(i:number)=>rows[i].hint!.pdfBox![1]-rows[i-1].hint!.pdfBox![1];
  const sorted=tinyBoxes.map(gap).sort((a,b)=>a-b),normal=sorted[Math.floor(sorted.length/2)];
  for(const i of tinyBoxes)if(Math.abs(gap(i)-normal)<normal*.1)rows[i].printedWrap=true;
 }
 const blanks=new Set(lines.filter(r=>!r.text.trim()).map(r=>r.paragraph));
 const spaced=rows.map((r,i)=>i>0&&(r.blank||r.paragraph===rows[i-1].paragraph+2&&blanks.has(r.paragraph-1)));
 const skip=new Set<number>();
 for(let i=1;i<rows.length;i++){
  const prev=rows[i-1],row=rows[i],a=prev.hint,b=row.hint;
  const left=prev.text.trim(),right=row.text.trim();
  const bullet=/^[·•●▪]/u.test(left);
  if(row.wideGap||!widths[i]||widths[i]>measure+2||widths[i-1]<measure-(bullet||i===1?3:2)||
     widths[i-1]>measure+2||Math.abs((a?.fontScale??1)-(b?.fontScale??1))>=.1||
     !/[\p{Script=Han}，、（“]$/u.test(left)||!/^[\p{Script=Han}，。！？、；]/u.test(right)||
     !/^[·•●▪\p{Script=Han}“「『（《]/u.test(left)||/^[\t　]/u.test(row.text))continue;
  // An isolated paragraph gap or indent remains intentional. Only a
  // repeated extraction pattern may override these weak break signals.
  const neighbors=[i-1,i+1].filter(j=>j>0&&j<rows.length&&Math.abs(widths[j-1]-measure)<=3&&widths[j]);
  if(!neighbors.length||spaced[i]&&!neighbors.some(j=>spaced[j]))continue;
  if(b?.joinPrevious===false&&!neighbors.some(j=>rows[j].hint?.joinPrevious===false))continue;
  const x=a?.pdfBox,y=b?.pdfBox;
  const gap=b?.spaceBefore??0;
  if(gap>.65&&!neighbors.some(j=>Math.abs((rows[j].hint?.spaceBefore??0)-gap)<.1))continue;
  if(x&&y){
   const dx=y[0]-x[0];
   if(!Number.isFinite(steps[i])||x[2]<.36||dx<-.11||dx>(bullet ? .105 : .017)||steps[i]<.7||steps[i]>3||
      !neighbors.some(j=>Math.abs(steps[i]-steps[j])<=steps[i]*.15))continue;
  }
  if((b?.indent||b?.firstIndent)&&!bullet&&
     !neighbors.some(j=>rows[j].hint?.indent||rows[j].hint?.firstIndent))continue;
  if(/^ {2,}/u.test(row.text)&&!neighbors.some(j=>/^ {2,}/u.test(rows[j].text)))continue;
  row.printedWrap=true;
  if(spaced[i]&&row.paragraph===prev.paragraph+2)skip.add(row.paragraph-1);
 }
 return skip.size?lines.filter(r=>!skip.has(r.paragraph)||r.text.trim()):lines;
}

export function pdfLines(page:Page,hints:Map<number,StructureHint>,folios:Map<string,Folio>,margins:Set<string>){
 const lines:Line[]=[];
 let paragraph=0,lastEnd=0;
 for(const match of page.text.matchAll(/[^\n]+/g)){
  const text=match[0],id=paragraph++,hint=hints.get(id);
  const gap=match.index-lastEnd,blank=gap>1;
  lastEnd=match.index+text.length;
  const prefix=hint?.pdfFolio;
  const folio=id===0&&prefix&&Number.isInteger(prefix)&&prefix<text.length&&
    /^\d{1,4}\s+$/u.test(text.slice(0,prefix))?{prefix}:folios.get(pageKey(page.n,id));
  if(hint?.runningMargin||margins.has(pageKey(page.n,id))||folio?.whole)continue;
  // A large gap measured from a suppressed running head is not a paragraph break.
  const effective=!lines.length&&id>0&&hint?.pdfBox?{...hint,spaceBefore:0,joinPrevious:undefined}:hint;
  lines.push({text,paragraph:id,offset:0,blank,wideGap:gap>2,folio,hint:effective});
 }
 return printedWraps(repairRowSeams(columns(lines)));
}
