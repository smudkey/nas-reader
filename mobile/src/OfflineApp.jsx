import {Capacitor} from '@capacitor/core';
import MessageCenter from '@reader/MessageCenter.tsx';
import PassageSearch,{passageLink} from '@reader/PassageSearch.tsx';
import SmartShelves from '@reader/SmartShelves.tsx';
import {localShelves,localPassages} from './local-discovery.mjs';
import {notify as readerNotice} from '@reader/api.ts';
import {NotebookWorkspace} from '@reader/NotebookWorkspace.tsx';
import {OfflineSpace,DownloadQueue} from './OfflineSpace.jsx';
import AutoTopicAction,{classifyLibrary} from '@reader/AutoTopicAction.tsx';
import {classifyTopic} from './auto-topic.mjs';
import {partition,setMissingTopic} from './offline-db.mjs';
import {Dialog} from '@reader/components.tsx';
import {UploadCloud} from 'lucide-react';
import RecoveryDialog from './RecoveryDialog.jsx';
import {needsRecovery} from './library-recovery.mjs';
import {recoverBooks,canTryNas,nasDiscovery,nasNotes,openImportTasks,selectConnection,importOrigin} from './offline-client.mjs';
import {createCatalogRecovery} from './catalog-recovery.mjs';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowDownWideNarrow,BookPlus,LayoutGrid,List,SlidersHorizontal,BookOpen,Check,ChevronLeft,ChevronRight,Download,Plus,RefreshCw,Search,Sparkles,X} from 'lucide-react';
import Reader from '@reader/Reader.tsx';
import '@reader/styles.css';

import {CatalogFacetControl} from '@reader/CatalogFacetControl.tsx';
import {MobileCover} from './MobileCover.jsx';
import {HomeTabs,TopicFilter,SaveFilter,BoardContext} from '@reader/ReadingHome.tsx';
import {defaultTopics} from '@reader/topicSuggestions.ts';
import {matchesCatalog,catalogOptions} from '@reader/catalogFacets.ts';
import WishlistPanel from '@reader/WishlistPanel.tsx';
import NavGlyph from '@reader/NavGlyph.tsx';
import {reconcileLocalWishes,wishlistAccess} from './mobile-wishlist.mjs';
import {addNasShelfBooks,androidReadingSpeech,androidVoiceProfiles,cachedBooks,catalog,catalogIndex,catalogCards,createNasShelf,dirtyPdfText,downloadBook,extendCatalog,offlineActive,openOnlineBook,profile,queueLocalShelfBook,refreshNasShelves,removeNasShelfBooks,readerTransport,readingAwake,readingChrome,removeBook,resolveProgress,saveBookMetadata,saveNasShelfOrder,startLocalReading,syncAfterReading,syncOffline,originalUrl} from './offline-client.mjs';
import {downloadedFor,hasChanges,preferredCopy,sourceVersion} from './offline-state.mjs';
import {getContent,getOriginal} from './offline-db.mjs';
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
import HomeDashboard from '@reader/HomeDashboard.tsx';
import HomeSearch from '@reader/HomeSearch.tsx';
import {EditorButton,LibraryPreviewContext,SettingsPreview} from '@reader/HomeEditor.tsx';
import {InterfaceContext,useInterfaceState} from '@reader/interfaceState.tsx';
import {MoreActions} from '@reader/InterfaceActions.tsx';
import {initialAll,readingHomeProfile,links as uiLinks} from '@reader/interfaceProfile.ts';
import {homeKey} from '@reader/homeLayout.ts';
import {localHome} from './local-home.mjs';
import {deviceHistory} from './device-reading.mjs';
import LibraryPullRefresh from './LibraryPullRefresh.jsx';
import MobileNav,{mobileSections} from './MobileNav.jsx';
import './offline.css';
import '@reader/libraryDesign.css';

const routeParams=hash=>new URLSearchParams(hash.slice(1).split('?')[0]);
const queryKey=()=>routeParams(location.hash).get('book')??'';
const readingKey=(key,note,restart=false)=>'#book='+encodeURIComponent(key)+(note?'?note='+encodeURIComponent(note):restart?'?restart=1':'');
const where=position=>position&&Number.isFinite(position.fraction)?Math.round(position.fraction*100)+'%':position&&Number.isFinite(position.section)?`第 ${position.section+1} 节`:'暂无进度';
const errorText=e=>String(e?.message||'暂时无法完成，请重试。');
const size=bytes=>bytes>=1048576?`${(bytes/1048576).toFixed(1)} MB`:bytes?`${Math.ceil(bytes/1024)} KB`:'';
const reachableFailure=error=>['network','tls','route','401','404'].includes(String(error?.code));
const titleCollator=new Intl.Collator('zh-CN',{numeric:true});
const byBookTitle=(a,b)=>titleCollator.compare(a.title||'',b.title||'');
const menus=mobileSections.filter(([value])=>value!=='settings');

