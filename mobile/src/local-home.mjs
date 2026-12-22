import {notesForVersion} from './device-reading.mjs';
import {readingSummary} from './book-info.mjs';

const day=new Intl.DateTimeFormat('sv-SE');
const identity=entry=>{
 const t=entry.state?.syncTarget;
 return t?[t.origin,t.library,t.book].join('|'):entry.local?'phone|'+entry.book.id:
  [entry.origin,entry.library,entry.book.id].join('|');
};

export function localMetrics(records,rows,today=new Date()){
 const totals=new Map(),year=new Set(),month=new Set();
 const key=day.format(today);
 for(const row of rows)for(const [date,seconds] of Object.entries(row.days??{})){
  totals.set(date,(totals.get(date)??0)+seconds);
 }
 for(const entry of records){
  for(const date of entry.state?.completedDays??[]){
   if(date>key)continue;
   if(date.slice(0,4)===key.slice(0,4))year.add(identity(entry));
   if(date.slice(0,7)===key.slice(0,7))month.add(identity(entry));
  }
 }
 const cursor=new Date(today);
 const back=()=>cursor.setDate(cursor.getDate()-1);
 if(!totals.get(key))back();
 let streak=0;
 while(totals.get(day.format(cursor))>0){streak++;back();}
 return {minutes:Math.floor((totals.get(key)??0)/60),streak,month:month.size,year:year.size};
}

function review(records,includeDaily){
 const now=new Date(),date=day.format(now),all=[],seen=new Set();
 for(const entry of records){
  if(!entry.state||entry.released)continue;
  for(const n of notesForVersion(entry)){
   if(seen.has(n.id)||!n.note?.trim()&&!n.quote?.trim())continue;
   seen.add(n.id);
   all.push({...n,book_id:entry.book.id,title:entry.book.title,localKey:entry.key,
    noteKey:identity(entry),readable:entry.version.id});
  }
 }
 const eligible=all.filter(n=>n.note?.trim()||['highlight','region','annotation'].includes(n.kind)).sort((a,b)=>a.id.localeCompare(b.id));
 const previous=eligible.filter(n=>n.created&&Number.isFinite(Date.parse(n.created))&&day.format(new Date(n.created))<date);
 const pool=previous.length?previous:eligible;
 const entry=includeDaily&&pool.length?pool[Math.floor(Date.parse(date+'T00:00:00Z')/86400000)%pool.length]:null;
 const important=all.filter(n=>n.important).sort((a,b)=>(b.updated||'').localeCompare(a.updated||''));
 const featured=[];
 for(const n of important){
  if(n.id!==entry?.id&&!featured.some(x=>x.noteKey===n.noteKey))featured.push(n);
  if(featured.length===3)break;
 }
 return {entry,total:important.length,featured};
}

export function localSelection(records,{section,limit=10,batch=0}){
 const unique=new Map();
 for(const entry of records){
  if(entry.released)continue;
  const book={...entry.book,localKey:entry.key,copy:entry,versions:[entry.version],addedAt:entry.addedAt,
   status:readingSummary(entry.book,entry.state).status};
  const key=identity(entry),previous=unique.get(key);
  if(!previous||previous.status==='to_read'&&book.status!=='to_read')unique.set(key,book);
 }
 const all=[...unique.values()].sort((a,b)=>(b.addedAt??'').localeCompare(a.addedAt??''));
 if(section!=='recommend')return {books:all.slice(0,limit),more:false};
 const read=all.filter(b=>b.status!=='to_read').sort((a,b)=>(b.copy.state?.openedAt||'').localeCompare(a.copy.state?.openedAt||'')).slice(0,12);
 const topics=new Set(read.map(b=>b.topic).filter(Boolean));
 const tags=new Set(read.flatMap(b=>b.tags??[]));
 const groups=new Map();
 const ranked=all.filter(b=>b.status==='to_read').map((b,i)=>{
  const shared=b.tags?.find(t=>tags.has(t)),same=topics.has(b.topic);
  const score=(same?30:10)+(shared?25:0)+(b.favorite?20:0)+(i<10?15:0);
  const reason=b.favorite?'我的收藏':shared?'相关：'+shared:same?'常读主题':i<10?'最近加入':'探索主题';
  return {...b,reason,score};
 }).sort((a,b)=>b.score-a.score);
 for(const b of ranked){
  const key=b.topic||'';
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(b);
 }
 const ordered=[],rounds=[...groups.values()];
 for(let i=0;ordered.length<ranked.length;i++){
  for(const group of rounds)if(group[i])ordered.push(group[i]);
 }
 const start=ordered.length?batch*limit%ordered.length:0;
 return {books:ordered.slice(start).concat(ordered.slice(0,start)).slice(0,limit),more:ordered.length>limit};
}

export async function localHome(records,stats,query){
 if(query.section==='stats')return localMetrics(records,stats);
 if(query.section==='review')return review(records,query.include_daily!==false);
 return localSelection(records,query);
}
