import {ToolbarSearch} from './DesktopBar';
import {desktop} from './desktop';
import {inProgressReading} from './readingHistory';
import {useAdmin,useAccount} from './account';
import {HomeTabs,TopicFilter,SaveFilter,useBoard} from './ReadingHome';
import SmartShelves from './SmartShelves';
import AutoTopicAction,{classifyLibrary} from './AutoTopicAction';
import BookTopicPicker from './BookTopicPicker';
import {Assignments,TopicManager,topicLink} from './TopicTools';
import {catalogOptions} from './catalogFacets';
import {BookCompanion,Chapters,AssociateVersion} from './BookCompanion';
import PassageSearch from './PassageSearch';
import {askConfirm} from './api';
import {lazy,Suspense,useDeferredValue,useEffect,useRef,useState} from 'react';
import {SlidersHorizontal,Search,LayoutGrid,List,Heart,Upload,Plus,ArrowLeft,BookOpen,ListPlus,Pencil,ArrowDownWideNarrow,Columns2,ListChecks,NotebookPen,ChartNoAxesColumn,FileText,ChevronRight} from 'lucide-react';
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
import HomeDashboard from './HomeDashboard';
import HomeSearch from './HomeSearch';
import {EditorButton} from './HomeEditor';
import RecentReading from './RecentReading';
import {initialAll,readingHomeProfile} from './interfaceProfile';
import {InterfaceContext,useInterface} from './interfaceState';
import {DetailButtons,MoreActions,ShareTitle} from './InterfaceActions';
import {RefreshCw} from 'lucide-react';
import {homeKey} from './homeLayout';
import {normalizeIsbn} from './catalogFacets';
import {type LibraryView} from './libraryView';

