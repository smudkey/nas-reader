import type {Content} from './api';
import {needsChapterRepair,parserDiagnostic} from './epubIndex.ts';

type Section=Content['sections'][number];
type Book={
 sections:{createDocument?:()=>Promise<Document>}[];
 recoverIndexed:(section:Section)=>Promise<Section>;
};

// Never substitute a different spine item under saved progress and notes.
// A window contains only a subset of the book, but n is always absolute.
export async function repairEpubSections(sections:Section[],total:number,book:Book,signal?:AbortSignal){
 if(book.sections.length!==total)return sections;
 let result=sections;
 for(const [i,row] of sections.entries()){
  if(signal?.aborted)break;
  if(!needsChapterRepair(row))continue;
  const part=book.sections[row.n];
  if(!part)continue;
  try{
   let replacement:Section;
   if(parserDiagnostic(row.text)){
    if(!part.createDocument)continue;
    const doc=await part.createDocument();
    if(!doc||doc.querySelector('parsererror')||signal?.aborted)continue;
    // Keep the extractor off the normal reading path, including PDF and TXT.
    const {extractEpubChapter}=await import('./epubExtraction.mjs');
    const recovered=await extractEpubChapter(doc,book,part);
    if(!recovered.text.trim()||parserDiagnostic(recovered.text))continue;
    replacement={...row,...recovered};
   }else{
    replacement=await book.recoverIndexed(row);
    if(replacement===row)continue;
   }
   if(signal?.aborted)break;
   if(result===sections)result=sections.slice();
   result[i]=replacement;
  }catch{/* Keep the indexed chapter if this particular member cannot be read. */}
 }
 return result;
}
