// Offline counterpart to backend/app/auto_topic.py. Only existing topics compete.
import vocabulary from './topic-vocabulary.json' with {type:'json'};

const normalize=s=>String(s??'').normalize('NFKC').toLowerCase();
const patterns=new Map();
function matcher(name){
 const key=normalize(name).trim();
 if(patterns.has(key))return patterns.get(key);
 const terms=new Set(Array.from(key).length>1?[key]:[]);
 for(const [category,list] of Object.entries(vocabulary)){
  const words=list.split(' ');
  if(normalize(category)===key||words.includes(key))for(const word of words)terms.add(word);
 }
 if(!terms.size)return;
 const pattern=[...terms].sort((a,b)=>b.length-a.length).map(word=>{
  const literal=word.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
  return /^[\x00-\x7f]+$/.test(word)?'(?<![a-z0-9])'+literal+'(?![a-z0-9])':literal;
 }).join('|');
 if(patterns.size>=256)patterns.clear();
 const result=new RegExp(pattern,'gu');
 patterns.set(key,result);
 return result;
}

export function classifyTopic(choices,{title,stem,subject,description},sections){
 const fields=[normalize(String(title??'').slice(0,512)+' '+String(stem??'').slice(0,512)),normalize(String(subject??'').slice(0,1200))];
 const sample=sections.slice(0,6);
 if(sections.length>6)for(const index of new Set([1,2,3].map(n=>Math.max(6,Math.floor(sections.length*n/4)))))sample.push(sections[index]);
 const parts=[String(description??'').slice(0,1600)];
 for(const {text} of sample){
  parts.push(text.slice(0,1500));
  if(text.length>3000)parts.push(text.slice(Math.floor(text.length/2),Math.floor(text.length/2)+800));
 }
 const text=normalize(parts.join('\n'));
 let best=0,second=0,winner='';
 for(const name of new Set(choices)){
  if(!name||name==='待分类')continue;
  const pattern=matcher(name);
  if(!pattern)continue;
  let score=0;
  for(const field of fields)if(field.search(pattern)>=0)score+=field.includes(normalize(name))?6:4;
  const terms=text.match(pattern)??[];
  score+=Math.min(5,new Set(terms).size+Math.min(2,Math.floor(terms.length/2)));
  if(score>best){second=best;best=score;winner=name;}
  else if(score>second)second=score;
 }
 return best>=4&&best-second>=2?winner:'';
}

// Read at most six useful pages as native PDF extraction or OCR completes.
// A manual choice, including an explicit reset, always wins.
export function topicAfterText(entry,sections){
 if(!entry?.topicProbe||entry.book.topic||Object.hasOwn(entry.metadataOverrides??{},'topic'))return;
 const sample=[];
 for(const page of sections){
  if(page.text?.trim())sample.push(page);
  if(sample.length===6)break;
 }
 const topic=classifyTopic(entry.topicProbe.choices,entry.topicProbe,sample);
 if(!topic&&sample.length<6)return;
 const {topicProbe,...rest}=entry;
 return {...rest,book:{...entry.book,topic}};
}
