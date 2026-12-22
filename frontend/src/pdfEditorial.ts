import type {StructureHint,StructuredTextBlock} from './textStructure';

type Page={n:number;text:string;pdfTextState?:string;structure?:StructureHint[]};

// OCR often joins several axis labels into a long pseudo-word, lowering
// the fraction of short tokens on an otherwise fragmented illustration.
// Require independent evidence: scattered Han labels, several short
// rows and implausible Latin runs on different lines. A formula or a
// single acronym in a technical paragraph is not sufficient.
function fragmentedDiagram(text:string,tokens:string[]){
 const lines=text.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
 if(lines.length<7||lines.filter(s=>s.length<=12).length<lines.length*.5)return false;
 if(tokens.filter(s=>/^\p{Script=Han}$/u.test(s)).length<6)return false;
 if(lines.some(s=>/[\p{Script=Han}]{4,}[，。！？；]/u.test(s)||/^(?:\d+[.、]|[•●▪])\s*\p{L}/u.test(s)))return false;
 return lines.filter(s=>/[a-z][A-Z]|[a-zA-Z]\d+[a-zA-Z]/u.test(s)).length>=2;
}

// Legacy OCR and NAS downloads often have no image classification. Only
// collapse a whole leaf when there is no trustworthy flow text. The original
// page (including labels) is rendered, never a reconstructed illustration.
export function isPictureLeaf(page:Page){
 if(page.pdfTextState==='image')return true;
 if(!page.text.trim()||page.pdfTextState==='native'||page.text.length>5000)return false;
 const hints=page.structure??[];
 if(hints.some(h=>h.kind==='heading'||h.pdfSplit||h.group&&!/^p\d+:\d+$/u.test(h.group)))return false;
 const plate=hints.some(h=>h.figure&&h.figure[2]*h.figure[3]>.38);
 if(hints.length>1||hints.length&&!plate)return false;
 const text=page.text.trim(),tokens=text.split(/\s+/u);
 if(/[\p{Script=Han}]{8}|[a-z]{4,}\s+[a-z]{4,}\s+[a-z]{3,}/iu.test(text))return false;
 // Small amounts of OCR debris can be all that a photograph yields.
 // Require mixed scripts and symbols, not a short title or a page number.
 if(tokens.length>=5&&text.length<=60&&/[\p{Script=Han}]/u.test(text)&&/[A-Za-z]/u.test(text)&&
    /[^\p{L}\d\s]/u.test(text)&&tokens.every(t=>t.length<=3)&&text.split('\n').length>=4)return true;
 const fragments=tokens.filter(t=>t.length<=2).length;
 const noisy=(text.match(/[^\p{L}\d\s，。、；：！？（）“”]/gu)??[]).length;
 if(tokens.length>=24&&fragments>=tokens.length*.6&&noisy>=5&&fragmentedDiagram(text,tokens))return true;
 return tokens.length>=12&&fragments>=tokens.length*.7&&
  (plate||noisy>=4||/图\s*\d+/u.test(text)&&tokens.length>=24);
}

export function pictureBlock(page:Page):StructuredTextBlock{
 // The button is also the pagination anchor. Keep the OCR in the source
 // section for search, and return to the same physical page when enlarged.
 return {section:page.n,paragraph:0,kind:'paragraph',group:'plate:'+page.n,
  text:'原第 '+(page.n+1)+' 页',plate:true,figure:[0,0,1,1],
  fontScale:1,spaceBefore:.25,spaceAfter:.45,indent:false};
}

// Style complete groups after physical lines have been joined. Explicit
// publisher groups, column splits and source offsets are never rewritten.
export type BookRow='tocTitle'|'tocChapter'|'tocEntry'|'tocDetail'|'sectionTitle'|'sectionLead'|'deck'|'nutrition'|'serving'|'nutrient'|'ingredient'|'step'|'entryTitle'|'entryPhoto'|'recipeField'|'choice'|'inlineArt';
export type BookStyle={plate?:boolean;plateLead?:'intro'|'title';figureBelow?:boolean;figurePage?:number;scanBox?:number[];bookRow?:BookRow;valueAt?:number;tableContext?:string};

function tableFallback(label?:StructuredTextBlock){
 return label?.role==='caption'&&label.figure?.[2]===1&&label.figure[3]===1&&
  /^(?:表|Table)\s*[\d０-９一二三四五六七八九十]/iu.test(label.text.trim());
}

