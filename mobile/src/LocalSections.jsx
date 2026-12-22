import {Pin} from 'lucide-react';
import {useInterface} from '@reader/interfaceState.tsx';
import {useMemo,useState} from 'react';
import {useMenuDismiss} from '@reader/useMenuDismiss.ts';
import {BarChart3,BookMarked,BookOpen,ChevronDown,ChevronRight,ChevronUp,Download,Ellipsis,Minus,Plus,Search} from 'lucide-react';
import {askConfirm,notify} from '@reader/api.ts';
import {Dialog} from '@reader/components.tsx';
import {notesMarkdown} from '@reader/noteBooks.ts';
import Statistics from '@reader/Statistics.tsx';
import ReadingReview from '@reader/ReadingReview.tsx';
import {readerTransport,nasStatistics} from './offline-client.mjs';
import NoteLibrary from '@reader/NoteLibrary.tsx';
import NavGlyph from '@reader/NavGlyph.tsx';
import {notesForVersion} from './device-reading.mjs';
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
 const {ui,save}=useInterface();
 if(!snapshot?.shelves.length)return <div className="offline-empty"><BookMarked size={27} aria-hidden="true"/><h2>{snapshot?'还没有书单':'尚未同步 NAS 书单'}</h2>
  <p>{snapshot?(online?'新建一份书单，把想一起读的书放进去。':'连接 NAS 后即可新建书单。'):connected?'连接 NAS 后，点右上角同步即可查看。':'在设置中连接 NAS 后，书单会自动同步到手机。'}</p>
  {!connected?<a href="/settings.html">前往设置</a>:online&&<button className="offline-primary" disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}</div>;
 const byId=new Map(snapshot.books.map(book=>[book.id,book]));
 const description=shelf=>{
  const rows=shelf.books.map(id=>byId.get(id)).filter(Boolean);
  const reading=rows.filter(b=>b.status==='reading');
  const recent=reading.filter(b=>b.progress?.updated).sort((a,b)=>b.progress.updated.localeCompare(a.progress.updated))[0];
  return <><small>{shelf.books.length} 本 · 在读 {reading.length} · 已读 {rows.filter(b=>b.status==='finished').length}</small>
   {recent&&<small className="book-title-preview">接着读《{recent.title}》</small>}</>;
 };
 const visible=snapshot.shelves.filter(shelf=>shelf.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  .sort((a,b)=>Number(ui.pinned.includes(b.id))-Number(ui.pinned.includes(a.id)));
 return <section className="offline-shelf-index" aria-label="自建书单">
  <div className="offline-shelf-index-tools">
   <span>{snapshot.shelves.length} 份 NAS 书单{!online?' · 上次同步':''}</span>
   {online&&<button disabled={!!busy} onClick={onCreate}><Plus size={16} aria-hidden="true"/>新建书单</button>}
  </div>
  {(snapshot.shelves.length>3||query)&&<label className="offline-search offline-shelf-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索书单" placeholder="搜索书单名称" value={query} onChange={event=>setQuery(event.target.value)}/></label>}
  {visible.length===0&&<p className="offline-empty">没有找到对应书单。</p>}
  <ul className="offline-shelf-directory">{visible.map(shelf=><li key={shelf.id}>
   <a id={shelfLinkId(shelf.id)} href={shelfHref(shelf.id)} onClick={event=>{
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();onOpen(shelfHref(shelf.id));
   }}>
    <span className="offline-shelf-symbol"><NavGlyph icon={BookMarked} tone="shelves"/></span>
    <span className="offline-shelf-index-copy"><strong>{shelf.title}</strong>{description(shelf)}</span>
    <ChevronRight className="offline-shelf-chevron" size={18} aria-hidden="true"/>
   </a>
   {ui.mode==='advanced'&&<button className="ui-shelf-pin" aria-label={(ui.pinned.includes(shelf.id)?'取消置顶':'置顶')+shelf.title}
    aria-pressed={ui.pinned.includes(shelf.id)} onClick={()=>save({pinned:ui.pinned.includes(shelf.id)?ui.pinned.filter(id=>id!==shelf.id):[shelf.id,...ui.pinned].slice(0,12)})}><Pin size={16}/></button>}
  </li>)}</ul>
 </section>;
}

