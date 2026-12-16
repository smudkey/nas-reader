import {useMenuDismiss} from './useMenuDismiss';
import {useAdmin} from './account';
import {BookCompanion,Chapters,AssociateVersion} from './BookCompanion';
import PassageSearch from './PassageSearch';
import {askConfirm} from './api';
import {lazy,Suspense,useDeferredValue,useEffect,useRef,useState} from 'react';
import {SlidersHorizontal,Search,LayoutGrid,List,Heart,Upload,Plus,ArrowLeft,BookOpen,Ellipsis,ListPlus,Pencil,ImagePlus} from 'lucide-react';
import {api,go,readBook,shelfContextQuery,notify,run,duration,wordLabel,type Book,type BookCover,type Shelf,type Stats} from './api';
import {Cover,Dialog,Empty,Loading} from './components';
const Statistics=lazy(()=>import('./Statistics'));
import BookRemovalAction from './BookRemovalAction';
import AddExistingToShelf from './AddExistingToShelf';
import LibraryPager from './LibraryPager';
import {useCatalogPage,facetIndex,type Counts} from './catalogPage';
import {bookOrderRanks} from './shelfReadingOrder';
import './shelfOrder.css';
import './bookDetail.css';
import './libraryCovers.css';
import BookCoverEditor from './BookCoverEditor';
import RecentReading from './RecentReading';
import {readLibraryView,type LibraryView} from './libraryView';