function LocalReader({entry,onExit,onRegisterExit,onBookInfo}){
 const registerExitSave=useCallback(save=>onRegisterExit(entry.key,save),[entry.key,onRegisterExit]);
 const needsFile=['epub','pdf'].includes(entry.version.format);
 const transport=useMemo(()=>readerTransport(entry),[entry.key]);
 const textIndex=useMemo(()=>readerIndexStore(entry.key),[entry.key]);
 const preferPdfPage=useCallback(page=>prioritizeOcr(entry.key,page),[entry.key]);
 const [file,setFile]=useState(()=>originalUrl(entry)),[problem,setProblem]=useState('');
 useEffect(()=>{
  const params=new URLSearchParams(location.hash.split('?')[1]);
  if(!params.has('hit')&&!params.has('note'))void startLocalReading(entry.key).catch(()=>{});
 },[entry.key]);
 useEffect(()=>{
  if(!needsFile||!entry.local||entry.file?.uri)return;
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
 return <Reader returnLabel={new URLSearchParams(location.hash.split('?')[1]).has('note')?'返回笔记':undefined} onBookInfo={onBookInfo} onAcceptPreview={()=>void startLocalReading(entry.key).catch(e=>readerNotice(errorText(e)))} book={{...entry.book,status:entry.state?.status??entry.book.status}}
  versionId={entry.version.id} transport={transport} localFile={file} localOcr={localOcr} offlineKey={entry.key} textIndex={textIndex}
  requestBackgroundOcr={localOcr?preferPdfPage:undefined}
  setNativeFullscreen={offlineActive()?readingChrome:undefined} setNativeKeepScreenOn={offlineActive()?readingAwake:undefined} speakNativeChunk={androidReadingSpeech()} listNativeVoices={androidVoiceProfiles()} registerExitSave={registerExitSave} onExit={onExit} onChange={()=>{}}/>;
}

function OfflineApp(){
 const [records,setBooks]=useState([]),[loaded,setLoaded]=useState(false),[available,setAvailable]=useState(null);
 const books=useMemo(()=>records.filter(entry=>!entry.released),[records]);
 const [mode,setMode]=useState('local'),[filter,setFilter]=useState(''),[page,setPage]=useState(1),[choice,setChoice]=useState({});
 const [importChoices,setImportChoices]=useState(false);
 const [availability,setAvailability]=useState('all'),[batch,setBatch]=useState(null);
 const stopBatch=useRef(false);
 const [facet,setFacet]=useState(null);
 const sourceKey=mode==='local'?'phone':'nas:'+available?.library;
 const layoutKey=homeKey(sourceKey,partition||localStorage.getItem('reader:username')||'admin');
 const landingKey=layoutKey+':landing';
 const model=useInterfaceState(layoutKey,true,mode==='nas'&&available?.capabilities?.includes('interface-layout')?
  body=>nasDiscovery(available,'catalog/layout',body):undefined,!partition);
 const {ui,shelfView:libraryView,setShelfView}=model;
 const pin=id=>ui.shortcuts.includes(id);
 const [titleOrder,setTitleOrder]=useState(false);
 const [showFilters,setShowFilters]=useState(false);
 const [view,setView]=useState(null);
 useEffect(()=>{setView(null);},[ui.mode,ui.landing]);
 const initialView=view?.key===landingKey?view.all:initialAll(ui,localStorage.getItem(landingKey));
 const setAllBooksView=all=>setView({key:landingKey,all});
 const [topic,setTopic]=useState(''),[readingState,setReadingState]=useState('');
 const resetFilters=()=>{setShowFilters(false);setTopic('');setReadingState('');setFacet(null);setFilter('');setPage(1);setAvailability('all');};
 const changeTab=all=>{resetFilters();setAllBooksView(all);localStorage.setItem(landingKey,all?'all':'home');window.scrollTo(0,0);};
 const [route,setRoute]=useState(()=>location.hash),[busy,setBusy]=useState(''),[toast,setToast]=useState('');
 const params=routeParams(route),key=params.get('book')??'',selectedShelf=params.get('shelf')??'';
 const progressRoute=readProgressChoice(route);
 const [progressError,setProgressError]=useState(''),[checkingProgress,setCheckingProgress]=useState([]);
 const allReading=route==='#reading',importRoute=route==='#import';
 const wishOpen=route==='#wishlist',favorites=route==='#favorite';
 const advanced=ui.mode==='advanced'&&(mode==='local'||!!available?.board);
 const allBooksView=!advanced||initialView||favorites;
 const section=selectedShelf||wishOpen?'shelves':menus.find(([value])=>route.split('?')[0]==='#'+value)?.[0]??'library';
 const [message,setMessage]=useState(''),[syncToast,setSyncToast]=useState(null),[online,setOnline]=useState(canTryNas);
 const [nasReachable,setNasReachable]=useState(null),[productInfo,setProductInfo]=useState(false);
 const [recovery,setRecovery]=useState(null),[syncSource,setSyncSource]=useState(null);
 const [detail,setDetail]=useState(null),[context,setContext]=useState(null);
 const [newShelf,setNewShelf]=useState(false),[shelfEditor,setShelfEditor]=useState(null);
 const [ocrWorking,setOcrWorking]=useState('');
 const [readingPage,setReadingPage]=useState(1);

 const [data,setData]=useState({nasShelves:null,stats:[]}),[config,setConfig]=useState('');
 const historyBooks=useMemo(()=>deviceHistory(records,data.stats),[records,data.stats]);
 const operation=useRef(false),didEnter=useRef(false),modeRef=useRef(mode),lastCatalog=useRef(0),picker=useRef(null);
 const [catalogLoader]=useState(()=>createCatalogRecovery({
  select:selectConnection,read:catalog,enabled:()=>modePreference()==='nas'&&!queryKey()&&canTryNas()
 }));
 const connectionNotice=useRef(''),routeEpoch=useRef(0);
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
 const viewLocal=()=>{catalogLoader.cancel();resetFilters();setMode('local');};
 const fallback=msg=>{viewLocal();setNasReachable(false);connectionNotice.current=msg;notify(msg);};
 const loadCatalog=async force=>{
  try{
   const result=await catalogLoader.load(catalogLimit.current,force);
   if(!result)return false;
   try{localStorage.setItem('reader:layout-library',result.library);}catch{/* Preferences must not prevent login. */}
   lastCatalog.current=Date.now();
   setOnline(true);setNasReachable(true);setAvailable(result);setMode('nas');
   setMessage(text=>text===connectionNotice.current?'':text);
   return true;
  }catch(error){
   fallback(errorText(error)+' 已显示本机书库。');
   return false;
  }
 };
 const sync=async(pull=false,exitedKey='')=>{
  if(pull&&(operation.current||queryKey()))return;
  if(pull){
   operation.current=true;setBusy('sync');setSyncToast(null);
   routeEpoch.current++;catalogLoader.cancel();
  }
  const epoch=routeEpoch.current;
  let result;
  try{
   if(!offlineActive()||(pull||!canTryNas())&&!await profile()){
    if(modeRef.current==='nas')viewLocal();
    result=pull?{success:'本机书库已刷新。'}:null;
   }else{
    if(pull&&canTryNas()){
     if(modePreference()==='nas'){
      if(!await loadCatalog(true))return;
     }else await selectConnection(true);
    }
    const locks=()=>[queryKey(),...[...closing.current].filter(key=>key!==exitedKey)];
    result=await (exitedKey?syncAfterReading(exitedKey,locks):syncOffline(pull,readingLocks));
    // A partial note/shelf sync failure does not invalidate a working catalog.
    if(epoch===routeEpoch.current&&modePreference()==='local'&&result.reachable!==undefined)setNasReachable(result.reachable);
    if(pull&&result.catalogChanged&&modePreference()==='nas'&&!await loadCatalog(false))return;
   }
  }catch(error){
   result=null;
   if(epoch===routeEpoch.current&&modePreference()==='local'&&reachableFailure(error))setNasReachable(false);
   if(pull||['401','409'].includes(String(error.code)))notify(errorText(error));
  }finally{
   await refresh().catch(error=>{result=null;notify(errorText(error));});
   if(pull){operation.current=false;setBusy('');}
  }
  if(!result||epoch!==routeEpoch.current)return;
  if(result.source)setSyncSource(result.source);
  if(result.message)notify(result.message);
  else if(result.success){setSyncToast({text:result.success});if(pull)notify('');}
  window.dispatchEvent(new Event('offline-sync'));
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
      if(offlineActive()&&canTryNas())await sync(false,previous);
      else {closing.current.delete(previous);await refresh();}
     }catch(e){notify(errorText(e));}
     finally{closing.current.delete(previous);await refresh().catch(()=>{});setCheckingProgress(keys=>keys.filter(key=>key!==previous));}
    })();
   }
   setRoute(location.hash);
   if(next)didEnter.current=true;
  };
  let disposed=false,networkTimer;
  const show=async event=>{
   if(partition!==(localStorage.getItem('reader:partition')||'')){location.replace('/index.html#library');location.reload();return;}
   setOnline(canTryNas());
   if(document.hidden)return;
   if(event&&!queryKey())void refresh().catch(error=>notify(errorText(error)));

   if(modePreference()==='local'&&modeRef.current==='nas'&&!queryKey())viewLocal();
   if(!canTryNas()){if(modeRef.current==='nas'&&!queryKey())fallback('NAS 暂不可连接，已显示本机书库。');return;}
   if(operation.current||catalogLoader.pending)return;
   if(!queryKey()){
    const force=event?.type==='network'||event?.type==='visibilitychange'||event?.type==='focus'||event?.persisted;
    if(modePreference()==='nas'){
     if(force||modeRef.current!=='nas'||Date.now()-lastCatalog.current>15000){
      if(!await loadCatalog(!!force))return;
     }
    }else await selectConnection(!!force).catch(()=>{});
   }
   if(!disposed&&!document.hidden&&!operation.current)void sync();
  };
  // VPN loss and Wi-Fi availability often fire together. Ignore old requests
  // immediately, then recheck the selected route once Android has settled.
  const networkChanged=()=>{
   clearTimeout(networkTimer);
   routeEpoch.current++;catalogLoader.cancel();
   lastCatalog.current=0;
   const reconnect=()=>{
    if(disposed||document.hidden||queryKey())return;
    if(operation.current){networkTimer=setTimeout(reconnect,750);return;}
    void show({type:'network'});
   };
   networkTimer=setTimeout(reconnect,350);
  };
  const networkEvents=['online','offline','nas-network-change'];
  for(const name of networkEvents)window.addEventListener(name,networkChanged);
  let deferred;
  const draft=()=>{clearTimeout(deferred);deferred=setTimeout(()=>{if(!document.hidden&&canTryNas())void sync();},1600);};
  const updateToast=e=>setToast(e.detail);
  const ocrWork=e=>setOcrWorking(e.detail);
  const topicReady=({detail:{key,topic}})=>{
   const update=entry=>({...entry,book:{...entry.book,topic}});
   setBooks(entries=>entries.map(entry=>entry.key===key?update(entry):entry));
   setDetail(current=>current?.copy?.key===key&&!current.source?
    {...update(current),copy:update(current.copy)}:current);
  };
  window.addEventListener('offline-topic',topicReady);
  let ocrSync;
  const ocrProduced=e=>{
   dirtyPdfText(e.detail);
   if(!ocrSync&&canTryNas()&&!document.hidden)ocrSync=setTimeout(()=>{ocrSync=undefined;void sync();},4000);
  };
  const confirm=e=>e.detail.resolve(window.confirm(e.detail.message));
  window.addEventListener('hashchange',hash);window.addEventListener('popstate',hash);
  window.addEventListener('focus',show);window.addEventListener('pageshow',show);document.addEventListener('visibilitychange',show);
  window.addEventListener('reader-toast',updateToast);window.addEventListener('reader-confirm',confirm);
  window.addEventListener('offline-draft',draft);
  window.addEventListener('offline-ocr-work',ocrWork);
  window.addEventListener('offline-ocr-produced',ocrProduced);
  const statistics=()=>{if(!queryKey())void refresh().catch(()=>{});};
  window.addEventListener('offline-activity',statistics);
  const timer=setInterval(show,30000);
  void refresh().catch(e=>notify(errorText(e)));show();
  return()=>{disposed=true;catalogLoader.cancel();clearTimeout(networkTimer);
   for(const name of networkEvents)window.removeEventListener(name,networkChanged);
   clearInterval(timer);clearTimeout(deferred);clearTimeout(ocrSync);window.removeEventListener('offline-ocr-produced',ocrProduced);window.removeEventListener('hashchange',hash);window.removeEventListener('popstate',hash);
   window.removeEventListener('focus',show);window.removeEventListener('pageshow',show);document.removeEventListener('visibilitychange',show);
   window.removeEventListener('reader-toast',updateToast);window.removeEventListener('reader-confirm',confirm);window.removeEventListener('offline-draft',draft);window.removeEventListener('offline-activity',statistics);window.removeEventListener('offline-topic',topicReady);window.removeEventListener('offline-ocr-work',ocrWork);clearTimeout(pendingSync.current);};
 },[]);
 useEffect(()=>{
  const schedule=()=>{updateOcrQueue(books,key);updateTextQueue(books,key,layoutKey);};
  const invalid=e=>invalidateTextPreparation(e.detail);
  if(key)updateTextQueue(books,key,layoutKey);
  const timer=setTimeout(schedule,400);
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('offline-ocr',invalid);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);window.removeEventListener('offline-ocr',invalid);};
 },[books,key,layoutKey]);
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
  const epoch=routeEpoch.current;
  let live=true;
  void refreshNasShelves().then(snapshot=>{
   if(live&&epoch===routeEpoch.current&&snapshot.origin===config){
    setData(current=>({...current,nasShelves:snapshot}));
    setNasReachable(true);
   }
  }).catch(error=>{if(live&&epoch===routeEpoch.current&&modePreference()==='local'&&reachableFailure(error))setNasReachable(false);});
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
  if(value==='library'&&favorites){resetFilters();location.hash='library';return;}
  if(value==='favorite'||value==='reading'||value==='wishlist'){resetFilters();location.hash=value;return;}
  if(value==='shelves'&&wishOpen){location.hash='shelves';return;}
  if(value===section){
   if(route==='#storage')location.hash='library';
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
  setSyncToast({text:'《'+book.title+'》已下载到本机。'});
 });
 const downloadGroup=(source,rows,retry=false)=>void action('batch-download',async()=>{
  if(!retry&&!window.confirm('下载当前结果中尚未保存的 '+rows.length+' 本图书？将依次下载，已下载的会跳过。'))return;
  stopBatch.current=false;
  const failed=[];
  let done=0;
  const progress=()=>setBatch({done,total:rows.length,source,failed:[...failed],pending:rows.slice(done)});
  progress();
  for(const row of rows){
   if(stopBatch.current)break;
   try{await downloadBook(row.book,row.version,source);}
   catch(e){failed.push({...row,reason:errorText(e)});}
   done++;progress();
   if(done%5===0)await refresh();
  }
  if(!failed.length&&done===rows.length){setBatch(null);setSyncToast({text:done+' 本图书已保存到本机'});}
 });
 const editScope=partition&&detail?.source?null:detail?.source&&detail.online&&online&&nasReachable!==false?'nas':detail?.copy?'local':null;
 const saveDetail=async patch=>{
  const personal=Object.keys(patch).length===1&&typeof patch.favorite==='boolean';
  const remotely=editScope==='nas'||personal&&detail.source&&online&&nasReachable!==false;
  const input={source:remotely?detail.source:null,book:remotely?detail.book:detail.copy.book,copy:detail.copy};
  const saved=await saveBookMetadata(input,patch);
  setDetail(current=>current?.book.id===detail.book.id?{...current,book:saved,...(!remotely?{copy:{...current.copy,book:saved}}:{})}:current);
  if(remotely)setAvailable(current=>current&&current.origin===input.source.origin&&current.library===input.source.library?
   {...current,books:current.books.map(item=>item.id===saved.id?saved:item)}:current);
  if(remotely&&input.source.board&&modeRef.current==='nas')await loadCatalog(true);
  await refresh().catch(()=>{});
 };
 const chooseFacet=value=>{setFacet(value);setPage(1);};
 const browseFacet=value=>{
  setAllBooksView(true);chooseFacet(value);setFilter('');setDetail(null);
  if(section!=='library'||allReading||favorites)location.hash='library';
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
 const scheduleSync=()=>{if(canTryNas()){clearTimeout(pendingSync.current);pendingSync.current=setTimeout(()=>void sync(),350);}};
 const chooseFiles=target=>{fileTarget.current=target;picker.current?.click();};
 const importFiles=(files,target)=>action('import',async()=>{
  const {importLocal}=await import('./local-import.mjs'),origin=await importOrigin().catch(()=>'');
  let added=0,existing=0,queued=0;const failures=[];
  for(const file of files){
   try{
    const result=await importLocal(file,origin,label=>notify(file.name+'：'+label),phoneBoard.topics.map(t=>t.name));
    if(result.existing)existing++;else added++;
    if(target){await queueLocalShelfBook(result.key,target.source,target.shelf);queued++;}
   }
   catch(error){failures.push(file.name+'：'+errorText(error));}
  }
  const summary=[`已导入 ${added} 本图书`,existing?`${existing} 本已有本机副本`:'',queued?`${queued} 本已排队加入「${target.shelf.title}」`:'',...failures].filter(Boolean).join(' · ');
  if(failures.length)notify(summary);
  else{notify('');setSyncToast({text:summary});}
  if((added||queued)&&origin)scheduleSync();
 });
 const catalogLimit=useRef(24),indexCache=useRef(null);
 const phoneBoard=useMemo(()=>{
  let known=available?.board?.topics;
  if(!known)try{
   const library=localStorage.getItem('reader:layout-library');
   const scope=homeKey('nas:'+library,partition||localStorage.getItem('reader:username')||'admin');
   if(library)known=JSON.parse(localStorage.getItem(scope+':topics')||'[]');
  }catch{/* Standalone libraries use the default topics. */}
  const names=Array.isArray(known)?known.map(t=>t?.name).filter(name=>typeof name==='string'&&name&&name!=='待分类'):[];
  const counts=new Map((names.length?names:defaultTopics).map(name=>[name,0]));
  let unsorted=0;
  for(const {book} of books){
   if(book.topic)counts.set(book.topic,(counts.get(book.topic)??0)+1);else unsorted++;
  }
  return {topics:Array.from(counts,([name,count])=>({name,count})),unsorted};
 },[books,available?.board?.topics]);
 const currentTopics=mode==='local'?phoneBoard?.topics:available?.board?.topics;
 useEffect(()=>{if(currentTopics?.length)try{localStorage.setItem(layoutKey+':topics',JSON.stringify(currentTopics));}catch{}},[layoutKey,currentTopics]);
 const [fetching,setFetching]=useState(false),[queryResult,setQueryResult]=useState(null);
 const partial=!!available&&available.books.length<available.total;
 const savedIds=useMemo(()=>{
  const ids=new Set();
  for(const entry of books){
   const target=entry.state?.syncTarget??{origin:entry.origin,library:entry.library,book:entry.book.id};
   if(available&&target.origin===available.origin&&target.library===available.library)ids.add(target.book);
  }
  return ids;
 },[books,available]);
 const matchAvailability=book=>availability==='all'||savedIds.has(book.id)===(availability==='saved');
 const inTopic=book=>!topic||(book.topic||'待分类')===topic;
 const matchesOther=(book,state)=>(!favorites||book.favorite)&&(!readingState||(state?readingSummary(book,state).status:book.status)===readingState)&&matchesCatalog(book,filter,facet);
 const matchesFilters=(book,state)=>inTopic(book)&&matchesOther(book,state);
 const relatedCounts=rows=>{
  if(facet?.kind!=='tag')return;
  const counts=Object.create(null);
  for(const book of rows){
   const name=book.topic||'待分类';
   counts[name]=(counts[name]??0)+1;
  }
  return counts;
 };
 const hasFilters=!!(favorites||filter||topic||readingState||facet);
 const indexedSearch=mode==='nas'&&partial&&!!(titleOrder||hasFilters||allReading||availability!=='all');
 catalogLimit.current=page*24;
 const loadIndex=async()=>{
  if(indexCache.current?.source===available)return indexCache.current.data;
  const data=catalogIndex().then(result=>{
   if(result.library!==available.library||result.origin!==available.origin)throw new Error('书库地址已变化。');
   return result.books;
  });
  indexCache.current={source:available,data};
  try{return await data;}catch(error){if(indexCache.current?.data===data)indexCache.current=null;throw error;}
 };
 const [topicTags,setTopicTags]=useState([]);
 useEffect(()=>{
  let active=true;setTopicTags([]);
  if(topic&&facet?.kind!=='tag'){
   const list=mode==='local'?Promise.resolve(books.filter(entry=>matchesOther(entry.book,entry.state)).map(entry=>entry.book)):
    (partial?loadIndex():Promise.resolve(available?.books??[])).then(rows=>rows.filter(book=>matchAvailability(book)&&matchesOther(book)));
   void list.then(rows=>{if(active)setTopicTags(catalogOptions(rows.filter(inTopic),'tag').sort((a,b)=>b.count-a.count));}).catch(()=>{});
  }
  return()=>{active=false;};
 },[topic,available,mode,books,availability,filter,facet,readingState,favorites]);
 const queryId=JSON.stringify([titleOrder,allReading,favorites,filter,facet,topic,readingState,page,availability,availability==='all'?null:[...savedIds]]);
 const found=queryResult?.source===available&&queryResult.queryId===queryId?queryResult:null;
 useEffect(()=>{
  if(!indexedSearch||key||section!=='library'||!allReading&&available?.board&&!allBooksView)return;
  let active=true;
  setFetching(true);
  const load=async()=>{
   const index=await loadIndex();
   if(!active)return;
   const filtered=index.filter(book=>allReading?book.status==='reading':matchAvailability(book)&&matchesOther(book));
   const matches=allReading?filtered:filtered.filter(inTopic);
   if(!allReading&&titleOrder)matches.sort(byBookTitle);
   const ids=matches.slice(0,allReading?undefined:page*24).map(item=>item.id);
   const items=await catalogCards(available,ids);
   if(active)setQueryResult({queryId,source:available,items,total:matches.length,related:relatedCounts(filtered),ids:new Set(index.map(item=>item.id))});
  };
  const timer=setTimeout(()=>void load().catch(e=>{if(active)notify(errorText(e));}).finally(()=>{if(active)setFetching(false);}),160);
  return()=>{active=false;clearTimeout(timer);setFetching(false);};
 },[indexedSearch,queryId,key,section,available,allBooksView]);
 const moreBooks=()=>{
  if(indexedSearch||mode!=='nas'||!partial||page*24<available.books.length){setPage(n=>n+1);return;}
  void action('more-books',async()=>{
   const next=await extendCatalog(available);
   setAvailable(next);setPage(n=>n+1);
  });
 };
 const inProgress=useMemo(()=>{
  const source=allReading&&found?{...available,books:found.items}:available;
  return section==='library'&&!key?recentReading(books,mode==='nas'?source:undefined,Infinity):[];
 },[books,available,mode,section,key,allReading,found]);
 const destination=mode==='nas'?available:syncSource?.origin===config?syncSource:data.nasShelves;
 const staleBooks=!partition&&config&&destination?.origin===config?records.filter(entry=>needsRecovery(entry,destination)):[];
 const staleKeys=new Set(staleBooks.map(entry=>entry.key));
 const openRecovery=entries=>{
  if(operation.current)return;
  setContext(null);setDetail(null);notify('');setRecovery({entries});
 };
 const recoveryAction=entry=>!partition&&entry&&(entry.local||staleKeys.has(entry.key))?
  <button className="recover-book" disabled={!!busy} onClick={()=>openRecovery([entry])}>
   <UploadCloud size={17} aria-hidden="true"/>{entry.local&&!entry.released?'上传到 NAS':'重新关联 NAS'}</button>:null;
 const confirmRecovery=target=>action('recovery',async()=>{
  const update=values=>setRecovery(current=>current&&{...current,...values});
  try{
   const result=await recoverBooks(recovery.entries.map(entry=>entry.key),target,readingLocks,progress=>update({progress}));
   setSyncSource(target);update({result});
   if(modeRef.current==='nas')await loadCatalog(false);
   if(result.errors.length)notify(result.errors[0].title+'：'+result.errors[0].message);
   else setSyncToast({text:'已关联 '+result.linked+' 本，已补传 '+result.added+' 本。'});
  }catch(error){update({error:errorText(error)});notify(errorText(error));}
 });
 const pendingSyncBooks=records.filter(entry=>!staleKeys.has(entry.key)&&!(partition&&entry.local&&!entry.state?.syncTarget)&&!entry.state?.conflict&&hasChanges(entry.state)&&
  !(entry.released&&entry.local&&!entry.state?.syncTarget));
 const conflicts=progressConflicts(records.filter(entry=>!staleKeys.has(entry.key)&&key!==entry.key&&!checkingProgress.includes(entry.key)));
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
 if(current)return <InterfaceContext.Provider value={model}><LocalReader key={key} entry={current} onExit={leave} onBookInfo={()=>{
   setDetail({book:current.book,version:current.version,copy:current});leave();
  }} onRegisterExit={registerExitSave}/>{toast&&<div className="toast" role="status">{toast}</div>}{syncNotice}</InterfaceContext.Provider>;

 const local=mode==='local',space=route==='#storage',nasNotebook=new URLSearchParams(route.split('?')[1]).get('nas')==='1';
 const scope=local?'本机':'NAS';
 const board=local?phoneBoard:available?.board;
 const totalBooks=local?books.length:available?.total??0;
 const canShowHome=advanced&&!!board&&(totalBooks>0||loaded);
 const homeView=canShowHome&&!allBooksView&&!allReading;
 const topicPick=value=>{setTopic(value);setAllBooksView(true);setPage(1);};
 const autoTopics=async report=>{
  if(!local)return classifyLibrary(after=>nasDiscovery(available,'catalog/auto-topics',{after}),report);
  const pending=books.filter(entry=>!entry.book.topic);
  const choices=phoneBoard.topics.map(t=>t.name);
  let changed=0,processed=0;
  for(const entry of pending){
   const {book,version,topicProbe}=entry;
   const content=await getContent(entry.key);
   const subject=[book.series,...(book.tags??[]),topicProbe?.subject].filter(Boolean).join(' ');
   const name=classifyTopic(choices,{...book,subject,stem:version.filename?.replace(/\.[^.]+$/,'')},content?.sections??[]);
   if(name&&await setMissingTopic(entry.key,name))changed++;
   processed++;
   if(processed%8===0)report({processed,changed,remaining:pending.length-changed});
  }
  return {processed,changed,remaining:pending.length-changed};
 };
 const saveFilter=async rule=>{
  const command={action:'save',rule};
  if(local)await localShelves(books,command);else await nasDiscovery(available,'smart-shelves',command);
  notify('已保存到「我的书单 → 智能书单」');
 };
 const discoveryKey=local?'phone':available?.origin+'|'+available?.library;
 const openMatch=async hit=>{
  if(hit.key){
   didEnter.current=true;
   location.hash=readingKey(hit.key)+'?'+passageLink(hit);
  }else{
   const copy=downloadedFor(books,available,hit.book).find(item=>sourceVersion(item)===hit.version);
   if(copy){
    const row=(await getContent(copy.key))?.sections[hit.section];
    const line=row?.text.split(/\n+/).filter(Boolean)[hit.paragraph];
    if(line?.slice(hit.offset,hit.offset+hit.length)===hit.match){
     didEnter.current=true;location.hash=readingKey(copy.key)+'?'+passageLink(hit);return;
    }
   }
   await openOnlineBook(available,{id:hit.book,title:hit.title,author:hit.author},{id:hit.version},false,passageLink(hit));
  }
 };
 const smartDetail=book=>{
  if(local){
   const copy=books.find(entry=>entry.key===book.localKey);
   if(copy)setDetail({book:copy.book,version:copy.version,copy});
   else notify('本机副本已变化，请刷新。');
   return;
  }
  const version=book.versions.find(v=>v.available&&v.id===book.progress?.version_id)??book.versions.find(v=>v.available);
  const copy=preferredCopy(downloadedFor(books,available,book.id),version?.id);
  setDetail({book,version:copy?.version??version,copy,source:available,online});
 };
 const related=facet?.kind!=='tag'?undefined:indexedSearch?found?.related:relatedCounts(
  local?books.filter(entry=>matchesOther(entry.book,entry.state)).map(entry=>entry.book):
   (available?.books??[]).filter(book=>matchAvailability(book)&&matchesOther(book)));
 const inCatalog=indexedSearch?found?.items??[]:available?.books.filter(book=>matchAvailability(book)&&matchesFilters(book))??[];
 const matches=local?books.filter(entry=>matchesFilters(entry.book,entry.state)):inCatalog;
 if(titleOrder&&!indexedSearch)matches.sort((a,b)=>byBookTitle(local?a.book:a,local?b.book:b));
 const nasIds=found?.ids??new Set(available?.books.map(book=>book.id)??[]);
 const otherBooks=local?books:books.filter(entry=>{
  const target=entry.state?.syncTarget??{origin:entry.origin,library:entry.library,book:entry.book.id};
  return conflicts.some(conflict=>conflict.key===entry.key)||target.origin!==available?.origin||target.library!==available?.library||!nasIds.has(target.book);
 });
 const localMatches=local?matches:availability==='remote'||topic||readingState?[]:otherBooks.filter(entry=>matchesFilters(entry.book,entry.state));
 if(titleOrder&&!local)localMatches.sort((a,b)=>byBookTitle(a.book,b.book));
 const facetBooks=Array.from(new Map([...(local?[]:available?.books??[]),...otherBooks.map(entry=>entry.book)].map(book=>[book.id,book])).values());
 const recent=allReading?inProgress.slice(0,readingPage*24):inProgress.slice(0,1);
 const snapshot=data.nasShelves,shelf=snapshot?.shelves.find(item=>item.id===selectedShelf);
 const sectionTitle=favorites?'收藏图书':space?'离线空间':wishOpen?'心愿单':allReading?'在读图书':selectedShelf?shelf?.title??'书单详情':section==='library'?(local?(config&&(!online||nasReachable===false)?'本机书库 · 离线':'本机书库'):'NAS 书库'):section==='notes'?'我的笔记':menus.find(item=>item[0]===section)[1];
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
 const libraryHome=section==='library'&&!space&&!allReading;
 const tab=favorites?'favorite':allReading?'reading':wishOpen?'wishlist':section;
 const extra=Object.keys(uiLinks).filter(id=>!ui.links.includes(id));
 const bodySearch=<PassageSearch key={discoveryKey} initial={filter} scope={scope} onOpen={openMatch}
     search={(query,after,signal)=>local?localPassages(books,query,after,signal):nasDiscovery(available,'search/text',{query,after})}/>;
 const viewSwitch=(libraryView,compact=false)=>{
  const label=libraryView==='list'?'封面视图':'列表视图';
  return <button aria-label={label} title={label} onClick={()=>setShelfView(libraryView==='list'?'grid':'list')}>
   {libraryView==='list'?<LayoutGrid size={18}/>:<List size={18}/>}{!compact&&label}
  </button>;
 };
 const renderHome=preferences=>{
  if(!board)return <p className="settings-help">当前书库未提供阅读首页，请检查连接后重试。</p>;
  const reading=readingHomeProfile(preferences.ui);
  const context=reading===preferences.ui?preferences:{...preferences,ui:reading,preset:'reading'};
  return <InterfaceContext.Provider value={context}><HomeDashboard key={layoutKey} layout={reading.layout} board={board} local={local}
   emptyLibrary={totalBooks===0&&<div className="home-browse"><button disabled={!!busy} onClick={()=>setImportChoices(true)}>添加第一本书</button></div>}
   revision={local?records:available} goals={local?'reader:review-daily-minutes'+(partition?':'+partition:''):layoutKey+':minutes'}
   load={body=>local?localHome(records,data.stats,body):nasDiscovery(available,'catalog/home',body)}
   recent={inProgress.slice(0,4).map(row=>{
    const book=row.remote??row.book,progress=readingSummary(book,row.copy?.state);
    return {...book,id:row.copy?.key??book.id,row,copy:row.copy,progress:{position:{fraction:(progress.percent??0)/100},updated:row.time?new Date(row.time).toISOString():undefined}};
   })} total={Math.max(inProgress.length,board.counts?.reading??0)}
   allReading={openAllReading} allBooks={()=>changeTab(true)} topic={topicPick}
   cover={(book,small)=><MobileCover book={book.row?.remote??book.row?.book??book} copy={book.copy}
    source={book.row?book.row.source:local?undefined:available} small={!!small}/>}
   detail={b=>b.row?setDetail({...b.row,book:b.row.remote??b.row.book,online}):smartDetail(b)}
   read={b=>{
    if(b.row){const row=b.row;readVersion(row.remote??row.book,row.version,row.copy,row.source);return;}
    if(local){const entry=books.find(e=>e.key===b.localKey);if(entry)enterLocal(entry);return;}
    const v=b.versions.find(v=>v.available&&v.id===b.progress?.version_id)??b.versions.find(v=>v.available);
    const copy=preferredCopy(downloadedFor(books,available,b.id),v?.id);
    readVersion(b,copy?.version??v,copy,available);
   }}
   pinned={<SmartShelves home key={discoveryKey} scope={scope} send={command=>local?localShelves(books,command):nasDiscovery(available,'smart-shelves',command)} onBook={smartDetail}/>}
   notes={n=>{location.hash='notes?'+new URLSearchParams({...(!local?{nas:'1'}:{}),...(n?{book:local?n.noteKey:n.book_id,note:n.id}:{kind:'important'})});}}
   openNote={n=>{
    if(local){didEnter.current=true;location.hash=readingKey(n.localKey,n.id);return;}
    const copy=downloadedFor(books,available,n.book_id).find(entry=>sourceVersion(entry)===n.readable);
    if(copy&&copy.state?.remoteNotes?.some(note=>note.id===n.id)){didEnter.current=true;location.hash=readingKey(copy.key,n.id);return;}
    void action('note',()=>openOnlineBook(available,{id:n.book_id,title:n.title},{id:n.readable},false,'note='+n.id));
   }}/></InterfaceContext.Provider>;
 };
 const renderCollection=({shelfView:libraryView,ui,preset})=>{
 const catalogRows=!local?matches.slice(0,page*24).map(book=>{
  const version=book.versions.find(v=>v.id===choice[book.id])||book.versions.find(v=>v.id===book.progress?.version_id)||book.versions[0];
  const downloads=downloadedFor(books,available,book.id);
  return {book,version,copy:preferredCopy(downloads,version?.id),downloaded:downloads.some(entry=>sourceVersion(entry)===version?.id)};
 }):[];
 const queue=advanced&&preset==='catalog'&&ui.download&&!fetching?
  catalogRows.filter(row=>row.version&&!row.downloaded).map(({book,version})=>({book,version})):[];
 return <section className="offline-collection" aria-labelledby="offline-collection-heading" data-view={libraryView}>
  {loaded&&!records.length&&local&&<div className="first-import">
   <div><BookPlus size={42} aria-hidden="true"/></div>
   <h2 id="offline-collection-heading">把第一本书放进书库</h2>
   <p>从手机导入 PDF、EPUB、TXT 或 Markdown 文件，随时离线阅读。</p>
   <button className="primary" disabled={!!busy} onClick={()=>chooseFiles(null)}><Plus size={18}/>添加第一本书</button>
   {!config&&<a href="/settings.html#connection">连接 NAS 书库<ChevronRight size={16}/></a>}
  </div>}
  {(!local||records.length>0)&&<>
   <div className="offline-search"><Search size={16} aria-hidden="true"/>
    <input aria-label="搜索图书" placeholder="搜索图书" value={filter} onChange={event=>{setFilter(event.target.value);setPage(1);}}/>
    {pin('fulltext')&&bodySearch}
   </div>
   <div className="phone-library-bar">
   <h2 className="offline-list-heading" id="offline-collection-heading">{hasFilters||!local&&availability!=='all'?'筛选结果':'全部图书'} <span>{hasFilters||!local&&availability!=='all'?(indexedSearch?found?.total??0:matches.length)+(local?0:localMatches.length):local?books.length:available?.total??0} 本</span></h2>
    {pin('filter')&&<button aria-label="筛选图书" aria-expanded={showFilters} onClick={()=>setShowFilters(!showFilters)}>
     <SlidersHorizontal size={16}/><span>筛选</span>
    </button>}
    {pin('sort')&&<button aria-label="按书名排序" title={titleOrder?'恢复默认排序':'按书名排序'} aria-pressed={titleOrder}
     onClick={()=>{setPage(1);setTitleOrder(!titleOrder);}}><ArrowDownWideNarrow size={18}/></button>}
    {pin('view')&&viewSwitch(libraryView,true)}
    <MoreActions title="更多书库操作">
     {!pin('sort')&&<button onClick={()=>{setPage(1);setTitleOrder(!titleOrder);}}>{titleOrder?'恢复默认排序':'按书名排序'}</button>}
     <a href="/settings.html#appearance">界面设置</a>
     <a href="/settings.html#catalog">目录与导入</a>
    </MoreActions>
   </div>
  </>}
  {!local&&<div className="pro-switch" role="group" aria-label="下载状态">{[['all','全部'],['saved','已下载'],['remote','未下载']].map(([id,label])=><button key={id} aria-pressed={availability===id} onClick={()=>{setPage(1);setAvailability(id);}}>{label}</button>)}
   {queue.length>0&&<button className="catalog-download" disabled={!!busy||!online||nasReachable===false}
    title="下载当前已显示的未保存图书" onClick={()=>downloadGroup(available,queue)}>批量下载 {queue.length}</button>}
  </div>}
  {local&&records.length>books.length&&<details className="offline-panel">
   <summary>已保留阅读记录 · {records.length-books.length} 本</summary>
   {records.filter(entry=>entry.released).map(entry=><p key={entry.key}>
    <button className="text-button" onClick={()=>setContext(entry)}><span className="book-title-preview">{entry.book.title}</span></button>
    {entry.local?' · 重新导入同一原件':' · 从 NAS 重新下载'}
   </p>)}
  </details>}
  {hasFilters&&!showFilters&&<button className="text-button phone-clear" onClick={()=>{resetFilters();if(favorites)location.hash='library';}}>清除筛选</button>}
  {(!local||books.length>0)&&showFilters&&<div className="offline-catalog-controls">
   <CatalogFacetControl books={facetBooks} topic={topic} onTopic={board?topicPick:undefined} loadBooks={!local&&partial?async()=>{
    const index=await loadIndex(),ids=new Set(index.map(item=>item.id));
    return [...index,...otherBooks.map(entry=>entry.book).filter(book=>!ids.has(book.id))];
   }:undefined} facet={facet} onPick={chooseFacet}/>
  </div>}
  {board&&totalBooks>0&&showFilters&&<div className="topic-filter-row">
   <TopicFilter counts={related} topics={board.topics} topic={topic} pick={topicPick} tags={topicTags} tag={facet?.kind==='tag'?facet.value:''} chooseTag={value=>chooseFacet(value?{kind:'tag',value}:null)}/>
   <select aria-label="阅读状态" value={readingState} onChange={event=>{setReadingState(event.target.value);setPage(1);}}>
    <option value="">全部状态</option><option value="to_read">待读</option><option value="reading">在读</option><option value="finished">已读</option>
   </select>
   {hasFilters&&<button onClick={()=>{resetFilters();if(favorites)location.hash='library';}}>清除筛选</button>}
   {hasFilters&&(!indexedSearch||found)&&(!facet||facet.kind==='tag')&&filter.length<=100&&availability==='all'&&<SaveFilter
    rule={{topic,tag:facet?.value||'',keyword:filter,status:readingState,format:'',favorite:favorites,annotated:false,sort:'recent'}}
    total={indexedSearch?found?.total??0:matches.length} save={saveFilter}/>}
  </div>}
  {topic==='待分类'&&board&&(local||!partition&&available?.capabilities?.includes('auto-topics'))&&
   <AutoTopicAction key={sourceKey} total={board.unsorted} local={local} run={autoTopics} refresh={async()=>{
    setPage(1);
    if(local)await refresh();else if(modeRef.current==='nas')await loadCatalog(true);
   }}/>}
  {fetching&&<p role="status">正在核对全部图书…</p>}
  {loaded&&!fetching&&(!local||books.length>0)&&!matches.length&&!localMatches.length&&<p className="offline-empty">没有找到符合条件的图书。</p>}
  {!local&&<ul className="offline-books" aria-label="NAS 全部图书">
   {catalogRows.map(({book,version,copy,downloaded})=>{
    const open=()=>readVersion(book,version,copy,available);
    const reading=readingSummary(book,copy?.state);
    return <li key={book.id} className="offline-item">
     <BookTitle book={book} copy={copy} source={available}
      subtitle={[book.author,book.topic,copy?'可离线阅读':version?.format.toUpperCase()??'暂无可读版本',reading.label+(reading.status==='reading'&&reading.percent!=null?` ${reading.percent}%`:'')].filter(Boolean).join(' · ')}
      onDetail={()=>setDetail({book,version:copy?.version??version,copy,source:available,online})} onHold={copy?()=>setContext(copy):undefined}/>
     {book.versions.length>1&&<select className="offline-version" aria-label={'文件版本：'+book.title} value={version.id} disabled={!!busy}
      onChange={event=>setChoice({...choice,[book.id]:event.target.value})}>{book.versions.map(v=><option key={v.id} value={v.id}>{v.filename||v.format.toUpperCase()}</option>)}</select>}
     <div className="offline-actions">
      <button className="offline-read" onClick={open} disabled={!copy&&(!!busy||!version)}>{readingLabel(book,copy?.state,'开始阅读')}</button>
      {ui.download&&<button className="offline-shelf-download" disabled={!!busy||downloaded||!version} aria-label={(downloaded?'已下载：':version?'下载到本地：':'暂无可下载版本：')+book.title}
       title={downloaded?'已下载':version?'下载到本地':'暂无可下载版本'}
       onClick={()=>downloadToPhone(book,version,available)}>
       <Download size={18} aria-hidden="true"/></button>}
     </div>
    </li>;
   })}
  </ul>}
  {!local&&localMatches.length>0&&<h2 className="offline-list-heading">本机其他图书</h2>}
  <ul className="offline-books" aria-label="本机图书">
   {localMatches.slice(0,page*24).map(entry=>{
    const state=entry.state;
    const subtitle=[entry.version.format.toUpperCase(),'本机已保存',
     staleKeys.has(entry.key)?'待重新关联':conflicts.some(item=>item.key===entry.key)?'待选择进度':config&&hasChanges(state)&&!(partition&&entry.local&&!state.syncTarget)?'待同步':'',
     state?.status==='finished'?'已读完':state?.status==='reading'||state?.openedAt?'在读 · '+where(state.position):'',
     ocrWorking===entry.key?'正在识别文字':''].filter(Boolean).join(' · ');
    return <li key={entry.key} className="offline-item">
     <BookTitle book={entry.book} copy={entry} subtitle={subtitle}
      onDetail={()=>setDetail({book:entry.book,version:entry.version,copy:entry})} onHold={()=>{if(!operation.current)setContext(entry);}}/>
     {conflicts.some(item=>item.key===entry.key)&&<div className="offline-conflict"><button type="button" className="text-button" onClick={()=>openProgress(progressChoiceHref([entry]))}>选择保留的阅读位置</button></div>}
     <div className="offline-actions">
      <button className="offline-read" onClick={()=>enterLocal(entry)}>{readingLabel(entry.book,state,'开始阅读')}</button>
     </div>
    </li>;
   })}</ul>
  {(matches.length>page*24||localMatches.length>page*24||!local&&partial&&(!indexedSearch||(found?.total??0)>page*24))&&<button disabled={!!busy} onClick={moreBooks}>查看更多</button>}
  </section>;
 };
 const previewSource=new URLSearchParams(route.split('?')[1]).get('preview');
 const readyToPreview=loaded&&previewSource===(local?'phone':available?.library)&&advanced;
 const applyPreview=all=>{
  history.replaceState(null,'','#library');
  setRoute('#library');changeTab(all);
 };
 const exitPreview=()=>location.replace('/settings.html#appearance');
 return <InterfaceContext.Provider value={model}><BoardContext.Provider value={board??{topics:[],unsorted:0}}>
 <LibraryPreviewContext.Provider value={(all,draft)=>all?renderCollection(draft):renderHome(draft)}>
  {previewSource&&(readyToPreview?
   <SettingsPreview key={layoutKey} onLanding={applyPreview} close={exitPreview}/>:
   <Dialog title="书库预览" onClose={exitPreview} className="preview-wait">
    <p>{!loaded?'正在读取书库…':previewSource!=='phone'?'正在连接已选择的 NAS 书库，连接不可用时可返回设置切换到本地模式。':'当前书库的布局已变化，请返回设置重新打开。'}</p>
    <button onClick={exitPreview}>返回设置</button>
   </Dialog>)}
 <main data-density={ui.density} data-mode={advanced?'advanced':'classic'} className={'offline-shelf'+(libraryHome?' library-home':'')}>
  {importInput}
  <header className="offline-header">
   {allReading?<button className="offline-shelf-back" aria-label="返回书库" title="返回书库" onClick={closeAllReading}><ChevronLeft size={24} aria-hidden="true"/></button>
   :selectedShelf||wishOpen?<button className="offline-shelf-back" aria-label="返回我的书单" title="返回我的书单" onClick={wishOpen?()=>{location.hash='shelves';}:closeShelf}>
    <ChevronLeft size={24} aria-hidden="true"/></button>:<button className="offline-product" aria-label="NAS 书库信息" title="NAS 书库信息" onClick={()=>setProductInfo(true)}>
    <BookOpen size={20} aria-hidden="true"/></button>}
   <div className={'offline-heading'+(section==='shelves'&&!selectedShelf?' offline-heading-shelves':'')}><h1 tabIndex={-1} ref={heading}>{sectionTitle}</h1></div>
   <div className="offline-lead-actions">
    <MessageCenter key={layoutKey} scope={layoutKey} platform={Capacitor.getPlatform()==='ios'?'ios':'android'}
     home={libraryHome&&!previewSource} sync={!local&&available?.capabilities?.includes('messages')?body=>nasDiscovery(available,'catalog/messages',body):undefined}/>
    {libraryHome&&pin('add')&&<button className="offline-tool offline-import" aria-label="导入图书" title="导入图书" disabled={!!busy} onClick={()=>setImportChoices(true)}>
      <Plus size={23} aria-hidden="true"/></button>}
    {config&&(!advanced||!libraryHome)&&(section==='library'||section==='shelves')&&<button className={'offline-tool'+(busy==='sync'?' is-syncing':'')} aria-label={busy==='sync'?'同步中':'同步 NAS'}
     title="同步 NAS" onClick={()=>void sync(true)} disabled={!!busy}><RefreshCw size={18} aria-hidden="true"/></button>}
    {ui.mode==='advanced'&&<MoreActions title="全部功能">
     {libraryHome&&!pin('add')&&<button disabled={!!busy} onClick={()=>setImportChoices(true)}>导入图书</button>}
     {libraryHome&&config&&<button onClick={()=>void sync(true)} disabled={!!busy}>同步 NAS</button>}
     {advanced&&libraryHome&&!favorites&&!pin('layout')&&<EditorButton onLanding={changeTab}/>}
     {libraryHome&&!homeView&&!pin('view')&&viewSwitch(libraryView)}
     {libraryHome&&!homeView&&!pin('filter')&&<button onClick={()=>setShowFilters(!showFilters)}>筛选图书</button>}
     {libraryHome&&!pin('fulltext')&&bodySearch}
     {extra.map(id=><button key={id} onClick={()=>selectSection(id)}>{uiLinks[id]}</button>)}
     <a href="/settings.html#appearance">界面设置</a>
    </MoreActions>}
   </div>
  </header>
  {libraryHome&&<LibraryPullRefresh busy={busy} connected={!!config} onRefresh={()=>sync(true)}/>}
  <MobileNav active={ui.links.includes(tab)?tab:section} onSelect={selectSection}/>
  <ProgressConflictAlert entries={conflicts} onOpen={openProgress}/>
  {recovery&&<RecoveryDialog {...recovery} onClose={()=>setRecovery(null)} onConfirm={confirmRecovery} running={busy==='recovery'}/>}
  {staleBooks.length>0&&section==='library'&&<section className="sync-attention">
   <p>{staleBooks.length} 本图书的原书库或版本已变化，本机记录仍保留。</p>
   <button className="primary" disabled={!!busy} onClick={()=>openRecovery(staleBooks)}>恢复同步</button>
   <a href="/settings.html#connection">连接设置</a>
  </section>}
  {config&&pendingSyncBooks.length>0&&section==='library'&&<details className="sync-attention">
   <summary>{pendingSyncBooks.length} 本待同步{!online||nasReachable===false?'，已保存到本机':''}</summary>
   <ul>{pendingSyncBooks.map(entry=><li key={entry.key}><span className="book-title-preview">{entry.book.title}</span></li>)}</ul>
   <button disabled={!online||!!busy} onClick={()=>void sync(true)}>重新同步</button>
   <a href="/settings.html#connection">连接设置</a>
  </details>}
  {message&&<div className="offline-message"><span role="status">{message}{/登录|账号已变化/.test(message)&&<a href="/settings.html#connection"> 前往连接设置</a>}</span><button aria-label="关闭提示" onClick={()=>notify('')}><X size={17} aria-hidden="true"/></button></div>}
  {syncNotice}
  {importChoices&&<Dialog title="添加书籍" className="import-choices" onClose={()=>setImportChoices(false)}>
   <button className="primary" onClick={()=>{setImportChoices(false);chooseFiles(null);}}>从手机导入文件</button>
   {partition?<p>普通读者导入的文件只保存在本机。</p>:config?<button disabled={!online} onClick={()=>{setImportChoices(false);void action('tasks',()=>openImportTasks(config));}}>扫描 NAS 目录与查看进度</button>:<a href="/settings.html#connection">连接 NAS</a>}
   <a href="/settings.html#catalog">目录与导入设置</a>
  </Dialog>}
  {batch&&<DownloadQueue batch={batch} running={busy==='batch-download'} stop={()=>{stopBatch.current=true;}} close={()=>setBatch(null)} retry={rows=>downloadGroup(batch.source,rows,true)}/>}
  {space&&<OfflineSpace books={books} busy={busy} onManage={setContext}/>}
  {productInfo&&<ProductInfo origin={config} onClose={()=>setProductInfo(false)}/>}
  {detail&&<BoardContext.Provider value={editScope==='local'?phoneBoard:detail.source?.board??board??{topics:[]}}><BookDetails {...detail} recoveryAction={recoveryAction(detail.copy)} ocrActive={!!detail.copy&&ocrWorking===detail.copy.key} editScope={editScope} onSave={saveDetail}
   onFavorite={(detail.source?online&&nasReachable!==false:detail.copy)&&!busy?
     ()=>action('favorite',()=>saveDetail({favorite:!detail.book.favorite})):undefined} onClose={()=>setDetail(null)}
   onFacet={browseFacet}
   downloading={busy===detail.book.id}
   onDownload={detail.source&&detail.version?.available&&online&&nasReachable!==false&&!busy?
    ()=>downloadToPhone(detail.book,detail.version,detail.source):undefined}
   onRead={detail.copy||detail.version?.available&&detail.source&&online&&nasReachable!==false?
    ()=>readVersion(detail.book,detail.version,detail.copy,detail.source):undefined}/></BoardContext.Provider>}
  {context&&<BookActions entry={context} recoveryAction={recoveryAction(context)} onClose={()=>setContext(null)} onRemove={erase=>{
   const prompt=erase?'永久删除《'+context.book.title+'》的本机副本、笔记、进度、统计和本机书单关联？此操作无法撤销。手机原文件和 NAS 数据不会删除。':
    '仅释放《'+context.book.title+'》的离线文件和排版缓存，保留笔记、进度、统计和书单。'+
    (context.local?'请确保手机原文件仍可用，重新导入同一文件即可恢复阅读。':'重新下载同一版本即可恢复阅读。');
   if(!window.confirm(prompt))return;
   setContext(null);void action('remove',async()=>{
    try{await removeBook(context,erase);}catch(error){await refresh();throw error;}
    notify(erase?'已删除本机副本和记录。':'已释放离线文件，阅读记录已保留。');
   });
  }}/>}
  {newShelf&&<NewShelf onClose={()=>setNewShelf(false)} onSave={async name=>{
   const created=await createNasShelf(name,data.nasShelves);
   await refresh();openShelf(shelfHref(created.id));
  }}/>}
  {shelfEditor&&<AddShelfBooks {...shelfEditor} books={books} online={online&&nasReachable!==false}
   onClose={()=>setShelfEditor(null)}
   onFiles={partition?undefined:()=>{chooseFiles(shelfEditor);setShelfEditor(null);}}
   onSave={async(mode,ids)=>{
    if(mode==='nas'){await addNasShelfBooks(shelfEditor.source,shelfEditor.shelf,ids);await refresh();}
    else{
     for(const id of ids)await queueLocalShelfBook(id,shelfEditor.source,shelfEditor.shelf);
     await refresh();notify(`${ids.length} 本已排队加入「${shelfEditor.shelf.title}」。`);scheduleSync();
    }
   }}/>}
  {section==='shelves'&&!selectedShelf&&!wishOpen&&<>
   <ShelfList snapshot={snapshot} busy={busy} connected={!!config} online={online&&nasReachable!==false} onOpen={openShelf} onCreate={()=>setNewShelf(true)}/>
   <div className="offline-wishlist-entry"><a href="#wishlist"><NavGlyph icon={Sparkles} tone="wish"/>心愿单<ChevronRight size={17} aria-hidden="true"/></a></div>
   <SmartShelves canPin={!!board} key={discoveryKey} scope={scope} send={command=>local?localShelves(books,command):nasDiscovery(available,'smart-shelves',command)} onBook={smartDetail}/>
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
   onDownload={downloadToPhone} onBatch={downloadGroup}/>}
  {section==='notes'&&<>
   <div className="stats-source" role="group" aria-label="笔记来源">
    <button aria-pressed={!nasNotebook} onClick={()=>{location.hash='notes';}}>本机笔记</button>
    <button aria-pressed={nasNotebook} disabled={!config||!online||nasReachable===false} onClick={()=>{location.hash='notes?nas=1';}}>NAS 笔记</button>
   </div>
   {nasNotebook?<NotebookWorkspace phone hash={route} load={nasNotes} actions={n=>n.readable&&<button disabled={!!busy||!online} onClick={()=>void action('note',()=>openOnlineBook(n.source,{id:n.book_id,title:n.title,author:n.author},{id:n.readable},false,'note='+n.id))}>查看 NAS 原文</button>}/>:
    <Notes refresh={refresh} books={historyBooks} onOpenOnline={(entry,note)=>void action('note',()=>openOnlineBook(entry,entry.book,entry.version,false,'note='+note.id))}
     connected={!!config&&online&&nasReachable!==false&&!busy} readingKey={readingKey} hash={route} loading={!loaded}/>}
  </>}
  {section==='stats'&&<Stats books={historyBooks} rows={data.stats} connected={!!config&&online&&nasReachable!==false}/>}
  {section==='library'&&!space&&<>
  {!local&&ui.mode==='advanced'&&!board&&<p className="settings-help">当前 NAS 暂不支持高级首页，已显示原系统书架。</p>}
  {!allReading&&!favorites&&canShowHome&&<HomeTabs all={!homeView} total={totalBooks} change={changeTab}>
   <div className="home-actions">{homeView&&<HomeSearch key={layoutKey} query={filter} setQuery={setFilter}
    submit={()=>{setAllBooksView(true);setPage(1);}} find={async (term,signal)=>{
     const rows=local?books.map(entry=>({...entry.book,localKey:entry.key,copy:entry})):partial?await loadIndex():available.books;
     const found=rows.filter(b=>matchesCatalog(b,term,null));
     if(signal.aborted)return {total:0,books:[]};
     return {total:found.length,books:!local&&partial?await catalogCards(available,found.slice(0,4).map(b=>b.id)):found.slice(0,4)};
    }} detail={smartDetail} cover={b=><MobileCover book={b} copy={b.copy} source={local?undefined:available}/>}>
    {pin('fulltext')&&bodySearch}
   </HomeSearch>}{pin('layout')&&<EditorButton onLanding={changeTab}/>}
    {config&&pin('refresh')&&<button className="icon-button" disabled={!!busy} aria-label="同步 NAS" onClick={()=>void sync(true)}><RefreshCw size={18}/></button>}</div>
  </HomeTabs>}
  {recent.length>0&&(allReading||!advanced&&!hasFilters&&availability==='all')&&<section className={'offline-recent'+(allReading?' offline-reading-list':'')} aria-labelledby="offline-recent-title">
   <div className="offline-recent-heading"><h2 id="offline-recent-title">{allReading?`全部在读 ${inProgress.length} 本`:'继续阅读'}</h2>
    {!allReading&&<button className="offline-more" onClick={openAllReading}>全部在读 {Math.max(inProgress.length,board?.counts?.reading??0)}<ChevronRight size={16} aria-hidden="true"/></button>}</div>
   <ul>{recent.map(row=>{
    const progress=readingSummary(row.remote??row.book,row.copy?.state);
    return <li key={row.copy?.key??row.book.id}>
     <BookTitle book={row.remote??row.book} copy={row.copy} source={row.source} subtitle={progress.percent==null?'在读':progress.percent+'%'}
      onDetail={()=>setDetail({...row,book:row.remote??row.book,online})}/>
     <button className="offline-read" onClick={()=>readVersion(row.remote??row.book,row.version,row.copy,row.source)} disabled={!!busy&&!row.copy}><BookOpen size={15} aria-hidden="true"/>继续阅读</button>
    </li>;
   })}</ul>
   {allReading&&inProgress.length>recent.length&&<button className="offline-more" onClick={()=>setReadingPage(value=>value+1)}>查看更多在读图书</button>}
  </section>}
  {allReading&&!recent.length&&<p className="offline-empty">暂无在读图书。</p>}
  {homeView&&renderHome(model)}
  {!allReading&&!homeView&&renderCollection(model)}
  </>}
 </main></LibraryPreviewContext.Provider></BoardContext.Provider></InterfaceContext.Provider>;
}

const compat='/nas-web-compat.js';
import(/* @vite-ignore */compat).finally(()=>createRoot(document.getElementById('offline-root')).render(<OfflineApp/>));
