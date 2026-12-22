import {readingContent,originalUrl} from './offline-content.mjs';
import {Capacitor,registerPlugin} from '@capacitor/core';
import {partition,allBooks,librarySnapshot,getState,getOriginal,getOcrState,storePdfPageResults,mirroredPdfPage,updateState,saveDownload,discardDownload,getLocalData,updateLocalData,patchBookMetadata} from './offline-db.mjs';
import {undoHighlight,newReadingState,editProgress,beginProgress,applyProgress,clearMatchingProgressConflict,reconcileRemoteProgress,hasChanges,editNote,visibleNotes,applyNote,downloadedFor} from './offline-state.mjs';
import {bindingOf,catalogByHash,fileHash,needsRecovery,reconnectState} from './library-recovery.mjs';
import {deviceChange,deviceKey} from './device-reading.mjs';
import {recordLocal} from './local-collection.mjs';
import {projectShelves,shelfCacheKey,queueShelfMembership,removeShelfMembership} from './nas-shelves.mjs';
import {exchangePdfPages,reusablePdfText} from './pdf-text-sync.mjs';
import {confirmedProgress} from './progress-conflicts.mjs';
import {mayCompareProgress} from './reading-location.mjs';
import {downloadContent} from './content-download.mjs';
import {contentCache,pruneContentCache} from './offline-db.mjs';
import {prioritizedPdfBooks,summarizeOcr} from './ocr-pages.mjs';

