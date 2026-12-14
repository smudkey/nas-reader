import {api} from './api';

export async function readerBytes(path:string,signal:AbortSignal){
 const {data}=await api<{data:string}>(path,'GET',undefined,signal);
 const decode=(Uint8Array as unknown as {fromBase64?:(s:string)=>Uint8Array<ArrayBuffer>}).fromBase64;
 if(decode)return decode(data);
 const raw=atob(data),bytes=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 return bytes;
}

// Supply Foliate with chapter/resource access rather than an archive URL.
export async function onlineEpub(versionId:string,signal:AbortSignal){
 const base='/versions/'+versionId+'/reader/';
 const modulePath='/vendor/foliate-js-78914ae-r1/epub.js';
 const [{EPUB},{sizes}]=await Promise.all([
  import(/* @vite-ignore */modulePath),
  api<{sizes:Record<string,number>}>(base+'spine','GET',undefined,signal),
 ]);
 const entries=new Map(Object.entries(sizes));
 const bytes=(name:string)=>readerBytes(base+'resource?member='+encodeURIComponent(name),signal);
 const decoder=new TextDecoder();
 return new EPUB({
  getSize:(name:string)=>entries.get(name)??0,
  loadText:async(name:string)=>entries.has(name)?decoder.decode(await bytes(name)):null,
  loadBlob:async(name:string)=>entries.has(name)?new Blob([await bytes(name)]):null,
 }).init();
}
