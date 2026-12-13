import {useDeferredValue,useEffect,useLayoutEffect,useMemo,useRef,useState,lazy,Suspense,type PointerEvent as ReactPointerEvent,type MouseEvent as ReactMouseEvent,type CSSProperties} from 'react';
import {ArrowLeft,Bookmark,RotateCcw,List,Volume2,NotebookPen,Settings,ChevronLeft,ChevronRight,ScanLine,X,Maximize2,Minimize2,Focus,PanelTop,BookOpen,Check,Image,Sun,Highlighter,MessageSquare,Copy} from 'lucide-react';
import {api as onlineApi,askConfirm,go,notify,run,type Book,type Note,type Content,type Preferences,type Job} from './api';
import {IconButton,Dialog,Loading} from './components';
import {bindReadingTouch,createReadingInput,readingShortcut,noteReadingTarget,readerChromeState,readingSwipeAllowed,type ReadingGesture} from './readerNavigation';
import {readingPaperWidth,textSize,TEXT_SIZE_MIN,TEXT_SIZE_MAX,TEXT_SIZE_DEFAULT,TEXT_WIDTH_DEFAULT} from './readerZoom';
import {createPreferenceQueue} from './preferenceQueue';
import {observeReaderInsets,observeReaderKeyboard} from './readerInsets';
import {textIndexSource,type TextIndexStore} from './textIndexProfile';
import ReaderPageJump from './ReaderPageJump';
import ShelfReadingFinish,{type ShelfReading} from './ShelfReadingFinish';
import {pdfEndVisible} from './readingHistory';
import TextPages,{type TextAnchor,type TextLocation,type TextPagesHandle} from './TextPages';
import {buildTextStructure,type TextOutlineItem} from './textStructure';
import ReaderNavigator,{type ReaderNavTab} from './ReaderNavigator';
import {findReaderMatches,type TextMatch,type EpubMatch} from './readerSearch';
import {adaptiveColumns,adaptivePaperWidth,type EpubLayout,type ReaderColumns} from './readerLayout';
import {useReaderSpeech} from './readerSpeech';
import type {SpeakReadingChunk} from './readingSpeechSession';
import type {ListReadingVoices} from './readingVoices';
import ReaderSpeechPanel from './ReaderSpeechPanel';
import SpeechFocusHighlight from './SpeechFocusHighlight';
import {captureSpeechSurface,type SpeechSurface} from './readerSpeechText';
import type {EpubHandle} from './EpubPage';
import {embeddedWakeControl,manageWakeLock,readingWakePreference,saveReadingWake,type NativeKeepScreenOn} from './readerWake';
import {capturePassage,copyPassage,observePassageSelection,passageKey,type PassageSelection} from './readerSelection';
import './reader.css';

const PdfPage=lazy(()=>import('./PdfPage'));
const EpubPage=lazy(()=>import('./EpubPage'));
const defaults:Preferences={fontSize:20,lineHeight:1.9,margin:36,theme:'light',font:'serif',idle:5,tapToTurn:true,swipeToTurn:true,textWidth:TEXT_WIDTH_DEFAULT,textWidthMode:'auto',readingColumns:'auto',epubTypography:'publisher',pdfFit:'width',pdfCrop:false};
const layoutChoices=[['auto','自动'],[1,'单栏'],[2,'双栏']] as const;
const mobileReaderQuery='(max-width:760px), (pointer:coarse)';
const mobileImmersiveKey='nas-reader:mobile-immersive';
type SelectionData={quote:string;anchor:any};
type HighlightSelection=PassageSelection&{key:string;status:'saving'|'saved'|'error'};
type NoteEditor=SelectionData&{kind:string;editId?:string;draft?:string;intent?:'remark'|'note'};
type SearchHome={mode:string;section:number;anchor:TextAnchor;scroll:number;cfi:string};
type Restore={top?:number;bottom?:boolean;ratio?:number;paragraph?:number};
type LocalOcr=(range:{start:number;end:number;onProgress:(message:string)=>void})=>Promise<Content>;

