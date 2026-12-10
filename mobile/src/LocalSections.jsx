import {useMemo,useState} from 'react';
import {BarChart3,BookMarked,ChevronDown,ChevronRight,ChevronUp,Download,Plus} from 'lucide-react';
import NoteLibrary from '@reader/NoteLibrary.tsx';
import NavGlyph from '@reader/NavGlyph.tsx';
import {visibleNotes} from './offline-state.mjs';
import {shelfEntries,shelfDisplayRows} from './nas-shelves.mjs';
import {readingLabel} from './MobileBook.jsx';
import {readingSummary} from './book-info.mjs';

const duration=seconds=>seconds>=3600?`${Math.floor(seconds/3600)} 小时 ${Math.floor(seconds%3600/60)} 分`:seconds>=60?`${Math.floor(seconds/60)} 分钟`:`${seconds} 秒`;
const dayFormat=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'});
const title=entry=>entry.book.title;

export const shelfHref=id=>'#shelf='+encodeURIComponent(id);
export const shelfLinkId=id=>'offline-shelf-link-'+id;

export function ShelfList({snapshot,busy,connected,online,onOpen,onCreate}){
 if(!snapshot?.shelves.length)return <div className="offline-empty"><BookMarked size={27} aria-hidden="true"/><h2>{snapshot?'还没有书单':'尚未同步 NAS 书单'}</h2>
  <p>{snapshot?(online?'新建一份书单，把想一起读的书放进去。':'连接 NAS 后即可新建书单。'):connected?'连接 NAS 后，点右上角同步即可查看。':'在设置中连接 NAS 后，书单会自动同步到手机。'}</p>
  {!connected?<a href="/settings.html">前往设置</a>:online&&<button className="offline-primary" disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}</div>;
 const visibleIds=new Set(snapshot.books.map(book=>book.id));
 return <section className="offline-shelf-index" aria-label="自建书单">
  <div className="offline-shelf-index-tools">
   <span>{online?'自建书单':'已同步书单'}</span>
   {online&&<button disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}
  </div>
  <ul className="offline-shelf-directory">{snapshot.shelves.map(shelf=><li key={shelf.id}>
   <a id={shelfLinkId(shelf.id)} href={shelfHref(shelf.id)} onClick={event=>{
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();onOpen(shelfHref(shelf.id));
   }}>
    <span className="offline-shelf-symbol"><NavGlyph icon={BookMarked} tone="shelves"/></span>
    <span className="offline-shelf-index-copy"><strong>{shelf.title}</strong><small>{shelf.books.filter(id=>visibleIds.has(id)).length} 本</small></span>
    <ChevronRight className="offline-shelf-chevron" size={18} aria-hidden="true"/>
   </a>
  </li>)}</ul>
 </section>;
}

export function ShelfDetail({snapshot,shelf,books,busy,online,onRead,onDetails,onDownload,onMove,onAdd}){
 const [editing,setEditing]=useState(false);
 const members=shelfEntries(snapshot,shelf,books);
 const order=members.map(member=>member.book.id);
 const display=shelfDisplayRows(members,shelf.books,editing&&online,({book,copy})=>readingSummary(book,copy?.state).status==='finished');
 return <section className="offline-shelf-panel" aria-labelledby="offline-shelf-books-heading">
  <div className="offline-shelf-actions"><div>
   <h2 id="offline-shelf-books-heading">图书 <span>{members.length} 本</span></h2>
   {!online&&<small>上次同步</small>}
  </div>
   {members.length>1&&online&&<button className="offline-order-toggle" onClick={()=>setEditing(value=>!value)}
    aria-pressed={editing}>{editing?'完成排序':'调整顺序'}</button>}
   <button className="offline-primary" disabled={!!busy} onClick={()=>onAdd(snapshot,shelf)}><Plus size={16} aria-hidden="true"/>添加图书</button>
  </div>
  {members.length?<ol className="offline-member-list">{display.map(({book,version,copy,ordinal},i)=>{
   const {label,status,percent}=readingSummary(book,copy?.state);
   const downloadLabel=copy?'已下载：'+book.title:!version?'暂无可下载版本：'+book.title:'下载到本地：'+book.title;
   return <li key={book.id}>
    <span className="offline-shelf-ordinal" aria-label={`书单序号 ${ordinal}`}>{ordinal}</span>
    <div className="offline-member-info">
     <button className="offline-shelf-book" onClick={()=>onDetails(book,version,copy,snapshot,online)}>{book.title}</button>
     {book.author&&<span className="offline-shelf-author">{book.author}</span>}
     <div className="offline-shelf-progress">
      <span className="offline-reading-state" data-status={status}>{label}</span>
      <progress max={100} value={percent??0} aria-label={book.title+'的阅读进度'} aria-valuetext={percent==null?'暂无百分比':percent+'%'}/>
      <span className="offline-reading-percent">{percent==null?'—':percent+'%'}</span>
     </div>
    </div>
    <div className="offline-member-tools">{editing&&online?<><button aria-label={'上移：'+book.title} disabled={!!busy||i===0}
     onClick={()=>onMove(snapshot,shelf,order,book.id,-1)}><ChevronUp size={18}/></button>
     <button aria-label={'下移：'+book.title} disabled={!!busy||i===members.length-1}
      onClick={()=>onMove(snapshot,shelf,order,book.id,1)}><ChevronDown size={18}/></button></>:<>
     <button className="offline-read" disabled={!!busy||!copy&&(!online||!version)} onClick={()=>onRead(book,version,copy,snapshot)}>
      {readingLabel(book,copy?.state)}</button>
     <button className="offline-shelf-download" aria-label={downloadLabel} title={downloadLabel}
      disabled={!!busy||!!copy||!online||!version} onClick={()=>onDownload(book,version,snapshot)}><Download size={18} aria-hidden="true"/></button>
    </>}</div>
   </li>;
  })}</ol>:<p className="offline-empty">这个书单还没有图书。</p>}
 </section>;
}

