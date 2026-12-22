import {readingContent} from './offline-content.mjs';
import {getTextIndices,saveTextIndex} from './offline-db.mjs';
import {readerPaper} from '@reader/readerLayout';
import {prepareFont} from '@reader/readerFonts';
import {layoutPreferences,pageFlow,textIndexSignature,textIndexSource,textIndexStyles} from '@reader/textIndexProfile';

const profileKey='reader:text-index-profile';
const state=new Map(),settled=new Set(),revision=new Map();
let entries=[],foreground='',fontScope='',running=false,delay;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function report(key,percent,phase='working'){
 const value={percent,phase},previous=state.get(key);
 if(previous?.phase===phase&&previous?.percent===percent)return;
 state.set(key,value);
 window.dispatchEvent(new CustomEvent('offline-reflow',{detail:{key,...value}}));
}
export async function reflowProgress(key){
 return state.get(key)??((await getTextIndices(key)).length?{percent:100,phase:'ready'}:{percent:0,phase:'queued'});
}
export const readerIndexStore=key=>({
 load:async signature=>(await getTextIndices(key)).find(item=>item.signature===signature)?.pages,
 save:(signature,pages)=>saveTextIndex(key,signature,pages),
 report:percent=>report(key,percent,percent===100?'ready':'working'),
 profile:profile=>{try{localStorage.setItem(profileKey,JSON.stringify(profile));}catch{/* Storage is optional. */}},
});
function geometry(prefs){
 // Match the text viewport's block padding until we have a measured height (including toolbars).
 let height=innerHeight-(innerWidth>760?24:0);
 try{
  const p=JSON.parse(localStorage.getItem(profileKey)||'null');
  if(p&&Math.abs(p.windowWidth-innerWidth)<=1&&Math.abs(p.windowHeight-innerHeight)<=1&&
     p.height>150&&p.height<=innerHeight)height=p.height;
 }catch{/* Fall back to the current screen. */}
 const {columns,paperWidth}=readerPaper(innerWidth,prefs,{height});
 return {width:paperWidth??innerWidth,height,columns};
}

export function updateTextQueue(books,readingKey,scope){
 fontScope=scope;
 const remaining=new Set(books.map(book=>book.key));
 for(const key of state.keys())if(!remaining.has(key)){state.delete(key);settled.delete(key);revision.delete(key);}
 entries=books;foreground=readingKey;
 kick();
}
export function invalidateTextPreparation(key){
 settled.delete(key);revision.set(key,(revision.get(key)??0)+1);kick();
}
function kick(){
 clearTimeout(delay);
 if(running||foreground||document.hidden||entries.every(entry=>settled.has(entry.key)))return;
 delay=setTimeout(()=>void prepare(),260);
}
async function prepare(){
 if(running||foreground||document.hidden)return;
 running=true;
 try{
  const {analyseText}=await import('@reader/readerAnalysis');
  const {measureReaderWindow}=await import('@reader/textPageLayout');
  for(const entry of [...entries].sort((a,b)=>Number(b.state?.status==='reading')-Number(a.state?.status==='reading'))){
   if(foreground||document.hidden)return;
   if(settled.has(entry.key)||!entries.some(book=>book.key===entry.key))continue;
   const sequence=revision.get(entry.key)??0;
   const cancelled=()=>foreground||document.hidden||(revision.get(entry.key)??0)!==sequence||!entries.some(book=>book.key===entry.key);
   let host;
   try{
    const content=await readingContent(entry);
    if(!content){settled.add(entry.key);continue;}
    // A provisional foreground index contains placeholder pages. Do not
    // invest a full background pass or announce completion until OCR settles.
    if(entry.version.format==='pdf'&&content.sections.some(s=>s.pdfTextState==='pending'||s.pdfTextState==='scan')){
     report(entry.key,0,'ocr');settled.add(entry.key);continue;
    }
    if(!content.sections.some(section=>section.text?.trim()||section.pdfTextState==='image')){
     report(entry.key,0,entry.version.format==='pdf'?'ocr':'empty');settled.add(entry.key);continue;
    }
    if(cancelled())return;
    const prefs=layoutPreferences(entry.state?.preferences??{},matchMedia('(max-width:760px)').matches);
    const profile=geometry(prefs);
    await prepareFont(fontScope,prefs.font);
    if(cancelled())return;
    const signature=textIndexSignature(textIndexSource(entry.version.id,entry.version.format,entry.book.title,
     content.reflowRevision??0,content.sections.length,content.version.text_pages??0),profile.width,profile.height,prefs,profile.columns);
    if((await getTextIndices(entry.key)).some(item=>item.signature===signature)){
     report(entry.key,100,'ready');settled.add(entry.key);continue;
    }
    report(entry.key,0);
    const {blocks}=await analyseText({sections:content.sections,title:entry.book.title,format:entry.version.format}),offsets=[0];
    if(cancelled())return;
    for(const block of blocks)offsets.push(offsets.at(-1)+block.text.length+1);
    host=document.createElement('div');host.className='reader-refined text-pagination-measure-host';
    host.setAttribute('aria-hidden','true');
    Object.assign(host.style,{width:profile.width+'px',height:profile.height+'px',display:'block'});
    for(const [name,value] of Object.entries(textIndexStyles(prefs)))host.style.setProperty(name,value);
    const article=document.createElement('article');
    article.className='reading-text text-page-content text-page-measure'+(entry.version.format==='pdf'?' pdf-continuous':'');
    Object.assign(article.dataset,pageFlow(profile.width,profile.height,prefs,profile.columns));
    host.append(article);document.body.append(host);
    const pages=[],marks=new Map();
    let cursor={block:0,offset:0};
    while(!cancelled()){
     const sample=measureReaderWindow(article,blocks,marks,cursor,profile.width,profile.columns,8000);
     pages.push(...sample.sealed);cursor=sample.next;
     if(sample.eof){
      await saveTextIndex(entry.key,signature,pages);
      if(cancelled())break;
      report(entry.key,100,'ready');settled.add(entry.key);break;
     }
     report(entry.key,Math.min(99,Math.floor(((offsets[cursor.block]??offsets.at(-1))+cursor.offset)/Math.max(1,offsets.at(-1))*100)));
     await pause(28);
    }
    if(cancelled()){
     if(!settled.has(entry.key))report(entry.key,state.get(entry.key)?.percent??0,'queued');
     return;
    }
   }catch{report(entry.key,0,'error');settled.add(entry.key);}
   finally{host?.remove();}
  }
 }finally{running=false;kick();}
}
