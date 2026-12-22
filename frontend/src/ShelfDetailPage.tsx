import {ToolbarSearch} from './DesktopBar';
import {desktop} from './desktop';
import {useMenuDismiss} from './useMenuDismiss';
import {useAdmin} from './account';
import {lazy,Suspense,useDeferredValue,useMemo,useState} from 'react';
import {ArrowLeft,BookOpen,Ellipsis,ListOrdered,Minus,Plus,Search,Upload} from 'lucide-react';
import {api,go,askConfirm,notify,readBook,shelfContextQuery,type Book,type Shelf} from './api';
import {Cover,Empty,Loading} from './components';
import AddExistingToShelf from './AddExistingToShelf';
import LibraryPager from './LibraryPager';
import {libraryPage} from './libraryPagination';
import {matchesCatalog} from './catalogFacets';
import './shelfCollections.css';

const ShelfOrderEditor=lazy(()=>import('./ShelfOrderEditor'));
const states=[['all','全部'],['reading','在读'],['to_read','待读'],['finished','已读'],['unavailable','不可用']] as const;
type Filter=typeof states[number][0];
const names:Record<string,string>={to_read:'待读',reading:'在读',finished:'已读',unavailable:'不可用'};
const versionFor=(book?:Book)=>book?.versions.find(v=>v.available&&v.id===book.progress?.version_id)
 ??book?.versions.find(v=>v.available);
const readLabel=(book:Book)=>book.status==='finished'?'重新阅读':book.status==='reading'||book.progress?'继续阅读':'打开本书';