import './libraryMobile.css';
import {CatalogFacetControl,FacetLinks} from './CatalogFacetControl';
import {facetFromParams,facetQuery,type Facet} from './catalogFacets';
const ShelfOrderEditor=lazy(()=>import('./ShelfOrderEditor'));
export const statusNames:Record<string,string>={to_read:'待读',reading:'在读',finished:'已读'};
export function MetadataEditor({book,onClose,onSaved}:{book:Book;onClose:()=>void;onSaved:()=>void}){
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 return <Dialog title="编辑图书资料" onClose={()=>{if(!saving)onClose();}}><form onSubmit={async e=>{
  e.preventDefault();if(saving)return;const f=new FormData(e.currentTarget);setError('');setSaving(true);
  try{
   const fields=Object.fromEntries(f);
   await api('/books/'+book.id,'PATCH',{...fields,year:fields.year?+String(fields.year):null,
    print_pages:fields.print_pages?+String(fields.print_pages):null,tags:String(fields.tags).split(/[,，]/).map(s=>s.trim()).filter(Boolean)});
   onSaved();onClose();notify('资料已保存');
  }catch(e){setError((e as Error).message);}finally{setSaving(false);}
 }}>
  <div className="form-grid">
   {([['title','书名',book.title],['author','作者',book.author],['publisher','出版社',book.publisher],['year','出版年份',book.year],
    ['print_pages','纸书页数',book.print_pages],['isbn','ISBN',book.isbn],['series','系列',book.series],
    ['tags','标签（逗号分隔）',book.tags.join('，')]] as const).map(([k,l,v])=>{
    const numeric=k==='year'||k==='print_pages';
    return <label key={k}>{l}<input name={k} defaultValue={v??''} required={k==='title'} type={numeric?'number':'text'}
     disabled={saving} maxLength={k==='isbn'?30:k==='tags'?2000:240} min={numeric?1:undefined}
     max={k==='year'?9999:k==='print_pages'?100000:undefined}/></label>;
   })}
   <label>阅读状态<select name="status" defaultValue={book.status} disabled={saving}>{Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  </div>
  <label>简介<textarea name="description" rows={4} maxLength={4000} defaultValue={book.description??''} disabled={saving} className="metadata-textarea"/></label>
  <p className="muted fine">PDF 文件页数由文件解析，纸书页数可单独补充。</p>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="primary" disabled={saving}>{saving?'保存中…':'保存资料'}</button>
 </form></Dialog>;
}
export function AddToShelf({books,shelves,onSaved,onClose}:{books:Pick<Book,'id'>[];shelves:Shelf[];onSaved:()=>void;onClose:()=>void}){return <Dialog title="加入书单" onClose={onClose}><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const id=String(f.get('shelf'));const ids=books.map(b=>b.id);const s=shelves.find(s=>s.id===id);run((s?api('/shelves/'+s.id+'/books','POST',{book_ids:ids}):api('/shelves','POST',{name:f.get('name')||'我的书单',book_ids:ids})).then(()=>{onSaved();onClose();notify('已加入书单');}));}}><label>书单<select name="shelf"><option value="new">新建书单</option>{shelves.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>新书单名称<input name="name" placeholder="例如：理财入门"/></label><p className="muted">选中 {books.length} 本图书，按当前顺序加入。</p><button className="primary">保存到书单</button></form></Dialog>;}
export type LibraryVisit={filter:string;search:string;format:string;status:string;sort:string;view:LibraryView;page:number;pageSize:number;top:number};
export default function Library({books,counts,revision,shelves,filter,onRefresh,onUpload,onShelfChange,visit}:{
 books:Book[];counts:Counts;revision:number;shelves:Shelf[];filter:string;onRefresh:()=>void;
 onUpload:()=>void;onShelfChange:(shelf:Shelf)=>void;visit:{current:LibraryVisit|null};
}){
 const previous=visit.current?.filter===filter?visit.current:null;
 const [editingOrder,setEditingOrder]=useState(false),[choosing,setChoosing]=useState(false);
 const [search,setSearch]=useState(previous?.search??''),[format,setFormat]=useState(previous?.format??''),[status,setStatus]=useState(previous?.status??'');
 const [view,setView]=useState(()=>previous?.view??readLibraryView('grid'));
 const [selected,setSelected]=useState<string[]>([]),[adding,setAdding]=useState(false);
 const [sort,setSort]=useState(previous?.sort??'recent');
 const [page,setPage]=useState(previous?.page??1),[pageSize,setPageSize]=useState(previous?.pageSize??24);
 const q=useDeferredValue(search.trim());
 const facet=facetFromParams(new URLSearchParams(location.hash.split('?')[1]));
 const chooseFacet=(value:Facet|null)=>go('/library'+(filter==='all'?'':'/'+filter)+facetQuery(value));
 const admin=useAdmin();
 const shelf=shelves.find(s=>s.id===filter);
 const ranks=shelf?bookOrderRanks(shelf.book_ids,books.map(book=>book.id)):null;
 const totalInScope=counts[filter as keyof Counts]??counts.books;
 const restoreTop=useRef<number|null>(previous?.top??0);
 const remember=()=>{visit.current={filter,search,format,status,sort,view,page,pageSize,top:window.scrollY};};
 const [managing,setManaging]=useState(false),[filtersOpen,setFiltersOpen]=useState(false);
 const filtered=!!(format||status||facet);
 const readLabel=(item:Book)=>item.status==='finished'?'重新阅读':item.status==='reading'||item.progress?'继续阅读':'开始阅读';
 const open=(item:Book)=>readBook(item,shelf?.id,undefined,item.status==='finished');
 const title=filter==='removed'?'已移出图书':filter==='favorite'?'收藏图书':statusNames[filter]||shelf?.name||'我的书库';
 const gridHeading=useRef<HTMLDivElement>(null);
 const activeView=filter==='reading'?'list':view;
 const home=filter==='all';
 const changePage=(value:number)=>{setPage(value);requestAnimationFrame(()=>{gridHeading.current?.scrollIntoView({block:'start'});gridHeading.current?.focus({preventScroll:true});});};
 const visible=useCatalogPage(filter,q,format,status,sort,facet,page,pageSize,revision);
 const pageIds=visible.items.map(book=>book.id);
 const selectedIds=new Set(selected);
 const names=useRef(new Map<string,string>());
 const [review,setReview]=useState(false);
 const visibleSelection=pageIds.filter(id=>selectedIds.has(id));
 const hiddenCount=selected.length-visibleSelection.length;
 const choose=(id:string,yes:boolean)=>{
  const item=visible.items.find(b=>b.id===id);
  if(item)names.current.set(id,item.title);
  selectBook(id,yes);
 };
 const pageSelected=pageIds.length>0&&pageIds.every(id=>selectedIds.has(id));
 const togglePageSelection=()=>setSelected(previous=>{
  for(const item of visible.items)names.current.set(item.id,item.title);
  const next=new Set(previous);
  if(pageIds.every(id=>next.has(id)))for(const id of pageIds)next.delete(id);
  else for(const id of pageIds)next.add(id);
  return [...next];
 });
 const selectBook=(id:string,checked:boolean)=>setSelected(previous=>
  checked?[...new Set([...previous,id])]:previous.filter(value=>value!==id));
 const criteria=JSON.stringify([filter,q,format,status,sort,pageSize,facet]);
 const lastCriteria=useRef(criteria);
 useEffect(()=>{
  if(lastCriteria.current!==criteria){lastCriteria.current=criteria;setPage(1);}
 },[criteria]);
 useEffect(()=>{
  if(visible.loading||restoreTop.current===null)return;
  window.scrollTo(0,restoreTop.current);restoreTop.current=null;visit.current=null;
 },[visible.loading,visit]);
 return <section className="page library" data-managing={managing} onClickCapture={event=>{
  const target=event.target as HTMLElement;
  if(managing){
   const id=target.closest<HTMLElement>('[data-select-id]')?.dataset.selectId;
   if(id&&!target.closest('label,input,button')){
    event.preventDefault();event.stopPropagation();choose(id,!selectedIds.has(id));
   }
   return;
  }
  if(target.closest('a[href^="#/book/"],.recent-reading-resume,.book-bottom .text-button,.library-book-list td:last-child button'))remember();
 }}>
  <div className={'page-heading'+(home?' library-home-heading':'')}><h1>{title}</h1>
   <div className="shelf-order-heading">
    {!home&&<span className="muted">{totalInScope} 本图书</span>}
    {shelf&&<button onClick={()=>setChoosing(true)}>从书库添加</button>}
    {shelf&&totalInScope>1&&<button onClick={()=>setEditingOrder(true)}>编辑阅读顺序</button>}
    {admin&&(shelf?<button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button>:home&&<button className="icon-button library-desktop-upload" aria-label="添加书籍" title="添加书籍" onClick={onUpload}><Plus size={22}/></button>)}
   </div>
  </div>
  {home&&!managing&&!filtered&&!q&&<RecentReading books={books} statusNames={statusNames}/>}
  <section className="library-collection" aria-labelledby="library-collection-title">
   <div ref={gridHeading} tabIndex={-1} className="section-heading library-results-heading">
    <h2 id="library-collection-title">{q||format||status||facet?`找到 ${visible.total} / ${totalInScope} 本`:filter==='reading'?`全部在读 ${totalInScope} 本`:`全部图书 ${totalInScope} 本`}</h2>
    <div className="row">
     <button className="manage-catalog" aria-pressed={managing} onClick={()=>{setSelected([]);setManaging(!managing);}}>{managing?'完成':'管理'}</button>
     {filter!=='reading'&&<><button aria-label="网格视图" aria-pressed={activeView==='grid'} className={activeView==='grid'?'selected':''} onClick={()=>setView('grid')}><LayoutGrid size={18}/></button><button aria-label="列表视图" aria-pressed={activeView==='list'} className={activeView==='list'?'selected':''} onClick={()=>setView('list')}><List size={18}/></button></>}
    </div>
   </div>
   <div className="library-filter-bar">
    <div className="search-box library-search-box"><Search size={18} aria-hidden="true"/>
     <input type="search" aria-label="搜索图书" placeholder="书名、作者、ISBN 或格式" value={search} onChange={e=>setSearch(e.target.value)}/>
     <PassageSearch initial={search}/>
    </div>
    <button type="button" className="compact-filters" aria-expanded={filtersOpen} aria-controls="catalog-options" onClick={()=>setFiltersOpen(!filtersOpen)}>
     <SlidersHorizontal size={17}/>{filtered?'已筛选':'筛选'}
    </button>
    <div id="catalog-options" data-open={filtersOpen} className="library-filter-options"  aria-label="书库筛选" role="group">
     <select aria-label="排序方式" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">{shelf?'书单顺序':filter==='reading'?'最近阅读':'最近添加'}</option><option value="title">书名排序</option></select>
     <CatalogFacetControl books={[]} loadBooks={()=>facetIndex(filter)} facet={facet} onPick={choice=>{chooseFacet(choice);setFiltersOpen(false);}}/>
     <select aria-label="文件格式" value={format} onChange={e=>setFormat(e.target.value)}><option value="">全部格式</option>
      {['pdf','epub','txt','md'].map(x=><option key={x} value={x}>{x==='md'?'Markdown':x.toUpperCase()}</option>)}
     </select>
     {!statusNames[filter]&&<select aria-label="阅读状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="">全部状态</option>
      {Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}
     </select>}
     {(format||status||search||facet)&&<button className="text-button library-filter-reset" onClick={()=>{setFormat('');setStatus('');setSearch('');if(facet)chooseFacet(null);}}>清除筛选</button>}
    </div>
   </div>
   {managing&&<div className="library-result-meta">
    {(pageIds.length>0||selected.length>0)&&<div className="library-selection">
     {pageIds.length>0&&<button type="button" onClick={togglePageSelection}>{pageSelected?'取消本页全选':'全选本页'}</button>}
     {selected.length>0&&<>
      <strong aria-live="polite">已选 {selected.length} 本{hiddenCount>0?' · 当前可见 '+visibleSelection.length+' 本，另有 '+hiddenCount+' 本未显示':''}</strong>
      <button onClick={()=>setReview(true)}>查看已选</button>
      {hiddenCount>0&&<button disabled={visible.loading} onClick={()=>setSelected(visibleSelection)}>仅保留本页</button>}
      <button onClick={()=>setAdding(true)}>加入书单</button>
      {admin&&<BookRemovalAction titles={selected.map(id=>names.current.get(id)||"图书")} hiddenCount={hiddenCount} ids={selected} removed={filter==='removed'} onDone={()=>{setSelected([]);onRefresh();}}/>}
      <button onClick={()=>setSelected([])}>取消选择</button>
     </>}
    </div>}
   </div>}
   {review&&<Dialog title={'已选图书 · '+selected.length+' 本'} onClose={()=>setReview(false)}>
     <div className="selection-review">{selected.map(id=><label key={id}><input type="checkbox" checked onChange={()=>choose(id,false)}/><span>{names.current.get(id)}</span>{!pageIds.includes(id)&&<small>非本页</small>}</label>)}</div>
     <button onClick={()=>setReview(false)}>完成核对</button></Dialog>}
   {filter==='removed'&&<p className="muted fine library-removed-hint">原文件、笔记和阅读记录保留。选择图书可恢复到书库。</p>}
   {visible.error?<p role="alert">{visible.error} <button onClick={visible.retry}>重试</button></p>:visible.loading?<Loading/>:visible.total===0&&shelf&&!q&&!format&&!status&&!facet?<Empty title="书单暂时没有图书"><p>从总书库选择图书，或直接上传到“{shelf.name}”。</p><div className="row wrap"><button onClick={()=>setChoosing(true)}>从书库添加</button><button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button></div></Empty>:visible.total===0?<Empty title={filter==='removed'?'没有已移出的图书':totalInScope===0?'书库暂时没有图书':'没有符合条件的图书'}>{totalInScope===0?<><p>{filter==='removed'?'移出的图书会保留原文件和阅读记录，可从这里恢复。':'上传图书、扫描 NAS 文件夹，或从“已移出”恢复图书。'}</p>{filter==='removed'?<button className="primary" onClick={()=>go('/library')}>返回书库</button>:<button className="primary library-desktop-upload" onClick={onUpload}>添加书籍</button>}</>:<p>调整关键词或筛选条件后重试。</p>}</Empty>:activeView==='grid'?
    <div className="book-grid">
     {visible.items.map(b=><article className="book-card" data-select-id={b.id} data-picked={selectedIds.has(b.id)} key={b.id}>
      <a tabIndex={managing?-1:undefined} className="library-book-link" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)} aria-label={'查看 '+b.title+' 详情'}>
       <Cover book={b}/><strong className="book-title" title={b.title}>{b.title}</strong>
      </a>
      {ranks&&<div className="shelf-book-meta"><span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span><span>{statusNames[b.status]||'待读'}</span></div>}
      <p className="muted author" title={b.author}>{b.author||b.publisher||' '}</p>
      <div className="book-bottom">
       <span>{b.status==='reading'&&b.progress?Math.round((b.progress.position.fraction??0)*100)+'%':b.versions[0]?.format.toUpperCase()}</span>
       {managing&&<label className="book-select" title={'选择 '+b.title}><input aria-label={'选择 '+b.title} type="checkbox" checked={selectedIds.has(b.id)} onChange={e=>choose(b.id,e.currentTarget.checked)}/></label>}
       {!managing&&<><button className="text-button" onClick={()=>open(b)}>{readLabel(b)}</button>
       <button className="icon-button" aria-label={b.favorite?'取消收藏':'收藏图书'} onClick={()=>run(api('/books/'+b.id,'PATCH',{favorite:!b.favorite}).then(onRefresh))}><Heart size={16} fill={b.favorite?'currentColor':'none'}/></button></>}
      </div>
     </article>)}
    </div>:
    <div className="table-wrap library-book-list">
     <table aria-label="图书列表">
      <thead><tr><th>书名</th><th>作者</th><th>出版社</th><th>出版年份</th><th>PDF 文件页数</th><th>状态</th><th>{managing?"选择":"操作"}</th></tr></thead>
      <tbody>{visible.items.map(b=><tr data-select-id={b.id} data-picked={selectedIds.has(b.id)} key={b.id}>
       <td><div className="shelf-table-title">
        {managing&&<label className="book-select" title={'选择 '+b.title}><input aria-label={'选择 '+b.title} type="checkbox" checked={selectedIds.has(b.id)} onChange={e=>choose(b.id,e.currentTarget.checked)}/></label>}
        {ranks&&<span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span>}
        <a tabIndex={managing?-1:undefined} className="library-list-book" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)}>
         <div className="library-list-cover" aria-hidden="true"><Cover book={b} small/></div><span>{b.title}</span>
        </a>
       </div></td>
       <td>{b.author||'—'}</td><td>{b.publisher||'—'}</td><td>{b.year||'—'}</td><td>{b.versions.find(v=>v.format==='pdf')?.pages||'—'}</td><td>{statusNames[b.status]} {b.status==='reading'&&b.progress?Math.round((b.progress.position.fraction??0)*100)+'%':''}</td>
       <td>{managing?(selectedIds.has(b.id)?"已选":"未选"):<button onClick={()=>open(b)}>{readLabel(b)}</button>}</td>
      </tr>)}</tbody>
     </table>
    </div>}
   <LibraryPager range={visible} onPage={changePage} onSize={setPageSize}/></section>{editingOrder&&shelf&&<Suspense fallback={<Loading/>}><ShelfOrderEditor key={shelf.id} shelf={shelf} books={books} statusNames={statusNames} onSaved={saved=>{onShelfChange(saved);setSort('recent');setPage(1);setEditingOrder(false);notify('阅读顺序已保存');}} onClose={()=>setEditingOrder(false)}/></Suspense>}{choosing&&shelf&&<AddExistingToShelf shelf={shelf} onSaved={onRefresh} onClose={()=>setChoosing(false)}/>} {adding&&<AddToShelf books={selected.map(id=>({id}))} shelves={shelves} onSaved={onRefresh} onClose={()=>setAdding(false)}/>}</section>;
}
export function BookDetail({book,shelves,onRefresh,onCoverChange,shelf,returnTo,returnLabel}:{returnTo:string;returnLabel:string;book:Book;shelves:Shelf[];onRefresh:()=>void;onCoverChange:(id:string,cover:BookCover)=>void;shelf?:Shelf}){
 const [editing,setEditing]=useState(false);
 const [manageOpen,setManageOpen]=useState(false);
 const manage=useMenuDismiss<HTMLElement>(manageOpen,()=>setManageOpen(false));
 const admin=useAdmin();
 const [editingCover,setEditingCover]=useState(false);
 const [adding,setAdding]=useState(false);
 const [tab,setTab]=useState('overview'),[associating,setAssociating]=useState(false);
 const [total,setTotal]=useState<Stats>();
 const browse=(facet:Facet)=>go('/library'+facetQuery(facet));
 const active=book.versions.find(v=>v.available&&v.id===book.progress?.version_id)
  ||book.versions.find(v=>v.available);
 const pdf=book.versions.find(v=>v.id===active?.id&&v.format==='pdf')||book.versions.find(v=>v.format==='pdf');
 const formats=[...new Set(book.versions.map(v=>v.format.toUpperCase()))];
 const hasText=book.versions.some(v=>v.text_pages>0);
 const percent=book.status==='finished'?100:Math.min(100,Math.max(0,Math.round((book.progress?.position.fraction??0)*100)));
 const action=book.status==='finished'?'重新阅读':book.progress||book.status==='reading'?'继续阅读':'开始阅读';
 const metrics=[
  {label:'阅读时长',value:total?duration(total.seconds):'—'},
  {label:'阅读天数',value:total?total.days+' 天':'—'},
  {label:'新增字数估算',value:total?wordLabel(total.words):'—',hint:!hasText?'原文需先识别文字':undefined},
 ];

 useEffect(()=>{
  let live=true;
  setTotal(undefined);
  api<Stats>('/statistics?lifetime=true&book_id='+book.id)
   .then(value=>{if(live)setTotal(value);})
   .catch(error=>{if(live)notify(error.message);});
  return()=>{live=false;};
 },[book.id]);

 return <section className="page book-detail" aria-labelledby="book-detail-title">
  <nav className="book-detail-path" aria-label="图书位置">
   <a href={'#'+returnTo}><ArrowLeft size={17} aria-hidden="true"/>{returnLabel}</a>
   {shelf&&<span>{shelf.name}</span>}
  </nav>
  <div className="book-detail-summary">
   <div className="book-detail-cover">
    <Cover book={book}/>
    {admin&&!book.removed&&<button className="book-detail-edit-cover" onClick={()=>setEditingCover(true)}><ImagePlus size={16} aria-hidden="true"/>编辑封面</button>}
   </div>
   <div className="book-detail-identity">
    <div className="book-detail-labels">
     <span className="book-detail-state" data-status={book.status}>{statusNames[book.status]||'待读'}</span>
     {formats.map(format=><span key={format}>{format}</span>)}
    </div>
    <h1 id="book-detail-title">{book.title}</h1>
    <p><FacetLinks book={book} kind="author" empty="作者待补充" onPick={browse}/></p>
    {(book.progress||book.status==='finished')&&<div className="detail-meter"><progress aria-label="阅读进度" value={percent} max={100}/><span>{percent}%</span></div>}
    {!active&&<p className="missing-source">未找到可读原件。请检查文档目录授权，或重新导入相同文件。</p>}
   </div>
   <div className="book-detail-actions"  aria-label="图书操作" role="group">
    <button className="primary book-detail-read" disabled={!active} onClick={()=>active&&readBook(book,shelf?.id,active.id,book.status==='finished')}>
     <BookOpen size={19} aria-hidden="true"/>{active?action:'文件暂不可读'}
    </button>
    <button aria-pressed={book.favorite} onClick={()=>run(api('/books/'+book.id,'PATCH',{favorite:!book.favorite}).then(onRefresh))}>
     <Heart size={17} aria-hidden="true" fill={book.favorite?'currentColor':'none'}/>{book.favorite?'已收藏':'收藏图书'}
    </button>
    <button onClick={()=>setAdding(true)}><ListPlus size={18} aria-hidden="true"/>加入书单</button>
   </div>
  </div>

  <section className="book-detail-metadata" aria-labelledby="publication-title">
   <div className="book-detail-section-head">
    <h2 id="publication-title">出版与版本</h2>
    {admin&&<details className="book-detail-manage" open={manageOpen}>
     <summary ref={manage.trigger} onClick={event=>{event.preventDefault();setManageOpen(open=>!open);}}><Ellipsis size={18} aria-hidden="true"/>管理图书</summary>
     <div ref={manage.panel} onClick={event=>{if((event.target as Element).closest('button'))setManageOpen(false);}}>
      <button onClick={()=>setEditing(true)}><Pencil size={16} aria-hidden="true"/>编辑资料</button>
      <BookRemovalAction ids={[book.id]} removed={!!book.removed} onDone={()=>{onRefresh();go('/library');}}/>
     </div>
    </details>}
   </div>
   <dl className="book-detail-facts">
    {book.publisher&&<div><dt>出版社</dt><dd><FacetLinks book={book} kind="publisher" onPick={browse}/></dd></div>}
    {book.year&&<div><dt>出版年份</dt><dd>{book.year}</dd></div>}
    {!!pdf?.pages&&<div><dt>PDF 页数</dt><dd>{pdf.pages}</dd></div>}
    {!!book.print_pages&&<div><dt>纸书页数</dt><dd>{book.print_pages}</dd></div>}
    {book.isbn&&<div><dt>ISBN</dt><dd>{book.isbn}</dd></div>}
    {book.series&&<div><dt>系列</dt><dd>{book.series}</dd></div>}
    {admin&&!book.publisher&&!book.year&&!pdf?.pages&&!book.print_pages&&!book.isbn&&!book.series&&<div><dd><button className="text-button" onClick={()=>setEditing(true)}>补充出版资料</button></dd></div>}
   </dl>
   {!!book.tags.length&&<p className="metadata-tags"><FacetLinks book={book} kind="tag" onPick={browse}/></p>}
   {!!book.description&&<div><h3>简介</h3><p className="metadata-description">{book.description}</p></div>}
  </section>

  <section className="book-detail-history" aria-labelledby="book-history-title">
   <div className="book-detail-section-head"><h2 id="book-history-title">阅读记录</h2><span>NAS 累计</span></div>
   <dl className="book-detail-metrics">
    {metrics.map(({label,value,hint})=><div key={label}><dt>{label}</dt><dd>{hint?'—':value}</dd>{hint&&<dd className="book-detail-metric-note">{hint}</dd>}</div>)}
   </dl>
  </section>

  <div className="tabs book-detail-tabs" role="group" aria-label="阅读资料">
   {[['overview','概览'],...(active?[['chapters','目录']]:[]),['statistics','阅读统计'],['notes','笔记'],['versions','文件版本']].map(([id,label])=><button key={id} aria-pressed={tab===id} className={tab===id?'selected':''} onClick={()=>setTab(id)}>{label}</button>)}
  </div>
  {tab==='overview'&&<BookCompanion book={book} shelves={shelves}/>}
  {tab==='chapters'&&active&&<Chapters version={active}/>}
  {tab==='statistics'&&<Suspense fallback={<Loading/>}><Statistics bookId={book.id}/></Suspense>}
  {tab==='notes'&&<div className="empty"><p>查看本书的高亮、注释和备注。</p><button onClick={()=>go('/notes?book='+book.id)}>查看本书笔记</button></div>}
  {tab==='versions'&&<>
   <h2>文件版本</h2>
   {book.versions.map(v=><div className="version-item" key={v.id}>
    <div><strong>{v.filename}</strong>
     <p className="muted fine">{v.format.toUpperCase()}　{v.pages?v.pages+' 页　':''}可提取文字 {v.text_pages} 页 / 节　{v.available?'可访问':'原文件暂不可访问'}</p>
     <p className="file-path">{v.path}</p>{v.error&&<p className="error">{v.error}</p>}
    </div>
    <button disabled={!v.available} onClick={()=>readBook(book,shelf?.id,v.id)}>阅读此版本</button>
    {admin&&v.format==='pdf'&&<button disabled={!v.available} onClick={()=>run(api('/jobs','POST',{type:'ocr',version_id:v.id}).then(()=>notify('整本已加入文字识别任务')))}>识别文字</button>}
   </div>)}
   {admin&&!book.removed&&<details onToggle={event=>setAssociating(event.currentTarget.open)}><summary>关联同一本书的另一条记录</summary>
    {associating&&<AssociateVersion book={book} onRefresh={onRefresh}/>}
   </details>}
  </>}
  {editingCover&&<BookCoverEditor book={book} onClose={()=>setEditingCover(false)} onSaved={cover=>{
   onCoverChange(book.id,cover);
   setEditingCover(false);
   notify(cover.state==='pending'?'已恢复自动封面，正在提取':'封面已更新');
  }}/>}
  {editing&&<MetadataEditor book={book} onClose={()=>setEditing(false)} onSaved={onRefresh}/>}
  {adding&&<AddToShelf books={[book]} shelves={shelves} onClose={()=>setAdding(false)} onSaved={onRefresh}/>}
 </section>;
}