const native=registerPlugin('NasReader');
const id=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const uuid=()=>crypto.randomUUID().replace(/-/g,'');
const supported=new Set(['txt','md','markdown','pdf','epub']);
const pdfTasks=new Map(),pdfChecked=new Map(),pdfDirty=new Set();
let pdfBackground;
let running=null;
let ordering=null;
let lastShelfPull={origin:'',library:'',time:0},shelfPull;
function writeCatalog(task){
 const current=ordering??running;
 const pending=Promise.resolve(current).catch(()=>{}).then(task).finally(()=>{if(ordering===pending)ordering=null;});
 return ordering=pending;
}
export const offlineActive=()=>Capacitor.isNativePlatform();
// After VPN teardown WebView can stay offline even while Android can reach
// a LAN server. This only permits a probe; the NAS response decides availability.
export const canTryNas=()=>navigator.onLine||Capacitor.getPlatform()==='android';
export const readingChrome=fullscreen=>native.setReadingFullscreen({fullscreen});
export const readingAwake=enabled=>native.setReadingKeepScreenOn({enabled});
export const androidReadingSpeech=()=>offlineActive()&&Capacitor.getPlatform()==='android'?readingSpeech:undefined;
export const androidVoiceProfiles=()=>offlineActive()&&Capacitor.getPlatform()==='android'?readingVoiceProfiles:undefined;
const readingVoiceProfiles=async()=> (await native.listReadingVoices()).voices??[];
function readingSpeech(text,rate,signal,language,render){
 if(signal.aborted)return Promise.reject(new DOMException('已停止朗读。','AbortError'));
 const id=uuid();
 const stop=()=>{void native.stopReadingSpeech({id}).catch(()=>{});};
 signal.addEventListener('abort',stop,{once:true});
 return native.speakReadingChunk({id,text,rate,language,voiceId:render?.voiceId??'',pitch:render?.pitch??1}).finally(()=>signal.removeEventListener('abort',stop));
}
const request=async(path,body)=> (await native.offlineRequest({path,...(body===undefined?{}:{body})})).value;
const storageKey=p=>p.storageOrigin||p.origin||'';
export const profile=async()=>storageKey(await native.getProfile());
export async function importOrigin(){
 const p=await native.getProfile();
 return p.temporary?'':storageKey(p);
}
let selecting,lastSelection=0;
export async function selectConnection(force=false){
 if(Capacitor.getPlatform()!=='android'||!force&&(running||ordering||pdfBackground))return;
 if(selecting)return selecting;
 if(!force&&Date.now()-lastSelection<10000)return;
 lastSelection=Date.now();
 selecting=native.selectConnection().finally(()=>{selecting=null;});
 return selecting;
}
export async function nasDiscovery(source,path,body){
 if(!source?.capabilities?.includes('discovery'))throw new Error('当前 NAS 版本暂不支持此功能，请使用本机模式。');
 if(source.origin!==await profile())throw new Error('NAS 地址已变化，请刷新。');
 const result=await request('/api/'+path,{...body,library:source.library});
 if(source.origin!==await profile())throw new Error('NAS 地址已变化，请刷新。');
 return result;
}
export async function openImportTasks(origin){
 if(!origin||origin!==await profile())throw new Error('请先检查 NAS 连接设置。');
 return native.connect({origin,allowHttp:origin.startsWith('http:'),tasks:true});
}
export async function nasNotes(body,signal){
 const origin=await profile(),info=await identity();
 if(!info.capabilities?.includes('notebooks'))throw new Error('请先更新 NAS 书库，再查看在线笔记。');
 signal?.throwIfAborted?.();
 const source={origin,library:info.library,capabilities:info.capabilities};
 const result=await nasDiscovery(source,'catalog/notes',body);
 return {...result,items:result.items.map(item=>({...item,source}))};
}
export async function nasStatistics(path){
 const origin=await profile();
 if(!origin||!canTryNas())throw new Error('NAS 未连接，请查看本机统计。');
 const data=await request('/api'+path);
 if(origin!==await profile())throw new Error('书库地址已变化，请重试。');
 return data;
}
const overviewKey=origin=>'nas-overview:'+origin;
export const cachedNasOverview=origin=>origin?getLocalData(overviewKey(origin)):undefined;
export async function nasOverview(origin){
 if(!origin||origin!==await profile())throw new Error('NAS 地址已切换，请重新打开详情。');
 const [about,library,who]=await Promise.all([request('/api/about'),request('/api/catalog/summary').catch(()=>request('/api/books')),identity()]);
 if(origin!==await profile())throw new Error('NAS 地址已切换，请重新打开详情。');
 const books=library.books??[];
 const result={origin:(await native.getProfile()).origin,username:who.username,role:who.role,service:about.name,version:about.version,checkedAt:Date.now(),counts:{
  books:library.counts?.books??books.length,files:library.counts?.files??books.reduce((sum,b)=>sum+b.versions.length,0),
  reading:library.counts?.reading??books.filter(book=>book.status==='reading').length,
  finished:library.counts?.finished??books.filter(book=>book.status==='finished').length,
 }};
 await updateLocalData(overviewKey(origin),()=>result);
 return result;
}
const openReadings=new Map();
let deviceListener;
async function registerDeviceReader(source,book,version){
 deviceListener??=native.addListener('deviceReading',async event=>{
  const binding=openReadings.get(event.reading);
  if(!binding||typeof event.payload!=='string'||event.payload.length>300000)return;
  try{
   const change=deviceChange(binding,JSON.parse(event.payload));
   if(!change)return;
   await updateLocalData('reading:'+deviceKey(binding),change);
   if(!document.hidden)window.dispatchEvent(new Event('offline-activity'));
  }catch{window.dispatchEvent(new CustomEvent('reader-toast',{detail:'本机阅读记录暂未保存，请检查存储空间。'}));}
 }).catch(error=>{deviceListener=null;throw error;});
 await deviceListener;
 const reading=uuid();
 const {origin,library}=source;
 openReadings.set(reading,{origin,library,book:book.id,version:version.id,title:book.title||'在线图书',author:book.author||''});
 if(openReadings.size>4)openReadings.delete(openReadings.keys().next().value);
 return reading;
}
export const openOnlineBook=async(source,book,version,restart=false,passage)=>{
 if(source.origin!==await profile())throw new Error('NAS 地址已切换，请重新载入书库。');
 const current=await identity();
 if(current.library!==source.library)throw new Error('NAS 书库已切换，请重新载入。');
 const reading=await registerDeviceReader(source,book,version);
 try{return await native.openOnlineBook({origin:source.origin,book:book.id,version:version.id,restart,passage,reading});}
 catch(error){openReadings.delete(reading);throw error;}
};
const identity=async()=>{
 let result;
 try{result=await request('/api/mobile/identity');}
 catch(error){if(String(error.code)==='404')throw new Error('NAS 书库版本还不支持离线同步，请先升级飞牛端。');throw error;}
 if(result?.protocol!==1||!id(result.library))throw new Error('NAS 书库版本还不支持离线同步，请先升级飞牛端。');
 if((result.role==='reader'?result.library:'')!==partition)throw new Error('书库账户已切换，请在设置中重新登录。');
 return result;
};
export const checkNas=identity;
export async function nasCover(target,body){
 if(!offlineActive()||!id(target?.book)||!id(target?.library)||target.origin!==await profile())
  throw new Error('书库连接已切换，请重新打开图书。');
 const result=await request('/api/mobile/cover/'+target.book,body&&{...body,library:target.library});
 if(result?.library!==target.library||target.origin!==await profile())throw new Error('书库连接已切换，请重新打开图书。');
 return result;
}
async function loadNasShelfSnapshot(origin,info){
 const scope={origin,library:info.library,role:info.role};
 if(shelfPull?.origin===origin&&shelfPull.library===info.library)return shelfPull.promise;
 const pending={...scope};
 pending.promise=(async()=>{
  const shelves=await request('/api/shelves');
  const ids=[...new Set(shelves.flatMap(shelf=>shelf.book_ids??[]))];
  const books=[];
  if(info.capabilities?.includes('paged-catalog')){
   for(let from=0;from<ids.length;from+=300){
    const part=await request('/api/catalog/pick',{ids:ids.slice(from,from+300)});
    books.push(...part.books);
   }
  }else if(ids.length)books.push(...(await request('/api/books')).books);
  if(origin!==await profile()||info.library!==(await identity()).library)throw new Error('书库连接已切换，请重新同步。');
  const result=projectShelves(scope,shelves,books,await getLocalData(shelfCacheKey(origin)));
  if(origin!==await profile()||shelfPull!==pending)throw new Error('书库连接已切换，请重新同步。');
  await updateLocalData(shelfCacheKey(origin),()=>result);
  lastShelfPull={...scope,time:Date.now()};
  return result;
 })().finally(()=>{if(shelfPull===pending)shelfPull=undefined;});
 shelfPull=pending;
 return pending.promise;
}
export async function refreshNasShelves(){
 const origin=await profile();
 if(!origin)throw new Error('尚未设置 NAS。');
 const info=await identity();
 return loadNasShelfSnapshot(origin,info);
}
async function writeShelf(source,task){
 return writeCatalog(async()=>{
  const origin=await profile(),info=await identity();
  if(origin!==await profile()||source&&(source.origin!==origin||source.library!==info.library))
   throw new Error('书库连接已切换，请重新同步书单。');
  const result=await task();
  if(shelfPull)await shelfPull.promise.catch(()=>{});
  await loadNasShelfSnapshot(origin,info);
  return result;
 });
}
export function createNasShelf(name,source){
 const title=name.trim();
 if(!title)throw new Error('请输入书单名称。');
 return writeShelf(source,()=>request('/api/shelves',{name:title.slice(0,100)}));
}
export function addNasShelfBooks(source,shelf,ids){
 if(!id(shelf.id)||!ids.length||ids.some(value=>!id(value)))throw new Error('没有选择可添加的图书。');
 return writeShelf(source,()=>request('/api/shelves/'+shelf.id+'/books',{book_ids:[...new Set(ids)]}));
}
export function removeNasShelfBooks(source,shelf,ids){
 if(!id(shelf.id)||!ids.length||ids.length>500||ids.some(value=>typeof value!=='string'||!value))
  throw new Error('请选择 1 至 500 本图书。');
 return writeShelf(source,()=>request('/api/shelves/'+shelf.id+'/books/remove',{book_ids:[...new Set(ids)]}));
}
export async function queueLocalShelfBook(entryKey,source,shelf){
 if(!id(shelf.id)||!id(source.library)||source.origin!==await profile())throw new Error('书单连接已切换，请重新打开书单。');
 const entry=(await allBooks()).find(item=>item.key===entryKey);
 if(!entry)throw new Error('本机图书已移除。');
 const state=await getState(entryKey);
 const binding=state.syncTarget??(entry.local?state.importTarget:entry);
 if(binding?.origin&&binding.origin!==source.origin||binding?.library&&binding.library!==source.library)
  throw new Error('这本书属于另一台 NAS，无法加入当前书单。');
 return updateState(entryKey,current=>{
  const target={origin:source.origin,library:source.library,id:shelf.id};
  const bound=entry.local&&!current.syncTarget?{...current,importTarget:{origin:source.origin,library:source.library}}:current;
  return queueShelfMembership(bound,target);
 });
}
export async function saveBookMetadata({source,book,copy},patch){
 if(!Object.keys(patch).length)return book;
 if(!source){
  if(!copy||!await patchBookMetadata([copy.key],patch,true))throw new Error('本机图书已移除，请返回书库。');
  return {...book,...patch};
 }
 return writeCatalog(async()=>{
  if(!id(book.id)||source.origin!==await profile()||source.library!==(await identity()).library||source.origin!==await profile())
   throw new Error('书库连接已切换，请重新打开图书详情。');
  const saved=await request('/api/books/'+book.id,patch);
  const metadata=Object.fromEntries(Object.keys(patch).map(k=>[k,Object.hasOwn(saved,k)?saved[k]:patch[k]]));
  const matching=downloadedFor(await cachedBooks(),source,book.id);
  if(matching.length)await patchBookMetadata(matching.map(entry=>entry.key),metadata);
  const cache=await getLocalData(shelfCacheKey(source.origin));
  if(cache?.library===source.library)await updateLocalData(shelfCacheKey(source.origin),current=>{
   if(current?.library!==source.library)return current;
   return {...current,books:current.books.map(item=>item.id===book.id?{...item,...metadata}:item)};
  });
  return {...book,...metadata};
 });
}
export function saveNasShelfOrder(source,shelf,next){
 return writeCatalog(async()=>{
  if(source.origin!==await profile()||source.library!==(await identity()).library)throw new Error('书库连接已切换，请重新同步。');
  const saved=await request('/api/shelves/'+shelf.id+'/books/order',{book_ids:next,expected_ids:shelf.books});
  await updateLocalData(shelfCacheKey(source.origin),current=>{
   if(current?.library!==source.library)return current;
   return {...current,shelves:current.shelves.map(item=>item.id===shelf.id?{...item,books:saved.book_ids}:item)};
  });
 });
}
export const startLocalReading=key=>updateState(key,state=>
 ({...state,openedAt:new Date().toISOString(),status:state.status==='finished'?'finished':'reading'}));
