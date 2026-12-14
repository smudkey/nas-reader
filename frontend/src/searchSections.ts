import {buildTextStructure} from './textStructure';
import {findReaderMatches,type TextMatch} from './readerSearch';
import type {AnalysisInput} from './readerAnalysis';

// Isolate work per batch so a common word can stop at the result cap.
export function searchSections(input:AnalysisInput,query:string){
 const hits:TextMatch[]=[];
 for(let start=0;start<input.sections.length&&hits.length<300;start+=8){
  const model=buildTextStructure(input.sections.slice(start,start+8),input.title,input.format);
  hits.push(...findReaderMatches(model.blocks,query,300-hits.length));
 }
 return hits;
}
