// PDF.js may divide one Chinese line into runs at a font change. Remember
// the separator offsets for display, keeping the original text for notes.
const han=/[\u3400-\u9fff]/u;
const closing=/^[，。、；：？！）》」』”’】]/u;
function runSpaces(text,runs,height){
 const hidden=[];
 const origin=runs[0].start-(text.length-text.trimStart().length);
 for(let i=1;i<runs.length;i++){
  const left=runs[i-1].item,right=runs[i].item;
  const end=runs[i].start-origin,from=runs[i-1].start-origin+left.str.trim().length;
  if(end<=from||end-from>4||!/^ +$/u.test(text.slice(from,end)))continue;
  const before=text[from-1],after=text[end];
  const punctuation=closing.test(after)&&/[\u3400-\u9fffA-Za-z0-9]/u.test(before);
  const cjkPair=han.test(after)&&(han.test(before)||closing.test(before));
  if(!punctuation&&!cjkPair)continue;
  const gap=right.transform[4]-left.transform[4]-left.width;
  if(!Number.isFinite(gap)||gap<-.25*height||gap>(punctuation?1.5:.32)*height||
     Math.abs(left.transform[5]-right.transform[5])>.28*height)continue;
  for(let n=from;n<end;n++)hidden.push(n);
 }
 return hidden;
}

function paragraphIndents(rows,lines,em){
 // Infer the left margin from repeated long body lines, never from a
 // centered title, running head, table or the first line alone.
 const body=rows.filter(h=>!h.kind&&!h.pdfSplit&&h.pdfBox[2]>.5&&
  Math.abs(h.fontScale-1)<.1&&han.test(lines[h.paragraph])&&!/[\t|]/u.test(lines[h.paragraph]));
 if(body.length<3||!(em>0))return;
 const starts=body.map(h=>h.pdfBox[0]).sort((a,b)=>a-b);
 const baseline=starts.find((x,i)=>i+1<starts.length&&starts[i+1]-x<em*.4);
 if(baseline===undefined)return;
 for(const hint of body){
  const shift=(hint.pdfBox[0]-baseline)/em;
  if(shift<1.4||shift>2.65||closing.test(lines[hint.paragraph].trimStart()))continue;
  hint.indent=true;
  hint.firstIndent=2;
 }
}

// Preserve PDF.js text exactly (the existing note/search coordinate system).
// Layout hints are separate and only emitted for horizontal, unrotated runs.
export function nativePdfLines(items,view,rotation=0){
 const text=items.map(item=>(item.str??'')+(item.hasEOL?'\n':' ')).join('').trim();
 if(rotation||!view||view.length!==4)return {text};
 const [x0,y0,x1,y1]=view,w=x1-x0,h=y1-y0;
 if(!(w>0&&h>0))return {text};
 const records=[];
 let line='',runs=[];
 function finish(){
  if(line.trim())records.push({text:line.trim(),runs});
  line='';runs=[];
 }
 for(const item of items){
  const value=item.str??'';
  if(value.trim())runs.push({item,start:line.length+value.length-value.trimStart().length});
  line+=value;
  if(item.hasEOL)finish();else line+=' ';
 }
 finish();
 const lines=text.split(/\n+/).filter(Boolean);
 if(lines.length!==records.length||lines.some((s,i)=>s.trim()!==records[i].text))return {text};
 const sizes=new Map();
 for(const {runs} of records)for(const {item} of runs){
  if(item.height>0)sizes.set(item.height,(sizes.get(item.height)??0)+item.str.trim().length);
 }
 const half=[...sizes.values()].reduce((a,b)=>a+b,0)/2;
 let sum=0,body=0;
 for(const [size,count] of [...sizes].sort((a,b)=>a[0]-b[0])){
  sum+=count;if(sum>=half){body=size;break;}
 }
 if(!body)return {text};
 const structure=[];
 const round=n=>Math.round(n*100000)/100000;
 for(const [paragraph,record] of records.entries()){
  let {runs}=record;
  if(!runs.length||runs.some(({item:t})=>!t.transform||t.transform[1]||t.transform[2]||t.dir==='rtl'||!(t.height>0)))continue;
  // Some PDF producers emit the footer before the title without an EOL.
  // Discard it from line geometry only when the two baselines are far apart.
  const footer=runs[0].item,bodyRun=runs[1]?.item;
  let pdfFolio;
  if(paragraph===0&&bodyRun&&/^[1-9]\d{0,3}$/u.test(footer.str.trim())&&
     (footer.transform[5]-y0)/h<.095&&(bodyRun.transform[5]-footer.transform[5])/h>.35&&
     Math.abs((footer.transform[4]-x0+footer.width/2)/w-.5)<.12){
   pdfFolio=runs[1].start-runs[0].start;
   runs=runs.slice(1);
  }
  const first=runs[0].item,last=runs.at(-1).item;
  const x=(first.transform[4]-x0)/w,y=(y1-first.transform[5])/h;
  const width=(last.transform[4]+last.width-first.transform[4])/w;
  if(![x,y,width].every(Number.isFinite)||x<0||y<0||x>=1||y>1||width<=0)continue;
  const fontScale=round(Math.min(2.2,Math.max(.8,first.height/body)));
  const hint={paragraph,fontScale,pdfBox:[x,y,width,first.height/h].map(round)};
  if(pdfFolio)hint.pdfFolio=pdfFolio;
  if(fontScale>=1.15&&lines[paragraph].length<=80){
   hint.kind='heading';hint.level=fontScale>=1.5?1:fontScale>=1.3?2:3;
  }
  for(let i=1;i<runs.length;i++){
   const prev=runs[i-1].item,cur=runs[i].item;
   const right=(cur.transform[4]-x0)/w;
   if(x<.32&&right>.46&&right<.73&&right-x>.31&&
      cur.transform[4]-prev.transform[4]-prev.width>first.height&&
      !(closing.test(cur.str.trimStart())&&cur.transform[4]-prev.transform[4]-prev.width<=1.5*first.height)&&
      Math.abs(cur.transform[5]-first.transform[5])<first.height*.45){
    hint.pdfSplit=runs[i].start-runs[0].start+(pdfFolio??0)+lines[paragraph].length-lines[paragraph].trimStart().length;
    break;
   }
  }
  if(!hint.pdfSplit&&runs.length>1){
   const spaces=runSpaces(lines[paragraph].slice(pdfFolio??0),runs,first.height).map(at=>at+(pdfFolio??0));
   if(spaces.length)hint.pdfSpaces=spaces;
  }
  structure.push(hint);
 }
 paragraphIndents(structure,lines,body/w);
 return {text,structure};
}