export const cachedBooks=async(activeReader)=>{
 const values=await librarySnapshot();
 return Promise.all(values.sort((a,b)=>a.book.title.localeCompare(b.book.title,'zh')).map(async book=>{
  let state=book.state;
  if(activeReader&&mayCompareProgress(book.key,activeReader)&&clearMatchingProgressConflict(state)!==state)
   state=await updateState(book.key,current=>mayCompareProgress(book.key,activeReader)?clearMatchingProgressConflict(current):current);
  return {...book,state};
 }));
};
const cleanCard=book=>({...book,versions:book.versions.filter(v=>v.available&&supported.has(v.format))});
export async function catalogIndex(){
 const origin=await profile(),{library,capabilities}=await identity();
 const {books}=await request(capabilities?.includes('paged-catalog')?'/api/catalog/page?index=true':'/api/books');
 if(await profile()!==origin||(await identity()).library!==library)throw new Error('书库已切换，请重新载入。');
 return {origin,library,capabilities,books};
}
export async function catalogCards(source,ids){
 if(await profile()!==source.origin||(await identity()).library!==source.library)throw new Error('书库已切换，请重新载入。');
 const rows=[];
 for(let n=0;n<ids.length;n+=300){
  const part=await request('/api/catalog/pick',{ids:ids.slice(n,n+300)});
  rows.push(...part.books.map(cleanCard));
 }
 if(await profile()!==source.origin||(await identity()).library!==source.library)throw new Error('书库已切换，请重新载入。');
 return rows;
}
export async function extendCatalog(source){
 if(await profile()!==source.origin)throw new Error('书库地址已变化，请重新载入。');
 const page=source.page+1;
 const next=await request('/api/catalog/page?page='+page+'&size=24');
 if(source.origin!==await profile()||(await identity()).library!==source.library)throw new Error('书库地址已变化，请重新载入。');
 const items=new Map(source.books.map(item=>[item.id,item]));
 for(const book of next.books)items.set(book.id,cleanCard(book));
 if(next.total!==source.total||items.size!==source.books.length+next.books.length)return catalog(page*24);
 return {...source,page,books:[...items.values()]};
}
export async function catalog(limit=Infinity){
 const origin=await profile(),{library,capabilities}=await identity();
 const paged=capabilities?.includes('paged-catalog');
 const books=new Map();
 const size=limit===Infinity?96:24;
 let total=0;
 for(let page=1; ;page++){
  const result=await request(paged?'/api/catalog/page?page='+page+'&size='+size:'/api/books');
  for(const book of result.books)books.set(book.id,cleanCard(book));
  total=result.total??books.size;
  if(!paged||page*size>=Math.min(total,limit)||!result.books.length)break;
 }
 const board=capabilities?.includes('reading-home')&&limit!==Infinity?await request('/api/catalog/summary'):null;
 const recent=board?board.recent.map(cleanCard):books.size<total&&limit!==Infinity?
  (await request('/api/catalog/page?page=1&size=3&scope=reading')).books.map(cleanCard):[];
 if(origin!==await profile()||(await identity()).library!==library)throw new Error('书库地址已变化，请重新载入。');
 return {origin,library,capabilities,board,books:[...books.values()],recent,total,page:Math.ceil(books.size/24)};
}
export async function nasWishlist(source,command){
 if(!source?.capabilities?.includes('wishlist'))throw new Error('请先升级 NAS 书库，或在本机模式使用手机心愿单。');
 if(source.origin!==await profile())throw new Error('书库地址已切换，请重新打开。');
 const result=await request('/api/mobile/wishlist',command&&{...command,library:source.library});
 if(result.library!==source.library||source.origin!==await profile())throw new Error('书库已切换，请重新打开。');
 return result.wishes;
}
function stripPath(version){const {path,derived,...info}=version;return info;}
export async function downloadBook(book,version,source){
 if(!id(version.id)||!id(book.id)||!supported.has(version.format)||!version.available)throw new Error('这个版本暂不可下载。');
 if(source.origin!==await profile()||source.library!==(await identity()).library)throw new Error('书库已切换，请重新载入。');
 const normalKey=[source.origin,source.library,version.id].join('|');
 const matches=(await cachedBooks()).filter(entry=>{
  const link=sourceFor(entry);
  return link.origin===source.origin&&link.library===source.library&&link.book===book.id&&link.version===version.id;
 });
 if(matches.some(entry=>!entry.released))throw new Error('这个版本已下载。');
 const saved=matches.find(entry=>entry.key===normalKey)??matches[0];
 const key=saved?.key??normalKey;
 await pruneContentCache();
 const [content,remote,preferences]=await Promise.all([
  downloadContent(request,source,version,contentCache(key)),
  request('/api/mobile/state/'+version.id),request('/api/preferences'),
 ]);
 if(remote.library!==source.library||!content.version.available||content.version.book_id!==book.id)
  throw new Error('这个文件版本已变化或暂不可读取，请刷新后重试。');
 if(!Array.isArray(content.sections)||(!content.sections.length&&!['pdf','epub'].includes(version.format)))
  throw new Error('此版本没有可离线阅读的正文。');
 let file;
 try {
  if(['pdf','epub'].includes(version.format))file=await native.downloadOffline({library:source.library,version:version.id,format:version.format});
  if(source.origin!==await profile()||source.library!==(await identity()).library)throw new Error('书库已切换，请重新下载。');
  const clean=stripPath({...version,hash:content.version.hash??version.hash});
  const sections=version.format==='pdf'?content.sections.map(section=>({...section,
   pdfTextState:reusablePdfText(section.text)?'nas':!section.text.trim()&&section.structure?.[0]?.pdfLeaf==='blank'?'blank':'pending'})):content.sections;
  await saveDownload({key,origin:source.origin,library:source.library,version:clean,book:{...book,versions:[clean]},
   textBytes:file?undefined:new Blob(sections.map(section=>section.text||'')).size,
   content:{...content,sections,version:saved?.local?saved.version:stripPath(content.version),layout_pending:false,
    epubImagesIndexed:version.format==='epub'&&sections.some(row=>row.structure?.some(h=>h.imagesBefore||h.imagesAfter))},file,
   hash:content.version.hash??version.hash},newReadingState(remote,remote.bookPreferences??preferences));
 } catch(error) {
  if(file?.key)await native.removeOffline({key:file.key}).catch(()=>{});
  throw error;
 }
}
export async function removeBook(entry,erase=false){
 if(!await discardDownload(entry,erase))throw new Error('本机副本已变化或仍有待同步记录。请刷新后检查同步状态。');
 if(entry.file?.key)await native.removeOffline({key:entry.file.key});
 pdfChecked.delete(entry.key);pdfDirty.delete(entry.key);
}
export {originalUrl};
export async function resolveProgress(key,revision,phone){
 let resolved=false;
 await updateState(key,state=>{
  const result=confirmedProgress(state,revision,phone,uuid());
  resolved=result!==state;
  return result;
 });
 if(!resolved)throw new Error('比较的阅读进度已变化，请查看最新位置后重新确认。');
}
const changed=()=>window.dispatchEvent(new Event('offline-draft'));