// Some PDF producers emit the footer before everything else. If there
// is no text below the last image, the extractor can put it on that
// counter instead of the table above or the figure legend on the next leaf.
export function relocateFooterFigures<T extends Page>(pages:readonly T[]):readonly T[]{
 let result:T[]|undefined;
 for(let i=0;i<pages.length;i++){
  const page=pages[i],footer=page.structure?.[0],rect=footer?.figure,box=footer?.pdfBox;
  if(footer?.paragraph!==0||!rect||!box||box[1]<.92||box[2]>.12||rect[2]<.3||
     rect[1]+rect[3]>box[1]||footer.pdfSplit||footer.kind==='heading'||footer.group&&!/^p\d+:\d+$/u.test(footer.group))continue;
  const lines:string[]=page.text.match(/[^\n]+/g)??[];
  if(!lines.length||!/^\d{1,5}$/u.test(lines[0].trim())||![page.n,page.n+1].includes(Number(lines[0])))continue;
  const last=lines.length-1,tail=page.structure?.find(h=>h.paragraph===last);
  const afterText=!!tail?.pdfBox&&tail.pdfBox[1]<rect[1]&&rect[1]-tail.pdfBox[1]<.1;
  const table=/^表\s*[\d０-９]+(?:[.．\-—]\d+)*\s+\S.{0,80}$/u.test(lines[last].trim())&&
   !/[。！？；]$/u.test(lines[last].trim())&&(afterText||!tail?.pdfBox&&rect[1]>=.4&&rect[1]+rect[3]>=.76);
  const next=pages[i+1],legend=next?.structure?.find(h=>h.paragraph===1);
  const across=!table&&next?.n===page.n+1&&rect[1]+rect[3]>=.76&&legend?.pdfBox&&legend.pdfBox[1]<=.16&&
   !legend.figure&&!legend.pdfSplit&&!legend.runningMargin&&
   /^\s*\d{1,5}\s*\n+图\s*[\d０-９]+(?:[.．\-—]\d+)*(?:\s+\S|[（(]续[）)])/u.test(next.text);
  const label=across?legend:tail;
  if(!label||label.figure||label.pdfSplit||label.runningMargin||!across&&!table&&!afterText)continue;
  const updated=result??=pages.slice();
  const update=(at:number,p:number,change:Partial<StructureHint>)=>{
   const row=updated[at];
   updated[at]={...row,structure:row.structure?.map(h=>h.paragraph===p?{...h,...change}:h)};
  };
  update(i,0,{figure:undefined,runningMargin:true});
  update(across?i+1:i,label.paragraph,{figure:rect,figureBelow:table,figurePrevious:!!across});
 }
 return result??pages;
}

// The table title can be the last line of one leaf and the actual table
// the first item on the next. Keep the text anchor and image source distinct.
export function attachNextTable(blocks:StructuredTextBlock[],carrier:StructuredTextBlock,hint?:StructureHint){
 const title=blocks.at(-1),rect=carrier.figure;
 if(!title||title.section+1!==carrier.section||!tableFallback(title)||!rect||!hint?.figure||
    rect[1]>.19||rect[2]<.3||rect[3]<.07||carrier.sourceOffset||hint.pdfSplit)return;
 if(carrier.role==='caption'){
  // A page consisting of a table followed by the title of the NEXT table.
  const box=hint.pdfBox;
  if(!box||box[1]<.7||box[1]<rect[1]+rect[3]||!/^表\s*[\d０-９]/u.test(carrier.text.trim()))return;
  carrier.figure=[0,0,1,1];
 }else delete carrier.figure;
 title.figure=rect;title.figureBelow=true;title.figurePage=carrier.section+1;
}

