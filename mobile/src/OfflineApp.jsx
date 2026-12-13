import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BookOpen,Check,ChevronLeft,ChevronRight,Download,Plus,RefreshCw,Search,Sparkles,X} from 'lucide-react';
import Reader from '@reader/Reader.tsx';
import '@reader/styles.css';
import {readLibraryView} from '@reader/libraryView.ts';
import {CatalogFacetControl} from '@reader/CatalogFacetControl.tsx';
import {matchesCatalog} from '@reader/catalogFacets.ts';
import WishlistPanel from '@reader/WishlistPanel.tsx';
import NavGlyph from '@reader/NavGlyph.tsx';
import {reconcileLocalWishes,wishlistAccess} from './mobile-wishlist.mjs';
import {addNasShelfBooks,androidReadingSpeech,androidVoiceProfiles,cachedBooks,catalog,createNasShelf,dirtyPdfText,downloadBook,offlineActive,openOnlineBook,profile,queueLocalShelfBook,refreshNasShelves,removeNasShelfBooks,readerTransport,readingAwake,readingChrome,removeBook,resolveProgress,saveBookMetadata,saveNasShelfOrder,startLocalReading,syncAfterReading,syncOffline,originalUrl} from './offline-client.mjs';
import {downloadedFor,hasChanges,preferredCopy,sourceVersion} from './offline-state.mjs';
import {getOriginal} from './offline-db.mjs';
import {collection,modePreference} from './local-collection.mjs';
import {Notes,ShelfDetail,ShelfList,Stats,shelfHref,shelfLinkId} from './LocalSections.jsx';
import ProductInfo from './ProductInfo.jsx';
import ProgressConflictPage,{ProgressConflictAlert} from './ProgressConflict.jsx';
import {progressChoiceHref,progressConflicts,readProgressChoice} from './progress-conflicts.mjs';
import {BookActions,BookDetails,BookTitle,readingLabel} from './MobileBook.jsx';
import {AddShelfBooks,NewShelf} from './MobileShelfEditor.jsx';
import {moveShelfMember} from './nas-shelves.mjs';
import {recentReading} from './recent-reading.mjs';
import {readingSummary} from './book-info.mjs';
import {invalidateTextPreparation,readerIndexStore,updateTextQueue} from './background-reflow.mjs';
import {prioritizeOcr,recognizeManually,updateOcrQueue} from './ocr-queue.mjs';
import MobileNav,{mobileSections} from './MobileNav.jsx';
import './offline.css';

const routeParams=hash=>new URLSearchParams(hash.slice(1).split('?')[0]);
const queryKey=()=>routeParams(location.hash).get('book')??'';
const readingKey=(key,note,restart=false)=>'#book='+encodeURIComponent(key)+(note?'?note='+encodeURIComponent(note):restart?'?restart=1':'');
const where=position=>position&&Number.isFinite(position.fraction)?Math.round(position.fraction*100)+'%':position&&Number.isFinite(position.section)?`第 ${position.section+1} 节`:'暂无进度';
const errorText=e=>String(e?.message||'暂时无法完成，请重试。');
const size=bytes=>bytes>=1048576?`${(bytes/1048576).toFixed(1)} MB`:bytes?`${Math.ceil(bytes/1024)} KB`:'';
const reachableFailure=error=>['network','tls','401','404'].includes(String(error?.code));
const menus=mobileSections.filter(([value])=>value!=='settings');

function LocalReader({entry,onExit,onRegisterExit}){
 const registerExitSave=useCallback(save=>onRegisterExit(entry.key,save),[entry.key,onRegisterExit]);
 const needsFile=['epub','pdf'].includes(entry.version.format);
 const transport=useMemo(()=>readerTransport(entry),[entry.key]);
 const textIndex=useMemo(()=>readerIndexStore(entry.key),[entry.key]);
 const preferPdfPage=useCallback(page=>prioritizeOcr(entry.key,page),[entry.key]);
 const [file,setFile]=useState(()=>originalUrl(entry)),[problem,setProblem]=useState('');
 useEffect(()=>{void startLocalReading(entry.key).catch(()=>{});},[entry.key]);
 useEffect(()=>{
  if(!needsFile||!entry.local)return;
  let live=true,url;
  getOriginal(entry.key).then(blob=>{
   if(!live)return;
   if(!blob){setProblem('找不到本机原件，请重新导入这本书。');return;}
   setFile(url=URL.createObjectURL(blob));
  }).catch(error=>{if(live)setProblem(errorText(error));});
  return()=>{live=false;if(url)URL.revokeObjectURL(url);};
 },[entry.key,needsFile]);
 if(needsFile&&!file)return <main className="offline-shelf"><button onClick={onExit}>返回本机书库</button><p role="status">{problem||'正在打开本机文件…'}</p></main>;
 const localOcr=entry.version.format==='pdf'&&file?range=>recognizeManually(entry.key,file,range):undefined;
 return <Reader book={{...entry.book,status:entry.state?.status??entry.book.status}}
  versionId={entry.version.id} transport={transport} localFile={file} localOcr={localOcr} offlineKey={entry.key} textIndex={textIndex}
  requestBackgroundOcr={localOcr?preferPdfPage:undefined}
  setNativeFullscreen={offlineActive()?readingChrome:undefined} setNativeKeepScreenOn={offlineActive()?readingAwake:undefined} speakNativeChunk={androidReadingSpeech()} listNativeVoices={androidVoiceProfiles()} registerExitSave={registerExitSave} onExit={onExit} onChange={()=>{}}/>;
}