export function readerTransport(entry){
 return async(path,method='GET',body)=>{
  if(path==='/activity'&&method==='POST'){
   await recordLocal(entry,body);window.dispatchEvent(new Event('offline-activity'));return {};
  }
  if(path==='/versions/'+entry.version.id+'/content?structure=true'&&method==='GET'){
   const content=await readingContent(entry);
   if(!content)throw new Error('此书的本机正文文件缺失，请重新下载。');
   return content;
  }
  if(path==='/progress/'+entry.version.id){
   if(method==='GET')return (await getState(entry.key)).position;
   if(method==='PUT'){
    const state=await updateState(entry.key,current=>{
     const next=editProgress(current,body,uuid());
     if(!body.completed||current.status==='finished')return next;
     const date=new Intl.DateTimeFormat('sv-SE').format(new Date());
     return {...next,completedDays:[...new Set([...(current.completedDays??[]),date])]};
    });
    if(body.restart||body.completed)changed();
    return state.position;
   }
  }
  if(path==='/preferences'){
   if(method==='GET')return (await getState(entry.key)).preferences;
   if(method==='PATCH')return (await updateState(entry.key,state=>({...state,preferences:{...state.preferences,...body}}))).preferences;
  }
  if(path==='/notes?book_id='+entry.book.id&&method==='GET')return visibleNotes(await getState(entry.key));
  if(path==='/notes'&&method==='POST'){
   const operation=uuid(),updated=new Date().toISOString();
   const {kind,quote,note,page,anchor}=body;
   const important=body.important===true;
   const value={kind,quote,note,page,anchor,...(important?{important}:{})};
   const local={...value,id:operation,book_id:entry.book.id,version_id:entry.version.id,created:updated,updated,color:'yellow',important,revision:1};
   await updateState(entry.key,state=>({...state,notes:[{id:operation,value,note:local},...state.notes]}));
   changed();
   return local;
  }
  if(path.startsWith('/notes/')&&method==='DELETE'&&path.endsWith('?undo_highlight=true')){
   const target=path.slice('/notes/'.length).split('?')[0];
   await updateState(entry.key,state=>undoHighlight(state,target));
   return {ok:true};
  }
  if(path.startsWith('/notes/')&&method==='PATCH'&&typeof body?.note==='string'){
   const target=path.slice('/notes/'.length);
   if(!id(target)||Array.from(body.note).length>100_000)throw new Error('笔记内容太长或记录已不存在。');
   const state=await updateState(entry.key,current=>{
     const original=visibleNotes(current).find(note=>note.id===target);
     if(!original||body.revision!=null&&body.revision!==original.revision)throw new Error('笔记已更新，请关闭后重新编辑。');
     return editNote(current,target,body.note,uuid(),new Date().toISOString());
    });
   const note=visibleNotes(state).find(item=>item.id===target);
   if(!note)throw new Error('笔记已变化，请关闭编辑框后重新打开。');
   changed();
   return note;
  }
  throw new Error('离线时无法执行这项操作。');
 };
}

