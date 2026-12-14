import {Lexer,type Token,type Tokens} from 'marked';
import type {StructuredTextBlock} from './textStructure';

type FontTag='strong'|'em'|'del'|'code';
type Run={from:number;to:number;hidden?:boolean;styles?:FontTag[];href?:string;image?:boolean};
export type SheetTarget={matrix:string[][];row:number;column?:number};
export type TableRow={key:string;index:number;matrix:string[][];heading:boolean;labels:string[];align:Tokens.Table['align'];cells:[number,number][]};
export type MarkdownData={runs:Run[];row?:TableRow;footnote?:string};

// DOM textContent includes hidden source delimiters, preserving existing UTF-16
// offsets. Never insert renderer HTML or allow a book to execute embedded HTML.
function inline(text:string,start:number){
 const runs:Run[]=[];
 const hide=(from:number,to:number)=>{if(to>from)runs.push({from,to,hidden:true});};
 const walk=(tokens:Token[],base:number,styles:FontTag[]=[],href?:string)=>{
  let at=base;
  for(const token of tokens){
   const end=at+token.raw.length;
   if(token.type==='strong'||token.type==='em'||token.type==='del'){
    const left=at+(token.raw.length-token.text.length)/2;
    hide(at,left);walk(token.tokens??[],left,[...styles,token.type],href);hide(left+token.text.length,end);
   }else if(token.type==='codespan'){
    const left=at+(token.raw.match(/^\x60+/)?.[0].length??1),right=end-(left-at);
    hide(at,left);runs.push({from:left,to:right,styles:[...styles,'code']});hide(right,end);
   }else if(token.type==='link'||token.type==='image'){
    const image=token.type==='image',link=token.href;
    const label=token.raw.startsWith('[')||image;
    const left=at+(image?2:label||token.raw.startsWith('<')?1:0);
    const right=label?at+(token.raw.indexOf('](')>0?token.raw.indexOf(']('):token.raw.lastIndexOf(']')):end-(left-at);
    if(right>left){
     hide(at,left);
     runs.push({from:left,to:right,styles,href:link,image});
     hide(right,end);
    }
   }else if(token.type==='escape')hide(at,at+1);
   else if(styles.length||href)runs.push({from:at,to:end,styles,href});
   at=end;
  }
 };
 if(/[*_\x60~\\[<]|https?:/i.test(text))walk(Lexer.lexInline(text,{gfm:true}),start);
 return runs;
}

function cellsOf(line:string):[number,number][]{
 const ranges:[number,number][]=[];
 let begin=0;
 for(let i=0;i<=line.length;i++){
  if(line[i]==='\\'){i++;continue;}
  if(i<line.length&&line[i]!=='|')continue;
  const value=line.slice(begin,i);
  if(value.trim()||begin>0&&i<line.length){
   const left=begin+(value.length-value.trimStart().length);
   ranges.push([left,left+value.trim().length]);
  }
  begin=i+1;
 }
 return ranges;
}

export function enrichMarkdown(blocks:StructuredTextBlock[],first:number){
 for(let i=first;i<blocks.length;i++){
  const b=blocks[i];
  if(b.kind==='code'||b.hidden)continue;
  const start=b.hiddenPrefix??0;
  const footnote=/^\[\^([^\]]+)\]:\s*/.exec(b.text);
  const data:MarkdownData={runs:inline(b.text.slice(start),start)};
  if(footnote){
   data.footnote=footnote[1];
   data.runs=[{from:0,to:2,hidden:true},{from:2,to:footnote[1].length+2,styles:['strong']},
    {from:footnote[1].length+2,to:footnote[1].length+4,hidden:true},...data.runs.filter(r=>r.from>=footnote[0].length)];
  }
  if(!footnote)for(const match of b.text.matchAll(/\[\^([^\]]+)\]/g)){
   const from=match.index,to=from+match[0].length;
   if(!data.runs.some(r=>r.from<to&&r.to>from))data.runs.push(
    {from,to:from+2,hidden:true},{from:from+2,to:to-1,href:'#fn-'+match[1]},{from:to-1,to,hidden:true});
  }
  data.runs.sort((a,b)=>a.from-b.from);
  b.markdown=data;
  const divider=blocks[i+1];
  if(!b.text.includes('|')||!divider||!/^[:\s|-]+$/.test(divider.text)||!divider.text.includes('-'))continue;
  const table=Lexer.lex(b.text+'\n'+divider.text+'\n',{gfm:true})[0];
  if(table?.type!=='table')continue;
  const {header,align}=table as Tokens.Table;
  const labels=header.map(cell=>cell.text);
  // One shared matrix per table, independent of the visible page fragments.
  const matrix:string[][]=[];
  const key=b.group;
  const top=i;
  for(let n=top;n<blocks.length;n++){
   const row=blocks[n];
   if(n===top+1){row.hidden=true;row.group=key;continue;}
   if(!row.text.includes('|')||row.kind==='code')break;
   const cells=cellsOf(row.text);
   if(cells.length!==labels.length)break;
   row.kind='paragraph';row.group=key;
   matrix.push(cells.map(([a,z])=>row.text.slice(a,z)));
   row.markdown={row:{key,matrix,index:matrix.length-1,heading:n===top,labels,align,cells},runs:cells.flatMap(([a,z])=>inline(row.text.slice(a,z),a))};
   i=Math.max(i,n);
  }
 }
}

export function paintMarkdown(node:HTMLElement,block:StructuredTextBlock,from:number,to:number,
 write:(element:HTMLElement,from:number,to:number)=>void){
 let cursor=from;
 for(const run of block.markdown?.runs??[]){
  const a=Math.max(cursor,run.from),b=Math.min(to,run.to);
  if(a>=b)continue;
  if(cursor<a)write(node,cursor,a);
  const doc=node.ownerDocument;
  let parent=node;
  const nest=(tag:string)=>{const child=doc.createElement(tag);parent.append(child);parent=child;};
  if(run.hidden) {nest('span');parent.className='text-source-syntax';parent.hidden=true;}
  else{
   for(const tag of run.styles??[])nest(tag);
   if(run.href){
    if(run.image){
     nest('span');parent.className='md-image';
     if(/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(run.href)){
      const img=doc.createElement('img');img.alt='';img.src=run.href;parent.append(img);
     }else parent.title='插图：'+run.href;
    }else if(run.href.startsWith('#')||/^https?:\/\//i.test(run.href)){
     const link=doc.createElement('a');link.href=run.href;link.dataset.bookLink=run.href;
     if(run.href.startsWith('#fn-')){
      link.className='md-note-ref';link.setAttribute('aria-label','查看脚注 '+run.href.slice(4));
     }
     if(!run.href.startsWith('#')){link.rel='noopener noreferrer';link.target='_blank';}
     parent.append(link);parent=link;
    }
   }
  }
  write(parent,a,b);cursor=b;
 }
 if(cursor<to)write(node,cursor,to);
}

export function sheetAt(row:TableRow,offset:number,length:number):SheetTarget|undefined{
 const column=row.cells.findIndex(([start,end])=>start<offset+length&&end>offset);
 return column<0?undefined:{matrix:row.matrix,row:row.index,column};
}
