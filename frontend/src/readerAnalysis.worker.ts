import {buildTextStructure} from './textStructure';
import {searchSections} from './searchSections';
import type {AnalysisInput} from './readerAnalysis';

self.onmessage=(event:MessageEvent<AnalysisInput>)=>{
 const {sections,title,format,query}=event.data;
 self.postMessage(query===undefined?buildTextStructure(sections,title,format):searchSections(event.data,query));
};