const sourceFor=entry=>bindingOf(entry)??{};
const bookOrigin=entry=>entry.local&&!entry.state?.syncTarget?entry.state?.importTarget?.origin:sourceFor(entry).origin;
const allowedPdf=(entry,origin)=>entry.version.format==='pdf'&&(!bookOrigin(entry)||bookOrigin(entry)===origin);
export const dirtyPdfText=key=>pdfDirty.add(key);

function bounded(task,ms){
 let timer;
 return Promise.race([task,new Promise(resolve=>{timer=setTimeout(resolve,ms);})]).finally(()=>clearTimeout(timer));
}
async function exchangePdfBook(entry,origin,info,preferred,upload){
 if(!info.capabilities?.includes('pdf-text')||!allowedPdf(entry,origin))return;
 const pending=pdfTasks.get(entry.key);
 if(pending){
  if(!upload||pending.upload)return pending.task;
  await pending.task.catch(()=>{});
  return exchangePdfBook(entry,origin,info,preferred,true);
 }
 const state=await getState(entry.key);
 if(!state)return;
 const source=state.syncTarget??(entry.local?null:sourceFor(entry)),pair=source??state.importTarget;
 if(pair?.origin&&pair.origin!==origin||pair?.library&&pair.library!==info.library||upload&&!source)return;
 const existing=pdfTasks.get(entry.key);
 if(existing){
  if(!upload||existing.upload)return existing.task;
  await existing.task.catch(()=>{});
  return exchangePdfBook(entry,origin,info,preferred,true);
 }
 const run={upload,pages:null,task:null};
 const read=()=>getOcrState(entry.key);
 run.task=(async()=>{
  const saved=await read(),digest=entry.hash??saved?.content.version.hash;
  if(!saved||!(/^[a-f0-9]{64}$/u.test(digest??'')))return;
  return exchangePdfPages({
   binding:{library:info.library,digest,page_count:saved.content.sections.length,...(source?{version:source.version}:{})},
   preferred,upload,read,onInventory:pages=>{run.pages=pages;},
   request:async body=>{
    if(await profile()!==origin)throw new Error('书库地址已切换，正文同步已暂停。');
    return request('/api/mobile/pdf-text',body);
   },
   merge:async results=>{
    const merged=await storePdfPageResults(entry.key,results,{details:true});
    if(!merged)return [];
    if(merged.changed.length){
     window.dispatchEvent(new CustomEvent('offline-ocr-partial',{detail:{key:entry.key,pages:merged.changed}}));
     window.dispatchEvent(new CustomEvent('offline-ocr',{detail:entry.key}));
     window.dispatchEvent(new CustomEvent('offline-ocr-progress',{detail:{key:entry.key,phase:'idle',progress:summarizeOcr(merged.content,merged.attempted)}}));
    }
    return merged.changed;
   },
  });
 })().finally(()=>{if(pdfTasks.get(entry.key)===run)pdfTasks.delete(entry.key);});
 pdfTasks.set(entry.key,run);
 return run.task;
}

