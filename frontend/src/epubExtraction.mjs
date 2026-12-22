import {markEpubHeadings} from './epubHeadings.ts';

const headings={h1:2,h2:1.55,h3:1.22,h4:1.12,h5:1.08,h6:1.05};
const alignments=new Set(['left','right','center','justify','start','end']);
const rulesAllowed=/^[\w.#*>\s-]{1,140}$/u;
const bound=(n,min,max)=>Math.round(Math.max(min,Math.min(max,n))*1000)/1000;
const length=(value,size,root)=>{const m=/^(\d+(?:\.\d+)?|\.\d+)(px|pt|em|rem|%)?$/u.exec(value??'');return m?+m[1]*({px:1,pt:4/3,em:size,rem:root,'%':size/100}[m[2]||'px']):undefined;};
function declarations(source){
 const data=Object.fromEntries(source.split(';').map(rule=>{const colon=rule.indexOf(':');return colon<0?[]:[rule.slice(0,colon).trim().toLowerCase(),rule.slice(colon+1).replace(/!important/gi,'').trim().toLowerCase()];}).filter(rule=>rule.length));
 const margin=data.margin?.split(/\s+/u)??[];
 if(margin.length&&margin.length<=4){data['margin-top']??=margin[0];data['margin-bottom']??=margin[2]??margin[0];data['margin-left']??=margin[3]??margin[1]??margin[0];data['margin-right']??=margin[1]??margin[0];}
 return data;
}

// Walk each text node once. Reading textContent for both a blockquote/li
// and its children duplicates paragraphs and loses explicit line breaks.
function* chapterBlocks(doc){
 const root=doc.body??doc.documentElement;
 const walker=doc.createTreeWalker(root,5); // SHOW_ELEMENT | SHOW_TEXT
 let block,parts=[];
 for(let node=walker.nextNode();node;node=walker.nextNode()){
  const br=node.localName==='br';
  if(!br&&node.nodeType!==3)continue;
  const parent=node.parentElement;
  if(!parent||parent.closest('svg,rt,rp,template,noscript,[hidden]'))continue;
  const owner=parent.closest('p,h1,h2,h3,h4,h5,h6,pre,li,blockquote,dt,dd,figcaption,caption,td,th,div,section,article')??root;
  const raw=node.nodeValue??'';
  if(!br&&!raw.trim()&&owner!==block)continue;
  if(owner!==block){
   if(block)yield {block,parts};
   block=owner;parts=[];
  }
  if(br)parts.push('\n');
  else if(owner.closest('pre'))parts.push(raw);
  else parts.push(raw.replace(/[ \t\r\n]+/gu,s=>s.includes('\n')?'\r':' '));
 }
 if(block)yield {block,parts};
}

function paragraphText(parts,code){
 const raw=parts.join('');
 if(code)return raw.replace(/^\n|\n$/gu,'');
 // An XHTML source newline is not a paragraph. Remove it between Han
 // glyphs and retain a space at an English word boundary. BR is explicit.
 return raw.replace(/([\u3400-\u9fff，。；：！？、）》」』”]) *\r[ \r]*(?=[\u3400-\u9fff，。；：！？、（《「『“])/gu,'$1')
  .replace(/[ \r]+/gu,' ').replace(/ *\n */gu,'\n').trim();
}

// HTML list counters are not part of textContent. Read direct LI children
// only; a nested list has its own counter, independent of the outer one.
function listLabels(doc){
 const labels=new WeakMap();
 const integer=(s,otherwise)=>/^[+-]?\d{1,9}$/u.test(s?.trim()??'')?Number(s):otherwise;
 for(const list of doc.querySelectorAll('ol,ul')){
  const items=Array.from(list.children).filter(el=>el.localName==='li');
  const parent=list.parentElement?.closest('li');
  const depth=parent?Math.min(3,(labels.get(parent)?.listDepth??0)+1):0;
  const ordered=list.localName==='ol',reverse=list.hasAttribute('reversed');
  let number=integer(list.getAttribute('start'),reverse?items.length:1);
  for(const item of items){
   number=integer(item.getAttribute('value'),number);
   labels.set(item,{listDepth:depth,marker:ordered?number+'.':['•','◦','▪','–'][depth]});
   number+=reverse?-1:1;
  }
 }
 return labels;
}

// Match images to existing, non-empty source lines. NAS indexes may have
// extra title lines or split spans, so DOM element ordinals are not anchors.
export function withEpubImages(doc,part,row){
 if(!doc||!part.resolveHref||!doc.querySelector('img,image')||
    row.structure?.some(h=>h.imagesBefore||h.imagesAfter))return row;
 const root=doc.body??doc.documentElement;
 const walker=doc.createTreeWalker(root,5);
 const figures=[];
 let text='';
 for(let node=walker.nextNode();node;node=walker.nextNode()){
  if(node.parentElement?.closest('style,script,template,noscript,[hidden],rt,rp'))continue;
  if(node.nodeType===3){text+=node.nodeValue.replace(/\s+/gu,'');continue;}
  if(!['img','image'].includes(node.localName)||node.hasAttribute('hidden'))continue;
  const raw=node.getAttribute('src')||node.getAttribute('href')||node.getAttribute('xlink:href');
  if(!raw||/^(?:[\w+.-]+:|\/)/u.test(raw))continue;
  try{
   const path=part.resolveHref(raw).split('#')[0];
   const width=Number(node.getAttribute('width')),height=Number(node.getAttribute('height'));
   const ref=width>0&&height>0?{path,ratio:width/height}:path;
   if(path&&!/^(?:[\w+.-]+:|\/)|(?:^|\/)\.\.(?:\/|$)/u.test(path))figures.push({at:text.length,ref});
  }catch{/* An invalid reference must not hide the rest of the chapter. */}
 }
 if(!figures.length)return row;
 const hints=new Map((row.structure??[]).map(h=>[h.paragraph,{...h}]));
 const add=(paragraph,key,path)=>{
  const hint=hints.get(paragraph)??{paragraph};
  (hint[key]??=[]).push(path);hints.set(paragraph,hint);
 };
 let cursor=0,i=0;
 const lines=row.text.match(/[^\n]+/gu)??[];
 for(let n=0;n<lines.length&&i<figures.length;n++){
  const value=lines[n].replace(/\s+/gu,'');
  if(!value)continue;
  const start=text.indexOf(value,cursor);
  if(start<0)continue;
  while(i<figures.length&&figures[i].at<=start)add(n,'imagesBefore',figures[i++].ref);
  cursor=start+value.length;
 }
 while(i<figures.length)add(Math.max(0,lines.length-1),'imagesAfter',figures[i++].ref);
 return {...row,structure:[...hints.values()]};
}

export async function extractEpubChapter(doc,book,part){
 if(!doc)return {text:'',structure:[]};
 const styleSources=Array.from(doc.querySelectorAll('style'),node=>node.textContent).slice(0,12);
 if(typeof book.loadText==='function'&&typeof part.resolveHref==='function'){
  for(const node of Array.from(doc.querySelectorAll('link[rel="stylesheet"][href]')).slice(0,10)){
   const href=node.getAttribute('href');
   if(!href||/^(?:[\w+.-]+:|\/\/)/u.test(href))continue;
   try{
    const path=part.resolveHref(href);
    if(!path||/^(?:[\w+.-]+:|\/\/|\/)/u.test(path))continue;
    if(typeof book.getSize==='function'&&await book.getSize(path)>150000)continue;
    const css=await book.loadText(path);
    if(typeof css==='string'&&css.length<=150000)styleSources.push(css);
   }catch{/* Ignore unavailable stylesheets; the EPUB remains readable. */}
  }
 }
 const rules=[];
 for(const text of styleSources){
  for(const [,selectors,body] of text.slice(0,180000).replace(/\/\*[^]*?\*\//gu,'').matchAll(/([^{}]+)\{([^{}]*)\}/gu)){
   const style=declarations(body);
   for(const selector of selectors.split(',').map(value=>value.trim())){
    if(rulesAllowed.test(selector))rules.push({selector,style,priority:(selector.match(/#/g)?.length??0)*100+(selector.match(/\./g)?.length??0)*10+(selector.match(/(?:^|[\s>])\w+/g)?.length??0)});
    if(rules.length>=160)break;
   }
   if(rules.length>=160)break;
  }
  if(rules.length>=160)break;
 }
 const assigned=new WeakMap(),dimensions=new WeakMap();
 const css=element=>{
  if(assigned.has(element))return assigned.get(element);
  const object={},flags={};
  for(const rule of rules){
   try{if(element.matches(rule.selector))for(const [property,value] of Object.entries(rule.style)){
    if(rule.priority>=(flags[property]??-1)){flags[property]=rule.priority;object[property]=value;}
   }}catch{/* Unsupported selector. */}
  }
  Object.assign(object,declarations(element.getAttribute('style')??''));
  assigned.set(element,object);return object;
 };
 const get=(element,key,legacy)=>{for(let node=element;node;node=node.parentElement){const value=css(node)[key]??(legacy?node.getAttribute(legacy):null);if(value&&!['inherit','unset','normal'].includes(value))return {node,value};}return {};};
 const size=element=>{
  if(!element)return 16;
  if(dimensions.has(element))return dimensions.get(element);
  const parent=size(element.parentElement),root=element===doc.documentElement?16:size(doc.documentElement);
  const value=Math.max(1,length(css(element)['font-size'],parent,root)??parent*(headings[element.localName]??1));dimensions.set(element,value);return value;
 };
 const lineRatio=element=>{
  const {node,value}=get(element,'line-height');if(!value)return undefined;
  return /^[\d.]+$/u.test(value)?+value:(length(value,size(node),size(doc.documentElement))??0)/size(node);
 };
 doc.querySelectorAll('script,style,iframe,object,parsererror').forEach(node=>node.remove());
 markEpubHeadings(doc);
 const blocks=chapterBlocks(doc),labels=listLabels(doc),started=new WeakSet();
 const paragraphs=[],structure=[];
 let cursor=0;
 const base=size(doc.body??doc.documentElement),baseline=lineRatio(doc.body)||1.5;
 let previousContainer,containerGroup;
 for(const {block,parts} of blocks){
  const container=block.closest('li,blockquote,pre');
  const text=paragraphText(parts,container?.localName==='pre');
  if(!text.trim())continue;
  const tag=block.localName, style=css(block),fontSize=size(block),root=size(doc.documentElement);
  const rank=Number(block.dataset?.readerHeading);
  const kind=headings[tag]||rank?'heading':({li:'list',blockquote:'quote',pre:'code'})[container?.localName]??'paragraph';
  const hint={kind,fontScale:bound(fontSize/base,.8,2.2)};
  if(kind==='heading')hint.level=rank||+tag[1];
  if(kind==='paragraph'&&tag==='dt')hint.weight=700;
  if(kind==='paragraph'&&block.firstElementChild?.matches('dfn,strong,b,.keyword,.term')){
   const term=block.firstElementChild.textContent.trim();
   if(term.length>0&&term.length<=24&&text.trimStart().startsWith(term)&&term.length<text.trim().length)
    hint.termEnd=text.length-text.trimStart().length+term.length;
  }
  if(kind==='paragraph'&&block.closest('figcaption,caption'))hint.caption=true;
  if(kind==='list'&&labels.has(container)){
   Object.assign(hint,labels.get(container));
   if(started.has(container)&&container!==previousContainer)hint.listContinuation=true;
   started.add(container);
  }
  const alignment=get(block,'text-align','align').value;
  if(alignments.has(alignment))hint.align=alignment;
  const indent=length(get(block,'text-indent').value,fontSize,root);
  if(indent!==undefined){hint.firstIndent=bound(indent/fontSize,0,4);hint.indent=indent>0;}
  const line=lineRatio(block);
  if(line&&Math.abs(line-baseline)>.02)hint.lineScale=bound(line/baseline,.7,1.5);
  for(const [field,property] of [['spaceBefore','margin-top'],['spaceAfter','margin-bottom'],['insetStart','margin-left'],['insetEnd','margin-right']]){
   const value=style[property];const distance=value?.endsWith('%')?undefined:length(value,fontSize,root);
   if(distance!==undefined)hint[field]=bound(distance/fontSize,0,4);
  }
  const whole=block.children.length===1&&block.firstElementChild.textContent.trim()===text?block.firstElementChild:block;
  if(/^(?:bold|[6-9]00)$/u.test(get(whole,'font-weight').value??'')||/^(?:strong|b)$/u.test(whole.localName))hint.weight=700;
  if(/^(?:italic|oblique)$/u.test(get(whole,'font-style').value??'')||/^(?:em|i)$/u.test(whole.localName))hint.italic=true;
  const shared=kind==='quote'||kind==='list'?container:null;
  const continued=shared&&shared===previousContainer;
  const group=continued?containerGroup:'local:'+cursor;
  let first=true;
  for(const _ of text.matchAll(/[^\n]+/gu)){
   const next=continued||!first;
   structure.push({paragraph:cursor++,...hint,group,...(!first&&hint.termEnd?{termEnd:undefined}:{}),...(next?{separator:'\n',joinPrevious:true}:{})});
   first=false;
  }
  if(continued)paragraphs[paragraphs.length-1]+='\n'+text;
  else paragraphs.push(text);
  previousContainer=shared;containerGroup=group;
 }
 return withEpubImages(doc,part,{text:paragraphs.length?paragraphs.join('\n\n'):(doc.body??doc.documentElement)?.textContent?.trim()??'',structure});
}