// The extractor associates a crop with the first line below it. Tables
// often have their title (and sometimes a unit) ABOVE the crop instead.
// Prefer that crop to a whole-page fallback, exactly once.
export function placePdfTable(blocks:StructuredTextBlock[],hints:Map<number,StructureHint>){
 const carrier=blocks.at(-1)!,rect=carrier.figure,anchor=blocks.at(-2);
 if(!rect||rect[2]<.3||rect[3]<.07||carrier.role==='caption'||carrier.plate||
    !hints.get(carrier.paragraph)?.figure||anchor?.section!==carrier.section)return;
 const unit=!anchor.figure&&/^\s*[（(]?(?:单位|單位|币种|幣種)[：:].{1,20}$/u.test(anchor.text);
 const label=unit?blocks.at(-3):anchor;
 if(label?.section!==carrier.section)return;
 const box=hints.get(label.paragraph)?.pdfBox,unitBox=hints.get(anchor.paragraph)?.pdfBox;
 const continuation=!unit&&!label.figure&&box&&rect[2]>=.55&&Math.abs(box[0]+box[2]/2-.5)<.1&&
  /^[（(]续[）)]$/u.test(label.text.trim());
 if(!continuation&&!tableFallback(label))return;
 if(box){
  if(!unitBox||Math.abs(unitBox[1]-box[1])>box[3]*.55||
     rect[1]<box[1]||rect[1]-box[1]>.075||box[0]+box[2]<rect[0]||box[0]>rect[0]+rect[2])return;
 }else{
  // Multi-run titles may lack a box. Require a wide crop directly
  // between the preceding printed line and the following note or text.
  const prior=blocks.at(-3),below=hints.get(carrier.paragraph)?.pdfBox;
  const above=prior?.section===label.section?hints.get(prior.paragraph)?.pdfBox:undefined;
  const gap=above?rect[1]-above[1]:rect[1];
  if(unit||rect[2]<.45||label.paragraph+1!==carrier.paragraph)return;
  if(below){
   if(below[1]<rect[1]+rect[3]||below[1]-rect[1]-rect[3]>.08||
      (above&&above[1]<.92?gap<.025||gap>.13:rect[1]>.18))return;
  }else if(!above||gap<.035||gap>.09||rect[3]<.12||rect[1]+rect[3]>.94)return;
 }
 delete carrier.figure;
 delete label.figure;
 if(continuation)Object.assign(label,{role:'caption',kind:'paragraph',heading:undefined,level:undefined,group:'continued-table:'+label.section+':'+label.paragraph});
 if(unit)Object.assign(anchor,{role:'caption',group:label.group,separator:' ',fontScale:label.fontScale,align:'center'});
 anchor.figure=rect;anchor.figureBelow=true;
}

// An illustration without a caption cannot borrow a text row's page
// boundary: the browser can break between the drawing and its text.
// As with EPUB images, use an anchor outside the source paragraph range.
export function separatePdfArt(blocks:StructuredTextBlock[],start:number,paragraphs:number,tail?:number[]){
 const section=blocks[start]?.section;
 if(section===undefined)return;
 let serial=paragraphs;
 const art=(figure:number[]):StructuredTextBlock=>({
  section,paragraph:serial,group:'art:'+section+':'+serial++,kind:'paragraph',text:'\ufffc',
  figure,bookRow:'inlineArt',indent:false,fontScale:1,spaceBefore:0,spaceAfter:.35
 });
 for(let i=start;i<blocks.length;i++){
  const row=blocks[i];
  if(!row.figure||row.role||row.figureBelow||row.figurePage||row.plate||row.missing||row.bookRow||
     row.figure[2]===1||row.kind!=='list'&&!row.heading&&!blocks[i-1]?.heading)continue;
  const picture=art(row.figure);
  delete row.figure;
  blocks.splice(i++,0,picture);
 }
 if(tail)blocks.push(art(tail));
}

// A scan may put the illustration on the next physical page. Keep only a
// complete, short preceding group; never take the last line of running prose.
export function markPlateLead(blocks:StructuredTextBlock[],section:number){
 const last=blocks.at(-1);
 if(!last||last.section+1!==section||last.paragraph<0)return;
 if(tableFallback(last)){
  delete last.figure;
  last.plateLead='title';
  return;
 }
 let start=blocks.length-1,text='';
 for(;;start--){
  const b=blocks[start];
  if(b.section!==last.section||b.hidden||b.figure||b.missing||b.chapter||b.contents||b.study||
     b.role&&b.role!=='caption'||b.bookRow?.startsWith('toc')||b.kind!=='paragraph'&&b.kind!=='heading')return;
  text=b.text.slice(b.hiddenPrefix??0,b.text.length-(b.hiddenSuffix??0)).trim()+text;
  if(text.length>56||blocks.length-start>6)return;
  if(!start||blocks[start-1].group!==last.group)break;
 }
 if(text.length<2||!/[\p{L}]/u.test(text))return;
 const intro=/[：:]$/u.test(text);
 if(/^(?:[◎●•◆]|\d+[.、])/u.test(text)||!intro&&/[，。；！？、,;.!?…“”「」]/u.test(text))return;
 for(let i=start;i<blocks.length;i++)blocks[i].plateLead=intro?'intro':'title';
}
const sectionNumber=/^\d{1,2}[ 　]+(?!(?:千克|毫克|公里|分钟|小时|元|克|米|斤|杯|天|年)(?:\s|$|[，。]))(?=[\p{Script=Han}“《])/u;
const step=/^\d{1,2}[.．、)）](?![0-9])\s*(?=\S)/u;
const nutrient=/^(\s*(?:总?热量|能量|蛋白质|总?脂肪|饱和脂肪(?:酸)?|碳水化合物|膳食纤维|纤维素?|天然糖分?|糖分?|胆固醇|钾|钠|钙|铁|锌|镁|维生素[ A-Za-z0-9]+)\s*[：:]?\s*)(?=[约<>≤≥少不到\d０-９])/u;
const heading=/^(?:食材|所需食材|用料|制作方法|制作步骤|烹饪步骤|做法|料理方法|常见术语表|名词解释|术语表)$/u;
const unit=/^(?:\d+(?:[.\/]\d+)?|[一二三四五六七八九十半])\s*(?:克|毫[升克]|盎司|杯|茶匙|汤匙|大匙|小匙|根|罐|片|个|瓣|颗|棵|把|勺)/u;
const term=/^(\s*[\p{Script=Han}A-Za-z]{2,14}(?:[（(][A-Za-z0-9 -]{1,10}[）)])?)[：:]\s*(?=.{3})/u;
const glossary=/^(?:常见)?(?:名词解释|术语表|关键词|关键概念)$/u;

