import {classifyTopic} from './auto-topic.mjs';
import {defaultTopics} from '@reader/topicSuggestions.ts';
import {markdownParts} from './markdown-parts.mjs';
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';
import {getBook,saveDownload} from './offline-db.mjs';
import {newReadingState} from './offline-state.mjs';
import {editionKey} from '@reader/wishPolicy.ts';

const formats=new Set(['pdf','epub','txt','md','markdown']);
const imageBooks=new Set(['pdf','epub']);
const nameText=value=>typeof value==='string'?value:Object.values(value??{}).find(v=>typeof v==='string')??'';
const heading=(text,label)=>text.trim().split('\n')[0]?.slice(0,64)||label;
const isbnOf=(...values)=>{
 const editions=new Set(values.flat().filter(value=>typeof value==='string')
  .map(value=>editionKey(value.trim().replace(/^(?:urn:)?isbn(?:-1[03])?\s*[:：]?\s*/iu,''))).filter(Boolean));
 return editions.size===1?[...editions][0]:'';
};
export const needsOriginal=format=>imageBooks.has(format);

async function digest(blob){
 const hash=sha256.create(),reader=blob.stream().getReader();
 try{for(;;){const {done,value}=await reader.read();if(done)return bytesToHex(hash.digest());hash.update(value);}}
 finally{reader.releaseLock();}
}

async function extract(file,fmt,progress){
 if(fmt==='pdf'){
  const {openPdf,inspectPdfPage}=await import('./local-pdf.mjs');
  const url=URL.createObjectURL(file),job=openPdf(url);
  try{
   const document=await job.promise;
   if(document.numPages>12000)throw new Error('PDF 页数超过本机导入上限。');
   const sections=Array.from({length:document.numPages},(_,n)=>({n,title:'原第 '+(n+1)+' 页',text:'',pdfTextState:'pending'}));
   const metadata=document.getMetadata().catch(()=>({}));
   // Probe the front of the book only; the remainder is processed after the copy is saved.
   for(let index=0;index<Math.min(2,sections.length);index++){
    const page=await document.getPage(index+1);
    try{
     const {text,state,fallback,structure}=await inspectPdfPage(page);
     Object.assign(sections[index],{text,structure,pdfTextState:state,...(fallback?{pdfTextFallback:fallback}:{})});
    }finally{page.cleanup();}
   }
   const info=(await metadata).info??{};
   return {title:info.Title,author:info.Author,subject:[info.Subject,info.Keywords].filter(Boolean).join(' '),isbn:isbnOf(info.ISBN,info.Custom?.ISBN),sections};
  }finally{await job.destroy().catch(()=>{});URL.revokeObjectURL(url);}
 }
 if(fmt==='epub'){
  const zipPath='/vendor/foliate-js-78914ae-r1/vendor/zip.js';
  const {ZipReader,BlobReader,configure}=await import(/* @vite-ignore */zipPath);
  configure({useWebWorkers:false});
  const zip=new ZipReader(new BlobReader(file));
  try{
   const entries=await zip.getEntries();
   if(entries.length>24000||entries.reduce((bytes,item)=>bytes+item.uncompressedSize,0)>400*1024*1024)
    throw new Error('EPUB 解压体积超过本机上限。');
   if(!entries.some(item=>item.filename==='META-INF/container.xml'))throw new Error('文件不是有效的 EPUB。');
  }finally{await zip.close();}
  const path='/vendor/foliate-js-78914ae-r1/view.js';
  const {makeBook}=await import(/* @vite-ignore */path);
  const book=await makeBook(file),sections=[];
  const {styledLocalEpub}=await import('./local-epub-style.mjs');
  try{
   for(const [n,part] of book.sections.entries()){
    const doc=await part.createDocument?.();
    const {text,structure}=await styledLocalEpub(doc,book,part);
    sections.push({n,title:doc?.querySelector('h1,h2,title')?.textContent?.trim()||'第 '+(n+1)+' 节',text,structure});
   }
   const author=Array.isArray(book.metadata?.author)?book.metadata.author.map(item=>nameText(item.name??item)).join('、'):nameText(book.metadata?.author);
   const subject=[book.metadata?.subject].flat().filter(Boolean).map(t=>nameText(t.name??t)).join(' ');
   return {title:nameText(book.metadata?.title),author,subject,description:nameText(book.metadata?.description),isbn:isbnOf(book.metadata?.identifier,book.metadata?.altIdentifier),sections};
  }finally{book.destroy?.();}
 }
 if(file.size>32*1024*1024)throw new Error('纯文字图书上限为 32 MB。');
 const bytes=await file.arrayBuffer();
 let text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{text=new TextDecoder('gb18030').decode(bytes);}
 const sections=[];
 if(fmt==='md'||fmt==='markdown'){
  for(const part of markdownParts(text))if(part.trim())sections.push({n:sections.length,title:heading(part,'正文'),text:part});
  return {sections};
 }
 for(const part of text.split(/(?=^(?:第[一二三四五六七八九十百\d]+[章节部]|#{1,3} ))/m)){
  if(!part.trim())continue;
  for(let i=0;i<part.length;i+=24000){
   const partText=part.slice(i,i+24000);
   sections.push({n:sections.length,title:heading(partText,'正文'),text:partText});
  }
 }
 return {sections};
}

export async function importLocal(file,origin='',progress=()=>{},choices=defaultTopics){
 const format=file.name.split('.').at(-1)?.toLowerCase();
 if(!formats.has(format)||!file.size||file.size>300*1024*1024)throw new Error('请选择不超过 300 MB 的 PDF、EPUB、TXT 或 Markdown 文件。');
 progress('正在校验原件…');
 const hash=await digest(file),key='phone|'+hash;
 const old=await getBook(key);
 if(old&&!old.released)return {key,existing:true};
 progress('正在整理正文…');
 const {sections,title,author,isbn,subject,description}=await extract(file,format,progress);
 if(!sections?.length)throw new Error('没有找到可读的正文或页面。');
 const bookId=hash.slice(0,32),versionId=hash.slice(32);
 const version={id:versionId,book_id:bookId,format,pages:format==='pdf'?sections.length:0,
  text_pages:sections.filter(section=>section.text.trim()).length,filename:file.name,available:true,error:''};
 const signals={title:typeof title==='string'?title.slice(0,512):'',stem:file.name.replace(/\.[^.]+$/,'').slice(0,512),subject:subject?.slice(0,1200)};
 const topic=classifyTopic(choices,{...signals,description},sections);
 const topicProbe=!topic&&format==='pdf'?{...signals,choices}:undefined;
 const book={id:bookId,topic,title:typeof title==='string'&&title.trim()?title.trim():file.name.replace(/\.[^.]+$/,''),author:author??'',
  status:'to_read',tags:[],isbn:isbn??'',versions:[version]};
 await saveDownload({key,local:true,book,version,topicProbe,bytes:file.size,hash,original:file,content:{version,sections,epubImagesIndexed:format==='epub'}},
  {...newReadingState({status:'to_read'}),importTarget:{origin}});
 return {key,existing:false};
}