export async function prepareNasPdfText(entry,page){
 if(!offlineActive()||!canTryNas())return;
 const inspect=async()=>{
  const origin=await importOrigin();
  if(!origin||!allowedPdf(entry,origin))return;
  return exchangePdfBook(entry,origin,await identity(),page,false);
 };
 // Reading is never held up by a NAS that responds slowly or is unreachable.
 await bounded(inspect().catch(()=>{}),1300);
}
export async function waitForNasPdfPage(key,page){
 const run=pdfTasks.get(key);
 if(run?.pages?.has(page)&&!mirroredPdfPage(key,page))await bounded(run.task.catch(()=>{}),450);
}
function duePdfBooks(books,origin,preferred,force){
 const now=Date.now();
 return prioritizedPdfBooks(books,preferred).filter(book=>allowedPdf(book,origin)&&
  (force||pdfDirty.has(book.key)||now-(pdfChecked.get(book.key)??0)>=120000)).slice(0,4);
}
function refreshPdfText(books,origin,info){
 if(pdfBackground||!info.capabilities?.includes('pdf-text')||!books.length)return;
 pdfBackground=(async()=>{
  for(const entry of books){
   if(document.hidden||!canTryNas())break;
   const state=await getState(entry.key);
   if(!state||entry.local&&!state.syncTarget)continue;
   const preferred=Number(state.position?.section??0)+1;
   pdfDirty.delete(entry.key);pdfChecked.set(entry.key,Date.now());
   try{await exchangePdfBook(entry,origin,info,preferred,true);}
   catch(error){
    if(['network','tls','401'].includes(String(error?.code)))break;
   }
  }
 })().catch(()=>{}).finally(()=>{pdfBackground=null;});
}
const localNote=(entry,source,note)=>note&&{...note,book_id:entry.book.id,
 version_id:note.version_id===source.version?entry.version.id:note.version_id};
async function send(source,op,kind,ready=()=>true){
 if(await profile()!==source.origin)throw new Error('书库地址已切换，离线记录已保留。');
 if(!ready())return;
 return request('/api/mobile/sync',{id:op.id,library:source.library,version:source.version,kind,value:op.value,base:op.base??null});
}
async function syncBook(entry,source,pull,noteEdits,activeReader,afterReading,pdfView){
 const compare=()=>mayCompareProgress(entry.key,activeReader);
 const pullState=async()=>{
  if(await profile()!==source.origin)throw new Error('书库地址已切换，离线记录已保留。');
  if(!compare())return;
  const remote=await request('/api/mobile/state/'+source.version);
  if(remote.library!==source.library)throw new Error('书库身份已变化，离线记录已保留。');
  await updateState(entry.key,current=>({...(
   compare()?reconcileRemoteProgress(current,remote,afterReading):current),
   remoteNotes:remote.notes.map(note=>localNote(entry,source,note))}));
 };
 if(afterReading)await pullState();
 if(compare()){
  const queued=await updateState(entry.key,state=>compare()?beginProgress(clearMatchingProgressConflict(state)):state);
  if(queued.sending&&compare()){
   const sending=queued.sending;
   const wire=pdfView||!sending.value.pdfView?sending:{...sending,value:{...sending.value}};
   if(wire!==sending)delete wire.value.pdfView;
   const result=await send(source,wire,'progress',compare);
   // The reader may have reopened during the request. Replay its receipt only after leaving.
   if(result)await updateState(entry.key,state=>compare()?applyProgress(state,sending.id,result):state);
  }
 }
 let copied=0,unsupported=false;
 for(let count=0;count<100;count++){
  const queue=(await getState(entry.key)).notes;
  // Keep a just-created highlight retractable until the active reader closes.
  const pending=[...queue].reverse().find(item=>(item.kind!=='note-edit'||noteEdits)&&
   (item.note?.kind!=='highlight'||compare()));
  if(!pending){unsupported=!noteEdits&&queue.some(item=>item.kind==='note-edit');break;}
  const result=await send(source,pending,pending.kind??'note');
  result.note=localNote(entry,source,result.note);result.original=localNote(entry,source,result.original);
  await updateState(entry.key,current=>applyNote(current,pending,result));
  if(result.copied)copied++;
 }
 if(pull&&!afterReading)await pullState();
 return {copied,unsupported};
}
const segmentSize=192*1024;
function base64(bytes){
 let input='';
 for(let i=0;i<bytes.length;i+=8192)input+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(input);
}
async function syncImport(entry,origin,info){
 const blob=await getOriginal(entry.key);
 if(!blob)throw new Error('本机没有可上传的原件。');
 const paired=await updateState(entry.key,state=>{
  const target=state.importTarget;
  if(!target||target.origin&&target.origin!==origin||target.library&&target.library!==info.library)return state;
  return {...state,importTarget:{origin,library:info.library}};
 });
 if(paired.importTarget?.origin!==origin||paired.importTarget?.library!==info.library)
  throw new Error('当前 NAS 与图书已绑定的书库不同。');
 const result=await transferOriginal(entry,blob,origin,info);
 await updateState(entry.key,state=>({...state,syncTarget:result.source}));
 return result;
}
async function transferOriginal(entry,blob,origin,info,progress=()=>{}){
 if(!info.capabilities?.includes('book-import'))throw new Error('当前账号或 NAS 版本不支持上传。');
 const metadata={library:info.library,digest:fileHash(entry),filename:entry.version.filename,size:blob.size};
 const post=async(action,other={})=>{
  if(await importOrigin()!==origin)throw new Error('书库地址已切换，上传已暂停。');
  return request('/api/mobile/import',{...metadata,action,...other});
 };
 let result=await post('start');
 while(result.outcome==='pending'){
  const offset=result.offset;
  if(!Number.isInteger(offset)||offset<0||offset>blob.size)throw new Error('NAS 返回的上传位置无效。');
  progress(offset/blob.size);
  if(offset===blob.size){result=await post('finish');break;}
  const data=base64(new Uint8Array(await blob.slice(offset,offset+segmentSize).arrayBuffer()));
  result=await post('chunk',{offset,data});
  if(result.outcome==='pending'&&result.offset<=offset)throw new Error('上传中断，稍后将从 NAS 已保存的位置继续。');
 }
 if(!['existing','added'].includes(result.outcome)||!id(result.version)||!id(result.book))
  throw new Error('NAS 尚未确认入库，稍后重试。');
 const source={origin,library:info.library,version:result.version,book:result.book};
 return {source,added:result.outcome==='added'};
}