export function Notes({books,readingKey,hash,loading}){
 const rows=useMemo(()=>books.flatMap(entry=>{
  if(!entry.state)return [];
  const {book,state}=entry;
  const source=state.syncTarget??(!entry.local?{origin:entry.origin,library:entry.library,book:book.id}:null);
  const bookKey=source?[source.origin,source.library,source.book].join('|'):'phone|'+book.id;
  return visibleNotes(state).filter(note=>!note.version_id||note.version_id===entry.version.id).map(note=>({
   note,bookKey,title:book.title,author:book.author,sourceHref:readingKey(entry.key,note.id),
  }));
 }),[books,readingKey]);
 return <NoteLibrary rows={rows} hash={hash} base="#notes" loading={loading}/>;
}

export function Stats({books,rows}){
 const [limit,setLimit]=useState(24);
 const daily={},totals={seconds:0,words:0};
 const index=new Map(books.map(entry=>[entry.key,entry]));
 const ranked=rows.filter(row=>index.has(row.book)).sort((a,b)=>b.seconds-a.seconds);
 for(const row of ranked){
  totals.seconds+=row.seconds;totals.words+=row.words;
  for(const [date,seconds] of Object.entries(row.days))daily[date]=(daily[date]??0)+seconds;
 }
 const week=Array.from({length:7},(_,i)=>{const date=new Date();date.setDate(date.getDate()+i-6);const day=dayFormat.format(date);return {day,value:daily[day]??0};});
 const max=Math.max(1,...week.map(item=>item.value));
 return <section className="offline-stats">
  <div className="offline-metrics">{[[books.length,'本机图书'],[duration(totals.seconds),'阅读时间'],[Object.keys(daily).length,'阅读天数'],[totals.words.toLocaleString('zh-CN'),'已读字词']].map(([value,label])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
  <div className="offline-panel"><h2><BarChart3 size={19}/>最近 7 天</h2>
   <ul className="offline-bars">{week.map(({day,value})=><li key={day}><span>{day.slice(5)}</span><meter aria-label={day+'阅读时长'} aria-valuetext={duration(value)} min={0} max={max} value={value}/><span>{duration(value)}</span></li>)}</ul>
  </div>
  <div className="offline-panel"><h2>每本书</h2>{!ranked.length?<p>本机阅读后，时间和字词数会记录在这里。</p>:
   <ul className="offline-stat-books">{ranked.slice(0,limit).map(row=><li key={row.book}><strong>{title(index.get(row.book))}</strong><span>{duration(row.seconds)} · {Object.keys(row.days).length} 天 · {row.words.toLocaleString('zh-CN')} 字词</span></li>)}</ul>}
   {ranked.length>limit&&<button onClick={()=>setLimit(limit+24)}>查看更多</button>}
  </div>
 </section>;
}
