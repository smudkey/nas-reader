import type {StructureHint} from './textStructure';
export function extractEpubChapter(doc:Document,book:unknown,part:unknown):Promise<{text:string;structure:StructureHint[]}>;
