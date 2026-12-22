import type {TextPage} from './textWindow';
import type {Content} from './api';

// Retain only geometry, never book text. Bound by both screen count and entries.
const cache=new Map<string,TextPage[]>();
let size=0;
export const browserIndex={
 async load(key:string){
  const pages=cache.get(key);
  if(pages){cache.delete(key);cache.set(key,pages);}
  return pages;
 },
 async save(key:string,pages:TextPage[]){
  if(!pages.length||pages.length>12000)return;
  size-=cache.get(key)?.length??0;
  cache.delete(key);cache.set(key,pages);size+=pages.length;
  while(cache.size>16||size>24000){
   const first=cache.keys().next().value!;
   size-=cache.get(first)!.length;cache.delete(first);
  }
 }
};

export function windowSignature(content:Content){
 const {windowStart,windowEnd,sections}=content;
 let h=2166136261;
 // OCR can replace text without changing its length or the number of pages.
 for(const row of sections.slice(windowStart??0,windowEnd??sections.length)){
  const value=(row.fenceStart??'')+row.text+'\0'+JSON.stringify(row.structure??[]);
  for(let i=0;i<value.length;i++)h=Math.imul(h^value.charCodeAt(i),16777619);
 }
 if(content.typography){
  const stats=JSON.stringify(content.typography);
  for(let i=0;i<stats.length;i++)h=Math.imul(h^stats.charCodeAt(i),16777619);
 }
 return [windowStart??0,windowEnd??sections.length,h].join(':');
}