export async function recoveryDestination(){
 const p=await native.getProfile(),origin=storageKey(p);
 if(!origin||p.temporary)throw new Error('请先通过家庭局域网、Tailscale 或 HTTPS 登录 NAS。');
 const info=await identity();
 if(info.role==='reader'||partition)throw new Error('请使用管理员账号恢复同步。');
 if(await importOrigin()!==origin)throw new Error('连接已切换，请重新确认。');
 return {origin,library:info.library,username:info.username??'admin',capabilities:info.capabilities};
}

export function recoverBooks(keys,destination,activeReader,report){
 return writeCatalog(async()=>{
  const {origin,library,username}=destination;
  const verify=async()=>{
   const current=await recoveryDestination();
   if(current.origin!==origin||current.library!==library||current.username!==username)
    throw new Error('书库或账号已切换，请重新确认。');
   return current;
  };
  const info=await verify();
  const entries=new Map((await cachedBooks()).map(entry=>[entry.key,entry]));
  const results={added:0,linked:0,errors:[],shelves:0,conflicts:0};
  let index;
  for(const key of new Set(keys)){
   const entry=entries.get(key);
   const reportBook=(step,ratio)=>report({step,ratio,title:entry?.book.title,index:results.added+results.linked+results.errors.length+1,total:keys.length});
   try{
    if(!entry)throw new Error('本机图书不存在。');
    if(!mayCompareProgress(key,activeReader))throw new Error('请先退出阅读。');
    reportBook('正在核对原件');
    const blob=entry.local&&!entry.released?await getOriginal(key):null;
    let source,added=false;
    if(blob){
     ({source,added}=await transferOriginal(entry,blob,origin,info,ratio=>reportBook('正在上传',ratio)));
    }else{
     if(!index){
      const current=await catalog();
      if(current.origin!==origin||current.library!==library)throw new Error('书库已切换，请重新确认。');
      index=catalogByHash(current.books);
     }
     const match=index.get(fileHash(entry));
     if(!match)throw new Error('本机无可上传的原件，请在 NAS 重新导入相同文件后再关联。');
     source={origin,library,...match};
    }
    const remote=await request('/api/mobile/state/'+source.version);
    await verify();
    const state=await updateState(key,current=>{
     if(!mayCompareProgress(key,activeReader))throw new Error('请先退出阅读。');
     return reconnectState(entry,current,source,remote,uuid);
    });
    if(state.unlinkedShelves?.length)results.shelves++;
    reportBook('正在同步阅读记录');
    await syncBook({...entry,state},source,true,info.capabilities?.includes('note-edits'),activeReader,false,info.capabilities?.includes('pdf-view'));
    const saved=await getState(key);
    if(saved.conflict)results.conflicts++;
    if(saved.notes.length||saved.sending||saved.draft&&!saved.conflict)throw new Error('图书已关联，仍有记录待同步。');
    if(added)results.added++;else results.linked++;
   }catch(error){
    results.errors.push({key,title:entry?.book.title??'图书',message:error.message||'连接失败'});
    if(['401','network','tls'].includes(String(error.code)))break;
   }
  }
  return results;
 });
}

