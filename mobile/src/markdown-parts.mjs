// Keep section numbers aligned with backend/app/library.py:markdown_parts.
export function* markdownParts(source){
 let start=0,size=0,fence='',previousRow=false;
 for(const m of source.matchAll(/[^\n]*\n|[^\n]+$/g)){
  const line=m[0].replace(/[\r\n]+$/,'');
  const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
  const row=line.includes('|')&&!fence;
  if(size&&!fence&&(/^(?:第[一二三四五六七八九十百\d]+[章节部]|#{1,3}[\t ])/.test(line)||size>=24000&&line.trim()&&!(row&&previousRow))){
   yield source.slice(start,m.index);
   start=m.index;size=0;
  }
  if(marker){
   if(!fence)fence=marker[1];
   else if(marker[1].startsWith(fence)&&!marker[2].trim())fence='';
  }
  previousRow=!!row;
  size+=m[0].length-(m[0].match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length??0);
 }
 if(start<source.length)yield source.slice(start);
}
