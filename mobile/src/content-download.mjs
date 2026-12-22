// Only the final saveDownload transaction publishes a readable offline book.
// Re-fetch the first segment to verify identity and detect updated OCR text.
export async function downloadContent(request,source,version,cache){
 const path='/api/versions/'+version.id+'/content?structure=true';
 if(!source.capabilities?.includes('content-window'))return request(path);
 const size=48;
 const fetch=start=>request(path+'&start='+start+'&limit='+size);
 const first=await fetch(0);
 const {total}=first;
 if(!Number.isSafeInteger(total)||total<0||!Array.isArray(first.sections)||first.version?.id!==version.id)
  throw new Error('书籍内容未完整返回，请重试。');
 const signature=JSON.stringify([5,source.origin,source.library,version.id,first.version.hash,total,first.version.text_pages,first.layout_pending]);
 const sections=[];
 for(let start=0;start<total;start+=size){
  const cached=start?await cache.read(start):null;
  const reuse=cached?.signature===signature;
  const part=!start?first:reuse?cached.part:await fetch(start);
  if(part.total!==total||part.version?.id!==version.id||part.version.hash!==first.version.hash||
     part.sections?.length!==Math.min(size,total-start)||part.sections.some((section,i)=>section.n!==start+i))
   throw new Error('正文不完整或原件已变化，请重新下载。');
  if(start&&!reuse)await cache.write(start,{signature,part});
  sections.push(...part.sections);
 }
 return {...first,sections};
}
