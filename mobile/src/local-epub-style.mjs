const headings={h1:2,h2:1.55,h3:1.22};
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

export async function styledLocalEpub(doc,book,part){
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
 doc.querySelectorAll('script,style,iframe,object').forEach(node=>node.remove());
 const blocks=Array.from(doc.querySelectorAll('h1,h2,h3,p,li,blockquote,pre'));
 const paragraphs=[],structure=[];
 let cursor=0;
 const base=size(doc.body??doc.documentElement),baseline=lineRatio(doc.body)||1.5;
 for(const block of blocks){
  const text=block.textContent.trim();
  if(!text)continue;
  const tag=block.localName, style=css(block),fontSize=size(block),root=size(doc.documentElement);
  const kind=headings[tag]?'heading':({li:'list',blockquote:'quote',pre:'code'})[tag]??'paragraph';
  const hint={kind,fontScale:bound(fontSize/base,.8,2.2)};
  if(kind==='heading')hint.level=+tag[1];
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
  for(const _ of text.matchAll(/[^\n]+/gu))structure.push({paragraph:cursor++,...hint});
  paragraphs.push(text);
 }
 return {text:paragraphs.length?paragraphs.join('\n\n'):(doc.body??doc.documentElement)?.textContent?.trim()??'',structure};
}
