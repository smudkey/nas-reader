import {needsChapterRepair} from '@reader/epubIndex';
import {repairEpubSections} from '@reader/epubRecovery';
import {withEpubImages} from '@reader/epubExtraction.mjs';
export {extractEpubChapter as styledLocalEpub} from '@reader/epubExtraction.mjs';

// Older local imports may contain Chromium's error document instead of a
// chapter. Re-read just those chapters; never overwrite the synced source.
export async function recoverEpubText(content,original){
 if(content.epubImagesIndexed&&!content.sections.some(needsChapterRepair))return content;
 const file=await original();
 if(!file)return content;
 const path='/vendor/foliate-js-78914ae-r1/view.js';
 const {makeBook}=await import(/* @vite-ignore */path);
 const book=await makeBook(file);
 try{
  let sections=await repairEpubSections(content.sections,content.sections.length,book);
  let indexed=content.epubImagesIndexed;
  if(!indexed&&book.sections.length===sections.length){
   indexed=true;
   sections=sections.slice();
   for(const [i,row] of sections.entries()){
    if(row.structure?.some(h=>h.imagesBefore||h.imagesAfter))continue;
    try{
     const part=book.sections[row.n];
     sections[i]=withEpubImages(await part.createDocument(),part,row);
    }catch{indexed=false;}
   }
  }
  return sections===content.sections?content:{...content,epubImagesIndexed:indexed,reflowRevision:(content.reflowRevision??0)+1,sections};
 }finally{book.destroy?.();}
}
