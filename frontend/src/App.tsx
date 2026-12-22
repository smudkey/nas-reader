import {desktop,productName,preferencesWindow} from './desktop';
import DesktopBar from './DesktopBar';
import MessageCenter from './MessageCenter';
import {LibraryPreviewContext} from './HomeEditor';
import {InterfaceContext,useInterfaceState} from './interfaceState';
import {homeKey} from './homeLayout';
import {Heart,Sparkles,Bookmark} from 'lucide-react';
import {BoardContext,emptyBoard,type Board} from './ReadingHome';
import {TopicNavigation} from './TopicTools';
import {BackupProvider} from './BackupTask';
import {AccountContext,type Account} from './account';
import {pickBooks,type Counts} from './catalogPage';
import ProgressChoice from './ProgressChoice';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {BookOpen,NotebookPen,ChartNoAxesCombined,Settings as SettingsIcon,Plus,Menu,X,LibraryBig} from 'lucide-react';
import {api,go,notify,readBook,type Book,type Shelf} from './api';
import Library,{BookDetail,AddToShelf,type LibraryVisit} from './Library';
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
export default function App(){const [auth,setAuth]=useState<{needs_setup:boolean;authenticated:boolean;library?:string}&Partial<Account>>();const [books,setBooks]=useState<Book[]>([]);const [wishCount,setWishCount]=useState(0);const [counts,setCounts]=useState<Counts>({books:0,files:0,archives:0,reading:0,finished:0,to_read:0,favorite:0,removed:0,wish_pending:0});const [shelves,setShelves]=useState<Shelf[]>([]);const [hash,setHash]=useState(location.hash.slice(1)||'/library');const [toast,setToast]=useState('');const [loading,setLoading]=useState(true);const [connectionError,setConnectionError]=useState('');const [navOpen,setNavOpen]=useState(false);const [uploading,setUploading]=useState(''),[uploadRevision,setUploadRevision]=useState(0);const [newShelf,setNewShelf]=useState(false);const [localToken,setLocalToken]=useState('');const [confirmation,setConfirmation]=useState<{message:string;resolve:(value:boolean)=>void}|null>(null);const uploadTarget=useRef<{id:string;name:string}|null>(null);const file=useRef<HTMLInputElement>(null);const path=hash.split('?')[0].split('/');const admin=auth?.role==='admin';const taskRoute=!desktop&&admin&&path[1]==='settings'&&path[2]==='tasks';
 const checkAuth=()=>api('/auth/status').then(async state=>{setAuth(state);if(state.needs_setup&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)){try{const local=await api('/auth/local-setup-code');setLocalToken(local.token);}catch{setLocalToken('');}}}).catch(e=>{setConnectionError(e.message);setLoading(false);});
 const [board,setBoard]=useState(emptyBoard);
 const settings=useInterfaceState(auth?.authenticated?homeKey('web',auth.username||'admin'):'',false,
  auth?.authenticated&&!desktop?body=>api('/catalog/layout','POST',body):undefined,admin);
 const {ui}=settings;
 const routeKey=hash.split('?')[0]+(path[1]==='read'||path[1]==='book'?new URLSearchParams(hash.split('?')[1]).get('shelf')??'':'');
 const request=useRef(0),[loadedKey,setLoadedKey]=useState(''),[revision,setRevision]=useState(0);
 const [nextPosition,setNextPosition]=useState<number>();
 useEffect(()=>desktop?.subscribe(id=>{
  if(id==='preferencesClosed'){void checkAuth();void refresh();}
 }),[routeKey]);
 const [catalogView,setCatalogView]=useState(false);
 const [importOpen,setImportOpen]=useState(false);
 const source=useRef('/library');
 const previous=useRef(hash);
 const visit=useRef<LibraryVisit|null>(null);
 const currentRoute=useRef(routeKey);
 currentRoute.current=routeKey;
 const refresh=async()=>{
  // A delayed reader exit or upload must not replace the new route's data.
  if(currentRoute.current!==routeKey)return;
  const seq=++request.current;
  const here=location.hash;
  const valid=()=>seq===request.current&&currentRoute.current===routeKey&&location.hash.split('?')[0]===here.split('?')[0];
  try{
   const detail=path[1]==='book'||path[1]==='read';
   const [summary,s,book]=await Promise.all([api<Board&{recent:Book[];counts:Counts}>('/catalog/summary'),api<Shelf[]>('/shelves'),detail?api<Book>('/books/'+path[2]):undefined]);
   if(!valid())return;
   let entries=summary.recent;
   if(book){
    entries=path[1]==='book'&&!desktop?[book,...summary.recent.filter(item=>item.id!==book.id)]:[book];
    const context=s.find(item=>item.id===new URLSearchParams(hash.split('?')[1]).get('shelf'));
    if(context&&path[1]==='read'){
     const result=await api<{next?:Book;position?:number}>('/catalog/next/'+context.id+'/'+book.id);
     if(result.next)entries.push(result.next);
     if(valid())setNextPosition(result.position);
    }
   }else if(path[1]==='library'){
    const shelf=s.find(item=>item.id===path[2]);
    if(shelf)entries=await pickBooks(shelf.book_ids);
   }
   if(!valid())return;
   setBoard({topics:summary.topics,unsorted:summary.unsorted});
   setBooks(entries);setCounts(summary.counts);setWishCount(summary.counts.wish_pending);
   setShelves(s);setConnectionError('');setRevision(n=>n+1);
  }catch(e){if(valid())setConnectionError((e as Error).message);}
  finally{if(valid()){setLoading(false);setLoadedKey(routeKey);}}
 };
 const waiting=loading||loadedKey!==routeKey;
 useEffect(()=>{if(!auth?.authenticated){
   visit.current=null;setBoard(emptyBoard);setRecentUploads([]);setUploadBatch(undefined);setBooks([]);setShelves([]);setLoadedKey('');setImportOpen(false);setNewShelf(false);
  }},[auth?.authenticated]);
 useEffect(()=>{const handler=(e:Event)=>setConfirmation((e as CustomEvent).detail);window.addEventListener('reader-confirm',handler);return()=>window.removeEventListener('reader-confirm',handler);},[]);
 useEffect(()=>{void checkAuth();const h=()=>{
  const dest=location.hash.slice(1)||'/library',from=previous.current;
  if(/^\/(read|book)\//.test(dest)&&!/^\/(read|book)\//.test(from)){
   source.current=/^\/(library|notes|statistics|shelves|wishlist|settings)([/?]|$)/.test(from)?from:'/library';
  }
  previous.current=dest;setHash(dest);setNavOpen(false);setImportOpen(false);
 };const t=(e:Event)=>setToast((e as CustomEvent).detail);const a=()=>void checkAuth();window.addEventListener('hashchange',h);window.addEventListener('reader-toast',t);window.addEventListener('reader-auth',a);return()=>{window.removeEventListener('hashchange',h);window.removeEventListener('reader-toast',t);window.removeEventListener('reader-auth',a);};},[]);
 useEffect(()=>{if(auth?.authenticated&&!taskRoute)void refresh();else if(auth)setLoading(false);},[auth?.authenticated,taskRoute,routeKey]);useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),5000);return()=>clearTimeout(t);},[toast]);
 const [recentUploads,setRecentUploads]=useState<UploadBatch[]>([]);
 const [uploadBatch,setUploadBatch]=useState<UploadBatch>(),uploadLock=useRef(false);
 const chooseUpload=()=>{if(uploadLock.current)return;const shelf=path[1]==='library'?shelves.find(s=>s.id===path[2]):undefined;uploadTarget.current=shelf?{id:shelf.id,name:shelf.name}:null;if(file.current){file.current.accept=shelf?'.pdf,.epub,.txt,.md,.markdown':'.pdf,.epub,.txt,.md,.markdown,.zip';file.current.click();}};
 const upload=async(files:File[])=>{
  if(!files.length||uploadLock.current)return;
  uploadLock.current=true;
  const target=desktop?(customShelf?{id:customShelf.id,name:customShelf.name}:null):uploadTarget.current;uploadTarget.current=null;
  const shelved=new Set<string>();
  const batch:UploadBatch={started:new Date().toISOString(),total:files.length,processed:0,added:0,reused:0,archives:0,review:0,issues:[]};
  const publish=()=>setUploadBatch({...batch,issues:[...batch.issues]});
  const issue=(file:string,reason:string)=>{batch.review++;if(batch.issues.length<20)batch.issues.push({file:file.slice(0,512),reason:reason.slice(0,1200)});};
  publish();
  try{
   for(const [index,f] of files.entries()){
    setUploading('正在导入 '+(index+1)+' / '+files.length+'：'+f.name);
    try{
     if(desktop&&!/\.(pdf|epub|txt|md|markdown|zip)$/i.test(f.name))throw new Error('已跳过：格式不支持。文件夹请使用“扫描文件夹”。');
     if(desktop&&target&&/\.zip$/i.test(f.name))throw new Error('已跳过：压缩包请在总书库中导入。');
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
   const problems=batch.review?`；${batch.review} 项需检查，可在「${desktop?'设置 → 文件夹与任务':'书籍导入'}」查看`:'';
   try{await api('/jobs/uploads','POST',batch);notify(summary+problems);}
   catch{setRecentUploads(list=>[batch,...list].slice(0,10));notify(summary+'；导入汇总未写入书库，暂存于本次会话。');}
  }finally{uploadLock.current=false;setUploading('');setUploadRevision(value=>value+1);void refresh();}
 };

 const [pickedFolder,setPickedFolder]=useState('');
 const addFolder=async()=>{
  try{
   const result=await desktop?.pickDirectory();
   if(result?.error)notify(result.error);
   if(result?.path){setPickedFolder(result.path);go('/settings/catalog');}
  }catch{notify('无法打开文件夹选择器');}
 };
 const uploadTools={pickedFolder,consumeFolder:()=>setPickedFolder(''),onUpload:chooseUpload,uploadRevision,uploading,batch:uploadBatch,recentUploads};
 const current=!waiting&&books.find(b=>b.id===path[2]);const visibleBooks=books.filter(b=>!b.removed);const shelfCount=(s:Shelf)=>s.book_ids.length;
 const primary=[{id:'library',name:'书库',icon:BookOpen,tone:'library'},{id:'notes',name:'笔记',icon:NotebookPen,tone:'notes'},{id:'statistics',name:'统计',icon:ChartNoAxesCombined,tone:'stats'}] as const;
 const candidates=[
  {id:'shelves',name:'书单',icon:LibraryBig,tone:'shelves' as const},primary[1],primary[2],
  {id:'library/reading',name:'在读',icon:Bookmark,tone:'library' as const},
  {id:'library/favorite',name:'收藏',icon:Heart,tone:'favorite' as const},
  {id:'wishlist',name:'心愿单',icon:Sparkles,tone:'wish' as const}];
 const bottomId=(id:string)=>id==='stats'?'statistics':['favorite','reading'].includes(id)?'library/'+id:id;
 const mobileLinks=[primary[0],...ui.links.map(id=>candidates.find(item=>item.id===bottomId(id))!),{id:'settings',name:'设置',icon:SettingsIcon,tone:'settings' as const}];
 const isReader=path[1]==='read';
 const requestedShelf=isReader||path[1]==='book'?new URLSearchParams(hash.split('?')[1]||'').get('shelf'):null;
 const readingShelf=requestedShelf&&current&&!current.removed?shelves.find(s=>s.id===requestedShelf&&s.book_ids.includes(current.id)):undefined;
 const returnTo=readingShelf?'/library/'+readingShelf.id:source.current;
 const returnLabel=readingShelf?'返回书单':returnTo.startsWith('/notes')?'返回笔记':returnTo.startsWith('/statistics')?'返回统计':returnTo.startsWith('/settings')?'返回设置':returnTo.startsWith('/wishlist')?'返回心愿单':returnTo==='/library'?'返回书库':'返回列表';
 const [bellSlot,setBellSlot]=useState<HTMLSpanElement|null>(null);
 const libraryFilter=path[1]==='library'?path[2]:undefined;
 const selectedShelf=readingShelf?.id??libraryFilter;
 const customShelf=libraryFilter?shelves.find(s=>s.id===libraryFilter):undefined;
 const updateShelf=(saved:Shelf)=>setShelves(list=>list.map(item=>item.id===saved.id?saved:item));
 const activeTopic=path[1]==='library'?new URLSearchParams(hash.split('?')[1]).get('topic')||'':'';
 const libraryHome=path[1]==='library'&&!activeTopic&&(!libraryFilter||libraryFilter==='all')||path[1]==='book'&&!readingShelf;
 const mobileSection=path[1]==='library'&&mobileLinks.some(x=>x.id==='library/'+libraryFilter)?'library/'+libraryFilter:readingShelf||shelves.some(s=>s.id===libraryFilter)?'shelves':path[1]==='book'?'library':path[1];
 const next=isReader&&readingShelf&&current?nextReadingBook(readingShelf.book_ids,current.id,books):undefined;
 const shelfReading=readingShelf?{name:readingShelf.name,next:next?{title:next.book.title,position:nextPosition??next.position,open:()=>readBook(next.book,readingShelf.id)}:undefined}:undefined;
 const deskTasks=!!desktop&&admin&&path[1]==='settings'&&['tasks','catalog'].includes(path[2]);
 const desktopTitle=customShelf?.name||activeTopic||({
  library:({reading:'在读',finished:'已读',to_read:'待读',favorite:'收藏',removed:desktop?'已移出图书':'已移出'} as Record<string,string>)[libraryFilter||'']||'书库',
  settings:taskRoute?'书籍导入':'设置',book:current?current.title:'图书详情',statistics:'阅读统计',notes:'我的笔记',shelves:'我的书单',wishlist:'心愿单'
 } as Record<string,string>)[path[1]]||productName;
 if(!auth)return <main className="auth-page"><Loading/>{connectionError&&<p role="alert" className="error">{connectionError}<button onClick={()=>void checkAuth()}>重试连接</button></p>}</main>;
 if(!auth.authenticated)return <main className="auth-page"><div className="auth-brand"><BookOpen size={28}/><strong>{productName}{desktop&&' · Shuxiang'}</strong></div><h1>{auth.needs_setup?'建立你的私人书库':'欢迎回来'}</h1><p className="muted">书籍、阅读记录与想法，保存在{desktop?'这台电脑':'自己的 NAS'}。</p><form onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api('/auth/'+(auth.needs_setup?'setup':'login'),'POST',{username:f.get('username')||'admin',token:localToken||f.get('token'),password:f.get('password')});await checkAuth();}catch(e){notify((e as Error).message);}}}>{auth.needs_setup&&!localToken&&<label>首次设置码<input name="token" required autoComplete="off"/><small>从数据目录的 setup-token.txt 读取，仅首次设置使用。</small></label>}{auth.needs_setup&&localToken&&<p className="local-setup-ready">{desktop?'创建本机书库密码，用于保护这台电脑上的阅读记录。':'已验证本机访问，直接设置管理员密码即可。'}</p>}{!auth.needs_setup&&<label>书库账号<input name="username" autoComplete="username" defaultValue="admin" onFocus={e=>e.currentTarget.select()} required maxLength={40}/><small>{desktop?'默认管理员账户为 admin，也可以使用本机读者账户。':'原管理员账号为 admin，普通读者请填写分配的账号。'}</small></label>}<label>{auth.needs_setup?'设置管理员密码':'书库密码'}<input name="password" type="password" autoComplete={auth.needs_setup?'new-password':'current-password'} minLength={auth.needs_setup?12:undefined} required/>{auth.needs_setup&&<small>至少 12 个字符，支持密码管理器。</small>}</label><button className="primary">{auth.needs_setup?'创建书库':'登录书库'}</button></form>{toast&&<p className="error" role="alert">{toast}</p>}</main>;
 const messageScope=auth.library||auth.username||'admin';
 return <AccountContext.Provider key={auth.username} value={{username:auth.username||'admin',role:admin?'admin':'reader'}}><InterfaceContext.Provider value={settings}><BoardContext.Provider value={board}><BackupProvider admin={admin}>
 <LibraryPreviewContext.Provider value={all=><Library previewOnly query={all?'view=all':'view=home'} filter="all" counts={counts}
  books={visibleBooks} revision={revision} shelves={shelves} visit={{current:null}} onRefresh={()=>{}} onUpload={()=>{}} onShelfChange={()=>{}}/>}>
 <ProgressChoice reading={isReader} refresh={refresh}/>
 {admin&&importOpen&&<Dialog title="添加书籍" className="import-choices" onClose={()=>setImportOpen(false)}>
  <button className="primary" onClick={()=>{setImportOpen(false);chooseUpload();}}>{desktop?'导入本机文件':'从设备上传文件'}</button>
  <a href="#/settings/catalog">添加文档目录<small>{desktop?'选择这台电脑上的文件夹':'选择 NAS 已授权的文件夹'}</small></a>
  <a href="#/settings/tasks">扫描{desktop?'本机':' NAS '}目录<small>增量扫描或完整校验</small></a>
  <a href="#/settings/tasks?progress=1">查看导入进度</a>
 </Dialog>}
 {desktop&&!preferencesWindow&&<DesktopBar messageScope={messageScope} catalogView={catalogView} admin={admin} reading={isReader} hash={hash} busy={!!uploading} title={desktopTitle}
  importFiles={chooseUpload} addFolder={()=>void addFolder()} addShelf={()=>setNewShelf(true)}
  refresh={()=>void refresh()} drop={files=>void upload(files)}/>}
 <input id={desktop&&admin&&!isReader?'desktop-file-picker':undefined} type="file" hidden multiple ref={file} accept={desktop&&customShelf?".pdf,.epub,.txt,.md,.markdown":".pdf,.epub,.txt,.md,.markdown,.zip"} onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void upload(files);}}/>{isReader?<PageBoundary resetKey={hash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>{current?<Reader key={path[3]} book={current} versionId={path[3]||current.versions[0]?.id||''} shelfReading={shelfReading} returnLabel={returnLabel} onExit={()=>go(returnTo)} onChange={()=>void refresh()}/>:waiting?<Loading/>:<Empty title="图书暂不可用"><button onClick={()=>go('/library')}>返回书库</button></Empty>}</Suspense></PageBoundary>:taskRoute?<PageBoundary resetKey={hash} onLibrary={()=>go('/settings')}><Suspense fallback={<Loading/>}><TaskPage {...uploadTools}/></Suspense></PageBoundary>:<div className="app-shell" data-mode={ui.mode} data-density={ui.density}><header className="mobile-header"><button className="icon-button" aria-label="展开导航" onClick={()=>setNavOpen(!navOpen)}><NavGlyph icon={Menu} tone="neutral"/></button><strong>{path[1]==='library'&&!customShelf&&(libraryFilter||ui.mode==='classic')?(libraryFilter?desktopTitle:'我的书库'):productName}</strong><span id="mobile-messages" />{admin&&(customShelf||ui.shortcuts.includes('add'))?<button className="icon-button" aria-label="添加书籍" onClick={()=>customShelf?chooseUpload():setImportOpen(true)}><NavGlyph icon={Plus} tone="library"/></button>:<span/>}</header><aside className={'sidebar '+(navOpen?'open':'')}>{!desktop&&<div className="msg-brand"><a className="brand" href="#/library"><NavGlyph icon={BookOpen} tone="library"/><strong>{productName}</strong></a><MessageCenter toolbar={bellSlot} webHeader key={messageScope} scope={messageScope} admin={admin} home={path[1]==='library'}/></div>}<nav className="sidebar-main" aria-label="主导航">{(desktop?primary.slice(0,1):primary).filter(item=>item.id==='library'||ui.navItems.includes(item.id==='statistics'?'stats':item.id)).map(({id,name,icon:Icon,tone})=>{const active=id==='library'?libraryHome:path[1]===id;return <a key={id} href={'#/'+id} className={active?'active':undefined} aria-current={active?'page':undefined}><NavGlyph icon={Icon} tone={tone}/><span>{name}</span>{id==='library'&&<small>{counts.books}</small>}</a>;})}</nav><div className="ui-nav-scroll">
 {ui.groups.filter(id=>!ui.hiddenGroups.includes(id)).map(id=>{
  if(id==='reading'&&!ui.navItems.some(link=>['to_read','reading','finished','favorite','wishlist'].includes(link)))return null;
  const content=id==='reading'?<ReadingNavigation counts={counts} filter={libraryFilter} wishlist={path[1]==='wishlist'} wishCount={wishCount}/>:id==='topics'?<TopicNavigation active={activeTopic} refresh={refresh}/>:<ShelfNavigation shelves={shelves} filter={selectedShelf} managing={path[1]==='shelves'} count={shelfCount} onCreate={()=>setNewShelf(true)}/>;
  if(id!=='reading'||ui.mode==='classic')return <div key={id}>{content}</div>;
  return <details className="ui-nav-group" key={id} open><summary>阅读</summary>{content}</details>;
 })}
 {desktop&&ui.navItems.some(id=>id==='notes'||id==='stats')&&<section className="desk-records"><h2>阅读记录</h2><nav className="sidebar-main" aria-label="阅读记录">{primary.slice(1).filter(item=>ui.navItems.includes(item.id==='statistics'?'stats':item.id)).map(({id,name,icon:Icon,tone})=>{const active=path[1]===id;return <a key={id} href={'#/'+id} className={active?'active':undefined} aria-current={active?'page':undefined}><NavGlyph icon={Icon} tone={tone}/><span>{id==='statistics'?'阅读统计':name}</span></a>;})}</nav></section>}
 </div><SidebarTools refresh={()=>void refresh()} removed={counts.removed} showRemoved={path[1]==='library'&&path[2]==='removed'} catalog={deskTasks} settings={path[1]==='settings'}/></aside>{navOpen&&<button className="nav-scrim" aria-label="关闭导航" onClick={()=>setNavOpen(false)}/>}<main className="main-content">{connectionError&&<div className="connection-error" role="alert">{connectionError}<button onClick={()=>void refresh()}>重试</button></div>}{uploading&&!(path[1]==='settings'&&path[2]==='catalog')&&<div className="upload-state" role="status">{uploading}{desktop&&<a href="#/settings/catalog?progress=1">查看进度</a>}</div>}<PageBoundary resetKey={hash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>{waiting?<Loading/>:path[1]==='book'?(current?<BookDetail recent={visibleBooks} bellRef={setBellSlot} onUpload={()=>setImportOpen(true)} returnTo={returnTo} returnLabel={returnLabel} key={current.id} book={current} shelf={readingShelf} shelves={shelves} onRefresh={refresh} onCoverChange={(id,cover)=>setBooks(list=>list.map(book=>book.id===id?{...book,cover}:book))}/>:<Empty title="图书不存在"><button onClick={()=>go('/library')}>返回书库</button></Empty>):path[1]==='wishlist'?<WishlistPage onCount={setWishCount} count={wishCount}/>:path[1]==='notes'?<Notes/>:path[1]==='statistics'?<Statistics counts={counts}/>:path[1]==='settings'?<Settings upload={uploadTools} route={path[2]} books={books} onRefresh={()=>void refresh()} onLogout={()=>{location.hash='/library';location.reload();}}/>:path[1]==='shelves'?<ShelfManager shelves={shelves} count={shelfCount} onCreate={()=>setNewShelf(true)} onRefresh={refresh} onChange={setShelves}/>:customShelf?<ShelfDetailPage key={customShelf.id} shelf={customShelf} books={visibleBooks} onChange={updateShelf} onRefresh={()=>void refresh()} onUpload={chooseUpload}/>:<Library bellRef={setBellSlot} onCatalogView={setCatalogView} query={hash.split('?')[1]||''} visit={visit} key={libraryFilter||'all'} revision={revision} books={visibleBooks} counts={counts} shelves={shelves} filter={path[2]||'all'} onRefresh={()=>void refresh()} onUpload={desktop?chooseUpload:()=>setImportOpen(true)} onShelfChange={saved=>{setShelves(list=>list.map(item=>item.id===saved.id?saved:item));void refresh();}}/>}</Suspense></PageBoundary></main><nav className="bottom-nav" aria-label="手机主导航">{mobileLinks.map(({id,name,icon:Icon,tone})=><a key={id} href={'#/'+id} className={mobileSection===id?'active':undefined} aria-current={mobileSection===id?'page':undefined}><NavGlyph icon={Icon} tone={tone}/><span>{name}</span></a>)}</nav></div>}{newShelf&&<AddToShelf books={[]} shelves={[]} onSaved={()=>void refresh()} onClose={()=>setNewShelf(false)}/>} {confirmation&&<Dialog title="确认操作" onClose={()=>{confirmation.resolve(false);setConfirmation(null);}}><p>{confirmation.message}</p><div className="row"><button onClick={()=>{confirmation.resolve(false);setConfirmation(null);}}>取消</button><button className="primary" onClick={()=>{confirmation.resolve(true);setConfirmation(null);}}>确认操作</button></div></Dialog>} {toast&&<div className="toast" role="status">{toast}<button aria-label="关闭提示" onClick={()=>setToast('')}><X size={16}/></button></div>}</LibraryPreviewContext.Provider></BackupProvider></BoardContext.Provider></InterfaceContext.Provider></AccountContext.Provider>;
}
