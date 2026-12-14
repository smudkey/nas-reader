import type {Content} from './api';
import type {ReadingMap,SourceAnchor} from './contentWindow';

function* candidates(sections:Content['sections']):Generator<[number,number,string]>{
 let fence='';
 for(const {n,text} of sections){
  let paragraph=0;
  for(const [line] of text.matchAll(/[^\n]+/g)){
   const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
   if(marker){
    if(!fence)fence=marker[1];
    else if(marker[1].startsWith(fence)&&!marker[2].trim())fence='';
   }else if(!fence&&/^\s*(?:#{1,6}\s|\[\^[^\]]+\]:|<(?:a|span|h[1-6])\s)/i.test(line))yield [n,paragraph,line.slice(0,512)];
   paragraph++;
  }
 }
}

export function markdownAnchors(sections:Content['sections'],links?:ReadingMap['links']){
 const targets=new Map<string,SourceAnchor>();
 for(const [section,paragraph,raw] of links??candidates(sections)){
  const line=raw.trim();
  const foot=/^\[\^([^\]]+)\]:/.exec(line);
  const explicit=/\{#([^}]+)\}\s*$/.exec(line)??/^<[^>]*\b(?:id|name)=["']([^"']+)["']/i.exec(line);
  const target={section,paragraph,offset:0};
  if(foot)targets.set('fn-'+foot[1],target);
  if(explicit)targets.set(explicit[1],target);
  if(!line.startsWith('#'))continue;
  const base=line.replace(/\s*\{#.+?\}\s*$/,'').replace(/\[([^\]]*)\]\([^)]*\)/g,'$1')
   .toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu,'').trim().replace(/\s+/g,'-');
  if(!base||base===explicit?.[1])continue;
  let key=base;
  for(let count=1;targets.has(key);count++)key=base+'-'+count;
  targets.set(key,target);
 }
 return targets;
}