function OfflineApp(){
 const [books,setBooks]=useState([]),[loaded,setLoaded]=useState(false),[available,setAvailable]=useState(null);
 const [mode,setMode]=useState('local'),[filter,setFilter]=useState(''),[page,setPage]=useState(1),[choice,setChoice]=useState({});
 const [facet,setFacet]=useState(null);
 const [route,setRoute]=useState(()=>location.hash),[busy,setBusy]=useState(''),[toast,setToast]=useState('');
 const params=routeParams(route),key=params.get('book')??'',selectedShelf=params.get('shelf')??'';
 const progressRoute=readProgressChoice(route);
 const [progressError,setProgressError]=useState(''),[checkingProgress,setCheckingProgress]=useState([]);
 const allReading=route==='#reading',importRoute=route==='#import';
 const wishOpen=route==='#wishlist';
 const section=selectedShelf||wishOpen?'shelves':menus.find(([value])=>route.split('?')[0]==='#'+value)?.[0]??'library';
 const [message,setMessage]=useState(''),[syncToast,setSyncToast]=useState(null),[online,setOnline]=useState(navigator.onLine);
 const [nasReachable,setNasReachable]=useState(null),[productInfo,setProductInfo]=useState(false);
 const [detail,setDetail]=useState(null),[context,setContext]=useState(null);
 const [newShelf,setNewShelf]=useState(false),[shelfEditor,setShelfEditor]=useState(null);
 const [ocrWorking,setOcrWorking]=useState('');
 const [readingPage,setReadingPage]=useState(1);
 const [libraryView,setLibraryView]=useState(()=>readLibraryView('list'));
 const [data,setData]=useState({nasShelves:null,stats:[]}),[config,setConfig]=useState('');
 const operation=useRef(false),didEnter=useRef(false),modeRef=useRef(mode),catalogLoading=useRef(false),lastCatalog=useRef(0),picker=useRef(null);
 const pendingSync=useRef(null),fileTarget=useRef(null),heading=useRef(null),previousShelf=useRef('');
 const closing=useRef(new Set()),exitSave=useRef(null);
 const readingLocks=()=>[queryKey(),...closing.current];
 const registerExitSave=useCallback((key,save)=>{
  const current={key,save};exitSave.current=current;
  return()=>{if(exitSave.current===current)exitSave.current=null;};
 },[]);
 modeRef.current=mode;
 const current=books.find(book=>book.key===key);
 const refresh=async()=>{try{
  const [entries,origin]=await Promise.all([cachedBooks(readingLocks),offlineActive()?profile().catch(()=>''):'']);
  const localData=await collection(origin);
  setBooks(entries);setData(localData);setConfig(origin);return entries;
 }finally{setLoaded(true);}};
 const notify=msg=>setMessage(msg);
 const viewLocal=()=>{setMode('local');setFilter('');setPage(1);};
 const fallback=msg=>{viewLocal();notify(msg);};
 const sync=async(pull=false,exitedKey='')=>{
  if(pull&&(operation.current||queryKey()))return;
  if(pull){operation.current=true;setBusy('sync');}
  try{
   const locks=()=>[queryKey(),...[...closing.current].filter(key=>key!==exitedKey)];
   const result=await (exitedKey?syncAfterReading(exitedKey,locks):syncOffline(pull,readingLocks));if(result.reachable!==undefined)setNasReachable(result.reachable);
   if(result.message)notify(result.message);
   else if(result.success){setSyncToast({text:result.success});if(pull)notify('');}
   window.dispatchEvent(new Event('offline-sync'));
  }catch(error){setNasReachable(false);if(pull)notify(errorText(error));}
  finally{
   await refresh().catch(error=>notify(errorText(error)));
   if(pull){operation.current=false;setBusy('');}
  }
 };
 useEffect(()=>{
  let reading=queryKey();
  const hash=()=>{
   const next=queryKey(),previous=reading;
   reading=next;
   if(previous&&previous!==next&&!closing.current.has(previous)){
    closing.current.add(previous);setCheckingProgress(keys=>[...keys,previous]);
    const save=exitSave.current?.key===previous?exitSave.current.save:undefined;
    // Flush the old reader's last position before either comparing it or rendering its conflict.
    void (async()=>{
     try{await save?.();}
     catch(e){notify(errorText(e));}
     try{
      if(offlineActive()&&navigator.onLine)await sync(false,previous);
      else {closing.current.delete(previous);await refresh();}
     }catch(e){notify(errorText(e));}
     finally{closing.current.delete(previous);await refresh().catch(()=>{});setCheckingProgress(keys=>keys.filter(key=>key!==previous));}
    })();
   }
   setRoute(location.hash);
   if(next)didEnter.current=true;
  };
  const show=()=>{
   setOnline(navigator.onLine);
   if(document.hidden)return;
   setLibraryView(readLibraryView('list'));
   if(modePreference()==='local'&&modeRef.current==='nas'&&!queryKey())viewLocal();
   if(!navigator.onLine){if(modeRef.current==='nas'&&!queryKey())fallback('NAS 暂不可连接，已显示本机书库。');return;}
   if(modePreference()==='nas'&&!queryKey()&&!operation.current&&!catalogLoading.current&&
      (modeRef.current!=='nas'||Date.now()-lastCatalog.current>15000)){
    catalogLoading.current=true;
    const load=catalog().then(result=>{
     lastCatalog.current=Date.now();
     if(modePreference()==='nas'&&navigator.onLine){setAvailable(result);setMode('nas');}
    });
    void load.catch(error=>fallback(errorText(error)+' 已显示本机书库。')).finally(()=>{catalogLoading.current=false;});
   }
   void sync();
  };
  let deferred;
  const draft=()=>{clearTimeout(deferred);deferred=setTimeout(()=>{if(!document.hidden&&navigator.onLine)void sync();},1600);};
  const updateToast=e=>setToast(e.detail);
  const ocrWork=e=>setOcrWorking(e.detail);
  let ocrSync;
  const ocrProduced=e=>{
   dirtyPdfText(e.detail);
   if(!ocrSync&&navigator.onLine&&!document.hidden)ocrSync=setTimeout(()=>{ocrSync=undefined;void sync();},4000);
  };
  const confirm=e=>e.detail.resolve(window.confirm(e.detail.message));
  window.addEventListener('hashchange',hash);window.addEventListener('popstate',hash);window.addEventListener('online',show);window.addEventListener('offline',show);
  window.addEventListener('focus',show);window.addEventListener('pageshow',show);document.addEventListener('visibilitychange',show);
  window.addEventListener('reader-toast',updateToast);window.addEventListener('reader-confirm',confirm);
  window.addEventListener('offline-draft',draft);
  window.addEventListener('offline-ocr-work',ocrWork);
  window.addEventListener('offline-ocr-produced',ocrProduced);
  const statistics=()=>{if(!queryKey())void refresh().catch(()=>{});};
  window.addEventListener('offline-activity',statistics);
  const timer=setInterval(show,30000);
  void refresh().catch(e=>notify(errorText(e)));show();
  return()=>{clearInterval(timer);clearTimeout(deferred);clearTimeout(ocrSync);window.removeEventListener('offline-ocr-produced',ocrProduced);window.removeEventListener('hashchange',hash);window.removeEventListener('popstate',hash);window.removeEventListener('online',show);
   window.removeEventListener('offline',show);window.removeEventListener('focus',show);window.removeEventListener('pageshow',show);document.removeEventListener('visibilitychange',show);
   window.removeEventListener('reader-toast',updateToast);window.removeEventListener('reader-confirm',confirm);window.removeEventListener('offline-draft',draft);window.removeEventListener('offline-activity',statistics);window.removeEventListener('offline-ocr-work',ocrWork);clearTimeout(pendingSync.current);};
 },[]);
 useEffect(()=>{
  const schedule=()=>{updateOcrQueue(books,key);updateTextQueue(books,key);};
  const invalid=e=>invalidateTextPreparation(e.detail);
  const timer=setTimeout(schedule,400);
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('offline-ocr',invalid);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);window.removeEventListener('offline-ocr',invalid);};
 },[books,key]);
 useEffect(()=>{if(!key&&books.length)void reconcileLocalWishes(books).catch(()=>{});},[books,key]);
 useEffect(()=>{
  if(key||!loaded)return;
  const previous=previousShelf.current;
  previousShelf.current=selectedShelf;
  if(selectedShelf&&previous!==selectedShelf){
   window.scrollTo(0,0);heading.current?.focus({preventScroll:true});
  }else if(previous&&section==='shelves'&&!selectedShelf){
   const row=document.getElementById(shelfLinkId(previous));
   if(row){row.scrollIntoView({block:'nearest'});row.focus({preventScroll:true});}
   else heading.current?.focus({preventScroll:true});
  }
 },[key,loaded,section,selectedShelf]);
 useEffect(()=>{
  if(key||section!=='shelves'||!config||!online||!offlineActive())return;
  let live=true;
  void refreshNasShelves().then(snapshot=>{
   if(live&&snapshot.origin===config){
    setData(current=>({...current,nasShelves:snapshot}));
    setNasReachable(true);
   }
  }).catch(error=>{if(live&&reachableFailure(error))setNasReachable(false);});
  return()=>{live=false;};
 },[key,section,selectedShelf,config,online]);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),3500);return()=>clearTimeout(timer);},[toast]);
 useEffect(()=>{if(!syncToast)return;const timer=setTimeout(()=>setSyncToast(null),3000);return()=>clearTimeout(timer);},[syncToast]);
 const action=async(name,task)=>{
  if(operation.current)return;
  operation.current=true;setBusy(name);notify('');
  try{await task();await refresh();}
  catch(error){if(name==='catalog'||reachableFailure(error)&&modeRef.current==='nas')fallback(errorText(error)+' 已切回本机书库。');
   else notify(errorText(error));}
  finally{operation.current=false;setBusy('');}
 };
 const enterLocal=entry=>{didEnter.current=true;location.hash=readingKey(entry.key,null,(entry.state?.status??entry.book.status)==='finished');};
 const leave=()=>{if(didEnter.current&&history.length>1)history.back();else location.hash='';};
 const openShelf=href=>{
  if(location.hash===href)return;
  history.pushState({offlineShelfFromList:location.hash==='#shelves'},'',href);setRoute(location.hash);
 };
 const closeShelf=()=>{
  if(history.state?.offlineShelfFromList){history.back();return;}
  history.replaceState(null,'','#shelves');setRoute(location.hash);
 };
 const openAllReading=()=>{
  setReadingPage(1);
  history.pushState({returnToLibrary:location.hash===''||location.hash==='#library'},'','#reading');setRoute(location.hash);
 };
 const closeAllReading=()=>{
  if(history.state?.returnToLibrary){history.back();return;}
  history.replaceState(null,'','#library');setRoute(location.hash);
 };
 const selectSection=value=>{
  if(value===section){
   if(selectedShelf)closeShelf();
   if(allReading)closeAllReading();
   if(section==='notes'&&route!=='#notes')location.hash='#notes';
   return;
  }
  setMessage('');
  location.hash=value;
 };
 const readVersion=(book,version,copy,source)=>{
  setDetail(null);
  if(copy)enterLocal(copy);
  else if(version&&source)void action('read-'+book.id,async()=>{
   await openOnlineBook(source,book,version,book.status==='finished');lastCatalog.current=0;
  });
 };
 const downloadToPhone=(book,version,source)=>void action(book.id,async()=>{
  await downloadBook(book,version,source);
  const copied=preferredCopy(downloadedFor(await cachedBooks(),source,book.id),version.id);
  if(copied)setDetail(current=>current?.book.id===book.id&&current.source?.library===source.library?
   {...current,copy:copied,version:copied.version}:current);
  notify(`《${book.title}》已下载到本机。`);
 });
 const editScope=detail?.source&&detail.online&&online&&nasReachable!==false?'nas':detail?.copy?'local':null;
 const saveDetail=async patch=>{
  const remotely=editScope==='nas';
  const input={source:remotely?detail.source:null,book:remotely?detail.book:detail.copy.book,copy:detail.copy};
  const saved=await saveBookMetadata(input,patch);
  setDetail(current=>current?{...current,book:saved,...(!remotely?{copy:{...current.copy,book:saved}}:{})}:current);
  if(remotely)setAvailable(current=>current&&current.origin===input.source.origin&&current.library===input.source.library?
   {...current,books:current.books.map(item=>item.id===saved.id?saved:item)}:current);
  await refresh().catch(()=>{});
 };
 const chooseFacet=value=>{setFacet(value);setPage(1);};
 const browseFacet=value=>{
  chooseFacet(value);setFilter('');setDetail(null);
  if(section!=='library'||allReading)location.hash='library';
  requestAnimationFrame(()=>document.getElementById('offline-collection-heading')?.scrollIntoView({block:'start'}));
 };
 const moveShelf=(source,shelf,visible,book,direction)=>void action('shelf-order',async()=>{
  const next=moveShelfMember(shelf.books,visible,book,direction);
  if(next===shelf.books)return;
  try{await saveNasShelfOrder(source,shelf,next);}
  catch(error){
   if(String(error.code)==='409'){await syncOffline(true).catch(()=>{});await refresh();}
   throw error;
  }
 });
 const scheduleSync=()=>{if(navigator.onLine){clearTimeout(pendingSync.current);pendingSync.current=setTimeout(()=>void sync(),350);}};
 const chooseFiles=target=>{fileTarget.current=target;picker.current?.click();};
 const importFiles=(files,target)=>action('import',async()=>{
  const {importLocal}=await import('./local-import.mjs'),origin=await profile().catch(()=>'');
  let added=0,existing=0,queued=0;const failures=[];
  for(const file of files){
   try{
    const result=await importLocal(file,origin,label=>notify(file.name+'：'+label));
    if(result.existing)existing++;else added++;
    if(target){await queueLocalShelfBook(result.key,target.source,target.shelf);queued++;}
   }
   catch(error){failures.push(file.name+'：'+errorText(error));}
  }
  notify([`已导入 ${added} 本`,existing?`${existing} 本已有本机副本`:'',queued?`${queued} 本已排队加入「${target.shelf.title}」`:'',...failures].filter(Boolean).join(' · '));
  if((added||queued)&&origin)scheduleSync();
 });
 const inProgress=useMemo(()=>section==='library'&&!key?recentReading(books,mode==='nas'?available:undefined,Infinity):[],[books,available,mode,section,key]);
 const conflicts=progressConflicts(books.filter(entry=>key!==entry.key&&!checkingProgress.includes(entry.key)));
 const openProgress=href=>{
  if(location.hash===href)return;
  setProgressError('');
  if(readProgressChoice(location.hash))history.replaceState(history.state,'',href);
  else history.pushState({returnFromProgress:true},'',href);
  setRoute(location.hash);
 };
 const returnFromProgress=()=>{
  if(history.state?.returnFromProgress){history.back();return;}
  history.replaceState(null,'','#library');setRoute(location.hash);
 };
 const confirmProgress=async(entry,revision,phone)=>{
  if(operation.current)return;
  operation.current=true;setBusy('conflict');setProgressError('');
  try{
   await resolveProgress(entry.key,revision,phone);
   const entries=await refresh();
   const remaining=progressConflicts(entries??[]);
   setSyncToast({text:phone?'已保留手机进度，联网后会同步到 NAS。':'已采用 NAS 进度。'});
   if(remaining.length)openProgress(progressChoiceHref(remaining));else returnFromProgress();
   if(phone)scheduleSync();
  }catch(error){setProgressError(errorText(error));await refresh().catch(()=>{});}
  finally{operation.current=false;setBusy('');}
 };
 const syncNotice=syncToast&&<div className="offline-toast" role="status"><Check size={18} aria-hidden="true"/>{syncToast.text}</div>;
 const importInput=<input ref={picker} type="file" multiple accept=".pdf,.epub,.txt,.md,.markdown,application/pdf,application/epub+zip,text/plain,text/markdown" hidden
  onChange={event=>{const files=[...event.target.files],target=fileTarget.current;fileTarget.current=null;event.target.value='';if(files.length)void importFiles(files,target);}}/>;
 if(importRoute)return <main className="offline-shelf offline-progress-page">
  {importInput}
  <header className="offline-header"><a className="offline-shelf-back" href="/settings.html#catalog" aria-label="返回目录与导入"><ChevronLeft size={24} aria-hidden="true"/></a>
   <div className="offline-heading"><h1>书籍导入</h1></div></header>
  <section className="offline-progress-intro" aria-labelledby="local-import-title">
   <h2 id="local-import-title">导入到本机</h2><p>可一次选择多份 PDF、EPUB、TXT 或 Markdown 文件。</p>
   <p>导入后可离线阅读。文字重排进度可在图书详情中查看。</p>
  </section>
  <div className="offline-progress-confirm"><button className="primary" disabled={!!busy} onClick={()=>chooseFiles(null)}>{busy==='import'?'正在导入…':'选择本机文件'}</button>
   <a className="text-button" href="#library">打开我的书库</a></div>
  {message&&<p role="status" className="offline-message">{message}</p>}
  {syncNotice}
 </main>;
 if(progressRoute)return <><ProgressConflictPage entries={conflicts} selected={progressRoute.key} loaded={loaded}
  busy={!!busy} onOpen={openProgress} onReturn={returnFromProgress} onConfirm={confirmProgress} error={progressError}/>{syncNotice}</>;
 if(current)return <><LocalReader key={key} entry={current} onExit={leave} onRegisterExit={registerExitSave}/>{toast&&<div className="toast" role="status">{toast}</div>}{syncNotice}</>;

 const local=mode==='local';
 const inCatalog=available?.books.filter(book=>matchesCatalog(book,filter,facet))??[];
 const matches=local?books.filter(entry=>matchesCatalog(entry.book,filter,facet)):inCatalog;
 const nasIds=new Set(available?.books.map(book=>book.id)??[]);
 const otherBooks=local?books:books.filter(entry=>{
  const target=entry.state?.syncTarget??{origin:entry.origin,library:entry.library,book:entry.book.id};
  return conflicts.some(conflict=>conflict.key===entry.key)||target.origin!==available?.origin||target.library!==available?.library||!nasIds.has(target.book);
 });
 const localMatches=local?matches:otherBooks.filter(entry=>matchesCatalog(entry.book,filter,facet));
 const facetBooks=Array.from(new Map([...(local?[]:available?.books??[]),...otherBooks.map(entry=>entry.book)].map(book=>[book.id,book])).values());
 const recent=allReading?inProgress.slice(0,readingPage*24):inProgress.slice(0,3);
 const snapshot=data.nasShelves,shelf=snapshot?.shelves.find(item=>item.id===selectedShelf);
 const sectionTitle=wishOpen?'心愿单':allReading?'在读图书':selectedShelf?shelf?.title??'书单详情':section==='library'?'NAS 书库':section==='notes'?'我的笔记':menus.find(item=>item[0]===section)[1];
 const count=section==='shelves'&&!selectedShelf&&!wishOpen&&snapshot?`${snapshot.shelves.length} 个书单`:'';
 const wishSource=wishOpen&&!local?available:null;
 const openWishBook=async id=>{
  if(!wishSource){
   const copy=books.find(entry=>entry.book.id===id&&!entry.book.removed);
   if(copy)setDetail({book:copy.book,version:copy.version,copy});else notify('这本书已不在本机书库。');
   return;
  }
  try{
   const latest=await catalog();
   if(latest.library!==wishSource.library||latest.origin!==wishSource.origin)throw new Error('书库已切换，请重新打开。');
   setAvailable(latest);
   const book=latest.books.find(item=>item.id===id);
   if(!book)throw new Error('这本书已不在 NAS 书库。');
   const version=book.versions.find(v=>v.id===book.progress?.version_id)??book.versions[0];
   const copy=preferredCopy(downloadedFor(books,latest,id),version?.id);
   setDetail({book,version:copy?.version??version,copy,source:latest,online});
  }catch(error){notify(errorText(error));}
 };
 return <main className="offline-shelf">
  {importInput}
  <header className="offline-header">
   {allReading?<button className="offline-shelf-back" aria-label="返回书库" title="返回书库" onClick={closeAllReading}><ChevronLeft size={24} aria-hidden="true"/></button>
   :selectedShelf||wishOpen?<button className="offline-shelf-back" aria-label="返回我的书单" title="返回我的书单" onClick={wishOpen?()=>{location.hash='shelves';}:closeShelf}>
    <ChevronLeft size={24} aria-hidden="true"/></button>:<button className="offline-product" aria-label="NAS 书库信息" title="NAS 书库信息" onClick={()=>setProductInfo(true)}>
    <BookOpen size={20} aria-hidden="true"/></button>}
   <div className={'offline-heading'+(section==='shelves'&&!selectedShelf?' offline-heading-shelves':'')}><h1 tabIndex={-1} ref={heading}>{sectionTitle}</h1>{count&&<p>{count}</p>}</div>
   <div className="offline-lead-actions">
    {section==='library'&&!allReading&&<button className="offline-tool offline-import" aria-label="导入图书" title="导入图书" disabled={!!busy} onClick={()=>chooseFiles(null)}>
      <Plus size={23} aria-hidden="true"/></button>}
    {config&&(section==='library'||section==='shelves')&&<button className={'offline-tool'+(busy==='sync'?' is-syncing':'')} aria-label={busy==='sync'?'同步中':'同步 NAS'}
     title="同步 NAS" onClick={()=>void sync(true)} disabled={!!busy}><RefreshCw size={18} aria-hidden="true"/></button>}
   </div>
  </header>
  <MobileNav active={section} onSelect={selectSection}/>
  <ProgressConflictAlert entries={conflicts} onOpen={openProgress}/>
  {message&&<div className="offline-message"><span role="status">{message}</span><button aria-label="关闭提示" onClick={()=>notify('')}><X size={17} aria-hidden="true"/></button></div>}
  {syncNotice}
  {productInfo&&<ProductInfo origin={config} onClose={()=>setProductInfo(false)}/>}
  {detail&&<BookDetails {...detail} ocrActive={!!detail.copy&&ocrWorking===detail.copy.key} editScope={editScope} onSave={saveDetail} onClose={()=>setDetail(null)}
   onFacet={browseFacet}
   downloading={busy===detail.book.id}
   onDownload={detail.source&&detail.version?.available&&online&&nasReachable!==false&&!busy?
    ()=>downloadToPhone(detail.book,detail.version,detail.source):undefined}
   onRead={detail.copy||detail.version?.available&&detail.source&&online&&nasReachable!==false?
    ()=>readVersion(detail.book,detail.version,detail.copy,detail.source):undefined}/>}
  {context&&<BookActions entry={context} onClose={()=>setContext(null)} onRemove={()=>{
   if(!window.confirm(context.local?'移除 App 内的这本书及其本机记录？手机原文件和 NAS 上的书仍保留。':'移除这本书的本机副本？NAS 原书不会删除。'))return;
   setContext(null);void action('remove',()=>removeBook(context));
  }}/>}
  {newShelf&&<NewShelf onClose={()=>setNewShelf(false)} onSave={async name=>{
   const created=await createNasShelf(name,data.nasShelves);
   await refresh();openShelf(shelfHref(created.id));
  }}/>}
  {shelfEditor&&<AddShelfBooks {...shelfEditor} books={books} online={online&&nasReachable!==false}
   onClose={()=>setShelfEditor(null)}
   onFiles={()=>{chooseFiles(shelfEditor);setShelfEditor(null);}}
   onSave={async(mode,ids)=>{
    if(mode==='nas'){await addNasShelfBooks(shelfEditor.source,shelfEditor.shelf,ids);await refresh();}
    else{
     for(const id of ids)await queueLocalShelfBook(id,shelfEditor.source,shelfEditor.shelf);
     await refresh();notify(`${ids.length} 本已排队加入「${shelfEditor.shelf.title}」。`);scheduleSync();
    }
   }}/>}
  {section==='shelves'&&!selectedShelf&&!wishOpen&&<>
   <div className="offline-wishlist-entry"><a href="#wishlist"><NavGlyph icon={Sparkles} tone="wish"/>心愿单<ChevronRight size={17} aria-hidden="true"/></a></div>
   <ShelfList snapshot={snapshot} busy={busy} connected={!!config} online={online&&nasReachable!==false} onOpen={openShelf} onCreate={()=>setNewShelf(true)}/>
  </>}
  {wishOpen&&<WishlistPanel key={wishSource?.library??'phone'} scope={wishSource?'NAS 心愿单':'本机心愿单'}
   {...wishlistAccess(wishSource,books)} poll={!!wishSource} refreshKey={wishSource?undefined:books} onOpen={id=>void openWishBook(id)}/>}
  {selectedShelf&&!shelf&&<p className="offline-empty" role="status">{loaded?'未找到这个书单。它可能已移除，或还没有同步到本机。':'正在打开书单…'}</p>}
  {shelf&&<ShelfDetail key={shelf.id} shelf={shelf} snapshot={snapshot} books={books} busy={busy} online={online&&nasReachable!==false}
   onAdd={(source,shelf)=>setShelfEditor({source,shelf})}
   onRead={readVersion} onMove={moveShelf}
   onRemove={(source,shelf,ids)=>action('shelf-remove',async()=>{
    await removeNasShelfBooks(source,shelf,ids);
    notify(ids.length===1?'已从此书单移出':'已从此书单移出 '+ids.length+' 项');
   })}
   onDetails={(book,version,copy,source,online)=>setDetail({book,version:copy?.version??version,copy,source,online})}
   onDownload={downloadToPhone}/>}
  {section==='notes'&&<Notes books={books} readingKey={readingKey} hash={route} loading={!loaded}/>}
  {section==='stats'&&<Stats books={books} rows={data.stats}/>}
  {section==='library'&&<>
  {recent.length>0&&(allReading||!facet)&&<section className={'offline-recent'+(allReading?' offline-reading-list':'')} aria-labelledby="offline-recent-title">
   <div className="offline-recent-heading"><h2 id="offline-recent-title">{allReading?`全部在读 ${inProgress.length} 本`:'最近阅读'}</h2>
    {!allReading&&<button className="offline-more" onClick={openAllReading}>更多<ChevronRight size={16} aria-hidden="true"/></button>}</div>
   <ul>{recent.map(row=>{
    const progress=readingSummary(row.remote??row.book,row.copy?.state);
    return <li key={row.copy?.key??row.book.id}>
     <BookTitle book={row.remote??row.book} copy={row.copy} source={row.source} subtitle={progress.percent==null?'在读':progress.percent+'%'}
      onDetail={()=>setDetail({...row,book:row.remote??row.book,online})}/>
     <button className="offline-read" onClick={()=>readVersion(row.remote??row.book,row.version,row.copy,row.source)} disabled={!!busy&&!row.copy}>继续阅读</button>
    </li>;
   })}</ul>
   {allReading&&inProgress.length>recent.length&&<button className="offline-more" onClick={()=>setReadingPage(value=>value+1)}>查看更多在读图书</button>}
  </section>}
  {allReading&&!recent.length&&<p className="offline-empty">暂无在读图书。</p>}
  {!allReading&&<section className="offline-collection" aria-labelledby="offline-collection-heading" data-view={libraryView}>
   <h2 className="offline-list-heading" id="offline-collection-heading">{filter||facet?'筛选结果':local?'全部图书':'NAS 全部图书'} <span>{filter||facet?matches.length+(local?0:localMatches.length):local?books.length:available?.books.length??0} 本</span></h2>
  {loaded&&!books.length&&local&&<div className="offline-empty"><BookOpen size={29} aria-hidden="true"/>
   <h2>把第一本书放进书库</h2><p>从手机文件导入 PDF、EPUB、TXT 或 Markdown，导入后即可离线阅读。</p></div>}
  {(!local||books.length>0)&&<div className="offline-catalog-controls">
   <label className="offline-search"><Search size={16} aria-hidden="true"/>
    <input aria-label="搜索图书" placeholder="搜索书名、作者或 ISBN" value={filter} onChange={event=>{setFilter(event.target.value);setPage(1);}}/></label>
   <CatalogFacetControl books={facetBooks} facet={facet} onPick={chooseFacet}/>
  </div>}
  {loaded&&(!local||books.length>0)&&!matches.length&&!localMatches.length&&<p className="offline-empty">没有找到符合条件的图书。</p>}
  {!local&&<ul className="offline-books" aria-label="NAS 全部图书">
   {matches.slice(0,page*24).map(book=>{
    const version=book.versions.find(v=>v.id===choice[book.id])||book.versions.find(v=>v.id===book.progress?.version_id)||book.versions[0];
    const downloads=downloadedFor(books,available,book.id),copy=preferredCopy(downloads,version?.id);
    const downloaded=downloads.some(entry=>sourceVersion(entry)===version?.id);
    const open=()=>readVersion(book,version,copy,available);
    const reading=readingSummary(book,copy?.state);
    return <li key={book.id} className="offline-item">
     <BookTitle book={book} copy={copy} source={available} showCover={libraryView==='grid'}
      subtitle={[book.author,copy?'可离线阅读':version?.format.toUpperCase()??'暂无可读版本',reading.label+(reading.status==='reading'&&reading.percent!=null?` ${reading.percent}%`:'')].filter(Boolean).join(' · ')}
      onDetail={()=>setDetail({book,version:copy?.version??version,copy,source:available,online})} onHold={copy?()=>setContext(copy):undefined}/>
     {book.versions.length>1&&<select className="offline-version" aria-label={'文件版本：'+book.title} value={version.id} disabled={!!busy}
      onChange={event=>setChoice({...choice,[book.id]:event.target.value})}>{book.versions.map(v=><option key={v.id} value={v.id}>{v.filename||v.format.toUpperCase()}</option>)}</select>}
     <div className="offline-actions">
      <button className="offline-read" onClick={open} disabled={!copy&&(!!busy||!version)}>{readingLabel(book,copy?.state)}</button>
      <button className="offline-shelf-download" disabled={!!busy||downloaded||!version} aria-label={(downloaded?'已下载：':version?'下载到本地：':'暂无可下载版本：')+book.title}
       title={downloaded?'已下载':version?'下载到本地':'暂无可下载版本'}
       onClick={()=>downloadToPhone(book,version,available)}>
       <Download size={18} aria-hidden="true"/></button>
     </div>
    </li>;
   })}
  </ul>}
  {!local&&localMatches.length>0&&<h2 className="offline-list-heading">本机其他图书</h2>}
  <ul className="offline-books" aria-label="本机图书">
   {localMatches.slice(0,page*24).map(entry=>{
    const state=entry.state;
    const subtitle=[entry.version.format.toUpperCase(),size(entry.file?.bytes??entry.bytes),entry.local?'手机导入':'',
     conflicts.some(item=>item.key===entry.key)?'待选择进度':config&&hasChanges(state)?'待同步':'',
     state?.status==='finished'?'已读完':state?.status==='reading'||state?.openedAt?'在读 · '+where(state.position):'',
     ocrWorking===entry.key?'正在识别文字':''].filter(Boolean).join(' · ');
    return <li key={entry.key} className="offline-item">
     <BookTitle book={entry.book} copy={entry} showCover={libraryView==='grid'} subtitle={subtitle}
      onDetail={()=>setDetail({book:entry.book,version:entry.version,copy:entry})} onHold={()=>{if(!operation.current)setContext(entry);}}/>
     {conflicts.some(item=>item.key===entry.key)&&<div className="offline-conflict"><button type="button" className="text-button" onClick={()=>openProgress(progressChoiceHref([entry]))}>选择保留的阅读位置</button></div>}
     <div className="offline-actions">
      <button className="offline-read" onClick={()=>enterLocal(entry)}>{readingLabel(entry.book,state)}</button>
     </div>
    </li>;
   })}</ul>
  {(matches.length>page*24||localMatches.length>page*24)&&<button onClick={()=>setPage(value=>value+1)}>查看更多</button>}
  </section>}
  </>}
 </main>;
}

const compat='/nas-web-compat.js';
import(/* @vite-ignore */compat).finally(()=>createRoot(document.getElementById('offline-root')).render(<OfflineApp/>));