// Compact recipes print "做法 1. ..." on one physical line. Retain the
// entire source row so highlights can span the label and the first step.
const recipeField=/^\s*(适用范围|材料|用料|食材|做法|制作方法|Tips)(?:[：:]\s*|\s+|(?=1[.．、]))(?=\S)/iu;
export function styleCompactRecipes(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>,breaks:Set<number>){
 const fields=new Set<string>();
 for(let i=start;i<blocks.length;i++){
  const m=recipeField.exec(blocks[i].text);
  if(m)fields.add(m[1]);
 }
 if(fields.size<2||!fields.has('做法')&&!fields.has('制作方法'))return;
 // A window can open on step 2 without the previous physical page.
 let steps=/^\s*[2-9][.．、]/u.test(blocks[start].text);
 for(let i=start;i<blocks.length;i++){
  const b=blocks[i],prev=blocks[i-1],h=hints.get(b.paragraph);
  if(b.hidden||b.role||b.figure||b.contents||b.study||b.bookRow||b.sourceOffset||h?.pdfSplit||h?.separator==='\n'||
     h?.group&&!/^p\d+:\d+$/u.test(h.group)||b.kind!=='paragraph'&&b.kind!=='list'){
   steps=false;continue;
  }
  const label=recipeField.exec(b.text),line=b.text.slice(label?.[0].length??0).trimStart();
  if(label){
   steps=/^(?:做法|制作方法|Tips)$/iu.test(label[1])&&step.test(line);
   b.noteLead=label[0].length;
   b.group='recipe:'+b.section+':'+b.paragraph;
   b.indent=false;b.firstIndent=0;b.align='start';b.spaceBefore=.25;b.spaceAfter=.28;
   if(!steps){b.bookRow='recipeField';continue;}
  }
  if(steps&&step.test(line)){
   Object.assign(b,{kind:'list',bookRow:'step',group:'step:'+b.section+':'+b.paragraph,
    indent:false,firstIndent:0,align:'start',spaceBefore:label ? .4 : .12,spaceAfter:.24});
   continue;
  }
  if(i>start&&(prev.bookRow==='step'||prev.bookRow==='recipeField')&&b.kind==='paragraph'&&
     prev.paragraph+1===b.paragraph&&
     !breaks.has(b.paragraph)&&!h?.firstIndent&&!h?.indent&&h?.joinPrevious!==false&&
     !/[。！？；]$/u.test(prev.text.trim())&&!/^\s*[“「『◎●]/u.test(line)&&
     Math.abs((prev.fontScale??1)-(b.fontScale??1))<.1){
   Object.assign(b,{kind:prev.kind,bookRow:prev.bookRow,group:prev.group,indent:false,firstIndent:0,
    align:'start',spaceBefore:0,spaceAfter:prev.spaceAfter});
  }else steps=false;
 }
}

