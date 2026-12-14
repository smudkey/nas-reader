import type {SourceAnchor} from './contentWindow';

// Keep a short, exact piece of context when possible. Never relocate a mark
// just because a common phrase also occurs earlier in the same chapter.
type Saved=SourceAnchor&{excerpt?:string;inset?:number};
const lineAt=(text:string,paragraph:number)=>{
 if(paragraph<0)return;
 let n=0;
 for(const row of text.matchAll(/[^\n]+/g))if(n++===paragraph)return row[0];
};
export function anchorWithContext(text:string,anchor:SourceAnchor):Saved{
 const line=lineAt(text,anchor.paragraph);
 if(!line||line.length<8||anchor.offset>=line.length)return anchor;
 let start=Math.max(0,anchor.offset-16),end=Math.min(line.length,anchor.offset+32);
 if(start&&/[\uDC00-\uDFFF]/.test(line[start]))start--;
 if(end<line.length&&/[\uDC00-\uDFFF]/.test(line[end]))end++;
 return {...anchor,excerpt:line.slice(start,end),inset:anchor.offset-start};
}
export function recoverAnchor(text:string,anchor:Saved):SourceAnchor{
 const {section,paragraph,offset,excerpt,inset}=anchor;
 const original={section,paragraph,offset};
 if(!excerpt||typeof excerpt!=='string'||inset===undefined||!Number.isInteger(inset)||inset<0||inset>=excerpt.length)return original;
 if(lineAt(text,paragraph)?.slice(offset-inset,offset-inset+excerpt.length)===excerpt)return original;
 let result:SourceAnchor|undefined,n=0;
 for(const row of text.matchAll(/[^\n]+/g)){
  const at=row[0].indexOf(excerpt);
  if(at>=0){
   if(result||row[0].lastIndexOf(excerpt)!==at)return original;
   result={section,paragraph:n,offset:at+inset};
  }
  n++;
 }
 return result??original;
}
