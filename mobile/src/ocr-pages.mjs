export function pendingPages(content,attempted,start,end){
 const done=new Set(attempted),pages=[];
 for(let page=start;page<=Math.min(end,content.sections.length);page++){
  const section=content.sections[page-1];
  if(!done.has(page)&&section?.pdfTextState!=='blank'&&section?.pdfTextState!=='image'&&(section?.pdfTextState==='pending'||!section?.text?.trim()))pages.push(page);
 }
 return pages;
}
export function summarizeOcr(content,attempted){
 const done=new Set(attempted);let processed=0,text=0;
 content.sections.forEach((section,index)=>{
  const readable=!!section.text?.trim();
  if(readable)text++;
  if(readable&&section.pdfTextState!=='pending'||done.has(index+1)||section.pdfTextState==='blank')processed++;
 });
 return {total:content.sections.length,processed,text};
}

export function prioritizedPdfBooks(books,current){
 const rank=entry=>entry.key===current?2:entry.state?.status==='reading'?1:0;
 return [...books].sort((a,b)=>rank(b)-rank(a)||
  (Date.parse(b.state?.openedAt??'')||0)-(Date.parse(a.state?.openedAt??'')||0));
}