const shelfFilters=[['all','全部'],['reading','在读'],['to_read','待读'],['finished','已读'],['unavailable','不可用']];
export function ShelfDetail({snapshot,shelf,books,busy,online,onRead,onDetails,onDownload,onBatch,onMove,onAdd,onRemove}){
 const [mode,setMode]=useState('read'),[query,setQuery]=useState(''),[filter,setFilter]=useState('all');
 const [selected,setSelected]=useState([]),[menu,setMenu]=useState(null),[removing,setRemoving]=useState(false);
 const actions=useMenuDismiss(menu!==null,()=>setMenu(current=>current===menu?null:current));
 const [hideRead,setHideRead]=useState(false);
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
  .filter(row=>sorting||(filter==='all'?(!hideRead||row.state!=='finished'||managing):filter===row.state)&&(!needle||[row.book.title,row.book.author].join(' ').toLocaleLowerCase().includes(needle)));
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
   <h2 id="offline-shelf-books-heading">NAS 书单 · 本机可读 {decorated.filter(r=>r.copy).length}/{members.length}</h2>
   <small>{members.length} 本 · {tally.reading} 本在读 · {tally.finished} 本已读{tally.finished>0?'（置底）':''}{!online?' · 上次同步':''}</small>
  </div>
   <button className="offline-primary" disabled={locked} onClick={()=>onAdd(snapshot,shelf)}><Plus size={16} aria-hidden="true"/>添加图书</button>
  </div>
  {mode==='read'&&resume&&<div className="offline-collection-resume">
   <MobileCover book={resume.book} copy={resume.copy} source={snapshot}/><button className="text-button" onClick={()=>onDetails(resume.book,resume.version,resume.copy,snapshot,online)}><span className="book-title-preview">{resume.book.title}</span></button>
   <button className="offline-primary" type="button" disabled={locked} onClick={()=>onRead(resume.book,resume.version,resume.copy,snapshot)}><BookOpen size={16} aria-hidden="true"/>继续阅读</button>
  </div>}
  {tally.unavailable>0&&<p className="shelf-issue">有 {tally.unavailable} 本暂不可读。 <a href="/settings.html#catalog">检查目录与导入</a></p>}
  {members.length>0&&<div className="offline-collection-controls">
   {!sorting&&<><label className="offline-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索此书单" placeholder="搜索书名或作者" value={query} onChange={event=>{setQuery(event.target.value);setSelected([]);setMenu(null);}}/></label>
    <div className="offline-collection-filters" role="group" aria-label="阅读状态">{shelfFilters.map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setSelected([]);setMenu(null);}}>{label} <small>{tally[key]}</small></button>)}</div></>}
   <div className="pro-pages shelf-command">
    {mode==='read'&&online&&<button disabled={locked||!display.some(r=>r.version&&!r.copy)} onClick={()=>onBatch(snapshot,display.filter(r=>r.version&&!r.copy))}>批量下载</button>}
    {mode==='read'&&filter==='all'&&tally.finished>0&&<button aria-pressed={hideRead} onClick={()=>setHideRead(!hideRead)}>{hideRead?'展开已读':'收起已读'}</button>}
    {online&&order.length>1&&!managing&&<button type="button" aria-label={sorting?'完成排序':'调整顺序'} onClick={()=>changeMode('order')} aria-pressed={sorting} disabled={locked}>{sorting?'完成排序':'排序'}</button>}
    {online&&!sorting&&<button type="button" aria-label={managing?'完成管理':'管理书目'} onClick={()=>changeMode('manage')} aria-pressed={managing} disabled={locked}>{managing?'完成管理':'管理'}</button>}
   </div>
  </div>}
  {managing&&<div className="offline-collection-bulk"  aria-label="批量管理">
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
     <button className="offline-shelf-book" disabled={missing} onClick={()=>onDetails(book,version,copy,snapshot,online)}><span className="book-title-preview">{book.title}</span></button>
     {book.author&&<span className="offline-shelf-author">{book.author}</span>}
     <div className="offline-shelf-progress">
      <span className="offline-reading-state" data-status={state}>{state==='unavailable'?(missing?'等待重新关联':'未找到可读原件'):label}</span>
      {state==='reading'&&percent!=null&&<span className="offline-reading-percent">{percent}%</span>}
      {!online&&!copy&&version&&<small>联网后可阅读</small>}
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
     {online&&<button ref={menu===book.id?actions.trigger:null} className="offline-collection-more" type="button" aria-label={'更多：'+book.title} aria-expanded={menu===book.id} disabled={locked} onClick={()=>setMenu(menu===book.id?null:book.id)}><Ellipsis size={19} aria-hidden="true"/></button>}
    </>}</div>}
    {!managing&&!sorting&&menu===book.id&&online&&<div ref={actions.panel} className="offline-collection-menu"><button className="offline-collection-remove" type="button" onClick={()=>void remove([book.id],book.title)}><Minus size={16} aria-hidden="true"/>从此书单移出</button></div>}
   </li>;
  })}</ol>:<div className="offline-empty"><p>{members.length?'没有符合条件的图书。':'这份书单还没有图书。'}</p>
   {members.length>0&&<button type="button" onClick={()=>{setFilter('all');setQuery('');setSelected([]);}}>清除筛选</button>}</div>}
 </section>;
}

