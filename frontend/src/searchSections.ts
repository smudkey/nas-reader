import {buildTextStructure} from './textStructure';
import {collectTypography} from './bookTypography.ts';
import {findReaderMatches,type TextMatch} from './readerSearch';
import type {AnalysisInput} from './readerAnalysis';

// Isolate work per batch so a common word can stop at the result cap.
export function searchSections(input:AnalysisInput,query:string){
 const hits:TextMatch[]=[];
 const stats=input.format==='epub'||input.format==='pdf'?collectTypography(input.sections,input.format):undefined;
 for(let start=0;start<input.sections.length&&hits.length<300;start+=8){
  const model=buildTextStructure(input.sections.slice(start,start+8),input.title,input.format,stats);
  hits.push(...findReaderMatches(model.blocks,query,300-hits.length));
 }
 return hits;
}
