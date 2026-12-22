import type {StructuredTextBlock,StructureHint} from './textStructure';

const han=/[\u3400-\u9fff]/u;
const closed=/[。！？；：.!?;:…—”’」』】]$/u;

// A physical line may end just inside a pair of Chinese punctuation marks.
// Repair that seam only after checking structural and layout boundaries.
export function punctuationSeam(left:string,right:string){
  if(!left||!right||/[\t|]/u.test(left)||/[\t|]/u.test(right))return false;
  if(/^[”’」』》〉）】〕〗]/u.test(right))return han.test(left)||/[。？！…]$/u.test(left);
  if(/^[，。、；：？！]/u.test(right))return !closed.test(left)&&han.test(left);
  return /[“‘「『《〈（【〔〖]$/u.test(left)&&han.test(right);
}

// TXT exports from older readers often break every 12–19 ideographs.
// A pair of lines is not sufficient evidence: require two consistent
// measures and a closing line, and never cross an authored paragraph.
export function flowFixedLines(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>,breaks:Set<number>){
  function eligible(block:StructuredTextBlock){
    return block.kind==='paragraph'&&!block.hidden&&!block.contents&&!block.role&&!block.study&&!block.figure&&
      !hints.has(block.paragraph)&&block.text.length<=54&&!/[\t|]/u.test(block.text)&&han.test(block.text);
  }
  for(let i=start;i+2<blocks.length;){
    const first=blocks[i];
    if(!eligible(first)){i++;continue;}
    const width=first.text.trimEnd().length;
    if(width<12||width>44||closed.test(first.text.trimEnd())){i++;continue;}
    let end=i+1;
    while(end<blocks.length){
      const row=blocks[end];
      if(!eligible(row)||breaks.has(row.paragraph)||/^[\s“「『【●■◆•★—]/u.test(row.text))break;
      const line=row.text.trimEnd();
      if(line.length>width+1)break;
      if(closed.test(line)){
        if(end-i>=2&&/[。！？][”’」』]?$/.test(line)){
          for(let j=i+1;j<=end;j++)blocks[j].group=first.group;
          end++;
        }
        break;
      }
      if(line.length<width-1)break;
      end++;
    }
    i=end;
  }
}

// CommonMark: an odd final backslash or two trailing spaces force a
// line break. Escaped backslashes remain ordinary inline text.
export function hardBreakSize(text:string){
  let end=text.length;
  if(text.endsWith('\r'))end--;
  let i=end;
  while(i>0&&text[i-1]===' ')i--;
  if(end-i>=2)return text.length-i;
  if(i<end)return 0;
  while(i>0&&text[i-1]==='\\')i--;
  return (end-i)%2?text.length-end+1:0;
}

// Physical rows in printed English prose may end mid-compound or at a
// title. Keep printed hyphens; deleting them would change real compounds.
export function bondedLatinBreak(left:string,right:string){
  return /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St)\.$/iu.test(left)&&/^[A-Z][a-z]/u.test(right)||
    /\b(?:[01]?\d|2[0-3]):[0-5]\d$/u.test(left)&&/^[ap]\.?m\.?(?![a-z])/iu.test(right);
}

export function latinContinuation(left:string,right:string){
  if(!left||!right||/[\t|]/u.test(left)||/[\t|]/u.test(right))return false;
  if(/[A-Za-z]{2}[-\u2010\u00ad]$/u.test(left)&&/^[a-z]/u.test(right))return true;
  if(bondedLatinBreak(left,right))return true;
  return left.length>=26&&/^[a-z]/u.test(right)&&
    /\s(?:the|a|an|and|or|but|of|for|in|to|on|at|with|by|from|into|through|between)$/iu.test(left);
}

// Do not mistake ordinary sentence-case text for a second title line.
// Keep the original label intact, including accents and apostrophes.
export function latinTitle(text:string){
  if(text.length<3||text.length>62||!/^[A-ZÀ-ÖØ-Þ][\p{Script=Latin}'’ &‐–-]+$/u.test(text))return false;
  const words=text.split(/\s+/u);
  return words.length>=2&&words.length<=10&&words.every(word=>
    /^[A-ZÀ-ÖØ-Þ]/u.test(word)||/^(?:a|an|and|as|at|by|for|from|in|into|of|on|or|the|to|with|&)$/u.test(word));
}

export function pairedTitle(heading:string,other:string){
  if(/^(?:chapter|part|book)\s/iu.test(heading)&&!han.test(heading))
    return /^[\u3400-\u9fff]{4,18}$/u.test(other)&&!/^(?:我|你|他|她|这是|在这|当时|如果|因为|所以|第)/u.test(other);
  return /^第/u.test(heading)&&latinTitle(other);
}