type Props={shelf:Shelf;books:Book[];onChange:(shelf:Shelf)=>void;onRefresh:()=>void;onUpload:()=>void};
export default function ShelfDetailPage({shelf,books,onChange,onRefresh,onUpload}:Props){
 const admin=useAdmin();
 const [query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('all'),[page,setPage]=useState(1),[pageSize,setSize]=useState(24);
 const [managing,setManaging]=useState(false),[selected,setSelected]=useState<string[]>([]),[menu,setMenu]=useState<string>();
 const actions=useMenuDismiss(menu!==undefined,()=>setMenu(current=>current===menu?undefined:current));
 const [hideRead,setHideRead]=useState(false);
 const [adding,setAdding]=useState(false),[sorting,setSorting]=useState(false),[busy,setBusy]=useState(false);
 const search=useDeferredValue(query.trim());
 const members=useMemo(()=>{
  const index=new Map(books.filter(book=>!book.removed).map(book=>[book.id,book]));
  return shelf.book_ids.map((id,i)=>{
   const book=index.get(id),version=versionFor(book);
   return {id,rank:i+1,book,version,status:version?book?.status??'to_read':'unavailable'};
  });
 },[books,shelf.book_ids]);
 const tally:Record<string,number>={all:members.length};
 for(const row of members)tally[row.status]=(tally[row.status]??0)+1;
 const resume=members.filter(row=>row.status==='reading'&&row.book&&row.version)
  .sort((a,b)=>(b.book?.progress?.updated??'').localeCompare(a.book?.progress?.updated??''))[0];
 const ordered=members.filter(row=>row.book).sort((a,b)=>Number(a.status==='finished')-Number(b.status==='finished'));
 let cursor=0;
 const results=members.map(row=>row.book?ordered[cursor++]:row).filter(row=>(filter==='all'?(!hideRead||row.status!=='finished'||managing):filter===row.status)&&(!search||!!row.book&&matchesCatalog(row.book,search,null)));
 const visible=libraryPage(results,page,pageSize);
 const picked=new Set(selected.filter(id=>shelf.book_ids.includes(id)));
 const visibleIds=visible.items.map(row=>row.id),allPicked=visibleIds.length>0&&visibleIds.every(id=>picked.has(id));
 const toggle=(id:string)=>setSelected(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);
 const remove=async(ids:string[],title?:string)=>{
  if(busy||!ids.length||ids.length>500)return;
  setMenu(undefined);
  if(!await askConfirm(`${title?`将《${title}》`:`将选中的 ${ids.length} 项`}从「${shelf.name}」移出？图书、笔记和阅读记录会保留。`))return;
  setBusy(true);
  try{
   const saved=await api<Shelf>(`/shelves/${shelf.id}/books/remove`,'POST',{book_ids:ids});
   onChange(saved);setSelected(current=>current.filter(id=>!ids.includes(id)));
   notify(ids.length===1?'已从此书单移出':`已从此书单移出 ${ids.length} 项`);
  }catch(error){notify((error as Error).message);onRefresh();}
  finally{setBusy(false);}
 };
 const resetView=()=>{setPage(1);setSelected([]);setMenu(undefined);};
 const open=(book:Book,vid:string)=>readBook(book,shelf.id,vid,book.status==='finished');
 return <section className="page shelf-detail-page">
  <a className="collection-back" href="#/shelves"><ArrowLeft size={17} aria-hidden="true"/>我的书单</a>
  <div className="collection-heading">
   <div><h1>{shelf.name}</h1>
    <p>{tally.all} 本 <span aria-hidden="true">·</span> {tally.reading??0} 本在读 <span aria-hidden="true">·</span> {tally.finished??0} 本已读</p></div>
   <div className="collection-heading-actions">
    <button className="primary" type="button" onClick={()=>setAdding(true)}><Plus size={17} aria-hidden="true"/>从书库添加</button>
    {admin&&!desktop&&<button type="button" onClick={onUpload}><Upload size={16} aria-hidden="true"/>{desktop?'导入图书':'上传图书'}</button>}
   </div>
  </div>
  {!managing&&resume?.book&&resume.version&&<section className="collection-resume" aria-label="继续阅读">
   <div className="collection-cover"><Cover book={resume.book} small/></div>
   <div><h2><a href={'#/book/'+resume.id+shelfContextQuery(shelf.id)}>{resume.book.title}</a></h2><p>{resume.book.author||'在读图书'}　{Math.round((resume.book.progress?.position.fraction??0)*100)}%</p></div>
   <button type="button" className="primary" onClick={()=>open(resume.book!,resume.version!.id)}><BookOpen size={16} aria-hidden="true"/>继续阅读</button>
  </section>}
  {!!tally.unavailable&&<p className="shelf-issue">有 {tally.unavailable} 本暂不可读。 <a href="#/settings/catalog">检查目录与导入</a></p>}
  <section className="collection-members"  aria-labelledby="collection-members-title">
   <div className="collection-member-heading"><h2 id="collection-members-title">书单图书</h2>
    {members.length>0&&<div className="collection-toolbar">
     {!!tally.finished&&!managing&&filter==='all'&&<button aria-pressed={hideRead} onClick={()=>{setHideRead(!hideRead);resetView();}}>{hideRead?'展开已读':'收起已读（置底）'}</button>}
     {members.filter(row=>row.book).length>1&&<button type="button" onClick={()=>setSorting(true)} disabled={busy}><ListOrdered size={17} aria-hidden="true"/>调整顺序</button>}
     <button type="button" onClick={()=>{setManaging(v=>!v);setMenu(undefined);setSelected([]);}} disabled={busy} aria-pressed={managing}>{managing?'完成管理':'管理书目'}</button>
    </div>}
   </div>
   {members.length>0&&<>
    <div className="collection-controls">
     <div className="collection-filters" role="group" aria-label="阅读状态">{states.map(([key,label])=><button key={key} type="button" aria-pressed={filter===key} onClick={()=>{setFilter(key);resetView();}}>{label} <small>{tally[key]??0}</small></button>)}</div>
     <ToolbarSearch><label className="collection-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索此书单" placeholder="搜索此书单" value={query} onChange={e=>{setQuery(e.target.value);resetView();}}/></label></ToolbarSearch>
     {desktop&&query.trim()&&<button className="text-button" onClick={()=>go('/library?view=all&find='+encodeURIComponent(query.trim()))}>搜索全部书库</button>}
    </div>
    {managing&&<div className="collection-bulk" aria-label="批量管理">
     <button type="button" disabled={!visibleIds.length||busy} onClick={()=>setSelected(current=>allPicked?current.filter(id=>!visibleIds.includes(id)):[...new Set([...current,...visibleIds])])}>{allPicked?'取消本页全选':'全选本页'}</button>
     <span role="status">已选 {picked.size} 项{picked.size>500?'，单次最多移出 500 项':''}</span>
     <button type="button" className="collection-remove" disabled={!picked.size||picked.size>500||busy} onClick={()=>void remove([...picked])}><Minus size={16} aria-hidden="true"/>从此书单移出</button>
    </div>}
   </>}
   {visible.items.length>0?<ol className="collection-book-list" aria-busy={busy}>
    {visible.items.map(({id,rank,book,version,status})=>{
     const title=book?.title??'书库中缺少此书',raw=book?.progress?.position.fraction,percent=typeof raw==='number'&&Number.isFinite(raw)?Math.min(100,Math.max(0,Math.round(raw*100))):undefined;
     return <li key={id} className="collection-book-row">
      {managing?<input type="checkbox" checked={picked.has(id)} disabled={busy} aria-label={'选择 '+title} onChange={()=>toggle(id)}/>:<span className="collection-ordinal" aria-label={`书单第 ${rank} 位`}>{rank}</span>}
      <div className="collection-cover" aria-hidden="true">{book?<Cover book={book} small/>:<BookOpen size={19}/>}</div>
      <div className="collection-book-title">
       {book?<a href={'#/book/'+book.id+shelfContextQuery(shelf.id)}>{title}</a>:<strong>{title}</strong>}
       <p>{[book?.author,!book?'需重新关联':!version?'未找到可读原件':undefined].filter(Boolean).join(' · ')||''}</p>
      </div>
      <div className="collection-book-state"><span data-state={status}>{names[status]??'待读'}</span>{status==='reading'&&percent!==undefined&&<span className="shelf-percent"><progress aria-label={title+' 阅读进度'} value={percent} max={100}/>{percent}%</span>}</div>
      {!managing&&<div className="collection-book-actions">
       <button type="button" disabled={!book||!version} onClick={()=>book&&version&&open(book,version.id)}>{book?readLabel(book):'打开本书'}</button>
       <div className="collection-row-menu">
        <button ref={menu===id?actions.trigger:null} type="button" className="icon-button" aria-label={'更多：'+title} aria-expanded={menu===id} disabled={busy} onClick={()=>setMenu(menu===id?undefined:id)}><Ellipsis size={19} aria-hidden="true"/></button>
        {menu===id&&<div ref={actions.panel} className="collection-menu"><button type="button" className="collection-remove" onClick={()=>void remove([id],title)}><Minus size={16} aria-hidden="true"/>从此书单移出</button></div>}
       </div>
      </div>}
     </li>;
    })}
   </ol>:<Empty title={members.length?'没有符合条件的图书':'这份书单还没有图书'}>
    {members.length?<button type="button" onClick={()=>{setFilter('all');setQuery('');resetView();}}>清除筛选</button>:<p>从书库挑选图书，或添加新文件。</p>}
   </Empty>}
   <LibraryPager range={visible} onPage={setPage} onSize={n=>{setSize(n);setPage(1);}}/>
  </section>
  {adding&&<AddExistingToShelf shelf={shelf} onSaved={onRefresh} onClose={()=>setAdding(false)}/>}
  {sorting&&<Suspense fallback={<Loading/>}><ShelfOrderEditor shelf={shelf} books={books} statusNames={names} onSaved={value=>{onChange(value);setSorting(false);notify('书单顺序已保存');}} onClose={()=>setSorting(false)}/></Suspense>}
 </section>;
}
