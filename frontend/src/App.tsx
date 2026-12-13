import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {BookOpen,NotebookPen,ChartNoAxesCombined,Settings as SettingsIcon,Plus,Menu,X,LibraryBig} from 'lucide-react';
import {api,go,notify,readBook,type Book,type Shelf} from './api';
import Library,{BookDetail,AddToShelf} from './Library';
import {ReadingNavigation,ShelfNavigation,SidebarTools} from './LibraryNavigation';
import NavGlyph from './NavGlyph';
import {Empty,Loading,Dialog} from './components';
import PageBoundary from './PageBoundary';
import ShelfManager from './ShelfManager';
import {nextReadingBook} from './shelfReadingOrder';
const Reader=lazy(()=>import('./Reader'));const Notes=lazy(()=>import('./Notes'));const Settings=lazy(()=>import('./Settings'));
const Statistics=lazy(()=>import('./Statistics'));
import type {UploadBatch} from './TaskPage';
const TaskPage=lazy(()=>import('./TaskPage'));
const ShelfDetailPage=lazy(()=>import('./ShelfDetailPage'));
const WishlistPage=lazy(()=>import('./WishlistPage'));
export default function App(){const [auth,setAuth]=useState<{needs_setup:boolean;authenticated:boolean}>();const [books,setBooks]=useState<Book[]>([]);const [wishCount,setWishCount]=useState(0);const [counts,setCounts]=useState({books:0,files:0,archives:0});const [shelves,setShelves]=useState<Shelf[]>([]);const [hash,setHash]=useState(location.hash.slice(1)||'/library');const [toast,setToast]=useState('');const [loading,setLoading]=useState(true);const [connectionError,setConnectionError]=useState('');const [navOpen,setNavOpen]=useState(false);const [uploading,setUploading]=useState(''),[uploadRevision,setUploadRevision]=useState(0);const [newShelf,setNewShelf]=useState(false);const [localToken,setLocalToken]=useState('');const [confirmation,setConfirmation]=useState<{message:string;resolve:(value:boolean)=>void}|null>(null);const uploadTarget=useRef<{id:string;name:string}|null>(null);const file=useRef<HTMLInputElement>(null);const path=hash.split('?')[0].split('/');const taskRoute=path[1]==='settings'&&path[2]==='tasks';
 const checkAuth=()=>api('/auth/status').then(async state=>{setAuth(state);if(state.needs_setup&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)){try{const local=await api('/auth/local-setup-code');setLocalToken(local.token);}catch{setLocalToken('');}}}).catch(e=>{setConnectionError(e.message);setLoading(false);});
 const refresh=async()=>{try{const [library,s]=await Promise.all([api<{books:Book[];counts:typeof counts;wish_pending?:number}>('/books?include_removed=true'),api<Shelf[]>('/shelves')]);setBooks(library.books);setCounts(library.counts);setWishCount(library.wish_pending??0);setShelves(s);setConnectionError('');}catch(e){setConnectionError((e as Error).message);}finally{setLoading(false);}};
 useEffect(()=>{const handler=(e:Event)=>setConfirmation((e as CustomEvent).detail);window.addEventListener('reader-confirm',handler);return()=>window.removeEventListener('reader-confirm',handler);},[]);
 useEffect(()=>{void checkAuth();const h=()=>{setHash(location.hash.slice(1)||'/library');setNavOpen(false);};const t=(e:Event)=>setToast((e as CustomEvent).detail);const a=()=>void checkAuth();window.addEventListener('hashchange',h);window.addEventListener('reader-toast',t);window.addEventListener('reader-auth',a);return()=>{window.removeEventListener('hashchange',h);window.removeEventListener('reader-toast',t);window.removeEventListener('reader-auth',a);};},[]);
 useEffect(()=>{if(auth?.authenticated&&!taskRoute)void refresh();else if(auth)setLoading(false);},[auth?.authenticated,taskRoute]);useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),5000);return()=>clearTimeout(t);},[toast]);
 const [uploadBatch,setUploadBatch]=useState<UploadBatch>(),uploadLock=useRef(false);
 const chooseUpload=()=>{if(uploadLock.current)return;const shelf=path[1]==='library'?shelves.find(s=>s.id===path[2]):undefined;uploadTarget.current=shelf?{id:shelf.id,name:shelf.name}:null;if(file.current){file.current.accept=shelf?'.pdf,.epub,.txt,.md,.markdown':'.pdf,.epub,.txt,.md,.markdown,.zip';file.current.click();}};
 const upload=async(files:File[])=>{
  if(!files.length||uploadLock.current)return;
  uploadLock.current=true;
  const target=uploadTarget.current;uploadTarget.current=null;
  const shelved=new Set<string>();
  const batch:UploadBatch={total:files.length,processed:0,added:0,reused:0,archives:0,review:0,issues:[]};
  const publish=()=>setUploadBatch({...batch,issues:[...batch.issues]});
  const issue=(file:string,reason:string)=>{batch.review++;if(batch.issues.length<20)batch.issues.push({file,reason});};
  publish();
  try{
   for(const [index,f] of files.entries()){
    setUploading('正在导入 '+(index+1)+' / '+files.length+'：'+f.name);
    try{
     const body=new FormData();body.append('file',f);if(target)body.append('shelf_id',target.id);
     const result=await api('/upload','POST',body);
     if(target&&result.shelf_id===target.id)shelved.add(result.id);
     if(result.archive)batch.archives++;
     else if(result.upload_outcome==='unchanged'||result.upload_outcome==='relinked')batch.reused++;
     else if(result.upload_outcome!=='failed')batch.added++;
     const reason=[result.upload_outcome==='failed'?'文件已收录，但正文无法解析。':'',result.warning].filter(Boolean).join(' ');
     if(reason)issue(f.name,reason);
    }catch(error){issue(f.name,(error as Error).message);}
    batch.processed++;publish();
   }
   const summary=target&&shelved.size?`已加入“${target.name}” ${shelved.size} 本`:`已处理 ${files.length} 个文件，新增 ${batch.added}，复用 ${batch.reused}${batch.archives?'，归档 '+batch.archives:''}`;
   const problems=batch.review?`；${batch.review} 项需检查，可在「书籍导入」查看`:'';
   notify(summary+problems);
  }finally{uploadLock.current=false;setUploading('');setUploadRevision(value=>value+1);void refresh();}
 };

 const current=books.find(b=>b.id===path[2]);const visibleBooks=books.filter(b=>!b.removed);const removedBooks=books.filter(b=>b.removed);const shelfCount=(s:Shelf)=>s.book_ids.length;
 const primary=[{id:'library',name:'书库',icon:BookOpen,tone:'library'},{id:'notes',name:'笔记',icon:NotebookPen,tone:'notes'},{id:'statistics',name:'统计',icon:ChartNoAxesCombined,tone:'stats'}] as const;
 const mobileLinks=[primary[0],{id:'shelves',name:'书单',icon:LibraryBig,tone:'shelves' as const},...primary.slice(1),{id:'settings',name:'设置',icon:SettingsIcon,tone:'settings' as const}];
 const isReader=path[1]==='read';
 const requestedShelf=isReader||path[1]==='book'?new URLSearchParams(hash.split('?')[1]||'').get('shelf'):null;
 const readingShelf=requestedShelf&&current&&!current.removed?shelves.find(s=>s.id===requestedShelf&&s.book_ids.includes(current.id)):undefined;
 const libraryFilter=path[1]==='library'?path[2]:undefined;
 const selectedShelf=readingShelf?.id??libraryFilter;
 const customShelf=libraryFilter?shelves.find(s=>s.id===libraryFilter):undefined;
 const updateShelf=(saved:Shelf)=>setShelves(list=>list.map(item=>item.id===saved.id?saved:item));
 const libraryHome=path[1]==='library'&&(!libraryFilter||libraryFilter==='all')||path[1]==='book'&&!readingShelf;
 const mobileSection=readingShelf||shelves.some(s=>s.id===libraryFilter)?'shelves':path[1]==='book'?'library':path[1];
 const next=isReader&&readingShelf&&current?nextReadingBook(readingShelf.book_ids,current.id,books):undefined;
 const shelfReading=readingShelf?{name:readingShelf.name,next:next?{title:next.book.title,position:next.position,open:()=>readBook(next.book,readingShelf.id)}:undefined}:undefined;
 if(!auth)return <main className="auth-page"><Loading/>{connectionError&&<p role="alert" className="error">{connectionError}<button onClick={()=>void checkAuth()}>重试连接</button></p>}</main>;
 if(!auth.authenticated)return <main className="auth-page"><div className="auth-brand"><BookOpen size={28}/><strong>NAS 书库</strong></div><h1>{auth.needs_setup?'建立你的私人书库':'欢迎回来'}</h1><p className="muted">书籍、阅读记录与想法，保存在自己的 NAS。</p><form onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api('/auth/'+(auth.needs_setup?'setup':'login'),'POST',{token:localToken||f.get('token'),password:f.get('password')});await checkAuth();}catch(e){notify((e as Error).message);}}}>{auth.needs_setup&&!localToken&&<label>首次设置码<input name="token" required autoComplete="off"/><small>从数据目录的 setup-token.txt 读取，仅首次设置使用。</small></label>}{auth.needs_setup&&localToken&&<p className="local-setup-ready">已验证本机访问，直接设置管理员密码即可。</p>}<label>{auth.needs_setup?'设置管理员密码':'管理员密码'}<input name="password" type="password" autoComplete={auth.needs_setup?'new-password':'current-password'} minLength={auth.needs_setup?12:undefined} required/>{auth.needs_setup&&<small>至少 12 个字符，支持密码管理器。</small>}</label><button className="primary">{auth.needs_setup?'创建书库':'登录书库'}</button></form>{toast&&<p className="error" role="alert">{toast}</p>}</main>;
 return <><input type="file" hidden multiple ref={file} accept=".pdf,.epub,.txt,.md,.markdown,.zip" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void upload(files);}}/>{isReader?<PageBoundary resetKey={hash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>{current?<Reader key={path[3]} book={current} versionId={path[3]||current.versions[0]?.id||''} shelfReading={shelfReading} onExit={()=>go('/library'+(readingShelf?'/'+readingShelf.id:''))} onChange={()=>void refresh()}/>:loading?<Loading/>:<Empty title="图书暂不可用"><button onClick={()=>go('/library')}>返回书库</button></Empty>}</Suspense></PageBoundary>:taskRoute?<PageBoundary resetKey={hash} onLibrary={()=>go('/settings')}><Suspense fallback={<Loading/>}><TaskPage onUpload={chooseUpload} uploading={uploading} uploadRevision={uploadRevision} batch={uploadBatch}/></Suspense></PageBoundary>:<div className="app-shell"><header className="mobile-header"><button className="icon-button" aria-label="展开导航" onClick={()=>setNavOpen(!navOpen)}><NavGlyph icon={Menu} tone="neutral"/></button><strong>NAS 书库</strong><button className="icon-button" aria-label="添加书籍" onClick={chooseUpload}><NavGlyph icon={Plus} tone="library"/></button></header><aside className={'sidebar '+(navOpen?'open':'')}><a className="brand" href="#/library"><NavGlyph icon={BookOpen} tone="library"/><strong>NAS 书库</strong></a><nav className="sidebar-main" aria-label="主导航">{primary.map(({id,name,icon:Icon,tone})=>{const active=id==='library'?libraryHome:path[1]===id;return <a key={id} href={'#/'+id} className={active?'active':undefined} aria-current={active?'page':undefined}><NavGlyph icon={Icon} tone={tone}/><span>{name}</span>{id==='library'&&<small>{counts.books}</small>}</a>;})}</nav><ReadingNavigation books={visibleBooks} filter={libraryFilter} wishlist={path[1]==='wishlist'} wishCount={wishCount}/><ShelfNavigation shelves={shelves} filter={selectedShelf} managing={path[1]==='shelves'} count={shelfCount} onCreate={()=>setNewShelf(true)}/><SidebarTools removed={removedBooks.length} showRemoved={path[1]==='library'&&path[2]==='removed'} settings={path[1]==='settings'}/></aside>{navOpen&&<button className="nav-scrim" aria-label="关闭导航" onClick={()=>setNavOpen(false)}/>}<main className="main-content">{connectionError&&<div className="connection-error" role="alert">{connectionError}<button onClick={()=>void refresh()}>重试</button></div>}{uploading&&<div className="upload-state" role="status">{uploading}</div>}<PageBoundary resetKey={hash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>{loading?<Loading/>:path[1]==='book'?(current?<BookDetail key={current.id} book={current} shelf={readingShelf} shelves={shelves} onRefresh={()=>void refresh()} onCoverChange={(id,cover)=>setBooks(list=>list.map(book=>book.id===id?{...book,cover}:book))}/>:<Empty title="图书不存在"><button onClick={()=>go('/library')}>返回书库</button></Empty>):path[1]==='wishlist'?<WishlistPage onCount={setWishCount} count={wishCount}/>:path[1]==='notes'?<Notes books={books}/>:path[1]==='statistics'?<Statistics counts={counts}/>:path[1]==='settings'?<Settings route={path[2]} books={books} onRefresh={()=>void refresh()} onLogout={()=>void checkAuth()}/>:path[1]==='shelves'?<ShelfManager shelves={shelves} count={shelfCount} onCreate={()=>setNewShelf(true)} onRefresh={refresh} onChange={setShelves}/>:customShelf?<ShelfDetailPage key={customShelf.id} shelf={customShelf} books={visibleBooks} onChange={updateShelf} onRefresh={()=>void refresh()} onUpload={chooseUpload}/>:<Library books={path[2]==='removed'?removedBooks:visibleBooks} counts={counts} shelves={shelves} filter={path[2]||'all'} onRefresh={()=>void refresh()} onUpload={chooseUpload} onShelfChange={saved=>{setShelves(list=>list.map(item=>item.id===saved.id?saved:item));void refresh();}}/>}</Suspense></PageBoundary></main><nav className="bottom-nav" aria-label="手机主导航">{mobileLinks.map(({id,name,icon:Icon,tone})=><a key={id} href={'#/'+id} className={mobileSection===id?'active':undefined} aria-current={mobileSection===id?'page':undefined}><NavGlyph icon={Icon} tone={tone}/><span>{name}</span></a>)}</nav></div>}{newShelf&&<AddToShelf books={[]} shelves={[]} onSaved={()=>void refresh()} onClose={()=>setNewShelf(false)}/>} {confirmation&&<Dialog title="确认操作" onClose={()=>{confirmation.resolve(false);setConfirmation(null);}}><p>{confirmation.message}</p><div className="row"><button onClick={()=>{confirmation.resolve(false);setConfirmation(null);}}>取消</button><button className="primary" onClick={()=>{confirmation.resolve(true);setConfirmation(null);}}>确认操作</button></div></Dialog>} {toast&&<div className="toast" role="status">{toast}<button aria-label="关闭提示" onClick={()=>setToast('')}><X size={16}/></button></div>}</>;
}