export function stylePdfBook(blocks:StructuredTextBlock[],start:number,hints:Map<number,StructureHint>){
 const rows=blocks.slice(start);
 if(!rows.length)return;
 const text=rows.map(b=>b.text.slice(b.hiddenPrefix??0).trim());
 // Source listings in technical PDFs often have no monospace metadata,
 // only a run of smaller type. Require multiple lines of program syntax.
 const isListing=(i:number)=>{
  const b=rows[i],h=b&&hints.get(b.paragraph);
  return h&&h.fontScale!==undefined&&h.fontScale<.96&&!h.figure&&!h.pdfSplit&&
   (!h.group||/^p\d+:\d+$/u.test(h.group))&&b.kind==='paragraph'&&!b.hidden&&!b.contents&&!b.role&&
   !b.sourceOffset&&!b.study&&text[i].length<=180&&!/[。！？；]/u.test(text[i]);
 };
 const syntax=/^(?:#\s*\S|(?:def|class|import|from|return|for|if|else|while|with)\s+\S|[a-zA-Z_]\w*(?:\.\w+)*\s*(?:\(|=(?!=)|:\s*\w+\[))/u;
 for(let i=0;i<rows.length;){
  if(!isListing(i)){i++;continue;}
  let end=i,hits=0;
  while(end<rows.length&&isListing(end)&&Math.abs((hints.get(rows[end].paragraph)?.fontScale??1)-(hints.get(rows[i].paragraph)?.fontScale??1))<.035){
   if(syntax.test(text[end]))hits++;
   end++;
  }
  if(hits>=2&&hits*4>=end-i&&text.slice(i,end).some(s=>/[=(\[\]]/u.test(s)&&/[A-Za-z_]/u.test(s))){
   for(let j=i;j<end;j++){
    const b=rows[j];
    Object.assign(b,{kind:'code',group:'pdf-code:'+b.section+':'+rows[i].paragraph,
     align:'start',fontScale:.9,indent:false,firstIndent:0,lineScale:1,spaceBefore:.4,spaceAfter:.45});
   }
  }
  i=end;
 }
 const generated=(i:number)=>{
  const b=rows[i];
  if(!b||b.kind==='code'||b.hidden||b.figure||b.contents||b.study||b.role||b.sourceOffset)return false;
  const h=hints.get(b.paragraph);
  return !h?.pdfSplit&&(!h?.group||/^p\d+:\d+$/u.test(h.group));
 };
 const isolate=(i:number)=>{
  const b=rows[i];
  b.group='pdf:'+b.section+':'+b.paragraph;
  b.firstIndent=0;b.indent=false;b.align='start';b.separator=undefined;
  return b;
 };
 const title=(i:number,rank:number,scale:number)=>{
  const b=isolate(i);
  Object.assign(b,{kind:'heading',heading:true,level:rank,fontScale:scale,weight:700,
   spaceBefore:rank===4 ? .65 : .85,spaceAfter:.38});
 };
 const deck=(i:number)=>{
  const b=isolate(i);
  Object.assign(b,{kind:'paragraph',heading:undefined,level:undefined,bookRow:'deck',align:'center',
   fontScale:.96,weight:500,spaceBefore:0,spaceAfter:.52});
 };
 const first=text.findIndex((s,i)=>s&&generated(i));
 const definitionPage=text.some(s=>glossary.test(s))||text.filter(s=>term.test(s)).length>=3;
 const method=text.findIndex(s=>/^(?:制作方法|制作步骤|做法|烹饪步骤)$/u.test(s));
 const ingredients=text.findIndex(s=>/^(?:所需食材|食材|用料)$/u.test(s));
 const amounts=text.slice(0,8).filter(s=>unit.test(s)).length;
 const table=text.findIndex(s=>/^营养成分(?:表)?[：:]?$/u.test(s));
 const facts=table>=0&&text.slice(table+1,table+8).filter(s=>nutrient.test(s)).length>=3;
 const numbered=text.some((s,i)=>generated(i)&&sectionNumber.test(s)&&rows[i].heading);
 let definitionGroup:string|undefined;
 const chapter=first>=0&&/^第[〇零一二三四五六七八九十百\d]+章$/u.test(text[first]);
 let inTable=false,context='',list:'ingredient'|'step'|undefined=amounts>=3&&table<0?'ingredient':undefined;
 for(let i=0;i<rows.length;i++){
  const b=rows[i],s=text[i],next=text[i+1]??'',prev=rows[i-1];
  if(!generated(i)){definitionGroup=undefined;list=undefined;inTable=false;continue;}
  const hint=hints.get(b.paragraph);
  if(facts&&i===table){
   context=table>0&&text[first]?.length<=25?text[first]:'营养成分';
   inTable=true;list=undefined;
   Object.assign(isolate(i),{kind:'paragraph',heading:undefined,level:undefined,bookRow:'nutrition',
    weight:700,fontScale:1,spaceBefore:.42,spaceAfter:0});
   continue;
  }
  if(inTable){
   const split=nutrient.exec(b.text)?.[1].length;
   if(!split&&i===table+1&&s.length<=46)context+=' · '+s;
   else if(!split)inTable=false;
   if(inTable){
    Object.assign(isolate(i),{kind:'paragraph',heading:undefined,level:undefined,
     bookRow:split?'nutrient':'serving',valueAt:split,tableContext:context,
     fontScale:.94,spaceBefore:0,spaceAfter:0});
    continue;
   }
  }
  if((facts||method>0||ingredients>0)&&i===first&&s.length<=28&&
     (b.heading||/^[-—].+[-—]$/u.test(next)||table===first+1)){
   title(i,2,1.3);b.bookRow='entryTitle';b.align='center';continue;
  }
  if((facts||method>0||ingredients>0)&&prev?.bookRow==='entryTitle'&&/^[-—].{1,32}[-—]$/u.test(s)){
   deck(i);continue;
  }
  if(/^[●▪•]\s*\S/u.test(s)&&!b.heading){
   const group=b.group;
   isolate(i);b.kind='list';b.spaceAfter=.35;
   for(let j=i+1;j<rows.length&&generated(j)&&rows[j].group===group&&!/^[●▪•]/u.test(text[j]);j++){
    rows[j].kind='list';rows[j].group=b.group;
   }
   continue;
  }
  if(heading.test(s)){
   title(i,3,1.15);
   list=i===method?'step':i===ingredients?'ingredient':undefined;
   continue;
  }
  if(definitionPage){
   const lead=term.exec(b.text)?.[1].length;
   if(lead&&b.kind==='paragraph'){
    definitionGroup=b.group;
    isolate(i);b.noteLead=lead;b.spaceBefore=.32;
    continue;
   }
   if(definitionGroup&&b.kind==='paragraph'&&b.group===definitionGroup&&prev){
    b.group=prev.group;
    continue;
   }
   definitionGroup=undefined;
  }
  if(list==='step'&&step.test(s)){
   Object.assign(isolate(i),{kind:'list',heading:undefined,level:undefined,bookRow:'step',fontScale:1,spaceBefore:.18,spaceAfter:.28});
   continue;
  }
  if(list&&b.heading)list=undefined;
  if(list==='step'&&prev?.bookRow==='step'&&!/[。！？；]$/u.test(text[i-1])&&!unit.test(s)&&hint?.joinPrevious!==false){
   b.kind='list';b.group=prev.group;b.bookRow='step';b.indent=false;b.firstIndent=0;b.spaceAfter=.28;
   continue;
  }
  if(list==='ingredient'&&s.length<=64&&!/[。！？]$/u.test(s)){
   const wrap=prev?.bookRow==='ingredient'&&!unit.test(s)&&hint?.joinPrevious!==false&&
    (hint?.joinPrevious||/[、，,（(]$/u.test(text[i-1]));
   isolate(i);b.bookRow='ingredient';b.kind='paragraph';b.spaceBefore=0;b.spaceAfter=.32;
   if(wrap)b.group=prev.group;
   continue;
  }
  if(chapter&&i===first+2&&s.length<=35&&sectionNumber.test(next)&&!/[。；]$/u.test(s)){
   deck(i);continue;
  }
  // Zero-padded chapter numbers survive in NAS/OCR text even when the
  // original display font does not. Require an isolated opening and a
  // real paragraph, not a row of years, measurements or contents entries.
  const opening=i===first&&/^0[1-9][ 　]+[\p{Script=Han}《“][^。；：，、\t|]{1,23}$/u.test(s)&&
    !/^0\d[ 　]+(?:个(?:月|星期|小时)|年|月|日|时|分|秒|天|元|个|次|页|公斤|千克|公里|分钟|小时|万元|美元)(?:$|[ 　，。后前内外的以])/u.test(s)&&
    !hint?.joinPrevious&&!hint?.indent&&!hint?.firstIndent&&generated(i+1)&&rows[i+1].kind==='paragraph'&&
    next.length>=16&&/\p{Script=Han}/u.test(next)&&/[，。！？；]/u.test(next)&&
    (!hint?.pdfBox||hint.pdfBox[2]<.65);
  if((!b.hiddenPrefix||hint?.pdfFolio)&&sectionNumber.test(s)&&s.length<=42&&!/[。；]$/u.test(s)&&
     (b.heading||opening||numbered||chapter&&i<=first+3||i===first&&next.length>0&&next.length<23&&/^[1-9]\d?\s+\p{Script=Han}/u.test(s)&&!/[。；]$/u.test(next))){
   const originalGroup=b.group;
   title(i,3,1.13);
   b.bookRow='sectionTitle';
   if(opening){
    const number=/^(0\d)([ 　]+)/u.exec(s)!;
    const at=b.text.indexOf(s);
    b.sectionGap=[at+number[1].length,at+number[0].length];
    b.sectionHeading=true;b.align='center';b.fontScale=1.22;
   }
   // A numbered heading can run across several physical PDF lines.
   // Preserve the original wrap group when changing its visual level.
   let j=i+1;
   while(j<rows.length&&generated(j)&&rows[j].heading&&rows[j].group===originalGroup&&
         !/^\s/u.test(rows[j].text)&&!sectionNumber.test(text[j])){
    Object.assign(rows[j],{level:3,fontScale:b.fontScale,weight:700,align:'start',group:b.group,
     bookRow:'sectionTitle',spaceAfter:b.spaceAfter,separator:''});
    j++;
   }
   const lead=rows[j];
   if(lead?.heading&&generated(j)&&/^\s+\S/u.test(lead.text)&&text[j].length<=38&&
      !sectionNumber.test(text[j])&&rows[j+1]?.kind==='paragraph'){
    title(j,4,1.02);
    lead.bookRow='sectionLead';lead.weight=600;lead.spaceBefore=.22;
    lead.hiddenPrefix=lead.text.length-lead.text.trimStart().length;
   }
   continue;
  }
  // Unnumbered run-in headings may have body-size type. Look for an
  // isolated, short line with a full paragraph gap on both sides (or
  // the bottom of the physical page), aligned to the body margin.
  const box=hint?.pdfBox,above=prev&&hints.get(prev.paragraph)?.pdfBox;
  if(box&&above&&prev.kind==='paragraph'&&b.kind==='paragraph'&&!b.indent&&!b.firstIndent&&
     box[2]<.54&&Math.abs(above[0]-box[0])<.012&&box[1]-above[1]>=1.85*above[3]&&
     /[。！？][”」』]?$/u.test(text[i-1])&&/^[\p{Script=Han}][\p{Script=Han}，、]{4,23}[\p{Script=Han}]$/u.test(s)){
   const below=rows[i+1]&&hints.get(rows[i+1].paragraph)?.pdfBox;
   if(!next&&i===rows.length-1||below&&below[1]-box[1]>=1.85*box[3]&&next.length>=16){
    title(i,4,1.1);continue;
   }
  }
  // Body-size sideheads are common in technical books. Require a clear
  // opening or numbered parent, followed by a full measure of prose.
  if((!b.hiddenPrefix||hint?.pdfFolio)&&b.kind==='paragraph'&&(i===first||prev?.heading&&sectionNumber.test(text[i-1]))&&
     !hint?.joinPrevious&&!hint?.firstIndent&&!hint?.indent&&next.length>=20&&generated(i+1)&&
     /^[\p{Script=Han}A-Za-z0-9][^，。；：、！…]{3,20}$/u.test(s)&&
     !/[的与和是或及在把将从向了]$/u.test(s)&&
     (hint?.weight&&hint.weight>=600||prev?.heading&&sectionNumber.test(text[i-1])||
      i===first&&hint&&(!hint.pdfBox||hint.pdfFolio&&hint.pdfBox[2]<.48)&&hints.get(rows[i+1].paragraph)?.pdfBox)){
   title(i,4,1.1);
  }
 }
}

const tocLabel=/^(?:目\s*[录錄]|table of contents|contents)$/iu;
const tocDivision=/^(?:第[〇零一二三四五六七八九十百两\d]{1,6}[章部篇卷]|前言|后记|序言|附录|结语)/u;

// Dense printed contents without page leaders are not running prose.
// Keep each physical row and its offset for search, notes and page jumps.
export function printedPdfContents(page:Page,continuing:boolean):StructuredTextBlock[]|undefined{
 if(page.text.length>3000)return;
 const rows=page.text.match(/[^\n]+/g)??[];
 if(rows.length<5||rows.length>64)return;
 const text=rows.map(t=>t.trim());
 const label=tocLabel.test(text[0]);
 const entries=text.filter(t=>sectionNumber.test(t)||tocDivision.test(t));
 if(!label&&!continuing&&(entries.length<3||entries.length*4>rows.length*3))return;
 if(entries.length<(label?1:2)||text.some(t=>t.length>55||/[。；]|\.\.\.\s*\d+$|…{2,}\s*\d+$/u.test(t))||
    page.structure?.some(h=>h.figure||h.pdfSplit||h.group&&!/^p\d+:\d+$/u.test(h.group)))return;
 // Without a visible contents marker, require successive ordinals and
 // repeated line geometry so a numbered list cannot promote itself.
 const hints=new Map(page.structure?.map(h=>[h.paragraph,h]));
 if(!label&&!continuing){
  const numbers=entries.filter(t=>sectionNumber.test(t)).map(t=>parseInt(t,10));
  if(!numbers.some((v,i)=>numbers[i+1]===v+1&&numbers[i+2]===v+2)||
     text.filter((_,i)=>hints.get(i)?.pdfBox).length<text.length*.8||
     !text.some(t=>tocDivision.test(t))&&text.length<10)return;
 }
 const result:StructuredTextBlock[]=[];
 for(let i=0;i<rows.length;i++){
  const t=text[i],prev=result.at(-1),hint=hints.get(i);
  const a=hints.get(i-1)?.pdfBox,b=hint?.pdfBox;
  const rank=i===0&&label?'tocTitle':tocDivision.test(t)?'tocChapter':sectionNumber.test(t)?'tocEntry':'tocDetail';
  const hanging=a&&b&&b[0]<a[0]-.022&&a[2]>.48&&b[1]>a[1]&&b[1]-a[1]<a[3]*1.85;
  const full=a&&b&&Math.abs(a[0]-b[0])<.01&&a[0]+a[2]>.817&&hint?.joinPrevious;
  const tail=prev&&prev.bookRow!=='tocTitle'&&rank==='tocDetail'&&t&&hint?.joinPrevious!==false&&
    (hanging||full||!b&&text[i-1].length>=16&&t.length<=4&&/[？）！》”]$/u.test(t));
  const bookRow=tail?prev.bookRow!:rank;
  const chapter=bookRow==='tocChapter',main=bookRow==='tocTitle',detail=bookRow==='tocDetail';
  const block:StructuredTextBlock={section:page.n,paragraph:i,text:rows[i],kind:main?'heading':'paragraph',
   ...(main?{heading:true,level:2}:{}),bookRow,group:tail?prev.group:'toc:'+page.n+':'+i,
   align:main?'center':'start',indent:false,firstIndent:0,hidden:!t,
   fontScale:main?1.32:chapter?1.1:detail ? .92 : 1,weight:detail?400:chapter||main?700:600,
   spaceBefore:main?0:chapter ? .76 : detail ? 0 : .32,spaceAfter:main ? .7 : chapter ? .4 : .23};
  if(!tail&&bookRow==='tocEntry'){
   const n=/^(\s*\d{1,2})[ 　]+/u.exec(rows[i])!;
   block.numbering={end:n[1].length,body:n[0].length,column:{em:1.75}};
  }
  result.push(block);
 }
 return result;
}