import './libraryMobile.css';
import {CatalogFacetControl,FacetLinks} from './CatalogFacetControl';
import {facetFromParams,facetQuery,type Facet} from './catalogFacets';
const ShelfOrderEditor=lazy(()=>import('./ShelfOrderEditor'));
export const statusNames:Record<string,string>={to_read:'待读',reading:'在读',finished:'已读'};
export function MetadataEditor({book,onClose,onSaved}:{book:Book;onClose:()=>void;onSaved:()=>void}){
 const {topics}=useBoard();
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
  <label>主分类<select name="topic" defaultValue={book.topic||''}><option value="">待分类</option>{topics.map(t=><option key={t.name}>{t.name}</option>)}</select></label>
  <label>简介<textarea name="description" rows={4} maxLength={4000} defaultValue={book.description??''} disabled={saving} className="metadata-textarea"/></label>
  <p className="muted fine">PDF 文件页数由文件解析，纸书页数可单独补充。</p>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="primary" disabled={saving}>{saving?'保存中…':'保存资料'}</button>
 </form></Dialog>;
}
export function AddToShelf({books,shelves,onSaved,onClose}:{books:Pick<Book,'id'>[];shelves:Shelf[];onSaved:()=>void;onClose:()=>void}){return <Dialog title="加入书单" onClose={onClose}><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const id=String(f.get('shelf'));const ids=books.map(b=>b.id);const s=shelves.find(s=>s.id===id);run((s?api('/shelves/'+s.id+'/books','POST',{book_ids:ids}):api('/shelves','POST',{name:f.get('name')||'我的书单',book_ids:ids})).then(()=>{onSaved();onClose();notify('已加入书单');}));}}><label>书单<select name="shelf"><option value="new">新建书单</option>{shelves.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>新书单名称<input name="name" placeholder="例如：理财入门"/></label><p className="muted">选中 {books.length} 本图书，按当前顺序加入。</p><button className="primary">保存到书单</button></form></Dialog>;}
export type LibraryVisit={filter:string;search:string;format:string;status:string;sort:string;view:LibraryView;page:number;pageSize:number;top:number};
type BellRef=(slot:HTMLSpanElement|null)=>void;
function WebHeading({onSubmit,children,bellRef,onUpload,search,setSearch,fulltext=true}:{
 onSubmit?:()=>void;children:React.ReactNode;bellRef?:BellRef;onUpload?:()=>void;search:string;setSearch:(value:string)=>void;fulltext?:boolean
}){
 return <header className="collection-bar">
  {children}
  <form className="search-box library-search-box" role="search" onSubmit={e=>{
   e.preventDefault();
   onSubmit?.();
  }}>
   <Search size={17} aria-hidden="true"/>
   <input type="search" aria-label="搜索图书" placeholder="搜索书名、作者或 ISBN" value={search}
    onChange={e=>setSearch(e.target.value)}/>
   {fulltext&&<PassageSearch initial={search}/>}
  </form>
  <span ref={bellRef}/>
  {onUpload&&<button className="primary" onClick={onUpload}><Plus size={17}/>添加图书</button>}
 </header>;
}
export default function Library({previewOnly=false,bellRef,onCatalogView,query,books,counts,revision,shelves,filter,onRefresh,onUpload,onShelfChange,visit}:{
 bellRef?:BellRef;previewOnly?:boolean;onCatalogView?:(visible:boolean)=>void;query:string;books:Book[];counts:Counts;revision:number;shelves:Shelf[];filter:string;onRefresh:()=>void;
 onUpload:()=>void;onShelfChange:(shelf:Shelf)=>void;visit:{current:LibraryVisit|null};
}){
 const previous=visit.current?.filter===filter?visit.current:null;
 const [editingOrder,setEditingOrder]=useState(false),[choosing,setChoosing]=useState(false);
 const [search,setSearch]=useState(previous?.search??''),[format,setFormat]=useState(previous?.format??''),[status,setStatus]=useState(previous?.status??'');
 const settings=useInterface();
 const {ui,preset,shelfView:view,setShelfView}=settings;
 const readingUi=readingHomeProfile(ui);
 const catalog=preset==='catalog'&&filter==='all';
 const advanced=ui.mode==='advanced';
 const pin=(name:string)=>!!desktop&&['view','sort','filter','fulltext'].includes(name)||ui.shortcuts.includes(name);
 const [single,setSingle]=useState<Book>();
 const [selected,setSelected]=useState<string[]>([]),[adding,setAdding]=useState(false);
 const [sort,setSort]=useState(previous?.sort??'recent');
 const [page,setPage]=useState(previous?.page??1),[pageSize,setPageSize]=useState(previous?.pageSize??24);
 const q=useDeferredValue(search.trim());
 const params=new URLSearchParams(query);
 const facet=facetFromParams(params),topic=params.get('topic')||'';
 const board=useBoard(),account=useAccount();
 const preference='reader:landing:'+account.username;
 const layoutKey=homeKey('web',account.username);

 const home=filter==='all';
 const showHome=home&&advanced&&!topic&&!facet&&
  (params.has('view')?params.get('view')!=='all':!initialAll(ui,localStorage.getItem(preference)));
 const [tags,setTags]=useState(()=>localStorage.getItem(preference+':tags')==='yes');
 const [publication,setPublication]=useState(()=>localStorage.getItem(preference+':publication')==='yes');
 const [organize,setOrganize]=useState<'manage'|'trial'|'assign'>();
 const navigate=(name:string,choice:Facet|null,view='all')=>{
  const target=new URLSearchParams(facetQuery(choice));
  if(home)target.set('view',view);
  if(name)target.set('topic',name);
  go('/library'+(home?'':'/'+filter)+(target.size?'?'+target:''));
 };
 const chooseFacet=(value:Facet|null)=>navigate(topic,value);
 const reset=()=>{setFormat('');setStatus('');setSearch('');setPage(1);setFiltersOpen(false);};
 useEffect(()=>{
  if(!home)return;
  const requested=new URLSearchParams(query).get('find');
  if(requested!==null){
   if(!previous||previous.search!==requested){reset();setSearch(requested);setManaging(false);setSelected([]);}
  }
 },[home,query]);
 const switchTab=(all:boolean)=>{
  reset();setManaging(false);setSelected([]);
  localStorage.setItem(preference,all?'all':'home');navigate('',null,all?'all':'home');
  window.scrollTo(0,0);
 };
 const [tagCounts,setTagCounts]=useState<{value:string;count:number}[]>([]);
 useEffect(()=>{
  let live=true;setTagCounts([]);
  if(!topic||facet?.kind==='tag')return;
  const timer=setTimeout(()=>void facetIndex(filter,topic,{q,status,fmt:format}).then(rows=>{
   if(live)setTagCounts(catalogOptions(rows,'tag').sort((a,b)=>b.count-a.count));
  }).catch(()=>{}),q?200:0);
  return()=>{live=false;clearTimeout(timer);};
 },[filter,topic,revision,q,status,format,facet?.kind]);
 const admin=useAdmin();
 const shelf=shelves.find(s=>s.id===filter);
 const ranks=shelf?bookOrderRanks(shelf.book_ids,books.map(book=>book.id)):null;
 const totalInScope=counts[filter as keyof Counts]??counts.books;
 const restoreTop=useRef<number|null>(previewOnly?null:previous?.top??0);
 const remember=()=>{visit.current={filter,search,format,status,sort,view,page,pageSize,top:window.scrollY};};
 const [managing,setManaging]=useState(false),[filtersOpen,setFiltersOpen]=useState(false);
 const webHeading=!desktop&&(!home||!advanced)&&!shelf;
 const filtered=!!(format||status||facet||topic);
 const readLabel=(item:Book)=>item.status==='finished'?'重新阅读':item.status==='reading'||item.progress?'继续阅读':'开始阅读';
 const open=(item:Book)=>{
  const available=item.versions.find(v=>v.available&&v.id===item.progress?.version_id)??item.versions.find(v=>v.available);
  if(desktop&&!available)return notify('找不到原文件，请检查「设置 → 文件夹与任务」。');
  readBook(item,shelf?.id,desktop?available?.id:undefined,item.status==='finished');
 };
 const title=filter==='removed'?'已移出图书':filter==='favorite'?'收藏图书':statusNames[filter]||shelf?.name||'我的书库';
 const bookMenu=async(event:React.MouseEvent,item:Book)=>{
  if(!desktop||managing||item.removed)return;
  event.preventDefault();
  const action=await desktop.bookMenu(!!item.favorite);
  if(action==='read'){remember();open(item);}
  if(action==='detail'){remember();go('/book/'+item.id+shelfContextQuery(shelf?.id));}
  if(action==='shelf')setSingle(item);
  if(action==='favorite')run(api('/books/'+item.id,'PATCH',{favorite:!item.favorite}).then(onRefresh));
 };
 useEffect(()=>{
  if(!desktop||previewOnly||showHome)return;
  onCatalogView?.(true);
  return ()=>onCatalogView?.(false);
 },[previewOnly,showHome,onCatalogView]);
 useEffect(()=>{
  if(!desktop||previewOnly||showHome)return;
  return desktop.subscribe(id=>{
   if(id==='grid'||id==='list')setShelfView(id);
   if(id==='filters')setFiltersOpen(value=>!value);
   if(id==='manage'){setManaging(value=>!value);setSelected([]);}
  });
 },[previewOnly,showHome,setShelfView]);
 const gridHeading=useRef<HTMLDivElement>(null);
 const activeView=!desktop&&filter==='reading'?'list':view;
 const changePage=(value:number)=>{setPage(value);requestAnimationFrame(()=>{gridHeading.current?.scrollIntoView({block:'start'});gridHeading.current?.focus({preventScroll:true});});};
 const visible=useCatalogPage(filter,q,format,status,sort,facet,page,pageSize,revision,topic,!showHome);
 const pageIds=visible.items.map(book=>book.id);
 const selectedIds=new Set(selected);
 const names=useRef(new Map<string,string>());
 const [review,setReview]=useState(false);
 const rangeStart=useRef<string|null>(null);
 useEffect(()=>{if(!managing)rangeStart.current=null;},[managing]);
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
 const criteria=JSON.stringify([filter,q,format,status,sort,pageSize,facet,topic]);
 const lastCriteria=useRef(criteria);
 useEffect(()=>{
  if(lastCriteria.current!==criteria){lastCriteria.current=criteria;setPage(1);}
 },[criteria]);
 useEffect(()=>{
  if(visible.loading||restoreTop.current===null)return;
  window.scrollTo(0,restoreTop.current);restoreTop.current=null;visit.current=null;
 },[visible.loading,visit]);
 const searchBox=<div className="search-box library-search-box"><Search size={18} aria-hidden="true"/>
  <input type="search" aria-label="搜索图书" placeholder="搜索书名、作者或 ISBN" value={search} onChange={e=>setSearch(e.target.value)}/>
  {pin('fulltext')&&<PassageSearch initial={search}/>}
 </div>;
 const facetControl=<CatalogFacetControl books={[]} loadBooks={()=>facetIndex(filter,'',{q,status,fmt:format})}
  topic={topic} onTopic={filter==='removed'?undefined:name=>navigate(name,facet)}
  facet={facet} onPick={choice=>{chooseFacet(choice);setFiltersOpen(false);}}/>;
 const manageBooks=<button className="manage-catalog" aria-pressed={managing} onClick={()=>{setSelected([]);setManaging(!managing);}}>
  <ListChecks size={16}/>{managing?'完成':catalog?'批量管理':'管理'}
 </button>;
 return <section className="page library" data-workspace={desktop?'local':'web'} data-reading={filter==='reading'} data-home={home} data-managing={managing} onClickCapture={event=>{
  const target=event.target as HTMLElement;
  const id=target.closest<HTMLElement>('[data-select-id]')?.dataset.selectId;
  if(desktop&&id&&!target.closest('button,input,label')&&(event.shiftKey||event.metaKey||event.ctrlKey)){
   event.preventDefault();event.stopPropagation();
   const anchor=pageIds.indexOf(rangeStart.current||''),index=pageIds.indexOf(id);
   if(index<0)return;
   setManaging(true);
   if(event.shiftKey&&anchor>=0){
    const range=visible.items.slice(Math.min(anchor,index),Math.max(anchor,index)+1);
    for(const book of range)names.current.set(book.id,book.title);
    setSelected(old=>[...new Set([...old,...range.map(book=>book.id)])]);
   }else{rangeStart.current=id;choose(id,!selectedIds.has(id));}
   return;
  }
  if(managing){
   if(id&&!target.closest('label,input,button')){
    event.preventDefault();event.stopPropagation();rangeStart.current=id;choose(id,!selectedIds.has(id));
   }
   return;
  }
  if(target.closest('a[href^="#/book/"],.recent-reading-resume,.book-bottom .text-button,.library-book-list td:last-child button'))remember();
 }}>
  {desktop&&!previewOnly&&<ToolbarSearch><form onSubmit={event=>{
   event.preventDefault();
   if(showHome)navigate('',null);
   window.scrollTo(0,0);
  }}>
   <Search size={16}/><input aria-label="搜索图书" type="search" maxLength={150} placeholder={topic?'搜索此主题':home?'搜索书库':'搜索'+title}
    value={search} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();setSearch('');e.currentTarget.blur();}}}
    onChange={e=>{setSearch(e.target.value);if(showHome&&e.target.value)navigate('',null);}}/>
  </form></ToolbarSearch>}
  {previewOnly?null:home&&advanced?<HomeTabs all={!showHome} total={counts.books} change={switchTab}>
   <div className="home-actions">
    {showHome&&desktop&&pin('fulltext')&&<PassageSearch initial={search}/>}
    {showHome&&!desktop&&<HomeSearch query={search} setQuery={setSearch} submit={()=>navigate('',null)}
     find={(term,signal)=>api('/catalog/page?'+new URLSearchParams({q:term,isbn:normalizeIsbn(term)??'',size:'4'}),'GET',undefined,signal)}
     detail={book=>{remember();go('/book/'+book.id);}} cover={book=><Cover book={book} small/>}>
     {pin('fulltext')&&<PassageSearch initial={search}/>}</HomeSearch>}
    {pin('layout')&&<EditorButton onLanding={switchTab}/>}
    {!desktop&&pin('refresh')&&<button className="icon-button" aria-label="刷新书库" onClick={onRefresh}><RefreshCw size={18}/></button>}
    {!desktop&&<MoreActions title="更多书库操作">
     {!pin('layout')&&<EditorButton onLanding={switchTab}/>}
     {admin&&!pin('add')&&<button onClick={onUpload}>添加图书</button>}
     {!pin('refresh')&&<button onClick={onRefresh}>刷新书库</button>}
     {showHome&&!pin('fulltext')&&<PassageSearch initial={search}/>}
     <a href="#/settings/appearance">界面设置</a>
    </MoreActions>}
    {admin&&pin('add')&&<button className="icon-button library-desktop-upload" aria-label="添加书籍" title="添加书籍" onClick={onUpload}><Plus size={22}/></button>}</div>
  </HomeTabs>:webHeading?<WebHeading bellRef={bellRef} search={search} setSearch={setSearch} fulltext={pin('fulltext')}
   onUpload={admin&&pin('add')?onUpload:undefined}>
   <h1>{title}{!home&&<small>{totalInScope} 本</small>}</h1>
  </WebHeading>:<div className="page-heading"><h1>{title}</h1>
   <div className="shelf-order-heading">
    {home&&admin&&<button className="icon-button library-desktop-upload" aria-label="添加书籍" onClick={onUpload}><Plus size={21}/></button>}
    {!home&&<span className="muted">{totalInScope} 本图书</span>}
    {shelf&&<button onClick={()=>setChoosing(true)}>从书库添加</button>}
    {shelf&&totalInScope>1&&<button onClick={()=>setEditingOrder(true)}>编辑阅读顺序</button>}
    {admin&&shelf&&<button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button>}
   </div>
  </div>}
  {home&&!advanced&&!q&&!filtered&&!managing&&page===1&&<RecentReading books={books} total={counts.reading} statusNames={statusNames}/>}
  {single&&<AddToShelf books={[single]} shelves={shelves} onSaved={onRefresh} onClose={()=>setSingle(undefined)}/>}
  {organize==='manage' &&<TopicManager active={topic} refresh={onRefresh} close={()=>setOrganize(undefined)} review={()=>setOrganize('trial')}/>}
  {(organize==='trial'||organize==='assign')&&<Assignments ids={organize==='assign'?selected:undefined} close={()=>setOrganize(undefined)} refresh={()=>{setSelected([]);onRefresh();}}/>}
  {showHome?<InterfaceContext.Provider value={readingUi===ui?settings:{...settings,ui:readingUi,preset:'reading'}}>
   <HomeDashboard key={layoutKey} layout={readingUi.layout} revision={revision} board={board} desktopHome={!!desktop}
   emptyLibrary={counts.books===0&&<div className="home-browse">{admin?<button className="primary" onClick={onUpload}>添加第一本书</button>:'书库暂时没有图书'}</div>}
   goals={'reader:review-daily-minutes'+(account.role==='reader'?':'+account.username:'')}
   recent={books} total={counts.reading} allReading={()=>go('/library/reading')} allBooks={()=>switchTab(true)}
   topic={name=>{reset();navigate(name,null);}} manage={admin?()=>setOrganize('manage'):undefined}
   cover={(book,small)=><Cover book={book} small={small}/>} detail={book=>{remember();go('/book/'+book.id);}}
   read={book=>{remember();open(book);}} pinned={<SmartShelves home/>}
   notes={n=>go(n?'/notes?book='+n.book_id+'&note='+n.id:'/notes?kind=important')}
   openNote={n=>{remember();go('/read/'+n.book_id+'/'+n.readable+'?note='+n.id);}}/></InterfaceContext.Provider>:<section data-catalog={catalog} className="library-collection" data-refine={filtersOpen} aria-labelledby="library-collection-title">
   {!desktop&&!webHeading&&searchBox}
   <div ref={gridHeading} tabIndex={-1} className="section-heading library-results-heading" data-minimal={((webHeading&&!home)||(!desktop&&advanced&&home))&&!q&&!filtered}>
    <h2 id="library-collection-title">{q||filtered?`找到 ${visible.total} / ${totalInScope} 本`:desktop&&filter==='removed'?`已移出图书 ${totalInScope} 本`:filter==='reading'?`在读 ${totalInScope} 本`:<>全部图书<small>{totalInScope} 本</small></>}</h2>
    {catalog&&pin('filter')&&<div className="catalog-status" role="group" aria-label="按阅读状态筛选">
     {(['to_read','reading','finished'] as const).map(id=><button key={id} aria-pressed={status===id}
      onClick={()=>{setStatus(status===id?'':id);setPage(1);}}>{statusNames[id]} <b>{counts[id]}</b></button>)}
    </div>}
    <div className="row">
     {desktop&&<>
      {(!home||topic||facet)&&search&&<button className="text-button" onClick={()=>go('/library?view=all&find='+encodeURIComponent(search))}>搜全部</button>}
      {filtered&&!filtersOpen&&<button className="text-button" onClick={()=>{reset();navigate('',null);}}>清除筛选</button>}
      <button className="desk-filter" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(v=>!v)}><SlidersHorizontal size={16}/>{filtersOpen?'收起筛选':'筛选与排序'}</button>
     </>}
     {!desktop&&<>
      {pin('filter')&&filter!=='reading'&&<div className="quick-facet">{facetControl}</div>}
      {pin('filter')&&<button type="button" className="filter-disclosure" aria-label="筛选图书" aria-expanded={filtersOpen}
       onClick={()=>setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={16}/><span>{filtered?'已筛选':'筛选'}</span></button>}
      {pin('sort')&&<label className="catalog-order"><ArrowDownWideNarrow size={16}/>
       <select aria-label="排序方式" value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="recent">{shelf?'书单顺序':filter==='reading'?'最近阅读':'最近添加'}</option><option value="title">书名排序</option>
       </select>
      </label>}
     </>}
     {activeView==='list'&&<MoreActions title="显示列" label={<><Columns2 size={16}/><span>显示列</span></>}>
      <label><input type="checkbox" checked={tags} onChange={()=>{localStorage.setItem(preference+':tags',tags?'no':'yes');setTags(!tags);}}/>标签</label>
      <label><input type="checkbox" checked={publication} onChange={()=>{localStorage.setItem(preference+':publication',publication?'no':'yes');setPublication(!publication);}}/>出版信息</label>
     </MoreActions>}
     {manageBooks}
     <MoreActions title="更多书架操作">
      {!desktop&&<div className="compact-manage">{manageBooks}</div>}
      {!pin('view')&&filter!=='reading'&&<button onClick={()=>setShelfView(view==='grid'?'list':'grid')}>{view==='grid'?'切换为列表':'切换为封面'}</button>}
      {!pin('fulltext')&&<PassageSearch initial={search}/>}
      {!pin('filter')&&<button onClick={()=>setFiltersOpen(!filtersOpen)}>{filtersOpen?'收起筛选':'筛选图书'}</button>}
      {!pin('sort')&&<button onClick={()=>setSort(sort==='title'?'recent':'title')}>{sort==='title'?'默认排序':'按书名排序'}</button>}
     </MoreActions>
     {pin('view')&&(desktop||filter!=='reading')&&<><button aria-label="网格视图"  aria-pressed={activeView==='grid'} className={activeView==='grid'?'selected':''} onClick={()=>{setShelfView('grid');}}><LayoutGrid size={18}/></button><button aria-label="列表视图" aria-pressed={activeView==='list'} className={activeView==='list'?'selected':''} onClick={()=>{setShelfView('list');}}><List size={18}/></button></>}
    </div>
   </div>
   {filtersOpen&&<div className="library-filter-bar">
    {desktop&&pin('fulltext')&&<PassageSearch initial={search}/>}
    <div className={desktop||filter==='reading'||!pin('filter')?'':'panel-facet'}>{facetControl}</div>
    <div id="catalog-options" data-open={filtersOpen} className="library-filter-options"  aria-label="书库筛选" role="group">
     {desktop&&pin('sort')&&<select aria-label="排序方式" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">{shelf?'书单顺序':filter==='reading'?'最近阅读':'最近添加'}</option><option value="title">书名排序</option></select>}
     <select aria-label="文件格式" value={format} onChange={e=>setFormat(e.target.value)}><option value="">全部格式</option>
      {['pdf','epub','txt','md'].map(x=><option key={x} value={x}>{x==='md'?'Markdown':x.toUpperCase()}</option>)}
     </select>
     {!statusNames[filter]&&(!catalog||!pin('filter'))&&<select aria-label="阅读状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="">全部状态</option>
      {Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}
     </select>}
     {(filtered||search)&&<button className="text-button library-filter-reset" onClick={()=>{reset();navigate('',null);}}>清除筛选</button>}
    </div>
   </div>}
   {filter==='removed'&&filtered&&!filtersOpen&&!desktop&&<button className="text-button" onClick={()=>{reset();navigate('',null);}}>清除筛选</button>}
   {filter!=='removed'&&(filtered||filtersOpen||q)&&<div className="topic-filter-row">
    {filtersOpen&&<TopicFilter counts={visible.topicCounts} topics={board.topics} topic={topic} pick={name=>navigate(name,facet)} tag={facet?.kind==='tag'?facet.value:''} tags={tagCounts}
      chooseTag={value=>chooseFacet(value?{kind:'tag',value}:null)}/>}
    {!desktop&&!filtersOpen&&filtered&&<button onClick={()=>{reset();navigate('',null);}}>清除筛选</button>}
    {!filtersOpen&&topic&&<button onClick={()=>navigate('',facet)}>{topic} ×</button>}
    {status&&<button onClick={()=>setStatus('')}>{statusNames[status]} ×</button>}
    {format&&<button onClick={()=>setFormat('')}>{format.toUpperCase()} ×</button>}
    {admin&&topic==='待分类'&&<button onClick={()=>setOrganize('trial')}>试分建议</button>}
    {!visible.loading&&(filtered||q)&&(!facet||facet.kind==='tag')&&q.length<=100&&<SaveFilter total={visible.total}
     rule={{topic,tag:facet?.value||'',keyword:q,status:statusNames[filter]?filter:status,format,favorite:filter==='favorite',annotated:false,sort}}
     save={async rule=>{await api('/smart-shelves','POST',{action:'save',rule});notify('已保存到「我的书单 → 智能书单」');}}/>}
   </div>}
   {admin&&filter!=='removed'&&topic==='待分类'&&<AutoTopicAction total={board.unsorted}
    run={report=>classifyLibrary(after=>api('/catalog/auto-topics','POST',{after}),report)}
    refresh={()=>{setPage(1);return onRefresh();}}/>}
   {managing&&<div className="library-result-meta">
    {(pageIds.length>0||selected.length>0)&&<div className="library-selection">
     {pageIds.length>0&&<button type="button" onClick={togglePageSelection}>{pageSelected?'取消本页全选':'全选本页'}</button>}
     {selected.length>0&&<>
      <strong aria-live="polite">已选 {selected.length} 本{hiddenCount>0?' · 当前可见 '+visibleSelection.length+' 本，另有 '+hiddenCount+' 本未显示':''}</strong>
      <button onClick={()=>setReview(true)}>查看已选</button>
      {hiddenCount>0&&<button disabled={visible.loading} onClick={()=>setSelected(visibleSelection)}>仅保留本页</button>}
      <button onClick={()=>setAdding(true)}>加入书单</button>
      {admin&&filter!=='removed'&&<button onClick={()=>setOrganize('assign')}>批量分类</button>}
      {admin&&<BookRemovalAction titles={selected.map(id=>names.current.get(id)||"图书")} hiddenCount={hiddenCount} ids={selected} removed={filter==='removed'} onDone={()=>{setSelected([]);onRefresh();}}/>}
      <button onClick={()=>setSelected([])}>取消选择</button>
     </>}
    </div>}
   </div>}
   {review&&<Dialog title={'已选图书 · '+selected.length+' 本'} onClose={()=>setReview(false)}>
     <div className="selection-review">{selected.map(id=><label key={id}><input type="checkbox" checked onChange={()=>choose(id,false)}/><span>{names.current.get(id)}</span>{!pageIds.includes(id)&&<small>非本页</small>}</label>)}</div>
     <button onClick={()=>setReview(false)}>完成核对</button></Dialog>}
   {filter==='removed'&&<p className="muted fine library-removed-hint">原文件、笔记和阅读记录保留。选择图书可恢复到书库。</p>}
   {visible.error?<p role="alert">{visible.error} <button onClick={visible.retry}>重试</button></p>:visible.loading?<Loading/>:visible.total===0&&shelf&&!q&&!format&&!status&&!facet?<Empty title="书单暂时没有图书"><p>从总书库选择图书，或直接上传到“{shelf.name}”。</p><div className="row wrap"><button onClick={()=>setChoosing(true)}>从书库添加</button><button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button></div></Empty>:visible.total===0?<Empty title={filter==='removed'?'没有已移出的图书':totalInScope===0?'书库暂时没有图书':'没有符合条件的图书'}>{totalInScope===0?<><p>{filter==='removed'?'移出的图书会保留原文件和阅读记录，可从这里恢复。':desktop?'将 PDF、EPUB、TXT 或 Markdown 文件拖到这里，或选择文件夹扫描原书。':'上传图书、扫描文件夹，或从“已移出”恢复图书。'}</p>{filter==='removed'?<button className="primary" onClick={()=>go('/library')}>返回书库</button>:<button className="primary library-desktop-upload" onClick={onUpload}>添加书籍</button>}</>:<p>调整关键词或筛选条件后重试。</p>}</Empty>:activeView==='grid'?
    <div className="book-grid">
     {visible.items.map(b=><article onContextMenu={e=>void bookMenu(e,b)} className="book-card" data-select-id={b.id} onKeyDown={e=>{
       if(desktop&&!managing&&e.key===' '&&(e.target as HTMLElement).closest('.library-book-link')){
        e.preventDefault();remember();go('/book/'+b.id);
       }
      }} data-picked={selectedIds.has(b.id)} key={b.id}>
      <a tabIndex={managing?-1:undefined} className="library-book-link" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)} aria-label={'查看 '+b.title+' 详情'}>
       <Cover book={b}/><strong className="book-title" title={b.title}>{b.title}</strong>
      </a>
      {ranks&&<div className="shelf-book-meta"><span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span><span>{statusNames[b.status]||'待读'}</span></div>}
      <p className="muted author" title={b.author}>{b.author||b.publisher||' '}</p>
      {desktop&&!managing?<button className="desk-open" disabled={!b.versions.some(v=>v.available)} aria-label={readLabel(b)+'：'+b.title} onClick={()=>{remember();open(b);}}><BookOpen size={16}/>{readLabel(b)}</button>:<div className="book-bottom">
       <span>{b.status==='reading'&&b.progress?Math.round((b.progress.position.fraction??0)*100)+'%':b.versions[0]?.format.toUpperCase()}</span>
       {managing&&<label className="book-select" title={'选择 '+b.title}><input aria-label={'选择 '+b.title} type="checkbox" checked={selectedIds.has(b.id)} onChange={e=>choose(b.id,e.currentTarget.checked)}/></label>}
       {!managing&&<><button className="text-button" onClick={()=>open(b)}>{readLabel(b)}</button>
       {ui.card==='shelf'?<button className="icon-button" aria-label={'加入书单：'+b.title} onClick={()=>setSingle(b)}><ListPlus size={17}/></button>:ui.card==='favorite'&&<button className="icon-button" aria-label={b.favorite?'取消收藏':'收藏图书'} onClick={()=>run(api('/books/'+b.id,'PATCH',{favorite:!b.favorite}).then(onRefresh))}><Heart size={16} fill={b.favorite?'currentColor':'none'}/></button>}</>}
      </div>}
     </article>)}
    </div>:
    <div className="table-wrap library-book-list">
     <table aria-label="图书列表">
      <thead><tr><th aria-sort={desktop&&sort==='title'?'ascending':undefined}>{desktop?<button className="text-button" onClick={()=>setSort(sort==='title'?'recent':'title')} title={sort==='title'?'还原默认排序':'按书名排序'}>书名{sort==='title'?' ↑':' ↕'}</button>:'书名'}</th><th>作者</th><th className="col-topic">主题</th>{tags&&<th className="col-tags">标签</th>}{publication&&<th className="publication-details">出版信息</th>}<th className="col-format">格式</th><th className="col-state">{filter==='reading'?'阅读进度':'状态'}</th><th>{managing?"选择":"操作"}</th></tr></thead>
      <tbody>{visible.items.map(b=><tr onContextMenu={e=>void bookMenu(e,b)} data-select-id={b.id} data-picked={selectedIds.has(b.id)} key={b.id}>
       <td><div className="shelf-table-title">
        {managing&&<label className="book-select" title={'选择 '+b.title}><input aria-label={'选择 '+b.title} type="checkbox" checked={selectedIds.has(b.id)} onChange={e=>choose(b.id,e.currentTarget.checked)}/></label>}
        {ranks&&<span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span>}
        <a tabIndex={managing?-1:undefined} className="library-list-book" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)}>
         <div className="library-list-cover" aria-hidden="true"><Cover book={b} small/></div><span title={b.title}>{b.title}</span>
        </a>
       </div></td>
       <td>{b.author||'—'}</td><td className="col-topic"><button className="text-button" onClick={()=>navigate(b.topic||'待分类',facet)}>{b.topic||'待分类'}</button></td>{tags&&<td className="col-tags"><FacetLinks book={b} kind="tag" onPick={chooseFacet}/></td>}
       {publication&&<td className="publication-details">{[b.publisher,b.year,b.print_pages?b.print_pages+' 页':null].filter(Boolean).join(' · ')||'—'}</td>}
       <td className="col-format"><span>{[...new Set(b.versions.map(v=>v.format.toUpperCase()))].join(' / ')}</span></td>
       <td className="col-state">{b.status==='reading'?<ReadingMeter book={b}/>:statusNames[b.status]}</td>
       <td>{managing?(selectedIds.has(b.id)?"已选":"未选"):<button onClick={()=>open(b)}><BookOpen size={16}/>{readLabel(b)}</button>}</td>
      </tr>)}</tbody>
     </table>
    </div>}
   <LibraryPager range={visible} onPage={changePage} onSize={setPageSize}/></section>}{editingOrder&&shelf&&<Suspense fallback={<Loading/>}><ShelfOrderEditor key={shelf.id} shelf={shelf} books={books} statusNames={statusNames} onSaved={saved=>{onShelfChange(saved);setSort('recent');setPage(1);setEditingOrder(false);notify('阅读顺序已保存');}} onClose={()=>setEditingOrder(false)}/></Suspense>}{choosing&&shelf&&<AddExistingToShelf shelf={shelf} onSaved={onRefresh} onClose={()=>setChoosing(false)}/>} {adding&&<AddToShelf books={selected.map(id=>({id}))} shelves={shelves} onSaved={onRefresh} onClose={()=>setAdding(false)}/>}</section>;
}
function ReadingMeter({book}:{book:Book}){
 const value=Math.min(100,Math.max(0,Math.round((book.progress?.position.fraction??0)*100)));
 return <div className="reading-meter"><progress value={value} max={100} aria-label={book.title+'的阅读进度'}/>{value}%</div>;
}
export function BookDetail({recent,bellRef,onUpload,book,shelves,onRefresh,onCoverChange,shelf,returnTo,returnLabel}:{recent:Book[];bellRef:BellRef;onUpload:()=>void;returnTo:string;returnLabel:string;book:Book;shelves:Shelf[];onRefresh:()=>void;onCoverChange:(id:string,cover:BookCover)=>void;shelf?:Shelf}){
 const [editing,setEditing]=useState(false);
 const [search,setSearch]=useState('');
 const others=desktop?[]:inProgressReading(recent).filter(item=>item.id!==book.id).slice(0,2);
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
  {!desktop&&<WebHeading search={search} setSearch={setSearch} bellRef={bellRef} onUpload={admin?onUpload:undefined}
   onSubmit={()=>go('/library?view=all&find='+encodeURIComponent(search.trim()))}>
   <nav className="book-detail-path" aria-label="图书位置">
    <a href={'#'+returnTo}><ArrowLeft size={17} aria-hidden="true"/>{returnLabel}</a>
    {shelf&&<span>{shelf.name}</span>}<ChevronRight size={14}/>图书详情
   </nav>
  </WebHeading>}
  <div className="book-detail-summary">
   <div className="book-detail-cover">
    <Cover book={book}/>
    {admin&&!book.removed&&<button className="book-detail-edit-cover" aria-label="编辑封面" title="编辑封面" onClick={()=>setEditingCover(true)}><Pencil size={15} aria-hidden="true"/></button>}
   </div>
   <div className="book-detail-identity">
    <div className="book-detail-labels">
     <span className="book-detail-state" data-status={book.status}>{statusNames[book.status]||'待读'}</span>
     {book.topic&&<button className="text-button" onClick={()=>go('/library?view=all&topic='+encodeURIComponent(book.topic!))}>{book.topic}</button>}
     {formats.map(format=><span key={format}>{format}</span>)}
     {!!(pdf?.pages||book.print_pages)&&<small>{pdf?.pages||book.print_pages} 页</small>}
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
    <DetailButtons includeMore actions={{
     favorite:<button aria-pressed={book.favorite} onClick={()=>run(api('/books/'+book.id,'PATCH',{favorite:!book.favorite}).then(onRefresh))}>
      <Heart size={17} fill={book.favorite?'currentColor':'none'}/>{book.favorite?'已收藏':'收藏'}</button>,
     shelf:<button onClick={()=>setAdding(true)}><ListPlus size={18}/>加入书单</button>,
     edit:admin&&<button onClick={()=>setEditing(true)}><Pencil size={16}/>编辑资料</button>,
     remove:admin&&<BookRemovalAction ids={[book.id]} removed={!!book.removed} onDone={()=>{onRefresh();go('/library');}}/>,
     share:<ShareTitle title={book.title} author={book.author}/>,
     status:<select aria-label="阅读状态" value={book.status} onChange={e=>run(api('/books/'+book.id,'PATCH',{status:e.target.value}).then(onRefresh))}>
       {Object.entries(statusNames).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>
    }}/>
   </div>
  </div>

  <div className="tabs book-detail-tabs" role="group" aria-label="阅读资料">
   {([['overview','概览',LayoutGrid],['chapters','目录',List],['notes','笔记',NotebookPen],
    ['statistics','阅读统计',ChartNoAxesColumn],['versions','文件版本',FileText]] as const).map(([id,label,Icon])=>
    (id!=='chapters'||active)&&<button key={id} aria-pressed={tab===id} className={tab===id?'selected':''} onClick={()=>setTab(id)}><Icon size={16}/>{label}</button>)}
  </div>
  {tab==='overview'&&<div className="detail-overview">
   <div>
  <section className="book-detail-history" aria-labelledby="book-history-title">
   <div className="book-detail-section-head"><h2 id="book-history-title">阅读记录</h2><span>{desktop?'本机':'NAS'} 累计</span></div>
   <dl className="book-detail-metrics">
    {metrics.map(({label,value,hint})=><div key={label}><dt>{label}</dt><dd>{hint?'—':value}</dd>{hint&&<dd className="book-detail-metric-note">{hint}</dd>}</div>)}
   </dl>
  </section>

  {admin&&!book.removed&&<BookTopicPicker key={book.id} current={book.topic}
   onAssign={async topic=>{
    await api('/books/'+book.id,'PATCH',{topic});
    await onRefresh();
    notify('已归入「'+(topic||'待分类')+'」');
   }}/>}
  <section className="book-detail-metadata" aria-labelledby="publication-title">
   <div className="book-detail-section-head">
    <h2 id="publication-title">出版与版本</h2>
    {admin&&<button className="text-button" onClick={()=>setEditing(true)}><Pencil size={15}/>编辑资料</button>}
   </div>
   <dl className="book-detail-facts">
    {(!admin||book.removed)&&book.topic&&<div><dt>主分类</dt><dd><a href={'#'+topicLink(book.topic)}>{book.topic}</a></dd></div>}
    {book.publisher&&<div><dt>出版社</dt><dd><FacetLinks book={book} kind="publisher" onPick={browse}/></dd></div>}
    {book.year&&<div><dt>出版年份</dt><dd>{book.year}</dd></div>}
    {!!pdf?.pages&&<div><dt>PDF 页数</dt><dd>{pdf.pages}</dd></div>}
    {!!book.print_pages&&<div><dt>纸书页数</dt><dd>{book.print_pages}</dd></div>}
    {book.isbn&&<div><dt>ISBN</dt><dd>{book.isbn}</dd></div>}
    {book.series&&<div><dt>系列</dt><dd>{book.series}</dd></div>}
    {!book.publisher&&!book.year&&!pdf?.pages&&!book.print_pages&&!book.isbn&&!book.series&&<div><dt>文件格式</dt><dd>{formats.join(' / ')||'—'}</dd></div>}
   </dl>
   {!!book.tags.length&&<p className="metadata-tags"><FacetLinks book={book} kind="tag" onPick={browse}/></p>}
   {!!book.description&&<div><h3>简介</h3><p className="metadata-description">{book.description}</p></div>}
  </section>

   </div>
   <div>
    {!!others.length&&<section className="other-reading">
     <h3>同时在读<a href="#/library/reading">全部在读<ChevronRight size={14}/></a></h3>
     {others.map(item=><a key={item.id} href={'#/book/'+item.id}>
      <Cover book={item} small/><div><strong>{item.title}</strong><p>{item.author}</p><ReadingMeter book={item}/></div><ChevronRight size={16}/>
     </a>)}
    </section>}
    <BookCompanion book={book} shelves={shelves}/>
   </div>
  </div>}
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
