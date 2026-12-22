import {Capacitor} from '@capacitor/core';
import {needsChapterRepair} from '@reader/epubIndex';
import {getContent,getOriginal,saveEpubRepairs} from './offline-db.mjs';

export const originalUrl=entry=>entry.file?.uri?Capacitor.convertFileSrc(entry.file.uri):undefined;
const pending=new Map();

async function readEpub(entry){
 const content=await getContent(entry.key);
 if(!content||content.epubImagesIndexed&&!content.sections.some(needsChapterRepair))return content;
 try{
  const {recoverEpubText}=await import('./local-epub-style.mjs');
  const repaired=await recoverEpubText(content,async()=>{
   const file=await getOriginal(entry.key);
   if(file)return file;
   const url=originalUrl(entry);
   if(!url)return;
   const response=await fetch(url);
   if(response.ok)return response.blob();
  });
  if(repaired!==content)await saveEpubRepairs(entry.key,content,repaired).catch(()=>{});
  return repaired;
 }catch{return content;}
}

// Background pagination and opening a book must use the same text and
// revision, even if the user taps the cover while recovery is running.
export function readingContent(entry){
 if(entry.version.format!=='epub')return getContent(entry.key);
 const id=JSON.stringify([entry.key,entry.version.id,entry.version.hash,entry.file?.key]);
 if(!pending.has(id))pending.set(id,readEpub(entry).finally(()=>pending.delete(id)));
 return pending.get(id);
}