export default function Reader({book,versionId,onExit,onChange,shelfReading,transport,localFile,localOcr,requestBackgroundOcr,offlineKey,setNativeFullscreen,setNativeKeepScreenOn,speakNativeChunk,listNativeVoices,textIndex,registerExitSave}:{book:Book;versionId:string;onExit:()=>void;onChange:()=>void;shelfReading?:ShelfReading;transport?:typeof onlineApi;localFile?:string;localOcr?:LocalOcr;requestBackgroundOcr?:(page:number)=>void;offlineKey?:string;setNativeFullscreen?:(fullscreen:boolean)=>Promise<unknown>;setNativeKeepScreenOn?:NativeKeepScreenOn;speakNativeChunk?:SpeakReadingChunk;listNativeVoices?:ListReadingVoices;registerExitSave?:(save:()=>Promise<unknown>)=>()=>void;textIndex?:Omit<TextIndexStore,'source'>}){
 const api=transport||onlineApi,offline=!!transport;
 const savedLabel=offline?'已保存到本机':'已保存到 NAS';
 const [content,setContent]=useState<Content>();
 const awaitingText=useRef<number|null>(null);
 const [section,setSection]=useState(0);
 const [mode,setMode]=useState('original');
 const [panel,setPanel]=useState('');
 const [navTab,setNavTab]=useState<ReaderNavTab>('toc');
 const [stageWidth,setStageWidth]=useState(0);
 const [epubLayout,setEpubLayout]=useState<EpubLayout>('reflow');
 const [epubSpread,setEpubSpread]=useState(false);
 const speech=useReaderSpeech(()=>advanceSpokenPage(),panel==='listen',speakNativeChunk,listNativeVoices);
 const [notes,setNotes]=useState<Note[]>([]);
 const [prefs,setPrefs]=useState<Preferences>(defaults);
 const [selection,setSelection]=useState<HighlightSelection|null>(null);
 const [editor,setEditor]=useState<NoteEditor|null>(null);
 const [editorSaving,setEditorSaving]=useState(false);
 const editorRequest=useRef(false);
 const noteStore=useRef<Note[]>([]);
 const marking=useRef(new Map<string,Promise<Note>>());
 const readPassage=useRef<()=>void>(()=>{});
 const [epubTarget,setEpubTarget]=useState('');
 const [epubFraction,setEpubFraction]=useState(0);
 const [epubAtEnd,setEpubAtEnd]=useState(false);
 const [epubScreen,setEpubScreen]=useState('');
 const [renderedPdf,setRenderedPdf]=useState<{section:number;zoom:number}|null>(null);
 const [pdfBottomVisible,setPdfBottomVisible]=useState(false);
 const [markedFinished,setMarkedFinished]=useState(false);
 const [epubToc,setEpubToc]=useState<{href?:string;label?:string}>();
 const [ocrDialog,setOcrDialog]=useState(false);
 const [ocrProgress,setOcrProgress]=useState('');
 const [ocrError,setOcrError]=useState('');
 const [ocrReady,setOcrReady]=useState<number|null>(null);
 const ocrRunning=useRef(false);
 const [region,setRegion]=useState(false);
 const [zoom,setZoom]=useState(1);
 const [originalPreview,setOriginalPreview]=useState<number|null>(null);
 const [previewZoom,setPreviewZoom]=useState(1);
 const [keepReadingAwake,setKeepReadingAwake]=useState(readingWakePreference);
 const [awake,setAwake]=useState(false);
 const [query,setQuery]=useState('');
 const [epubMatches,setEpubMatches]=useState<EpubMatch[]>([]);
 const [searching,setSearching]=useState(false),[searchError,setSearchError]=useState(false);
 const [searchHome,setSearchHome]=useState<SearchHome|null>(null);
 const [activeMatch,setActiveMatch]=useState(-1),[textHit,setTextHit]=useState<TextMatch>();
 const searchQuery=useDeferredValue(query.trim());
 const hasQuery=!!searchQuery;
 const [sync,setSync]=useState('');
 const [loaded,setLoaded]=useState(false);
 const nativeWake=useMemo(()=>setNativeKeepScreenOn??embeddedWakeControl(),[setNativeKeepScreenOn]);
 const wakeSupported=!!(nativeWake||navigator.wakeLock);
 useEffect(()=>{
  if(!loaded||!keepReadingAwake||!wakeSupported)return;
  return manageWakeLock(document,async()=>{
   if(nativeWake){await nativeWake(true);return {release:()=>nativeWake(false)};}
   return navigator.wakeLock.request('screen');
  },setAwake);
 },[loaded,keepReadingAwake,wakeSupported,nativeWake]);
 const toggleWake=()=>{
  const enabled=!keepReadingAwake;
  setKeepReadingAwake(enabled);saveReadingWake(enabled);
  if(!enabled)setAwake(false);
 };
 const [desktopImmersive,setDesktopImmersive]=useState(false);
 const [mobileImmersive,setMobileImmersive]=useState(()=>{try{return localStorage.getItem(mobileImmersiveKey)!=='off';}catch{return true;}});
 const [mobile,setMobile]=useState(()=>matchMedia(mobileReaderQuery).matches);
 const [chromeVisible,setChromeVisible]=useState(false);
 const [pageEditing,setPageEditing]=useState(false);
 const [layoutPercent,setLayoutPercent]=useState(0);
 const immersive=mobile?mobileImmersive:desktopImmersive;
 const [maximized,setMaximized]=useState(false);
 const systemFullscreen=maximized||(mobile&&immersive);
 useEffect(()=>{
  if(setNativeFullscreen){void setNativeFullscreen(systemFullscreen).catch(()=>{});return;}
  if(mobile&&!offline)window.dispatchEvent(new CustomEvent('nas-reader-fullscreen',{detail:systemFullscreen}));
 },[setNativeFullscreen,systemFullscreen,mobile,offline]);
 useEffect(()=>()=>{if(setNativeFullscreen)void setNativeFullscreen(false).catch(()=>{});
  else if(!offline)window.dispatchEvent(new CustomEvent('nas-reader-fullscreen',{detail:false}));
 },[setNativeFullscreen,offline]);
 const [textLocation,setTextLocation]=useState<TextLocation>({anchor:{section:0,paragraph:0,offset:0},page:0,pages:1,fraction:0});
 const [textOutline,setTextOutline]=useState<TextOutlineItem[]>([]);
 const viewport=useRef<HTMLElement>(null);
 const speechSurface=useRef<SpeechSurface|null>(null);
 const readerRoot=useRef<HTMLDivElement>(null);
 const epub=useRef<EpubHandle>(null);
 const epubCfi=useRef('');
 const epubSection=useRef<number|null>(null);
 const lastActivity=useRef(Date.now());
 const pendingStart=useRef(Date.now());
 const initialized=useRef(false);
 const current=useRef<any>({});
 const actions=useRef<any>({});
 const restore=useRef<Restore|null>(null);
 const progressTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const completionSaving=useRef(false);
 const preferencesSave=useRef<ReturnType<typeof createPreferenceQueue<Preferences>>|null>(null);
 if(!preferencesSave.current)preferencesSave.current=createPreferenceQueue<Preferences>(patch=>api('/preferences','PATCH',patch),error=>notify(error instanceof Error?error.message:'阅读设置暂未保存，请检查与 NAS 的连接。'));
 const gesture=useRef(createReadingInput());
 const keyboardFocus=useRef(false);
 const readingPointer=useRef(false);
 const textPages=useRef<TextPagesHandle>(null);
 const textTarget=useRef<TextAnchor>({section:0,paragraph:0,offset:0});
 const selected=content?.sections[section];
 const isPdf=content?.version.format==='pdf';
 const isEpub=content?.version.format==='epub'&&mode==='epub';
 const isText=!!content&&!isEpub&&!(isPdf&&mode==='original');
 const searchBlocks=useMemo(()=>!isEpub&&hasQuery&&content?buildTextStructure(content.sections,book.title,content.version.format).blocks:[],[isEpub,hasQuery,content,book.title]);
 const textMatches=useMemo(()=>findReaderMatches(searchBlocks,searchQuery),[searchBlocks,searchQuery]);
 useEffect(()=>{
  if(!loaded||!viewport.current)return;
  const element=viewport.current;
  const resize=new ResizeObserver(()=>setStageWidth(element.clientWidth));
  resize.observe(element);setStageWidth(element.clientWidth);
  return()=>resize.disconnect();
 },[loaded]);
 useEffect(()=>{
  setEpubMatches([]);setSearchError(false);
  if(!isEpub||!searchQuery){setSearching(false);return;}
  const search=new AbortController();
  setSearching(true);
  const timer=setTimeout(()=>{
   const results=epub.current?.search(searchQuery,search.signal);
   if(!results){setSearching(false);return;}
   results.then(matches=>{if(!search.signal.aborted)setEpubMatches(matches);})
    .catch(()=>{if(!search.signal.aborted)setSearchError(true);})
    .finally(()=>{if(!search.signal.aborted)setSearching(false);});
  },240);
  return()=>{search.abort();clearTimeout(timer);};
 },[isEpub,searchQuery]);
 const readingAudioKey=isText&&textLocation.screenKey?'text:'+textLocation.screenKey:isEpub&&epubScreen?'epub:'+epubScreen:
  isPdf&&mode==='original'&&renderedPdf?.section===section?'pdf:'+section:'';
 const surfaceKey=isText&&readingAudioKey?versionId+':'+readingAudioKey:undefined;
 const getSpeechSurface=()=>{
  const article=viewport.current?.querySelector<HTMLElement>('.text-page-visible');
  if(!article)return;
  const cached=speechSurface.current;
  if(cached?.article===article&&cached.runs.length>0&&cached.runs.every(run=>run.node.isConnected&&article.contains(run.node)))return cached;
  const surface=captureSpeechSurface(article);speechSurface.current=surface;return surface;
 };
 const getSpeechParagraphs=()=>getSpeechSurface()?.paragraphs??[];
 const startParagraph=(offset:number)=>{
  if(!surfaceKey)return;
  lastActivity.current=Date.now();setSelection(null);speech.start(undefined,offset);
  if(mobile||innerWidth<760)setPanel('');
 };
 useLayoutEffect(()=>{
  if(!loaded||!readingAudioKey)return;
  speech.update({key:versionId+':'+readingAudioKey,
   hasNext:isText?textLocation.canNext!==false:isEpub?!epubAtEnd:section+1<count,
   read:()=>isText?getSpeechSurface()?.text||'':isEpub?epub.current?.visibleText()||'':selected?.text||'',
   empty:isPdf?'本页没有可朗读文字，请先识别这一页再继续。':undefined});
 });
 const indexStore=textIndex&&content?{...textIndex,source:textIndexSource(versionId,content.version.format,book.title,
  content.reflowRevision??0,content.sections.length,content.version.text_pages??0)}:undefined;
 const chrome=readerChromeState({mobile,immersive,maximized,visible:chromeVisible,busy:!!(panel||editor||ocrDialog||region||originalPreview)});
 const focusReading=chrome.focusMode;
 const canText=!!selected?.text.trim();
 const count=content?.sections.length||1;
 const fraction=isText?textLocation.fraction:isEpub?(epubAtEnd?1:epubFraction):(section+1)/count;
 const hasLastText=useMemo(()=>!!content?.sections.at(-1)?.text.trim(),[content]);
 const pdfOnLast=!!isPdf&&mode==='original'&&!!content?.version.pages&&section===content.version.pages-1;
 const pdfReady=pdfOnLast&&renderedPdf?.section===section&&renderedPdf.zoom===zoom;
 const endVisible=loaded&&!content?.version.error&&!panel&&!editor&&!ocrDialog&&!region&&
  (isText?!textLocation.pending&&textLocation.canNext===false&&hasLastText:isEpub?epubAtEnd:pdfReady&&pdfBottomVisible);
 const [restarted,setRestarted]=useState(false);
 const finished=markedFinished||!restarted&&book.status==='finished';
 const chromeShown=chrome.shown;
 useLayoutEffect(()=>{
  if(readerRoot.current)return observeReaderInsets(readerRoot.current,chromeShown);
 },[loaded,chromeShown,isPdf,mode]);
 useEffect(()=>{
  if(mobile&&readerRoot.current)return observeReaderKeyboard(readerRoot.current);
 },[mobile,loaded]);
 current.current={section,mode,panel,content,selected,editor,ocrDialog,immersive,focusReading,fraction,region,selection,prefs,zoom,isText,textLocation,endVisible,finished};
 const publishNotes=(saved:Note[])=>{noteStore.current=saved;setNotes(saved);};
 const rememberNote=(note:Note)=>publishNotes([note,...noteStore.current.filter(item=>item.id!==note.id)]);
 const refreshNotes=async()=>{
  const starting=noteStore.current;
  const fresh=await api<Note[]>('/notes?book_id='+book.id);
  if(noteStore.current===starting)publishNotes(fresh);
 };
 const preview=selection?.status==='saving'?selection:null;
 const pageNotes=useMemo(()=>{
  const active=notes.filter(note=>!note.version_id||note.version_id===versionId);
  if(!preview||active.some(note=>note.kind==='highlight'&&passageKey(note)===preview.key))return active;
  return [{id:'pending-highlight',book_id:book.id,version_id:versionId,kind:'highlight',quote:preview.quote,note:'',
   page:(preview.anchor.section??0)+1,anchor:preview.anchor,color:'yellow',important:true,revision:0,updated:''},...active];
 },[notes,preview,book.id,versionId]);
 useEffect(()=>{
  if(!loaded)return;
  const view=viewport.current;
  if(view)return observePassageSelection(view.ownerDocument,()=>viewport.current,()=>readPassage.current());
 },[loaded]);
 useEffect(()=>{
  if(!offlineKey)return;
  let live=true,timer:ReturnType<typeof setTimeout>|undefined,applied=0;
  const refresh=()=>{
   clearTimeout(timer);
   const reading=current.current;
   if(reading.isText&&(reading.selection||reading.editor||window.getSelection()?.toString().trim())){
    timer=setTimeout(refresh,850);return;
   }
   applied=Date.now();
   void api<Content>('/versions/'+versionId+'/content?structure=true').then(value=>{
    if(live)setContent(previous=>(previous?.reflowRevision??0)>(value.reflowRevision??0)?previous:value);
   }).catch(()=>{});
  };
  const updated=(event:Event)=>{
   if((event as CustomEvent).detail===offlineKey)refresh();
  };
  const partial=(event:Event)=>{
   const detail=(event as CustomEvent<{key:string;pages:number[]}>).detail;
   if(detail.key!==offlineKey)return;
   const wanted=awaitingText.current;
   if(wanted!==null&&detail.pages.includes(wanted+1)||Date.now()-applied>=800)refresh();
   else{clearTimeout(timer);timer=setTimeout(refresh,Math.max(30,800-(Date.now()-applied)));}
  };
  window.addEventListener('offline-ocr',updated);
  window.addEventListener('offline-ocr-partial',partial);
  return()=>{live=false;clearTimeout(timer);window.removeEventListener('offline-ocr',updated);window.removeEventListener('offline-ocr-partial',partial);};
 },[offlineKey,api,versionId]);
 useEffect(()=>{
  if(loaded&&isPdf&&mode==='original')requestBackgroundOcr?.(section+1);
 },[loaded,isPdf,mode,section,requestBackgroundOcr]);
 useEffect(()=>{
  const wanted=awaitingText.current;
  if(mode!=='original'||wanted===null||!content||ocrDialog||editor)return;
  const available=content.sections[wanted]?.text.trim()?wanted:content.sections.findIndex(item=>!!item.text.trim());
  if(available<0)return;
  awaitingText.current=null;restore.current=null;
  textTarget.current={section:available,paragraph:0,offset:0};
  setSelection(null);setRegion(false);setMode('text');
  notify('文字已就绪，可以开始阅读。');
 },[content,mode,ocrDialog,editor]);
 useEffect(()=>{
  if(!offline)return;
  const pull=()=>{void refreshNotes().catch(()=>{});};
  window.addEventListener('offline-sync',pull);
  return()=>window.removeEventListener('offline-sync',pull);
 },[offline,book.id,api]);
 const markFinished=()=>{setMarkedFinished(true);onChange();};
 const persistPosition=async(completed=false,manual=false)=>{
  const state=current.current;if(!initialized.current||!state.content||restore.current)return;
  if(completed&&(state.finished||completionSaving.current||!manual&&(!state.endVisible||document.hidden||document.querySelector('dialog[open]'))))return;
  if(completed)completionSaving.current=true;
  try{
   await api('/progress/'+versionId,'PUT',{section:state.section,mode:state.mode,scroll:viewport.current?.scrollTop||0,cfi:epubSection.current===state.section?epubCfi.current:'',fraction:completed?1:state.fraction,...(state.isText?{textAnchor:state.textLocation.anchor}: {}),...(completed?{completed:true}:{})});
   if(completed){markFinished();if(!manual)notify('已读到末尾，标为已读');}
   setSync(savedLabel);
  }finally{if(completed)completionSaving.current=false;}
 };
 const queueSave=()=>{clearTimeout(progressTimer.current);progressTimer.current=setTimeout(()=>run(actions.current.persistPosition()),600);};

 useEffect(()=>{
  let live=true;
  Promise.all([api<Content>('/versions/'+versionId+'/content?structure=true'),api('/progress/'+versionId),api<Preferences>('/preferences'),api<Note[]>('/notes?book_id='+book.id)]).then(async ([c,p,pr,n])=>{
   if(!live)return;
   const params=new URLSearchParams(location.hash.split('?')[1]||'');
   if(params.get('restart')==='1'){
    const url=location.hash;
    const mode=p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text');
    const start={section:0,mode,scroll:0,cfi:'',fraction:0};
    await api('/progress/'+versionId,'PUT',{...start,restart:true});
    if(!live||location.hash!==url)return;
    p=start;setRestarted(true);
    for(const key of ['restart','note','section'])params.delete(key);
    const search=params.toString();history.replaceState(history.state,'',url.split('?')[0]+(search?'?'+search:''));
   }
   const source=n.find(x=>x.id===params.get('note'));
   const sourceTarget=source?noteReadingTarget(source,c.version.format):null;
   const initial=sourceTarget?.section??(params.has('section')?Number(params.get('section')):p.section||0);
   textTarget.current=sourceTarget?{section:initial,paragraph:sourceTarget.paragraph??0,offset:sourceTarget.textOffset??0}:(!params.has('section')&&p.textAnchor)||{section:initial,paragraph:0,offset:0};
   if(!sourceTarget&&!params.has('section')&&!p.textAnchor&&p.mode==='text'&&p.scroll>0&&p.fraction){
    const paragraphs=(c.sections[initial]?.text||'').split(/\n+/).filter(Boolean);let remaining=Math.max(0,Math.min(1,p.fraction*c.sections.length-initial))*paragraphs.reduce((sum,text)=>sum+text.length,0);
    for(let i=0;i<paragraphs.length;i++){if(remaining<paragraphs[i].length){textTarget.current={section:initial,paragraph:i,offset:Math.floor(remaining)};break;}remaining-=paragraphs[i].length;}
   }
   setContent(c);setSection(Math.max(0,Math.min(initial,Math.max(0,c.sections.length-1))));
   setMode(sourceTarget?sourceTarget.mode:p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text'));
   const initialCfi=sourceTarget?sourceTarget.cfi||'':(p.mode==='text'?'':p.cfi)||'';
   setEpubTarget(initialCfi);epubCfi.current=initialCfi;epubSection.current=initialCfi?initial:null;
   setEpubFraction(p.fraction||0);setPrefs({...defaults,...pr,fontSize:textSize(pr.fontSize??TEXT_SIZE_DEFAULT)});publishNotes(n);
   restore.current=sourceTarget?{top:sourceTarget.scroll||0,paragraph:sourceTarget.scroll===undefined?sourceTarget.paragraph:undefined}:{top:params.has('section')?0:p.scroll||0};
   initialized.current=true;setLoaded(true);
  }).catch(e=>setSync(e.message));
  return()=>{live=false;clearTimeout(progressTimer.current);};
 },[book.id,versionId]);
 useEffect(()=>{
  if(offline||!content?.layout_pending)return;
  let active=true,timer:ReturnType<typeof setTimeout>;
  const apply=(latest:Content)=>{
   if(!active)return;
   const c=current.current;
   if(readingPointer.current||c.selection||c.editor||document.querySelector('dialog[open]')||window.getSelection()?.toString().trim()||Date.now()-lastActivity.current<800){timer=setTimeout(()=>apply(latest),500);return;}
   setContent(previous=>previous?.version.id===latest.version.id?latest:previous);
  };
  const poll=async()=>{
   try{
    const jobs=await api<Job[]>('/jobs');if(!active)return;
    if(jobs.some(j=>j.type==='layout'&&j.version_id===versionId&&['queued','running'].includes(j.status))){timer=setTimeout(poll,2000);return;}
    const latest=await api<Content>('/versions/'+versionId+'/content?structure=true');if(!active)return;
    if(latest.layout_pending)timer=setTimeout(poll,2000);else apply(latest);
   }catch{if(active)timer=setTimeout(poll,5000);}
  };
  timer=setTimeout(poll,1500);return()=>{active=false;clearTimeout(timer);};
 },[content?.layout_pending,versionId]);
 const restorePosition=()=>{
   const view=viewport.current;const target=restore.current;
   if(view&&target){view.scrollTop=target.bottom?view.scrollHeight:target.ratio!==undefined?target.ratio*Math.max(0,view.scrollHeight-view.clientHeight):target.top||0;restore.current=null;}
   if(view&&target?.paragraph!==undefined)view.querySelector(`[data-paragraph="${target.paragraph}"]`)?.scrollIntoView({block:'center'});
   queueSave();
 };
 useEffect(()=>{
  if(!loaded||isText||content?.version.format==='pdf'&&mode==='original')return;
  const frame=requestAnimationFrame(restorePosition);
  return()=>cancelAnimationFrame(frame);
 },[loaded,section,mode,content,isText]);
 useEffect(()=>{
  const view=viewport.current,page=view?.querySelector('.pdf-crop-window');
  if(!pdfReady||!view||!page){setPdfBottomVisible(false);return;}
  let frame=0;
  const measure=()=>{const box=view.getBoundingClientRect();setPdfBottomVisible(pdfEndVisible(section,count,!restore.current,page.getBoundingClientRect().bottom-box.top,box.height));};
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
  const observer=new ResizeObserver(schedule);observer.observe(view);observer.observe(page);
  view.addEventListener('scroll',schedule,{passive:true});measure();
  return()=>{observer.disconnect();cancelAnimationFrame(frame);view.removeEventListener('scroll',schedule);};
 },[pdfReady,section,count]);
 const restartOnFirstScreen=restarted&&(isText?!textLocation.canPrevious:section===0&&(!isEpub||epubFraction<=0));
 useEffect(()=>{
  if(!endVisible||finished||restartOnFirstScreen)return;
  let timer:ReturnType<typeof setTimeout>;
  const schedule=()=>{clearTimeout(timer);if(!document.hidden)timer=setTimeout(()=>run(actions.current.persistPosition(true)),1800);};
  document.addEventListener('visibilitychange',schedule);schedule();
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
 },[endVisible,finished,section,mode,restartOnFirstScreen]);
 useEffect(()=>{
  pendingStart.current=Date.now();
  const active=()=>{lastActivity.current=Date.now();};const visibility=()=>{if(offline&&document.hidden)record(true);pendingStart.current=Date.now();};
  for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.addEventListener(event,active,true);
  document.addEventListener('visibilitychange',visibility);
  const record=(leaving=false)=>{
   const end=Date.now();const start=pendingStart.current;pendingStart.current=end;const c=current.current;
   if(end-start<1000||!initialized.current||(!leaving&&(document.hidden||(!offline&&!document.hasFocus())))||end-lastActivity.current>(prefs.idle||5)*60000||c.panel==='settings'||c.editor||c.ocrDialog||!c.selected)return;
   const exposures:{anchor:string;words:number}[]=[];
   if(end-lastActivity.current>=2000){
    const view=viewport.current?.getBoundingClientRect();const elements=Array.from(viewport.current?.querySelectorAll<HTMLElement>(c.isText?'.text-page-visible [data-paragraph]':'[data-word-anchor]')||[]);
    if(view)for(const el of elements){
     const r=el.getBoundingClientRect();if(r.top<view.top||r.bottom>view.bottom||r.left<view.left||r.right>view.right||r.height===0||el.dataset.paragraph!==undefined&&(!el.hasAttribute('data-reading-block')||Number(el.dataset.paragraph)<0)||Number(el.dataset.textStart)>0||el.dataset.textClipped==='true')continue;
     const txt=el.textContent||'';const words=(txt.match(/[\u3400-\u9fff]/g)||[]).length+(txt.replace(/[\u3400-\u9fff]/g,' ').match(/[A-Za-z]+|\d+/g)||[]).length;
     if(words)exposures.push({anchor:el.dataset.wordAnchor||`s${el.dataset.section??c.section}:p${el.dataset.paragraph}`,words});if(exposures.length===100)break;
    }
   }
   run(api('/activity','POST',{id:crypto.randomUUID(),book_id:book.id,version_id:versionId,start:new Date(start).toISOString(),end:new Date(end).toISOString(),exposures}).then(()=>{if(!leaving)setSync(savedLabel);}));
  };
  const timer=setInterval(record,15000);
  return()=>{if(offline&&!document.hidden)record(true);clearInterval(timer);for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.removeEventListener(event,active,true);document.removeEventListener('visibilitychange',visibility);};
 },[book.id,versionId,prefs.idle]);
 useEffect(()=>{const query=matchMedia(mobileReaderQuery);const changed=()=>setMobile(query.matches);query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed);},[]);
 useEffect(()=>{const changed=()=>{const full=!!document.fullscreenElement;setMaximized(full);setChromeVisible(!full);if(full)setPanel('');};document.addEventListener('fullscreenchange',changed);return()=>document.removeEventListener('fullscreenchange',changed);},[]);
 useEffect(()=>{
  const pointer=()=>{keyboardFocus.current=false;readingPointer.current=true;},released=()=>{readingPointer.current=false;},key=()=>{keyboardFocus.current=true;};
  window.addEventListener('pointerdown',pointer,true);window.addEventListener('touchstart',pointer,{capture:true,passive:true});window.addEventListener('keydown',key,true);
  for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.addEventListener(name,released,true);
  window.addEventListener('blur',released);
  return()=>{window.removeEventListener('pointerdown',pointer,true);window.removeEventListener('touchstart',pointer,true);window.removeEventListener('keydown',key,true);for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.removeEventListener(name,released,true);window.removeEventListener('blur',released);};
 },[]);
 useEffect(()=>{
  if(mobile||!focusReading||!chromeVisible||panel||selection||editor||ocrDialog||region)return;
  let timer:ReturnType<typeof setTimeout>;
  const hide=()=>{
   const remaining=2600-(Date.now()-lastActivity.current);
   if(remaining>0){timer=setTimeout(hide,remaining);return;}
   const active=document.activeElement;
   if(active?.closest('.reader-page-form,.reader-mode-select')){timer=setTimeout(hide,2600);return;}
   if(active?.closest('.reader-header,.reader-footer,.reader-scale-bar,.pdf-toolbar')){if(keyboardFocus.current){timer=setTimeout(hide,2600);return;}viewport.current?.focus({preventScroll:true});}
   setChromeVisible(false);
  };
  timer=setTimeout(hide,2600);
  return()=>clearTimeout(timer);
 },[mobile,focusReading,chromeVisible,panel,selection,editor,ocrDialog,region]);

 const goSection=(next:number,target:Restore={top:0})=>{
  const c=current.current;const limit=c.content?.sections.length||1;if(next<0||next>=limit)return;
  if(c.isText){textPages.current?.locate({section:next,paragraph:0,offset:0});setSelection(null);return;}
  if(c.content?.version.format==='epub'&&c.mode==='epub')run(Promise.resolve(epub.current?.locate(next)));
  if(next===c.section){const view=viewport.current;if(view){view.scrollTop=target.bottom?view.scrollHeight:target.ratio!==undefined?target.ratio*Math.max(0,view.scrollHeight-view.clientHeight):target.top||0;queueSave();}return;}
  restore.current=target;setSection(next);setSelection(null);setEpubTarget('');
 };
 const turn=(direction:number)=>{
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))return;setSelection(null);
  if(c.isText){textPages.current?.turn(direction);return;}
  if(c.content?.version.format==='epub'&&c.mode==='epub'){run(Promise.resolve(epub.current?.turn(direction)));return;}
  if(c.content?.version.format==='pdf'&&c.mode==='original'){goSection(c.section+direction);return;}
 };
 function advanceSpokenPage(){
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))throw new Error('编辑结束后可以继续朗读。');
  if(c.isText){textPages.current?.turn(1);return;}
  if(c.mode==='epub')return epub.current?.forward();
  if(c.content?.version.format==='pdf')goSection(c.section+1);
 }
 const setImmersive=(enabled:boolean)=>{
  if(mobile){
   setMobileImmersive(enabled);try{localStorage.setItem(mobileImmersiveKey,enabled?'on':'off');}catch{/* Embedded storage may be unavailable. */}
   if(!enabled){
    setMaximized(false);
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
   }
  }
  else setDesktopImmersive(enabled);
  setChromeVisible(!enabled);setPanel('');
 };
 const toggleImmersive=()=>{setImmersive(!immersive);viewport.current?.focus({preventScroll:true});};
 const toggleFullscreen=async()=>{
  if(document.fullscreenElement){await document.exitFullscreen();return;}
  if(maximized){setMaximized(false);setChromeVisible(true);return;}
  setMaximized(true);setChromeVisible(false);setPanel('');setSelection(null);window.getSelection()?.removeAllRanges();viewport.current?.focus({preventScroll:true});
  if(!setNativeFullscreen&&document.fullscreenEnabled&&document.documentElement.requestFullscreen){try{await document.documentElement.requestFullscreen();}catch{/* Full-window reading remains available in embedded browsers. */}}
 };
 const shortcut=(event:KeyboardEvent)=>{
  const target=event.target as Element|null;
  const editable=!!target?.closest?.('input,textarea,select,[contenteditable=true]')||event.key===' '&&!!target?.closest?.('button,a');
  const modal=!!document.querySelector('dialog[open]');
  if(event.key==='Escape'&&!modal&&!editable){if(panel){setPanel('');return;}if(selection){setSelection(null);return;}if(mobile&&immersive&&!chromeShown){setChromeVisible(true);return;}if(immersive){setImmersive(false);return;}if(maximized&&!document.fullscreenElement)setMaximized(false);}
  const action=readingShortcut(event.key,{editable,modal,shift:event.shiftKey,modified:event.ctrlKey||event.metaKey||event.altKey});
  if(!action)return;event.preventDefault();
  if(action==='previous'||action==='next')turn(action==='previous'?-1:1);else if(action==='immersive')toggleImmersive();else run(toggleFullscreen());
 };
 actions.current={persistPosition,shortcut,turn};
 useLayoutEffect(()=>{
  if(!loaded||!registerExitSave)return;
  return registerExitSave(async()=>{clearTimeout(progressTimer.current);await actions.current.persistPosition();});
 },[loaded,registerExitSave]);
 useEffect(()=>{const handler=(event:KeyboardEvent)=>actions.current.shortcut(event);window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[]);
 const handleGesture=(result:ReadingGesture|null)=>{
  const c=current.current;if(!result||c.panel||c.region||c.editor||c.ocrDialog||c.selection||document.querySelector('dialog[open]'))return;
  lastActivity.current=Date.now();
  if(result.action==='controls'){if(c.focusReading)setChromeVisible(value=>!value);return;}
  if(result.source==='swipe'&&!canSwipe())return;
  if(result.source==='swipe'||c.prefs.tapToTurn!==false)turn(result.action==='previous'?-1:1);
 };
 const canSwipe=()=>{const c=current.current;return !c.panel&&!c.region&&!c.editor&&!c.ocrDialog&&!c.selection&&!document.querySelector('dialog[open]')&&readingSwipeAllowed({enabled:c.prefs.swipeToTurn,pdfPanning:c.content?.version.format==='pdf'&&c.mode==='original'&&c.zoom>1,viewportScale:window.visualViewport?.scale});};
 const hasReadingSelection=()=>{const selected=window.getSelection();return !!selected?.toString().trim()&&!!viewport.current?.contains(selected.anchorNode)&&!selected.anchorNode?.parentElement?.closest('.text-page-measure');};
 const interactiveTarget=(target:EventTarget|null)=>!!(target as Element)?.closest?.('button,a,input,select,textarea,[contenteditable=true],.pdf-mark,.pdf-toolbar');
 const pointerSample=(event:ReactPointerEvent|ReactMouseEvent)=>({id:(event as ReactPointerEvent).pointerId??0,x:event.clientX,y:event.clientY,at:Date.now(),touch:(event as ReactPointerEvent).pointerType==='touch',button:event.button,selected:hasReadingSelection(),interactive:interactiveTarget(event.target)});
 const touchSample=(touch:Pick<Touch,'identifier'|'clientX'|'clientY'>,target:EventTarget|null)=>({id:touch.identifier,x:touch.clientX,y:touch.clientY,at:Date.now(),touch:true,selected:hasReadingSelection(),interactive:interactiveTarget(target)});
 const inputContext=()=>{const box=viewport.current?.getBoundingClientRect();return{left:box?.left||0,width:box?.width||0,blocked:false};};
 const pointerDown=(event:ReactPointerEvent)=>gesture.current.start('pointer',pointerSample(event));
 const pointerMove=(event:ReactPointerEvent)=>gesture.current.move('pointer',pointerSample(event));
 const pointerUp=(event:ReactPointerEvent)=>{
  handleGesture(gesture.current.end('pointer',pointerSample(event),inputContext()));
 };
 // EPUB page margins belong to the renderer host, outside its iframe. Capture
 // that stream before foliate's host listeners so it shares our settings and
 // deduplication. Events from the inner document use EpubPage's own adapter.
 const touchStart=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.start('touch',touchSample(touch,event.target));};
 const touchMove=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();let claimed=false;for(const touch of Array.from(event.changedTouches))if(gesture.current.move('touch',touchSample(touch,event.target),inputContext()))claimed=true;return claimed&&canSwipe();};
 const touchEnd=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))handleGesture(gesture.current.end('touch',touchSample(touch,event.target),inputContext()));};
 const touchCancel=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.cancel('touch',touch.identifier);};
 const nativeTouch=useRef({start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel});nativeTouch.current={start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel};
 useEffect(()=>{const target=viewport.current;if(target)return bindReadingTouch(target,{start:e=>nativeTouch.current.start(e),move:e=>nativeTouch.current.move(e),end:e=>nativeTouch.current.end(e),cancel:e=>nativeTouch.current.cancel(e)});},[loaded]);
 const nativeClick=(event:ReactMouseEvent)=>{
  if(current.current.selection){
   if(!(event.target as Element)?.closest?.('[data-reading-block],.textLayer span,button,a,input,select,textarea,[contenteditable=true]'))
    setSelection(null);
   return;
  }
  handleGesture(gesture.current.click(pointerSample(event),inputContext(),event.detail===0));
 };
 const addNote=async(value:SelectionData,kind:string,note='',important=false)=>{
  const saved=await api<Note>('/notes','POST',{book_id:book.id,version_id:versionId,kind,quote:value.quote,note,
   page:(value.anchor.section??section)+1,anchor:{section,...value.anchor},...(important?{important}:{} )});
  rememberNote(saved);return saved;
 };
 const savedHighlight=(key:string)=>noteStore.current.find(note=>note.version_id===versionId&&note.kind==='highlight'&&note.important&&passageKey(note)===key);
 const ensureHighlight=(value:PassageSelection)=>{
  const key=passageKey(value),existing=savedHighlight(key);
  if(existing)return Promise.resolve(existing);
  const queued=marking.current.get(key);if(queued)return queued;
  const task=addNote(value,'highlight','',true).finally(()=>marking.current.delete(key));
  marking.current.set(key,task);return task;
 };
 const commitHighlight=(value:PassageSelection)=>{
  const key=passageKey(value);
  setSelection({...value,key,status:savedHighlight(key)?'saved':'saving'});
  const progress=(status:HighlightSelection['status'])=>setSelection(current=>current?.key===key?{...current,status}:current);
  void ensureHighlight(value).then(()=>progress('saved'),()=>progress('error'));
 };
 const showPassage=(value:PassageSelection,clear:()=>void)=>{
  if(!loaded||panel||region||editor||document.querySelector('dialog[open]'))return;
  clear();commitHighlight(value);
 };
 readPassage.current=()=>{
  if(isEpub||!viewport.current)return;
  const value=capturePassage(viewport.current,section,isText);
  if(value)showPassage(value,()=>viewport.current?.ownerDocument.getSelection()?.removeAllRanges());
 };
 const saveNote=async(value:SelectionData,kind:string,note='')=>{await addNote(value,kind,note);setSelection(null);setEditor(null);notify(savedLabel);};
 const saveEditedNote=async(target:Note,note:string)=>{
  if(target.note!==note)rememberNote(await api<Note>('/notes/'+target.id,'PATCH',{note,revision:target.revision}));
  setSelection(null);setEditor(null);notify(savedLabel);
 };
 const saveEditor=async(value:NoteEditor,text:string)=>{
  if(editorRequest.current)return;
  editorRequest.current=true;setEditorSaving(true);
  try{
   if(value.intent==='remark')await saveEditedNote(await ensureHighlight(value),text);
   else if(value.editId){
    const target=noteStore.current.find(note=>note.id===value.editId);
    if(!target)throw new Error('笔记已变化，请关闭编辑框后重新打开。');
    await saveEditedNote(target,text);
   }else{
    if(value.intent==='note')await ensureHighlight(value);
    await saveNote(value,value.kind,text);
   }
  }finally{editorRequest.current=false;setEditorSaving(false);}
 };
 const bookmark=()=>{
  if(isText){const target=textPages.current?.location().anchor||textTarget.current;return saveNote({quote:'',anchor:{section:target.section,offset:target.paragraph,textOffset:target.offset,mode:'text'}},'bookmark',`阅读第 ${(textLocation.referencePage??0)+1} 页`);}
  const view=viewport.current;const box=view?.getBoundingClientRect();
  const paragraph=box?Array.from(view?.querySelectorAll<HTMLElement>('[data-paragraph]')||[]).find(element=>element.getBoundingClientRect().bottom>box.top):undefined;
  return saveNote({quote:'',anchor:{section,mode,scroll:view?.scrollTop||0,offset:Number(paragraph?.dataset.paragraph||0),cfi:isEpub&&epubSection.current===section?epubCfi.current:undefined}},'bookmark',selected?.title||'书签');
 };
 const jump=(note:Note)=>{
  if(note.version_id&&note.version_id!==versionId){go('/read/'+book.id+'/'+note.version_id+'?note='+encodeURIComponent(note.id));return;}
  const target=noteReadingTarget(note,content?.version.format||'txt');
  const nextMode=target.mode;
  if(nextMode==='text'){
   textTarget.current={section:target.section,paragraph:target.paragraph??0,offset:target.textOffset??0};
   if(isText)textPages.current?.locate(textTarget.current);
   setSection(target.section);setMode('text');setPanel('');setSelection(null);restore.current=null;return;
  }
  goSection(target.section);
  setMode(nextMode);
  if(note.anchor.cfi){setEpubTarget(note.anchor.cfi);run(Promise.resolve(epub.current?.locate(note.anchor.cfi)));}
  restore.current=nextMode==='epub'?null:{top:target.scroll||0,paragraph:target.scroll===undefined?target.paragraph:undefined};
  if(nextMode!=='epub'&&target.section===section&&nextMode===mode)requestAnimationFrame(restorePosition);
  setPanel('');
 };
 const savePrefs=(value:Preferences)=>{
  const previous=current.current.prefs as Preferences;
  const change={...value,...(value.fontSize!==undefined?{fontSize:textSize(value.fontSize)}:{})};
  const next={...previous,...change};current.current.prefs=next;setPrefs(next);
  preferencesSave.current!.submit(change);
 };
 const changeTextSize=(direction:number)=>{
  if(isEpub&&epubLayout==='fixed')return;
  const size=isEpub&&prefs.epubTypography!=='custom'?TEXT_SIZE_DEFAULT:current.current.prefs.fontSize??TEXT_SIZE_DEFAULT;
  savePrefs({fontSize:textSize(size+direction*2),...(isEpub?{epubTypography:'custom' as const}:{})});
 };
 const openOcr=()=>{setOcrError('');setOcrReady(null);setOcrDialog(true);};
 const changeMode=(next:string)=>{
  awaitingText.current=null;
  if(next==='text'&&isPdf&&!content?.sections.some(s=>s.text.trim())){
   if(requestBackgroundOcr){awaitingText.current=section;requestBackgroundOcr(section+1);notify('正在优先处理当前页，文字就绪后会打开重排。');}
   else{notify('此文档需要文字识别后才能重排');if(!offline||localOcr)openOcr();}
   return;
  }
  if(next==='text'){
   const readable=isPdf&&!selected?.text.trim()?content?.sections.findIndex((item,i)=>i>=section&&!!item.text.trim()):-1;
   textTarget.current={section:readable!==undefined&&readable>=0?readable:section,paragraph:0,offset:0};
  }
  if(next==='epub'){setEpubAtEnd(false);setEpubTarget(epubSection.current===section?epubCfi.current:'');}
  restore.current=next==='text'?null:{top:0};setMode(next);setSelection(null);setRegion(false);
 };
 const seek=(value:number)=>{
  const ratio=Math.max(0,Math.min(1,value/100));if(isEpub){run(Promise.resolve(epub.current?.seek(ratio)));return;}
  if(isText){textPages.current?.seek(ratio);return;}
  if(isPdf&&mode==='original'){goSection(Math.round(ratio*(count-1)));return;}
  const target=Math.min(count-1,Math.floor(ratio*count));goSection(target,{ratio:ratio===1?1:ratio*count-target});queueSave();
 };
 const leave=async(after=onExit)=>{clearTimeout(progressTimer.current);try{await persistPosition();await preferencesSave.current!.flush();}catch{notify('阅读设置或位置暂未保存，请检查与 NAS 的连接。');}if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});onChange();after();};
 const backLabel=offline?'返回离线书库':shelfReading?'返回书单':'返回书库';
 if(!content)return <div className="page"><button onClick={onExit}>{backLabel}</button><Loading/>{sync&&<p className="error">{sync}</p>}</div>;
 const toggle=(value:string)=>{setPanel(panel===value?'':value);setChromeVisible(true);};
 const clearHit=(next:string)=>{setQuery(next);setActiveMatch(-1);setTextHit(undefined);epub.current?.clearSearch();};
 const jumpMatch=(index:number)=>{
  const foundText=!isEpub?textMatches[index]:undefined,foundEpub=isEpub?epubMatches[index]:undefined;
  if(!foundText&&!foundEpub)return;
  const before={mode,section,anchor:{...textTarget.current},scroll:viewport.current?.scrollTop||0,cfi:epubCfi.current};
  setSearchHome(previous=>previous??before);
  lastActivity.current=Date.now();setSelection(null);setRegion(false);setActiveMatch(index);
  if(foundEpub)run(Promise.resolve(epub.current?.locate(foundEpub.cfi)));
  if(foundText){
   const {section,paragraph,offset}=foundText;
   const target={section,paragraph,offset,align:'start' as const};
   textTarget.current=target;restore.current=null;setTextHit(foundText);
   if(isText)textPages.current?.locate(target);
   else{setMode('text');setSection(section);}
  }
  if(mobile||innerWidth<1000)setPanel('');
 };
 const returnToReading=()=>{
  if(!searchHome)return;
  clearHit('');setSearchHome(null);setPanel('');setSelection(null);setRegion(false);
  if(searchHome.mode==='text'){
   textTarget.current=searchHome.anchor;restore.current=null;
   if(isText)textPages.current?.locate(searchHome.anchor);
  }else if(searchHome.mode==='epub'){
   restore.current=null;
   if(isEpub)run(Promise.resolve(epub.current?.locate(searchHome.cfi||searchHome.section)));
   else setEpubTarget(searchHome.cfi);
  }else{
   restore.current={top:searchHome.scroll};
   if(mode===searchHome.mode&&section===searchHome.section)requestAnimationFrame(restorePosition);
  }
  setMode(searchHome.mode);setSection(searchHome.section);
 };
 const directory:TextOutlineItem[]=isText?textOutline:(content.outline||[]).map(item=>({...item,paragraph:item.paragraph??0,offset:item.offset??0}));
 let activeDirectory=-1;
 for(let i=0;i<directory.length;i++){const item=directory[i];if(isEpub){if(item.href&&item.href===epubToc?.href||item.section===section&&item.label===epubToc?.label)activeDirectory=i;}else if(item.section<section||item.section===section&&(!isText||item.paragraph<=textTarget.current.paragraph))activeDirectory=i;}
 const goDirectory=(item:TextOutlineItem)=>{if(isText){textPages.current?.locate({section:item.section,paragraph:item.paragraph,offset:item.offset,align:'start'});setSelection(null);}else if(isEpub&&item.href&&!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(item.href)){setEpubTarget(item.href);run(Promise.resolve(epub.current?.locate(item.href)));setSelection(null);}else goSection(item.section);if(mobile||innerWidth<1000)setPanel('');};
 const previousDisabled=isText?textLocation.canPrevious!==undefined?!textLocation.canPrevious:textLocation.page===0:!isEpub&&section===0;
 const nextDisabled=isText?textLocation.canNext!==undefined?!textLocation.canNext:textLocation.page===textLocation.pages-1:!isEpub&&section===count-1;
 const modes=isPdf?[['original','原页'],['text','文字重排']]:content.version.format==='epub'?[['epub','原书排版'],['text','纯文字']]:[];
 const pdfOriginal=!!isPdf&&mode==='original';
 const epubFixed=isEpub&&epubLayout==='fixed';
 const publisherText=isEpub&&prefs.epubTypography!=='custom';
 const adjustable=!pdfOriginal&&!epubFixed;
 const columnChoice=prefs.readingColumns??'auto';
 const layoutFont=publisherText?TEXT_SIZE_DEFAULT:prefs.fontSize??TEXT_SIZE_DEFAULT;
 const fixedWidth=prefs.textWidthMode==='fixed';
 const fullPaper=maximized||prefs.textWidthMode==='fill';
 const leafWidth=readingPaperWidth({...prefs,fontSize:layoutFont},{viewportFit:fullPaper});
 const columns=adaptiveColumns({width:stageWidth,preference:columnChoice,layout:isEpub?epubLayout:'reflow',fontSize:layoutFont,margin:prefs.margin,
  fixedLeafWidth:fixedWidth&&!fullPaper?leafWidth??undefined:undefined});
 const paperWidth=epubFixed?null:adaptivePaperWidth({width:stageWidth,columns,fontSize:layoutFont,mobile:stageWidth<=760,
  mode:fullPaper?'fill':prefs.textWidthMode,leafWidth});
 const dual=columns===2&&(isEpub?epubSpread:!textLocation.singleLeaf);
 const columnLabel=dual?'双栏':'单栏';
 const chooseColumns=(choice:ReaderColumns)=>savePrefs({readingColumns:choice});
 const navEntries=panel!=='navigate'?[]:directory.length?directory.map((item,index)=>({key:item.section+':'+item.paragraph+':'+index,label:item.label,level:item.level,active:index===activeDirectory,open:()=>goDirectory(item)})):
  content.sections.map(item=>({key:String(item.n),label:item.title,level:1,active:item.n===section,open:()=>{goSection(item.n);if(mobile||innerWidth<1000)setPanel('');}}));
 const navMatches=panel!=='navigate'?[]:isEpub?epubMatches.map(item=>({...item,key:item.cfi})):textMatches.map(item=>({...item,key:item.section+':'+item.paragraph+':'+item.offset,label:isPdf?'原第 '+(item.section+1)+' 页':content.sections[item.section]?.title||'正文'}));
 const widthChoice=fixedWidth?String(prefs.textWidth??TEXT_WIDTH_DEFAULT):prefs.textWidthMode??'auto';
 const changeWidth=(choice:string)=>{
  if(choice==='auto'){savePrefs({textWidthMode:'auto',textWidth:TEXT_WIDTH_DEFAULT});return;}
  if(choice==='fill'){savePrefs({textWidthMode:'fill'});return;}
  savePrefs({textWidthMode:'fixed',textWidth:+choice});
 };
 const style={'--reading-size':prefs.fontSize+'px','--reading-line':prefs.lineHeight,'--reading-margin':prefs.margin+'px','--reading-measure':paperWidth===null?'100%':paperWidth+'px','--reading-font':prefs.font==='sans'?'var(--ui-font)':'"Noto Serif SC",SimSun,serif'} as CSSProperties;
 return <div ref={readerRoot} className={`reader reader-refined theme-${prefs.theme}${panel?' has-panel':''}${focusReading?' is-immersive':''}${mobile?' is-mobile-reader':''}${chromeShown?' chrome-visible':' chrome-hidden'}${maximized?' is-maximized':''}`} style={style}>
  <header className="reader-header" aria-label="阅读工具栏" onFocusCapture={()=>setChromeVisible(true)}>
   <div className="reader-back"><IconButton label={backLabel} onClick={()=>run(leave())}><ArrowLeft size={20}/></IconButton></div>
   <div className="reader-identity"><strong className="reader-title" title={book.title}>{book.title}</strong><span>{book.author||'私人书库'}<span className="reader-format">{content.version.format.toUpperCase()}</span></span></div>
   <div className="reader-mode">{modes.length?<><div className="segmented" aria-label="阅读模式">{modes.map(([value,label])=><button key={value} className={mode===value?'selected':''} aria-pressed={mode===value} onClick={()=>changeMode(value)}>{label}</button>)}</div><select className="reader-mode-select" aria-label="阅读模式" value={mode} onChange={event=>changeMode(event.target.value)}>{modes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></>:<span className="reader-text-mode"><BookOpen size={16}/>文字阅读</span>}</div>
   <nav className="reader-actions" aria-label="阅读操作"><IconButton label="阅读导航" onClick={()=>toggle('navigate')} active={panel==='navigate'}><List size={20}/></IconButton><IconButton label="添加书签" onClick={()=>run(bookmark())}><Bookmark size={20}/></IconButton>{searchHome&&<IconButton label="返回原阅读位置" onClick={returnToReading}><RotateCcw size={19}/></IconButton>}<IconButton label="本地朗读" onClick={()=>toggle('listen')} active={panel==='listen'||speech.phase!=='idle'}><Volume2 size={20}/></IconButton><IconButton label="排版与背景" onClick={()=>toggle('settings')} active={panel==='settings'}><Settings size={20}/></IconButton></nav>
   <div className="reader-view-actions"><ShelfReadingFinish book={book} shelf={shelfReading} leave={leave} finished={finished} onMarked={markFinished} saveFinished={offline?()=>persistPosition(true,true):undefined}/><IconButton label={maximized?'还原阅读窗口':'最大化阅读窗口'} onClick={()=>run(toggleFullscreen())} active={maximized}>{maximized?<Minimize2 size={19}/>:<Maximize2 size={19}/>}</IconButton><button type="button" className={'icon-button'+(immersive?' active':'')} aria-label={immersive?'退出沉浸阅读':'沉浸阅读'} title={immersive?'退出沉浸阅读':'沉浸阅读'} aria-pressed={immersive} onClick={toggleImmersive}><Focus size={20}/></button></div>
  </header>
  {adjustable&&<div className="reader-scale-bar" onFocusCapture={()=>setChromeVisible(true)}>
   <div className="reader-scale-controls" role="group" aria-label="文字缩放"><span className="reader-scale-label">文字缩放</span><button aria-label="缩小文字" title="缩小文字" disabled={layoutFont<=TEXT_SIZE_MIN} onClick={()=>changeTextSize(-1)}>−</button><output className="reader-scale-value" aria-label="文字缩放比例" aria-live="polite">{publisherText?'原书':Math.round(layoutFont/TEXT_SIZE_DEFAULT*100)+'%'}</output><button aria-label="放大文字" title="放大文字" disabled={layoutFont>=TEXT_SIZE_MAX} onClick={()=>changeTextSize(1)}>+</button><button className="reader-scale-reset" aria-label={isEpub?'恢复原书字号':'恢复默认文字大小'} disabled={isEpub?publisherText:layoutFont===TEXT_SIZE_DEFAULT} onClick={()=>savePrefs(isEpub?{epubTypography:'publisher'}:{fontSize:TEXT_SIZE_DEFAULT})}>{isEpub?'原书字号':'恢复 100%'}</button></div>
   {(!isEpub||epubLayout==='reflow')&&<select className="reader-spread-select" aria-label="宽屏排版" value={columnChoice} onChange={event=>chooseColumns(event.target.value==='auto'?'auto':event.target.value==='2'?2:1)}>{layoutChoices.map(([value,label])=><option key={value} value={value}>{value==='auto'?'自动 · '+columnLabel:value===2&&columns===1?'双栏 · 暂用单栏':label}</option>)}</select>}
   {isText&&(isPdf||content.version.format==='epub')&&<button type="button" className="reader-original-figures"
    aria-label={isPdf?'查看原页图表':'查看 EPUB 原书图表'} title={isPdf?'查看原页图表':'查看 EPUB 原书图表'}
    onClick={()=>{if(isPdf){setPreviewZoom(1);setOriginalPreview(Math.max(1,Math.min(count,textLocation.anchor.section+1)));}else changeMode('epub');}}>
    <Image size={16} aria-hidden="true"/><span>原图表</span>
   </button>}</div>}
  {isPdf&&mode==='original'&&<div className="pdf-toolbar" role="group" aria-label="PDF 原页工具" onFocusCapture={()=>setChromeVisible(true)}><button aria-pressed={(prefs.pdfFit??'width')==='width'} onClick={()=>{savePrefs({pdfFit:'width'});setZoom(1);}}>适宽</button><button aria-pressed={prefs.pdfFit==='page'} onClick={()=>{savePrefs({pdfFit:'page'});setZoom(1);}}>整页</button><button aria-pressed={!!prefs.pdfCrop} onClick={()=>savePrefs({pdfCrop:!prefs.pdfCrop})}>裁白边</button><button aria-label="缩小" onClick={()=>setZoom(value=>Math.max(.5,value-.1))}>−</button><span>{Math.round(zoom*100)}%</span><button aria-label="放大" onClick={()=>setZoom(value=>Math.min(3,value+.1))}>+</button><span className="pdf-tool-divider"/><button className={region?'selected':''} onClick={()=>setRegion(!region)}><ScanLine size={16}/>{region?'退出框选':'区域笔记'}</button>{(localOcr||!offline&&!canText)&&<button onClick={openOcr}>识别文字</button>}</div>}
  <div className="reader-body">
   {panel==='navigate'&&<ReaderNavigator tab={navTab} onTab={setNavTab} onClose={()=>setPanel('')} entries={navEntries} query={query} onQuery={clearHit} results={navMatches} activeIndex={activeMatch} searching={searching} searchError={searchError} onMatch={jumpMatch} canReturn={!!searchHome} onReturn={returnToReading} notes={notes} onAddNote={()=>setEditor({kind:'book',quote:'',anchor:{}})} onJump={jump} onEdit={note=>offline?setEditor({kind:note.kind,quote:note.quote,anchor:note.anchor,editId:note.id,draft:note.note}):go('/notes?note='+note.id)}/>}
   <div className="reading-stage" data-layout={adjustable?(dual?'spread':'single'):undefined}>
      <main ref={viewport} className={'reading-viewport '+(isText?'is-text-pages':isEpub?'is-epub':isPdf?'is-pdf'+(zoom>1?' can-pan':''):'')} aria-label="阅读正文" tabIndex={0} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={event=>gesture.current.cancel('pointer',event.pointerId)} onClick={nativeClick} onScroll={queueSave}>
     {content.version.error&&<p className="error">{content.version.error}；可尝试阅读原页。</p>}
      {isEpub?<Suspense fallback={<Loading/>}><EpubPage key={versionId} ref={epub} paperWidth={paperWidth} versionId={versionId} localFile={localFile} section={section} target={epubTarget} prefs={prefs} columns={columns} onLayout={setEpubLayout} onSpread={setEpubSpread} notes={pageNotes} canSwipe={canSwipe} onSelection={(quote,anchor,clear)=>showPassage({quote,anchor},clear)} onBlankTap={()=>setSelection(null)} onLocation={({index,visibleCfi,resumeCfi,fraction,toc,atEnd})=>{setEpubAtEnd(atEnd);setEpubScreen(visibleCfi||String(index));setSection(index);setEpubToc(toc);epubCfi.current=resumeCfi;epubSection.current=index;if(fraction!==undefined)setEpubFraction(fraction);lastActivity.current=Date.now();queueSave();}} onInteraction={()=>{lastActivity.current=Date.now();}} onGesture={handleGesture} onKey={event=>actions.current.shortcut(event)}/></Suspense>:isPdf&&mode==='original'?<>
      <Suspense fallback={<Loading/>}><PdfPage versionId={versionId} localFile={localFile} page={section+1} zoom={zoom} fit={prefs.pdfFit} crop={prefs.pdfCrop} region={region} notes={pageNotes} onReady={()=>requestAnimationFrame(()=>{restorePosition();setRenderedPdf({section,zoom});})} onRegion={rect=>{setRegion(false);setEditor({kind:'region',quote:'原第 '+(section+1)+' 页区域',anchor:{section,rect}});}}/></Suspense>
     </>:<TextPages ref={textPages} format={content.version.format} outline={content.outline} onOutline={setTextOutline} sections={content.sections} title={book.title} pdf={!!isPdf} prefs={prefs} notes={pageNotes} search={textHit} allowSpread={columns===2} initial={textTarget.current} suspended={mobile&&pageEditing} indexStore={indexStore} onIndexProgress={setLayoutPercent} onLocation={location=>{textTarget.current=location.anchor;setTextLocation(location);setSection(location.anchor.section);restore.current=null;queueSave();}}/>}
    </main>
    {speech.follow&&speech.focus&&speech.focus.key===surfaceKey&&<SpeechFocusHighlight focus={speech.focus} paused={speech.phase==='paused'} surface={getSpeechSurface}/>}
    {!region&&!panel&&!selection&&<><button className="reader-edge reader-edge-previous" aria-label="向前翻页" disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={22}/></button><button className="reader-edge reader-edge-next" aria-label="向后翻页" disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={22}/></button></>}
   </div>
   {panel==='listen'&&<ReaderSpeechPanel speech={speech} onClose={()=>setPanel('')} canRead={!!readingAudioKey} selection={selection?.quote} surfaceKey={surfaceKey} paragraphs={getSpeechParagraphs} onStartParagraph={startParagraph}/>}
   {panel==='settings'&&<aside className="reader-panel settings-panel" aria-label="阅读设置"><div className="section-heading"><h2>排版与背景</h2><IconButton label="关闭设置" onClick={()=>setPanel('')}><X size={18}/></IconButton></div>
    <fieldset className="reader-layout-picker">
     <legend>宽屏排版</legend>
     {pdfOriginal?<>
      <p>PDF 原页按原版阅读。切换到文字重排后，可根据屏幕宽度切换单双栏。</p>
      <button type="button" onClick={()=>changeMode('text')}>切换到文字重排</button>
     </>:isEpub&&epubLayout!=='reflow'?<p>{epubFixed?'这本书采用固定版式，保留原书的版面和比例。':'这一章采用竖排，以单页保留原书的文字方向。'}</p>:<>
      <div className="reader-layout-choices">
       {layoutChoices.map(([value,label])=><label key={value}><input type="radio" name="reader-layout-columns" value={value} checked={columnChoice===value}
        onChange={()=>chooseColumns(value)}/><span>{label}</span></label>)}
      </div>
      <p>{columnChoice===2&&columns===1?'当前正文宽度不足，暂用单栏。阅读区变宽后会恢复双栏。':columns===2&&!dual?'本屏只有一页，已居中显示。':'当前显示'+columnLabel+'。自动模式按正文区宽度、字号和页边距选择版式。'}</p>
     </>}
    </fieldset>
    <label className="reader-toggle reader-keep-screen">
     <span><Sun size={18} aria-hidden="true"/>保持屏幕常亮</span><input type="checkbox" checked={keepReadingAwake} disabled={!wakeSupported} onChange={toggleWake}/>
    </label>
    {!wakeSupported?<p className="muted fine reader-wake-help">当前浏览器不支持常亮，可试用手机 App 或通过 HTTPS 打开。</p>:
     keepReadingAwake&&<p className="muted fine reader-wake-help" role="status">{awake?'仅在前台阅读时保持常亮。':'正在申请常亮，系统可能限制此功能。'}</p>}
    <fieldset className="reader-theme-picker"><legend>书页背景</legend>{[['light','浅色'],['warm','暖纸'],['dark','夜间']].map(([value,label])=><button key={value} className={'theme-swatch swatch-'+value+(prefs.theme===value?' active':'')} aria-pressed={prefs.theme===value} onClick={()=>savePrefs({theme:value})}><span>{prefs.theme===value?<Check size={18}/>:<BookOpen size={18}/>}</span>{label}</button>)}</fieldset>
    {isEpub&&!epubFixed&&<label>EPUB 正文样式<select aria-label="EPUB 正文样式" value={prefs.epubTypography??'publisher'} onChange={event=>savePrefs({epubTypography:event.target.value==='custom'?'custom':'publisher'})}><option value="publisher">原书样式</option><option value="custom">自定义文字</option></select>{publisherText&&<small>保留原书的字体、字号和行距。可切换到自定义文字应用夜间配色。</small>}</label>}
    {adjustable&&!publisherText&&<><label>字体<select value={prefs.font} onChange={event=>savePrefs({font:event.target.value})}><option value="serif">宋体</option><option value="sans">无衬线</option></select></label><label>字号 <span>{prefs.fontSize}px</span><input aria-label="正文字号" type="range" min={TEXT_SIZE_MIN} max={TEXT_SIZE_MAX} value={prefs.fontSize} onChange={event=>savePrefs({fontSize:+event.target.value})}/></label><label>行距 <span>{prefs.lineHeight}</span><input aria-label="正文行距" type="range" min="1.3" max="2.4" step="0.1" value={prefs.lineHeight} onChange={event=>savePrefs({lineHeight:+event.target.value})}/></label></>}
    {adjustable&&<><label>页边距 <span>{prefs.margin}px</span><input aria-label="正文页边距" type="range" min="16" max="80" value={prefs.margin} onChange={event=>savePrefs({margin:+event.target.value})}/></label>{stageWidth>760&&<label>阅读宽度<select aria-label="阅读宽度" value={widthChoice} onChange={event=>changeWidth(event.target.value)}>
     <option value="auto">自适应（默认）</option>
     {![640,800,1040].includes(prefs.textWidth??TEXT_WIDTH_DEFAULT)&&fixedWidth&&<option value={prefs.textWidth}>固定 · {prefs.textWidth}px</option>}
     <option value="640">紧凑 · 640px</option><option value="800">舒适 · 800px</option><option value="1040">宽屏 · 1040px</option>
     <option value="fill">铺满阅读区</option>
    </select><small>固定宽度按每页计算，仍受阅读区宽度限制。</small></label>}</>}
    <label className="reader-toggle"><span>点击左右两侧翻页</span><input type="checkbox" checked={prefs.tapToTurn!==false} onChange={event=>savePrefs({tapToTurn:event.target.checked})}/></label><label className="reader-toggle"><span>左右滑动翻页</span><input type="checkbox" checked={prefs.swipeToTurn!==false} onChange={event=>savePrefs({swipeToTurn:event.target.checked})}/></label><label>静读计时暂停<select value={prefs.idle} onChange={event=>savePrefs({idle:+event.target.value})}><option value="2">2 分钟无操作</option><option value="5">5 分钟无操作</option><option value="10">10 分钟无操作</option></select></label>
    <details className="reader-shortcuts"><summary>阅读操作与快捷键</summary><p>每次翻动一屏，点击两侧或左右滑动翻页；全屏和沉浸时点击中间显示工具栏。选文、长按、双指缩放不会触发翻页，PDF 原页放大后优先平移。</p><dl><dt>上一屏 / 下一屏</dt><dd>← / → 或 Page Up / Down</dd><dt>下一屏 / 上一屏</dt><dd>空格 / Shift + 空格</dd><dt>最大化 / 沉浸</dt><dd>F / I</dd><dt>退出面板或沉浸</dt><dd>Esc</dd></dl></details>
    <button onClick={()=>go('/book/'+book.id)}>本书资料与阅读统计</button><button className="text-button" onClick={()=>savePrefs(defaults)}>恢复默认设置</button>
   </aside>}
  </div>
  <footer className="reader-footer" aria-label="阅读进度与翻页" onFocusCapture={()=>setChromeVisible(true)}><div className="reader-progress-row"><span className="reader-location-label">{isText?(isPdf?'文字阅读':selected?.title||'正文'):isPdf?'原第 '+(section+1)+' 页':selected?.title||'正文'}</span><input aria-label="快速跳转阅读进度" disabled={isText&&textLocation.pending} type="range" min="0" max="100" step="0.1" value={Math.max(0,Math.min(100,fraction*100))} onChange={event=>seek(+event.target.value)}/><span className="reader-percent">{isText&&textLocation.pending?<span className="pagination-updating" aria-label={'文字重排 '+layoutPercent+'%'} title="文字重排进度">{layoutPercent}%</span>:Math.round(fraction*100)+'%'}</span></div><div className="reader-footer-row"><span className="reader-tap-hint">{prefs.tapToTurn!==false?'点击两侧或左右滑动翻页':'左右滑动或方向键翻页'}</span><div className="reader-pagination"><button className="icon-button" aria-label="上一页" disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={20}/></button><ReaderPageJump key={mode} page={isText?(textLocation.referencePage??0)+1:section+1} total={isText?textLocation.referencePages??1:count} unit={isText||isPdf?'页':'节'} pending={isText&&textLocation.referencePages===undefined} reference={isText} onEditing={mobile&&isText?setPageEditing:undefined} onJump={index=>{lastActivity.current=Date.now();if(isText)textPages.current?.page(index);else goSection(index);}}/><button className="icon-button" aria-label="下一页" disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={20}/></button></div><span className="sync-state">{sync||'阅读位置自动保存'}</span></div></footer>
  {focusReading&&!chromeShown&&!mobile&&!maximized&&<><button className="reader-restore-chrome" aria-label="显示阅读工具栏" onClick={()=>setChromeVisible(true)}><PanelTop size={20}/><span>工具栏</span></button><div className="reader-immersive-progress" role="progressbar" aria-label="沉浸阅读进度" aria-valuenow={Math.round(fraction*100)} aria-valuemin={0} aria-valuemax={100}><span style={{width:Math.max(0,Math.min(100,fraction*100))+'%'}}/></div></>}
  {originalPreview!==null&&<Dialog title={`原第 ${originalPreview} 页 · 原书图表`} className="reader-original-preview" onClose={()=>setOriginalPreview(null)}>
   <div className="reader-preview-controls" role="group" aria-label="原页预览操作">
    <button className="icon-button" aria-label="上一原页" disabled={originalPreview<=1} onClick={()=>setOriginalPreview(value=>Math.max(1,(value??1)-1))}><ChevronLeft size={18}/></button>
    <button className="icon-button" aria-label="下一原页" disabled={originalPreview>=count} onClick={()=>setOriginalPreview(value=>Math.min(count,(value??1)+1))}><ChevronRight size={18}/></button>
    <button aria-label="缩小原页" disabled={previewZoom<=1} onClick={()=>setPreviewZoom(value=>Math.max(1,value-.25))}>−</button>
    <button aria-label="放大原页" disabled={previewZoom>=2.5} onClick={()=>setPreviewZoom(value=>Math.min(2.5,value+.25))}>+</button>
   </div>
   <div className="reader-preview-page"><Suspense fallback={<Loading/>}>
    <PdfPage versionId={versionId} localFile={localFile} page={originalPreview} zoom={previewZoom} notes={[]} region={false} onRegion={()=>{}}/>
   </Suspense></div>
  </Dialog>}
  {selection&&!editor&&<div className="selection-toolbar reader-passage-toolbar" role="group" aria-label="选文操作">
   <div className="reader-passage-status" role="status"><Highlighter size={15} aria-hidden="true"/>
    {selection.status==='saved'?'已标为重点':selection.status==='saving'?'正在保存高亮…':'暂未保存高亮'}
    {selection.status==='error'&&<button className="text-button" onClick={()=>commitHighlight(selection)}>重试</button>}
   </div>
   <div className="reader-passage-actions">
    <button onClick={()=>setEditor({...selection,kind:'highlight',intent:'remark',draft:savedHighlight(selection.key)?.note??''})}><MessageSquare size={16} aria-hidden="true"/>写备注</button>
    <button onClick={()=>setEditor({...selection,kind:'annotation',intent:'note'})}><NotebookPen size={16} aria-hidden="true"/>添加笔记</button>
    <IconButton label="复制选中文字" onClick={()=>run(copyPassage(selection.quote).then(()=>notify('已复制')))}><Copy size={17} aria-hidden="true"/></IconButton>
    <IconButton label="关闭选文菜单" onClick={()=>setSelection(null)}><X size={18} aria-hidden="true"/></IconButton>
   </div>
  </div>}
  {ocrDialog&&<Dialog title={localOcr?'离线识别文字':'识别文字范围'} onClose={()=>setOcrDialog(false)}><form onSubmit={async event=>{
   event.preventDefault();
   if(ocrRunning.current)return;
   const form=new FormData(event.currentTarget),start=Number(form.get('start')),end=Number(form.get('end'));
   setOcrError('');
   try{
    if(localOcr){
     ocrRunning.current=true;setOcrProgress('正在准备页面…');
     const updated=await localOcr({start,end,onProgress:setOcrProgress});
     setContent(updated);
     setOcrReady(updated.sections.findIndex((item,i)=>i>=start-1&&i<end&&!!item.text.trim()));
    }else await api('/jobs','POST',{type:'ocr',version_id:versionId,start_page:start,end_page:end});
    if(!localOcr){setOcrDialog(false);notify('已加入文字识别任务，可继续阅读原页');}
   }catch(error){setOcrError((error as Error).message);}
   finally{ocrRunning.current=false;setOcrProgress('');}
  }}><div className="form-grid"><label>开始页码<input name="start" type="number" min="1" max={count} defaultValue={section+1} disabled={!!ocrProgress} required/></label><label>结束页码<input name="end" type="number" min="1" max={count} defaultValue={count} disabled={!!ocrProgress} required/></label></div>
  <p className="muted">{localOcr?'在手机上逐页识别简体中文和英文。可关闭窗口继续阅读原页，识别结果保存在本机。':'按 PDF 文件页序识别，原文件保持不变。'}</p>
  {ocrProgress&&<p role="status">{ocrProgress}</p>}{ocrError&&<p className="error" role="alert">{ocrError}</p>}
  {ocrReady===null?<button className="primary" disabled={!!ocrProgress}>{localOcr?'开始识别':'加入识别队列'}</button>:
   <><p role="status">识别完成，结果已保存在本机。</p><button type="button" className="primary" onClick={()=>{
    setOcrDialog(false);changeMode('text');textTarget.current={section:Math.max(0,ocrReady),paragraph:0,offset:0};
   }}>阅读识别文字</button></>}</form></Dialog>}
  {editor&&<Dialog title={editor.intent==='remark'?'写备注':editor.intent==='note'?'添加笔记':editor.editId?'编辑笔记':editor.kind==='book'?'整书备注':'添加注释'}
   onClose={async()=>{if(!editorRequest.current&&await askConfirm('放弃未保存的内容？'))setEditor(null);}}>
   <form onSubmit={event=>{event.preventDefault();const text=String(new FormData(event.currentTarget).get('note')||'').trim();
    if(text)run(saveEditor(editor,text));else notify('请输入内容。');}}>
    {editor.quote&&<blockquote>{editor.quote}</blockquote>}
    <label>{editor.intent==='remark'?'我的备注':'我的想法'}<textarea name="note" required rows={6} maxLength={100000} defaultValue={editor.draft??''} autoFocus/></label>
    <button className="primary" type="submit" disabled={editorSaving}>{editorSaving?'保存中…':editor.intent==='remark'?'保存备注':editor.intent==='note'||editor.editId?'保存笔记':'保存注释'}</button>
   </form>
  </Dialog>}
 </div>;
}