async function synchronize(pull,activeReader,exitedKey){
 await ordering?.catch(()=>{});
 if(!offlineActive()||!canTryNas())return {message:'当前离线，已保存本机记录。',reachable:false};
 const p=await native.getProfile();
 if(p.temporary)return {message:pull?'公网 HTTP 不同步，请改用家庭局域网、Tailscale 或 HTTPS。':''};
 const origin=storageKey(p);
 if(!origin)return {message:pull?'尚未设置 NAS。图书和阅读记录已保存在本机。':''};
 const books=(await cachedBooks()).filter(book=>!book.released||!book.local||book.state.syncTarget);
 const candidate=books.filter(book=>pull||book.key===exitedKey||hasChanges(book.state));
 if(exitedKey)candidate.sort((a,b)=>Number(b.key===exitedKey)-Number(a.key===exitedKey));
 const active=activeReader();
 const pdfBooks=duePdfBooks(books.filter(book=>!book.released),origin,Array.isArray(active)?active[0]:active,pull);
 const onOrigin=candidate.filter(entry=>entry.local&&!entry.state.syncTarget?
  !entry.state.importTarget?.origin||entry.state.importTarget.origin===origin:sourceFor(entry).origin===origin);
 let needsShelves=pull||origin!==lastShelfPull.origin||Date.now()-lastShelfPull.time>=120000;
 if(!onOrigin.length&&!needsShelves&&!pdfBooks.length)return {message:''};
 const info=await identity(),matched=onOrigin.filter(entry=>!(info.role==='reader'&&entry.local&&!entry.state.syncTarget)).filter(entry=>entry.local&&!entry.state.syncTarget?
  !entry.state.importTarget?.library||entry.state.importTarget.library===info.library:sourceFor(entry).library===info.library);
 needsShelves||=lastShelfPull.library!==info.library;
 let shelfProblem,shelfChanges=0;
 if(needsShelves){
  try{
   await loadNasShelfSnapshot(origin,info);
  }catch(error){shelfProblem=error;}
 }
 let problem,copied=0,unsupported=false,added=0,existing=0,importUpgrade=false;
 for(const book of matched){
  try{
   const pending=book.local&&!book.state.syncTarget;
   if(pending&&info.role==='reader')continue;
   if(pending&&!info.capabilities?.includes('book-import')){importUpgrade=true;continue;}
   const imported=pending?await syncImport(book,origin,info):null;
   if(imported){if(imported.added)added++;else existing++;}
   const source=imported?.source??sourceFor(book);
   for(const target of (await getState(book.key)).shelfAdds??[]){
    if(target.origin!==source.origin||target.library!==source.library||!id(target.id))continue;
    if(await profile()!==origin)throw new Error('书库地址已切换，待添加图书仍保留在本机。');
    await request('/api/shelves/'+target.id+'/books',{book_ids:[source.book]});
    await updateState(book.key,state=>removeShelfMembership(state,target));
    shelfChanges++;
   }
   const result=await syncBook(book,source,pull||!!imported,info.capabilities?.includes('note-edits')===true,activeReader,book.key===exitedKey,info.capabilities?.includes('pdf-view'))
    .catch(async error=>{
     if(String(error.code)==='404')await updateState(book.key,state=>({...state,missingVersion:source.version}));
     throw error;
    });
   if(book.state.missingVersion)await updateState(book.key,state=>({...state,missingVersion:null}));
   copied+=result.copied;unsupported||=result.unsupported;}
  catch(error){problem=error;if(['401','network','tls'].includes(String(error.code)))break;}
 }
 if(shelfChanges)try{
  if(shelfPull)await shelfPull.promise.catch(()=>{});
  await loadNasShelfSnapshot(origin,info);
 }catch(error){shelfProblem=error;}
 refreshPdfText(pdfBooks,origin,info);
 const catalogChanged=!!(added||existing||matched.some(book=>hasChanges(book.state)));
 if(problem||shelfProblem)return {source:{origin,library:info.library},catalogChanged,message:(problem?'部分记录暂未同步：':'NAS 书单暂未更新：')+((problem??shelfProblem).message||'连接失败'),
  reachable:!['network','tls','401'].includes(String((problem??shelfProblem).code))};
 const states=await Promise.all(matched.map(book=>getState(book.key)));
 const messages=[];
 const stale=info.role!=='reader'&&books.some(book=>needsRecovery(book,{origin,library:info.library}));
 if(stale&&pull)messages.push('有图书需要重新关联，请在书库中确认恢复同步。');
 else if(pull&&candidate.length&&!matched.length&&info.role!=='reader')messages.push('其他 NAS 的待同步记录仍保存在本机。');
 if(importUpgrade)messages.push('请升级 NAS 以同步手机导入的书；本机图书仍可正常阅读。');
 if(unsupported)messages.push('请升级 NAS 以同步已编辑的笔记；编辑仍保存在本机。');
 if(copied)messages.push(`${copied} 条笔记存在不同版本，已将手机编辑保存为副本。`);
 if(!messages.length&&states.some(state=>!state?.conflict&&hasChanges(state)))messages.push('仍有记录待同步，稍后会继续。');
 const success=shelfChanges?`已将 ${shelfChanges} 项书目同步到 NAS 书单。`:added||existing?`已同步 NAS：新增 ${added} 本，跳过相同原件 ${existing} 本。`:
  pull||matched.length?'已与 NAS 同步。':'';
 return {source:{origin,library:info.library},catalogChanged,message:messages.join(' '),success:stale||states.some(state=>state?.conflict)?'':success,reachable:true};
}
export function syncOffline(pull=false,activeReader=()=>'',exitedKey=''){
 const current=typeof activeReader==='function'?activeReader:()=>activeReader;
 if(pull&&running)return running.catch(()=>{}).then(()=>syncOffline(true,current,exitedKey));
 return running??=synchronize(pull,current,exitedKey).finally(()=>{running=null;});
}
export async function syncAfterReading(exitedKey,activeReader){
 while(running)await running.catch(()=>{});
 return syncOffline(false,activeReader,exitedKey);
}
