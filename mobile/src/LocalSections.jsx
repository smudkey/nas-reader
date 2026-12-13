import {useMemo,useState} from 'react';
import {BarChart3,BookMarked,BookOpen,ChevronDown,ChevronRight,ChevronUp,Download,Ellipsis,ListOrdered,Minus,Plus,Search} from 'lucide-react';
import {askConfirm} from '@reader/api.ts';
import NoteLibrary from '@reader/NoteLibrary.tsx';
import NavGlyph from '@reader/NavGlyph.tsx';
import {visibleNotes} from './offline-state.mjs';
import {shelfEntries,shelfDisplayRows} from './nas-shelves.mjs';
import {readingLabel} from './MobileBook.jsx';
import {readingSummary} from './book-info.mjs';
import {MobileCover} from './MobileCover.jsx';

const duration=seconds=>seconds>=3600?`${Math.floor(seconds/3600)} 小时 ${Math.floor(seconds%3600/60)} 分`:seconds>=60?`${Math.floor(seconds/60)} 分钟`:`${seconds} 秒`;
const dayFormat=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'});
const title=entry=>entry.book.title;

export const shelfHref=id=>'#shelf='+encodeURIComponent(id);
export const shelfLinkId=id=>'offline-shelf-link-'+id;

export function ShelfList({snapshot,busy,connected,online,onOpen,onCreate}){
 const [query,setQuery]=useState('');
 if(!snapshot?.shelves.length)return <div className="offline-empty"><BookMarked size={27} aria-hidden="true"/><h2>{snapshot?'还没有书单':'尚未同步 NAS 书单'}</h2>
  <p>{snapshot?(online?'新建一份书单，把想一起读的书放进去。':'连接 NAS 后即可新建书单。'):connected?'连接 NAS 后，点右上角同步即可查看。':'在设置中连接 NAS 后，书单会自动同步到手机。'}</p>
  {!connected?<a href="/settings.html">前往设置</a>:online&&<button className="offline-primary" disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}</div>;
 const visible=snapshot.shelves.filter(shelf=>shelf.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 return <section className="offline-shelf-index" aria-label="自建书单">
  <div className="offline-shelf-index-tools">
   <span>{snapshot.shelves.length} 份{online?'书单':'已同步书单'}</span>
   {online&&<button disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}
  </div>
  <label className="offline-search offline-shelf-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索书单" placeholder="搜索书单名称" value={query} onChange={event=>setQuery(event.target.value)}/></label>
  {visible.length===0&&<p className="offline-empty">没有找到对应书单。</p>}
  <ul className="offline-shelf-directory">{visible.map(shelf=><li key={shelf.id}>
   <a id={shelfLinkId(shelf.id)} href={shelfHref(shelf.id)} onClick={event=>{
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();onOpen(shelfHref(shelf.id));
   }}>
    <span className="offline-shelf-symbol"><NavGlyph icon={BookMarked} tone="shelves"/></span>
    <span className="offline-shelf-index-copy"><strong>{shelf.title}</strong><small>{shelf.books.length} 本</small></span>
    <ChevronRight className="offline-shelf-chevron" size={18} aria-hidden="true"/>
   </a>
  </li>)}</ul>
 </section>;
}

const shelfFilters=[['all','全部'],['reading','在读'],['to_read','待读'],['finished','已读'],['unavailable','不可用']];
export function ShelfDetail({snapshot,shelf,books,busy,online,onRead,onDetails,onDownload,onMove,onAdd,onRemove}){
 const [mode,setMode]=useState('read'),[query,setQuery]=useState(''),[filter,setFilter]=useState('all');
 const [selected,setSelected]=useState([]),[menu,setMenu]=useState(null),[removing,setRemoving]=useState(false);
 const members=useMemo(()=>shelfEntries(snapshot,shelf,books),[snapshot,shelf,books]);
 const order=members.filter(member=>!member.missing).map(member=>member.book.id);
 const orderIndex=new Map(order.map((id,index)=>[id,index]));
 const sorting=mode==='order'&&online,managing=mode==='manage'&&online,locked=!!busy||removing;
 const decorated=members.map(member=>{
  const {book,copy,version}=member,summary=readingSummary(book,copy?.state);
  return {...member,summary,state:copy||version?summary.status:'unavailable'};
 });
 const tally=Object.fromEntries(shelfFilters.map(([id])=>[id,id==='all'?members.length:decorated.filter(row=>row.state===id).length]));
 const resume=decorated.filter(row=>row.state==='reading'&&(row.copy||online&&row.version))
  .sort((a,b)=>(b.copy?.state?.openedAt??b.book.progress?.updated??'').localeCompare(a.copy?.state?.openedAt??a.book.progress?.updated??''))[0];
 const needle=query.trim().toLocaleLowerCase();
 const display=shelfDisplayRows(decorated,shelf.books,sorting,row=>row.state==='finished')
  .filter(row=>sorting||(filter==='all'||filter===row.state)&&(!needle||[row.book.title,row.book.author].join(' ').toLocaleLowerCase().includes(needle)));
 const picked=selected.filter(id=>shelf.books.includes(id)),shownIds=display.map(row=>row.book.id);
 const allPicked=shownIds.length>0&&shownIds.every(id=>picked.includes(id));
 const changeMode=next=>{setMode(mode===next?'read':next);setSelected([]);setMenu(null);if(next==='order'){setQuery('');setFilter('all');}};
 const remove=async(ids,title)=>{
  if(locked||!online||!ids.length||ids.length>500)return;
  setMenu(null);setRemoving(true);
  try{
   const label=title?'《'+title+'》':ids.length+' 项图书';
   if(await askConfirm('将 '+label+' 从「'+shelf.title+'」移出？图书、笔记和阅读记录会保留。')){
    await onRemove(snapshot,shelf,ids);
    setSelected(current=>current.filter(id=>!ids.includes(id)));
   }
  }finally{setRemoving(false);}
 };
 return <section className="offline-shelf-panel offline-collection-panel" aria-labelledby="offline-shelf-books-heading">
  <div className="offline-shelf-actions"><div>
   <h2 id="offline-shelf-books-heading">书单图书</h2>
   <small>{members.length} 本 · {tally.reading} 本在读 · {tally.finished} 本已读{!online?' · 上次同步':''}</small>
  </div>
   <button className="offline-primary" disabled={locked} onClick={()=>onAdd(snapshot,shelf)}><Plus size={16} aria-hidden="true"/>添加图书</button>
  </div>
  {mode==='read'&&resume&&<div className="offline-collection-resume">
   <MobileCover book={resume.book} copy={resume.copy} source={snapshot}/><strong>{resume.book.title}</strong>
   <button className="offline-primary" type="button" disabled={locked} onClick={()=>onRead(resume.book,resume.version,resume.copy,snapshot)}><BookOpen size={16} aria-hidden="true"/>继续阅读</button>
  </div>}
  {members.length>0&&<div className="offline-collection-controls">
   {!sorting&&<><label className="offline-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索此书单" placeholder="搜索书名或作者" value={query} onChange={event=>{setQuery(event.target.value);setSelected([]);setMenu(null);}}/></label>
    <div className="offline-collection-filters" role="group" aria-label="阅读状态">{shelfFilters.map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setSelected([]);setMenu(null);}}>{label} <small>{tally[key]}</small></button>)}</div></>}
   {online&&<div className="offline-collection-manage">
    {order.length>1&&!managing&&<button className="offline-order-toggle" type="button" onClick={()=>changeMode('order')} aria-pressed={sorting} disabled={locked}><ListOrdered size={16} aria-hidden="true"/>{sorting?'完成排序':'调整顺序'}</button>}
    {!sorting&&<button type="button" onClick={()=>changeMode('manage')} aria-pressed={managing} disabled={locked}>{managing?'完成管理':'管理书目'}</button>}
   </div>}
  </div>}
  {managing&&<div className="offline-collection-bulk" aria-label="批量管理">
   <button type="button" disabled={!shownIds.length||locked} onClick={()=>setSelected(allPicked?[]:[...new Set(shownIds)])}>{allPicked?'取消全选':'全选结果'}</button>
   <span role="status">已选 {picked.length} 项{picked.length>500?' · 单次限 500 项':''}</span>
   <button className="offline-collection-remove" type="button" disabled={!picked.length||picked.length>500||locked} onClick={()=>void remove(picked)}><Minus size={16} aria-hidden="true"/>从此书单移出</button>
  </div>}
  {display.length?<ol className="offline-member-list" aria-busy={locked}>{display.map(({book,version,copy,ordinal,missing,summary,state})=>{
   const {label,percent}=summary;
   const downloadLabel=copy?'已下载：'+book.title:!version?'暂无可下载原件：'+book.title:'下载到本地：'+book.title;
   const i=orderIndex.get(book.id)??-1;
   return <li key={book.id}>
    {managing?<input type="checkbox" checked={picked.includes(book.id)} aria-label={'选择 '+book.title} disabled={locked} onChange={()=>setSelected(current=>current.includes(book.id)?current.filter(id=>id!==book.id):[...current,book.id])}/>:
     <span className="offline-shelf-ordinal" aria-label={`书单序号 ${ordinal}`}>{ordinal}</span>}
    <span className="offline-collection-cover" aria-hidden="true">{missing?<BookOpen size={17}/>:<MobileCover book={book} copy={copy} source={snapshot}/>}</span>
    <div className="offline-member-info">
     <button className="offline-shelf-book" disabled={missing} onClick={()=>onDetails(book,version,copy,snapshot,online)}>{book.title}</button>
     {book.author&&<span className="offline-shelf-author">{book.author}</span>}
     <div className="offline-shelf-progress">
      <span className="offline-reading-state" data-status={state}>{state==='unavailable'?(missing?'等待重新关联':'未找到可读原件'):label}</span>
      {state==='reading'&&percent!=null&&<span className="offline-reading-percent">{percent}%</span>}
     </div>
    </div>
    {!managing&&<div className="offline-member-tools">{sorting?<><button aria-label={'上移：'+book.title} disabled={locked||i<=0}
     onClick={()=>onMove(snapshot,shelf,order,book.id,-1)}><ChevronUp size={18}/></button>
     <button aria-label={'下移：'+book.title} disabled={locked||i<0||i===order.length-1}
      onClick={()=>onMove(snapshot,shelf,order,book.id,1)}><ChevronDown size={18}/></button></>:<>
     <button className="offline-read" disabled={locked||!copy&&(!online||!version)} onClick={()=>onRead(book,version,copy,snapshot)}>
      {readingLabel(book,copy?.state)}</button>
     <button className="offline-shelf-download" aria-label={downloadLabel} title={downloadLabel}
      disabled={locked||!!copy||!online||!version} onClick={()=>onDownload(book,version,snapshot)}><Download size={18} aria-hidden="true"/></button>
     {online&&<button className="offline-collection-more" type="button" aria-label={'更多：'+book.title} aria-expanded={menu===book.id} disabled={locked} onClick={()=>setMenu(menu===book.id?null:book.id)}><Ellipsis size={19} aria-hidden="true"/></button>}
    </>}</div>}
    {!managing&&!sorting&&menu===book.id&&online&&<div className="offline-collection-menu"><button className="offline-collection-remove" type="button" onClick={()=>void remove([book.id],book.title)}><Minus size={16} aria-hidden="true"/>从此书单移出</button></div>}
   </li>;
  })}</ol>:<div className="offline-empty"><p>{members.length?'没有符合条件的图书。':'这份书单还没有图书。'}</p>
   {members.length>0&&<button type="button" onClick={()=>{setFilter('all');setQuery('');setSelected([]);}}>清除筛选</button>}</div>}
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