export function Notes({books,readingKey,hash,loading,refresh,onOpenOnline,connected}){
 const [edit,setEdit]=useState(null),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const save=async event=>{
  event.preventDefault();
  if(!edit||busy)return;
  const note=String(new FormData(event.currentTarget).get('note')||'');
  setBusy(true);setError('');
  try{
   await readerTransport(edit.entry)('/notes/'+edit.note.id,'PATCH',{note,revision:edit.note.revision});
   await refresh();setEdit(null);notify('注释已保存到本机');
  }catch(error){setError(error.message);}
  finally{setBusy(false);}
 };

 const rows=useMemo(()=>books.flatMap(entry=>{
  if(!entry.state)return [];
  const {book,state}=entry;
  const source=state.syncTarget??(!entry.local?{origin:entry.origin,library:entry.library,book:book.id}:null);
  const bookKey=source?[source.origin,source.library,source.book].join('|'):'phone|'+book.id;
  return notesForVersion(entry).map(note=>({
   entry,note,bookKey,title:book.title,author:book.author,sourceHref:entry.released?undefined:readingKey(entry.key,note.id),
  }));
 }),[books,readingKey]);
 return <><NoteLibrary rows={rows} hash={hash} base="#notes" loading={loading}
  exportActions={items=>items.length>0&&<button onClick={()=>setText(notesMarkdown(items))}>导出笔记（{items.length}）</button>}
  noteActions={row=>row.entry.onlineOnly?
   <button disabled={!connected} onClick={()=>onOpenOnline(row.entry,row.note)}>查看 NAS 原文</button>:<>
   {!row.sourceHref&&<small>重新下载或导入原件后可回到原文</small>}
   <button onClick={()=>{setError('');setEdit(row);}}>编辑注释</button>
  </>}/>
  {text&&<Dialog title="导出笔记" onClose={()=>setText('')}>
   <label>长按复制 Markdown 文本<textarea style={{width:'100%',userSelect:'text'}} rows={10} readOnly value={text} onFocus={e=>e.currentTarget.select()}/></label>
   {navigator.clipboard?.writeText&&<button onClick={async()=>{try{await navigator.clipboard.writeText(text);setText('');notify('笔记已复制');}catch{notify('请长按文本复制');}}}>复制全部</button>}
  </Dialog>}
  {edit&&<Dialog title="编辑注释" onClose={()=>{if(!busy)setEdit(null);}}>
   <form onSubmit={save}>
    {edit.note.quote&&<blockquote>{edit.note.quote}</blockquote>}
    <label>我的注释<textarea rows={6} maxLength={100000} name="note" defaultValue={edit.note.note} autoFocus/></label>
    {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>保存到本机</button>
   </form>
  </Dialog>}</>;

}

export function Stats({books,rows,connected}){
 const [scope,pick]=useState(()=>localStorage.getItem('stats-scope')||'local');
 const setScope=value=>{localStorage.setItem('stats-scope',value);pick(value);};
 const remote=scope==='nas'&&connected;
 return <>
  <div className="stats-source" role="group" aria-label="统计来源">
   <button aria-pressed={!remote} onClick={()=>setScope('local')}>本机统计</button>
   <button aria-pressed={remote} disabled={!connected} onClick={()=>setScope('nas')}>NAS 统计</button>
  </div>
  {remote?<Statistics fetchStats={nasStatistics}/>:<>
   <p className="report-scope">包含在 App 内在线阅读的时长。笔记含划线，书签单独统计。{connected?'与 NAS 数据分开显示。':'连接 NAS 后可查看服务器记录。'}</p>
   <LocalStats books={books} rows={rows}/>
  </>}
 </>;
}

function LocalStats({books,rows}){
 const [limit,setLimit]=useState(24);
 const daily={},totals={seconds:0,words:0};
 const index=new Map(books.map(entry=>[entry.key,entry]));
 const noteIds=new Set(),bookmarks=new Set();
 const byKey=new Map(rows.map(row=>[row.book,row]));
 const ranked=[];
 for(const entry of books){
  const notes=notesForVersion(entry);
  const scope=entry.state.syncTarget??entry;
  for(const n of notes)(n.kind==='bookmark'?bookmarks:noteIds).add([scope.origin,scope.library,n.id].join('|'));
  const row=byKey.get(entry.key);
  if(notes.length||row?.seconds)ranked.push({book:entry.key,days:{},seconds:0,words:0,...row,
   noteCount:notes.filter(n=>n.kind!=='bookmark').length});
 }
 ranked.sort((a,b)=>b.seconds-a.seconds);
 for(const row of ranked){
  totals.seconds+=row.seconds;totals.words+=row.words;
  for(const [date,seconds] of Object.entries(row.days))daily[date]=(daily[date]??0)+seconds;
 }
 const week=Array.from({length:7},(_,i)=>{const date=new Date();date.setDate(date.getDate()+i-6);const day=dayFormat.format(date);return {day,value:daily[day]??0};});
 const max=Math.max(1,...week.map(item=>item.value));
 return <section className="offline-stats">
  <ReadingReview rows={ranked.map(row=>({title:title(index.get(row.book)),days:row.days}))}/>
  <div className="offline-metrics">{[[books.filter(entry=>!entry.released).length,'本机图书'],[duration(totals.seconds),'阅读时间'],[Object.keys(daily).length,'阅读天数'],[totals.words.toLocaleString('zh-CN'),'已读字词'],[noteIds.size,'本机笔记'],[bookmarks.size,'书签']].map(([value,label])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
  <div className="offline-panel"><h2><BarChart3 size={19}/>最近 7 天</h2>
   <ul className="offline-bars">{week.map(({day,value})=><li key={day}><span>{day.slice(5)}</span><meter aria-label={day+'阅读时长'} aria-valuetext={duration(value)} min={0} max={max} value={value}/><span>{duration(value)}</span></li>)}</ul>
  </div>
  <div className="offline-panel"><h2>每本书</h2>{!ranked.length?<p>本机阅读后，时间和字词数会记录在这里。</p>:
   <ul className="offline-stat-books">{ranked.slice(0,limit).map(row=><li key={row.book}><strong className="book-title-preview">{title(index.get(row.book))}</strong><span>{duration(row.seconds)} · {Object.keys(row.days).length} 天 · {row.words.toLocaleString('zh-CN')} 字词 · {row.noteCount} 条笔记</span></li>)}</ul>}
   {ranked.length>limit&&<button onClick={()=>setLimit(limit+24)}>查看更多</button>}
  </div>
 </section>;
}
