import type {StructuredTextBlock} from './textStructure';

type Column={em:number;bulletsOnly?:boolean};
export type Numbering={end:number;body:number;column:Column};

const decimal=/^([0-9０-９]{1,3}(?:[.．][0-9０-９]{1,3}){1,5})[ \t　]+/u;
const quantity=/^(?:[％%‰℃℉°¥￥$]|美元|欧元|万元|亿元|公斤|千克|厘米|毫米|公里|千米|小时|分钟|毫秒|个百分点|(?:元|米|年|倍|秒|吨)(?=$|[\s的才可约为是比至])|(?:kg|km\/h|km|cm|mm|mg|g|mL|MB|GB|kWh|USD|EUR|CNY)\b)/iu;

// Keep the original digits and punctuation. Normalizing the source string
// would invalidate offsets in saved passages and extracted PDF fragments.
export function decimalRank(text:string){
  const match=decimal.exec(text);
  if(!match)return;
  const title=text.slice(match[0].length);
  if(!title||title.length>41||/[。.．！!？?]$/u.test(title)||!/\p{L}/u.test(title))return;
  const rank=match[1].split(/[.．]/u).length;
  if(rank===2&&quantity.test(title))return;
  return rank;
}

// Only used in a bibliography. Markdown links, numeric reference
// definitions and footnotes are not bibliography item labels.
export const referenceMarker=/^(\[[0-9０-９]{1,4}\]|［[0-9０-９]{1,4}］)[ \t　]*(?=[\p{L}《“「])/u;
const subhead=/^([一二三四五六七八九十百]{1,5}、|[（(][一二三四五六七八九十百0-9０-９]{1,5}[）)])[ \t　]*/u;
const item=/^([●▪•·・]|[0-9０-９]{1,9}[.)．、）]|[（(][0-9０-９]{1,4}[）)]|[①-⑳⑴-⒇])[ \t　]*/u;
export const printedItem=/^(?:[①-⑳⑴-⒇]|[0-9０-９]{1,3}[、）]|[（(][0-9０-９]{1,3}[）)]|[0-9０-９]{1,3}[．.](?=[\u3400-\u9fff]))[ \t　]*\S/u;

// One gutter per nesting level. Sharing this small object keeps the pass
// linear even for long lists, and aligns 9. with 10. across page cuts.
export function alignNumbers(blocks:StructuredTextBlock[],start:number){
  const levels:Column[]=[];
  for(let i=start;i<blocks.length;i++){
    const block=blocks[i],reference=block.role==='reference',list=block.kind==='list'||reference;
    if(reference!==(blocks[i-1]?.role==='reference'))levels.length=0;
    const depth=block.listItem?.depth??block.listDepth??0;
    if(!list)levels.length=0;
    else if(levels.length>depth+1)levels.length=depth+1;
    if(!list&&(!block.heading||block.chapter||block.sectionHeading||block.align==='center'||block.align==='right'||block.align==='end'))continue;
    if(block.hidden||block.figure||block.contents||block.markdown?.row)continue;
    if(block.marker){
      if(block.kind==='list'&&block.listDepth!==undefined){
        const column=levels[depth]??={em:0};
        column.bulletsOnly=false;
        const width=/^[+-]?\d+\.$/u.test(block.marker)?(block.marker.length-1)*.62+.86:1.35;
        column.em=Math.max(column.em,width);
        block.numbering={end:0,body:0,column};
      }
      continue;
    }
    const previous=blocks[i-1];
    if(previous?.group===block.group){
      if(previous.numbering){
        block.numbering={end:0,body:0,column:previous.numbering.column};
        if(list)levels[depth]=previous.numbering.column;
      }
      continue;
    }
    if(block.listItem?.continuation)continue;
    const offset=block.bookRow==='step'&&block.noteLead?block.noteLead:block.listItem?.markerStart??block.hiddenPrefix??0;
    const raw=block.text.slice(offset),trimmed=raw.trimStart();
    const emphasis=!list&&block.markdown&&/^(\*\*|__)/u.exec(trimmed)?.[0];
    const text=emphasis?trimmed.slice(emphasis.length):trimmed;
    const prefix=offset+raw.length-text.length;
    const match=reference?referenceMarker.exec(text):list?item.exec(text):decimal.exec(text)??subhead.exec(text);
    if(!match||match[0].length===text.length)continue;
    const label=match[1],column=list?(levels[depth]??={em:0}):{em:0};
    if(list)column.bulletsOnly=column.bulletsOnly!==false&&/^[·•・]$/u.test(label);
    let width=0;
    for(const c of label)width+=/[0-9]/u.test(c) ? .57 : /[().\[\]]/u.test(c) ? .32 : /[［］]/u.test(c) ? .66 : 1;
    column.em=Math.max(column.em,width+(list ? .48 : /[、）]$/u.test(label) ? .14 : .34));
    block.numbering={end:prefix+label.length,body:prefix+match[0].length,column};
  }
}
