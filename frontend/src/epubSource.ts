// Foliate's ZIP reader consumes only size, slice and arrayBuffer. Keep the ZIP
// directory and recently touched blocks, not the complete illustrated book.
const blockSize=256*1024;
const file=(body:Blob)=>new File([body],'book.epub',{type:'application/epub+zip'});

export async function epubSource(url:string,local:boolean,signal:AbortSignal,fetcher=fetch){
 const get=async(start?:number,end?:number)=>{
  const response=await fetcher(url,{signal,headers:start===undefined?{}:{Range:'bytes='+start+'-'+end}});
  if(!response.ok)throw Error('EPUB 文件暂不可访问');
  return response;
 };
 if(local)return file(await (await get()).blob());
 const probe=await get(0,blockSize-1).catch(e=>{
  if(signal.aborted)throw e;
  return get();
 });
 if(probe.status===200)return file(await probe.blob());
 const range=probe.headers.get('Content-Range')?.match(/^bytes 0-(\d+)\/(\d+)$/i);
 const size=Number(range?.[2]);
 const first=await probe.arrayBuffer();
 if(!range||!Number.isSafeInteger(size)||size<1||Number(range[1])+1!==first.byteLength||
  first.byteLength!==Math.min(size,blockSize))return file(await (await get()).blob());
 if(size===first.byteLength)return file(new Blob([first]));
 const cache=new Map<number,Promise<ArrayBuffer>>([[0,Promise.resolve(first)]]);
 let full:Promise<Blob>|undefined;
 const load=async(index:number)=>{
  const start=index*blockSize,end=Math.min(start+blockSize,size);
  if(!full){
   try{
    const response=await get(start,end-1);
    if(response.status===206&&response.headers.get('Content-Range')==='bytes '+start+'-'+(end-1)+'/'+size){
     const data=await response.arrayBuffer();
     if(data.byteLength===end-start)return data;
    }else if(response.status===200)full??=response.blob();
   }catch(e){if(signal.aborted)throw e;}
  }
  full??=get().then(r=>r.blob());
  const blob=await full;
  if(blob.size!==size)throw Error('EPUB 文件已变化，请重新打开。');
  return blob.slice(start,end).arrayBuffer();
 };
 async function read(start:number,end:number){
  const result=new Uint8Array(end-start);
  for(let i=Math.floor(start/blockSize);i*blockSize<end;i++){
   const pending=cache.get(i)??load(i);
   cache.delete(i);cache.set(i,pending);
   if(cache.size>16)cache.delete(cache.keys().next().value!);
   const offset=i*blockSize;
   const bytes=new Uint8Array(await pending);
   result.set(bytes.subarray(Math.max(0,start-offset),end-offset),Math.max(0,offset-start));
  }
  return result.buffer;
 }
 return {size,arrayBuffer:()=>read(0,size),slice:(a=0,b=size)=>{
  const start=Math.max(0,Math.min(a<0?size+a:a,size));
  const end=Math.min(size,Math.max(start,b<0?size+b:b));
  return {size:end-start,arrayBuffer:()=>read(start,end)};
 }};
}
