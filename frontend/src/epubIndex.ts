// Older Android imports saved the two headings of Chromium's parsererror
// document. Only recognize an error pair at the beginning of a chapter,
// not an individual English phrase quoted by the author.
const diagnostic=/^\s*This page contains the following errors:\s*(?:error on line \d+ at column \d+:[^\n]*\n\s*)?Below is a rendering of the page up to the first error\.\s*(?=$|\n)/u;
export function parserDiagnostic(text:string){
 return text.includes('This page contains the following errors:')&&diagnostic.test(text);
}

export function needsChapterRepair(section:{text:string;structure?:{relocated?:boolean}[]}){
 return parserDiagnostic(section.text)||/(?:\ndiv>\s*$|\n�[^\n]{0,20}\s*$)/u.test(section.text)&&
  !section.structure?.some(h=>h.relocated);
}
