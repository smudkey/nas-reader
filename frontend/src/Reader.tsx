import {desktop} from './desktop';
import {useInterface} from './interfaceState';
import {EditorButton} from './HomeEditor';
import {tools as readerTools} from './interfaceProfile';
import {Columns2,Ellipsis,RectangleVertical,Search as SearchIcon} from 'lucide-react';
import {useAdmin} from './account';
import {ReaderTable} from './ReaderTable';
import type {SheetTarget} from './markdownBook';
import {prepareFont} from './readerFonts';
import {ReaderTypography} from './ReaderTypography';
import {markdownAnchors} from './markdownLinks';
import {layoutPreferences,textIndexStyles} from './textIndexProfile';
import {tableData} from './textPageLayout';
import {pdfScreen,pdfScreenLabel} from './pdfLayout';
import {anchorWithContext,recoverAnchor} from './readingAnchor';
import {useDeferredValue,useEffect,useLayoutEffect,useMemo,useRef,useState,lazy,Suspense,type PointerEvent as ReactPointerEvent,type MouseEvent as ReactMouseEvent,type CSSProperties} from 'react';
import {ArrowLeft,Bookmark,RotateCcw,List,Volume2,NotebookPen,Settings,ChevronLeft,ChevronRight,ScanLine,X,Maximize2,Minimize2,Focus,PanelTop,BookOpen,Check,Image,Sun,Highlighter,MessageSquare,Copy} from 'lucide-react';
import {api as onlineApi,askConfirm,go,notify,run,type Book,type Note,type Content,type Preferences,type Job} from './api';
import {activityClock,activityDelivery,readingId} from './readingActivity';
import {webProgress,type Snapshot} from './webProgress';
import {readingChunk} from './readerParts';
import {openingWindow} from './contentWindow';
import {hitFigure,useInlineFigures} from './useInlineFigures';
import {useEpubFigures} from './useEpubFigures';
import EpubImagePreview from './EpubImagePreview';
import {useReadingWindow} from './useReadingWindow';
import {browserIndex,windowSignature} from './readerCache';
import {IconButton,Dialog,Loading} from './components';
import {bindReadingTouch,createReadingInput,currentChapterIndex,readingShortcut,noteReadingTarget,readerChromeState,readingSwipeAllowed,type ReadingGesture} from './readerNavigation';
import {textSize,TEXT_SIZE_MIN,TEXT_SIZE_MAX,TEXT_SIZE_DEFAULT,TEXT_WIDTH_DEFAULT} from './readerZoom';
import {createPreferenceQueue} from './preferenceQueue';
import {observeReaderInsets,observeReaderKeyboard} from './readerInsets';
import {textIndexSource,type TextIndexStore} from './textIndexProfile';
import ReaderPageJump from './ReaderPageJump';
import ShelfReadingFinish,{type ShelfReading} from './ShelfReadingFinish';
import {pdfEndVisible} from './readingHistory';
import TextPages,{type TextAnchor,type TextLocation,type TextPagesHandle} from './TextPages';
import type {TextOutlineItem} from './textStructure';
import {analyseText,prepareLocalText} from './readerAnalysis';
import ReaderNavigator,{type ReaderNavTab} from './ReaderNavigator';
import {type TextMatch,type EpubMatch} from './readerSearch';
import {readerPaper,type EpubLayout,type ReaderColumns} from './readerLayout';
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
import './readerDesk.css';

const PdfPage=lazy(()=>import('./PdfPage'));
const EpubPage=lazy(()=>import('./EpubPage'));
const defaults:Preferences={epubColors:'reader',chapterPage:false,runningHead:false,fontWeight:400,paragraphSpacing:1,letterSpacing:.012,paperEffect:'soft',chapterInfo:'off',fontSize:20,lineHeight:1.75,margin:28,theme:'light',font:'serif',idle:5,tapToTurn:true,swipeToTurn:true,textWidth:TEXT_WIDTH_DEFAULT,textWidthMode:'auto',readingColumns:'auto',epubTypography:'publisher',pdfFit:'width',pdfCrop:false};
const layoutChoices=[['auto','自动'],[1,'单栏'],[2,'双栏']] as const;
const mobileReaderQuery=desktop?'not all':'(max-width:760px), (pointer:coarse)';
const mobileImmersiveKey='nas-reader:mobile-immersive';
const sendActivity=activityDelivery(event=>onlineApi('/activity','POST',event));
type SelectionData={quote:string;anchor:any};
type HighlightSelection=PassageSelection&{key:string;status:'saving'|'saved'|'error'};
type NoteEditor=SelectionData&{kind:string;editId?:string;draft?:string;intent?:'remark'|'note'};
type SearchHome={mode:string;section:number;anchor:TextAnchor;scroll:number;part:number;cfi:string};
type Restore={top?:number;bottom?:boolean;ratio?:number;paragraph?:number};
type LocalOcr=(range:{start:number;end:number;onProgress:(message:string)=>void})=>Promise<Content>;

export default function Reader({book,versionId,returnLabel,onExit,onChange,shelfReading,transport,localFile,localOcr,requestBackgroundOcr,offlineKey,setNativeFullscreen,setNativeKeepScreenOn,speakNativeChunk,listNativeVoices,textIndex,registerExitSave,onBookInfo,onAcceptPreview}:{returnLabel?:string;onAcceptPreview?:()=>void;onBookInfo?:()=>void;book:Book;versionId:string;onExit:()=>void;onChange:()=>void;shelfReading?:ShelfReading;transport?:typeof onlineApi;localFile?:string;localOcr?:LocalOcr;requestBackgroundOcr?:(page:number)=>void;offlineKey?:string;setNativeFullscreen?:(fullscreen:boolean)=>Promise<unknown>;setNativeKeepScreenOn?:NativeKeepScreenOn;speakNativeChunk?:SpeakReadingChunk;listNativeVoices?:ListReadingVoices;registerExitSave?:(save:()=>Promise<unknown>)=>()=>void;textIndex?:Omit<TextIndexStore,'source'>}){
 const {ui,scope:fontScope}=useInterface();
 const customTools=ui.mode==='advanced';
 const api=transport||onlineApi,offline=!!transport;
 const savedLabel=offline||desktop?'已保存到本机':'已保存到 NAS';
 const [content,setContent]=useState<Content>();
 const partial=content?.windowStart!==undefined;
 const awaitingText=useRef<number|null>(null);
 const [section,setSection]=useState(0);
 const [mode,setMode]=useState('original');
 const [panel,setPanel]=useState('');
 const [settingsTab,setSettingsTab]=useState('常用');
 const settingsPanel=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{if(panel!=='settings')setSettingsTab('常用');},[panel]);
 useLayoutEffect(()=>{if(settingsPanel.current)settingsPanel.current.scrollTop=0;},[settingsTab]);
 const [navTab,setNavTab]=useState<ReaderNavTab>('toc');
 const [{width:stageWidth,height:stageHeight},setStage]=useState({width:0,height:0});
 const [epubLayout,setEpubLayout]=useState<EpubLayout>('reflow');
 const [epubSpread,setEpubSpread]=useState(false);
 const speech=useReaderSpeech(()=>advanceSpokenPage(),panel==='listen',speakNativeChunk,listNativeVoices);
 const [notes,setNotes]=useState<Note[]>([]);
 const admin=useAdmin();
 const [prefs,setPrefs]=useState<Preferences>(defaults);
 const preferencePath='/preferences/book/'+encodeURIComponent(book.id);
 const specific=useRef(false),switching=useRef(false);
 const [scopeAvailable,setScopeAvailable]=useState(false),[changingScope,setChangingScope]=useState(false);
 const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme:dark)').matches);
 useEffect(()=>{
  const media=matchMedia('(prefers-color-scheme:dark)');
  const update=()=>setSystemDark(media.matches);
  media.addEventListener('change',update);return()=>media.removeEventListener('change',update);
 },[]);
 const activeTheme=prefs.theme==='system'?(systemDark?'dark':'light'):prefs.theme;
 const preferenceDefaults=(value:Preferences)=>({...defaults,...layoutPreferences(value,matchMedia('(max-width:760px)').matches)});
 const [selection,setSelection]=useState<HighlightSelection|null>(null);
 const [editor,setEditor]=useState<NoteEditor|null>(null);
 const [editorSaving,setEditorSaving]=useState(false);
 const editorRequest=useRef(false);
 const noteStore=useRef<Note[]>([]);
 const marking=useRef(new Map<string,Promise<Note>>());
 const [undoKey,setUndoKey]=useState('');
 const readPassage=useRef<()=>void>(()=>{});
 const [epubTarget,setEpubTarget]=useState<string|{summary:string}>('');
 const [epubFraction,setEpubFraction]=useState(0);
 const [epubAtEnd,setEpubAtEnd]=useState(false);
 const [epubScreen,setEpubScreen]=useState('');
 const [renderedPdf,setRenderedPdf]=useState<{section:number;zoom:number}|null>(null);
 const [pdfBottomVisible,setPdfBottomVisible]=useState(false);
 const [markedFinished,setMarkedFinished]=useState(false);
 const [epubToc,setEpubToc]=useState<{href?:string;label?:string}>();
 const [ocrDialog,setOcrDialog]=useState(false);
 const [ocrProgress,setOcrProgress]=useState('');
 const [nasOcr,setNasOcr]=useState(''),[nasOcrLabel,setNasOcrLabel]=useState('');
 const [ocrError,setOcrError]=useState('');
 const [ocrReady,setOcrReady]=useState<number|null>(null);
 const ocrRunning=useRef(false);
 const [region,setRegion]=useState(false);
 const [zoom,setZoom]=useState(1);
 const [pdfColumns,setPdfColumns]=useState(1),[pdfPart,setPdfPart]=useState(0),[pdfCount,setPdfCount]=useState(1);
 const [compact,setCompact]=useState(()=>matchMedia('(max-width:1120px)').matches);
 useEffect(()=>{
  const q=matchMedia('(max-width:1120px)'),resize=()=>setCompact(q.matches);
  q.addEventListener('change',resize);return()=>q.removeEventListener('change',resize);
 },[]);
 const [footnote,setFootnote]=useState<{key:string;text:string;target:TextAnchor}>();
 const [tablePreview,setTablePreview]=useState<SheetTarget>();
 const [originalPreview,setOriginalPreview]=useState<number|null>(null);
 const [previewZoom,setPreviewZoom]=useState(1);
 const [previewFit,setPreviewFit]=useState<'page'|'width'>('width');
 const previewScroll=useRef<HTMLDivElement>(null);
 useEffect(()=>{previewScroll.current?.scrollTo(0,0);},[originalPreview,previewFit]);
 const previewPage=(page:number)=>{
  setPreviewFit(stageWidth>760?'page':'width');setPreviewZoom(1);setOriginalPreview(page);
 };
 const [keepReadingAwake,setKeepReadingAwake]=useState(readingWakePreference);
 const [awake,setAwake]=useState(false);
 const [query,setQuery]=useState('');
 const [epubMatches,setEpubMatches]=useState<EpubMatch[]>([]);
 const [searching,setSearching]=useState(false),[searchError,setSearchError]=useState(false);
 const [lookingUp,setLookingUp]=useState(false);
 const [searchHome,setSearchHome]=useState<SearchHome|null>(null);
 const estimated=useRef(false);
 const [passagePreview,setPassagePreview]=useState(false);
 const previewing=useRef(false);
 const [activeMatch,setActiveMatch]=useState(-1),[textHit,setTextHit]=useState<TextMatch>();
 const searchQuery=useDeferredValue(query.trim());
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
 const [maximized,setMaximized]=useState(false);
 // Fullscreen temporarily overrides the saved mobile reading mode.
 const immersive=mobile?mobileImmersive&&!maximized:desktopImmersive;
 const [textLocation,setTextLocation]=useState<TextLocation>({anchor:{section:0,paragraph:0,offset:0},page:0,pages:1,fraction:0});
 const [textOutline,setTextOutline]=useState<TextOutlineItem[]>([]);
 const viewport=useRef<HTMLElement>(null);
 const speechSurface=useRef<SpeechSurface|null>(null);
 const readerRoot=useRef<HTMLDivElement>(null);
 const epub=useRef<EpubHandle>(null);
 const epubCfi=useRef('');
 const epubSection=useRef<number|null>(null);
 const lastActivity=useRef(Date.now());
 const finishActivity=useRef<()=>void>(()=>{});
 const initialized=useRef(false);
 const progressWriter=useRef<ReturnType<typeof webProgress>|null>(null);
 const exiting=useRef(false);
 const current=useRef<any>({});
 const actions=useRef<any>({});
 const restore=useRef<Restore|null>(null);
 const progressTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const completionSaving=useRef(false);
 // Completion requires an intentional forward turn from a different source
 // location. Layout changes, initial load and navigation never arm it.
 const forwardFrom=useRef<string|null>(null);
 const cancelCompletion=()=>{forwardFrom.current=null;};
 const preferencesSave=useRef<ReturnType<typeof createPreferenceQueue<Preferences>>|null>(null);
 if(!preferencesSave.current)preferencesSave.current=createPreferenceQueue<Preferences>(patch=>api(specific.current?preferencePath:'/preferences','PATCH',patch),error=>notify(error instanceof Error?error.message:'阅读设置暂未保存，请稍后重试。'));
 const gesture=useRef(createReadingInput());
 const keyboardFocus=useRef(false);
 const readingPointer=useRef(false);
 const textPages=useRef<TextPagesHandle>(null);
 const textTarget=useRef<TextAnchor>({section:0,paragraph:0,offset:0});
 const selected=content?.sections[section];
 const isPdf=content?.version.format==='pdf';
 const isEpub=content?.version.format==='epub'&&mode==='epub';
 const remoteSearch=partial&&!offline&&!isEpub;
 const isText=!!content&&!isEpub&&!(isPdf&&mode==='original');
 useInlineFigures(viewport,!!isPdf&&isText,versionId,localFile);
 const illustration=useEpubFigures(viewport,isText&&content?.version.format==='epub',versionId,localFile);
 const windowed=useReadingWindow({content,setContent,section,text:isText,originalPdf:!!isPdf&&!isText,directory:panel==='navigate',reader:textPages,position:textLocation,editing:pageEditing,offline});
 const [textMatches,setTextMatches]=useState<TextMatch[]>([]);
 useEffect(()=>{
  if(!loaded||!viewport.current)return;
  const element=viewport.current;
  const measure=()=>{
   const width=element.clientWidth,height=element.clientHeight;
   setStage(last=>last.width===width&&last.height===height?last:{width,height});
  };
  const resize=new ResizeObserver(measure);
  resize.observe(element);measure();
  return()=>resize.disconnect();
 },[loaded]);
 useEffect(()=>{
  setEpubMatches([]);setTextMatches([]);setSearchError(false);
  if(!searchQuery||!content){setSearching(false);return;}
  const search=new AbortController();
  setSearching(true);
  const timer=setTimeout(()=>{
   if(!isEpub){
    const results=remoteSearch?api<TextMatch[]>('/versions/'+versionId+'/search','POST',{query:searchQuery.slice(0,160)},search.signal):
     analyseText({sections:content.sections,title:book.title,format:content.version.format,query:searchQuery},search.signal);
    void results
     .then(hits=>{if(!search.signal.aborted)setTextMatches(hits);})
     .catch(()=>{if(!search.signal.aborted)setSearchError(true);})
     .finally(()=>{if(!search.signal.aborted)setSearching(false);});
    return;
   }
   const results=epub.current?.search(searchQuery,search.signal);
   if(!results){setSearching(false);return;}
   results.then(matches=>{if(!search.signal.aborted)setEpubMatches(matches);})
    .catch(()=>{if(!search.signal.aborted)setSearchError(true);})
    .finally(()=>{if(!search.signal.aborted)setSearching(false);});
  },240);
  return()=>{search.abort();clearTimeout(timer);};
 },[isEpub,searchQuery,remoteSearch,remoteSearch?versionId:content,book.title]);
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
 const cacheKey=useMemo(()=>content&&!offline&&isText?windowSignature(content):'',[content,offline,isText]);
 const indexStore=content&&isText?{...(textIndex??browserIndex),source:cacheKey+textIndexSource(versionId,content.version.format,book.title,
  content.reflowRevision??0,content.sections.length,content.version.text_pages??0)}:undefined;
 const chrome=readerChromeState({mobile,immersive,maximized,visible:chromeVisible,busy:!!(panel||editor||ocrDialog||region||originalPreview)});
 const focusReading=chrome.focusMode;
 const embeddedBars=!offline&&('NasReadingBars' in window||!!(window as Window&{webkit?:{messageHandlers?:{NasReadingBars?:unknown}}}).webkit?.messageHandlers?.NasReadingBars);
 useEffect(()=>{
  if(!chrome.systemFullscreen)return;
  const apply=(full:boolean)=>{
   if(setNativeFullscreen)void setNativeFullscreen(full).catch(()=>{});
   else if(!offline)window.dispatchEvent(new CustomEvent('nas-reader-fullscreen',{detail:full}));
  };
  apply(true);
  return()=>apply(false);
 },[setNativeFullscreen,chrome.systemFullscreen,offline]);
 const canText=!!selected?.text.trim();
 const count=content?.sections.length||1;
 const textProgress=windowed.pages?windowed.here/Math.max(1,windowed.pages):section/count;
 const fraction=isText?(textLocation.canNext===false&&(!partial||content?.windowEnd===count)&&!textLocation.pending&&textLocation.canPrevious&&!lookingUp&&forwardFrom.current!==null?1:textProgress):isEpub?(epubAtEnd?1:epubFraction):(section+pdfPart/Math.max(1,pdfCount))/Math.max(1,count);

 const hasLastText=useMemo(()=>!!content?.sections.at(-1)?.text.trim(),[content]);
 const pdfOnLast=!!isPdf&&mode==='original'&&!!content?.version.pages&&section===content.version.pages-1;
 const [screenLabel,setScreenLabel]=useState('');
 const [pdfEdges,setPdfEdges]=useState(0);
 const pdfReady=!!isPdf&&mode==='original'&&renderedPdf?.section===section&&renderedPdf.zoom===zoom;
 const endVisible=loaded&&!content?.version.error&&!panel&&!editor&&!ocrDialog&&!region&&
  (isText?!textLocation.pending&&textLocation.canNext===false&&hasLastText:isEpub?epubAtEnd:pdfOnLast&&pdfPart===pdfCount-1&&pdfReady&&pdfBottomVisible);
 const sourcePosition=isText?['text',textLocation.anchor.section,textLocation.anchor.paragraph,textLocation.anchor.offset].join(':'):
  isEpub?'epub:'+section+':'+epubScreen:'pdf:'+section+':'+pdfPart+':'+(pdfBottomVisible?'bottom':'top');
 const [restarted,setRestarted]=useState(false);
 const finished=markedFinished||!restarted&&book.status==='finished';
 const chromeShown=chrome.shown;
 useLayoutEffect(()=>{
  if(readerRoot.current)return observeReaderInsets(readerRoot.current,!focusReading);
 },[loaded,focusReading,isPdf,mode]);
 useEffect(()=>{
  if(mobile&&readerRoot.current)return observeReaderKeyboard(readerRoot.current);
 },[mobile,loaded]);
 current.current={section,mode,panel,content,selected,editor,ocrDialog,immersive,focusReading,fraction,region,selection,prefs,zoom,pdfReady,sourcePosition,lookingUp,pdfColumns,pdfPart,pdfCount,isText,textLocation,endVisible,finished,pendingJump:windowed.pending};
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
   const wanted=awaitingText.current??current.current.section;
   if(detail.pages.includes(wanted+1)||Date.now()-applied>=800)refresh();
   else{clearTimeout(timer);timer=setTimeout(refresh,Math.max(30,800-(Date.now()-applied)));}
  };
  window.addEventListener('offline-ocr',updated);
  window.addEventListener('offline-ocr-partial',partial);
  return()=>{live=false;clearTimeout(timer);window.removeEventListener('offline-ocr',updated);window.removeEventListener('offline-ocr-partial',partial);};
 },[offlineKey,api,versionId]);
 useEffect(()=>{
  if(offline||!isPdf)return;
  let active=true,timer:ReturnType<typeof setTimeout>,batch=-1;
  const poll=async()=>{
   if(!active)return;
   const reading=current.current;
   if(document.hidden||reading.selection||reading.editor){timer=setTimeout(poll,2500);return;}
   try{
    const part=await api<{job:Job|null;batch:number|null;sections:Content['sections']}>(
     '/versions/'+versionId+'/ocr?job='+encodeURIComponent(nasOcr)+'&after='+batch);
    if(!active)return;
    if(!part.job){setNasOcrLabel('');return;}
    if(!nasOcr){setNasOcr(part.job.id);return;}
    if(part.batch!==null){
     batch=part.batch;
     setContent(previous=>{
      if(!previous)return previous;
      const sections=previous.sections.slice();
      for(const row of part.sections)if(row.text&&sections[row.n]&&!sections[row.n].unloaded)sections[row.n]={...sections[row.n],text:row.text,structure:row.text===sections[row.n].text?sections[row.n].structure:undefined};
      return {...previous,sections};
     });
    }
    if(part.batch===null&&!['queued','running'].includes(part.job.status)){
     setNasOcrLabel('');setNasOcr('');
     if(part.job.status==='failed')notify('文字识别中断，已完成页已保存，可在书籍导入中重试。');
     if(part.job.status==='done')setContent(previous=>previous?{...previous,layout_pending:true}:previous);
     return;
    }
    setNasOcrLabel('识别 '+part.job.progress+' / '+part.job.total+' 页');
    timer=setTimeout(poll,part.batch===null?3500:150);
   }catch{if(active)timer=setTimeout(poll,10000);}
  };
  void poll();
  return()=>{active=false;clearTimeout(timer);};
 },[versionId,isPdf,offline,partial,nasOcr]);
 useEffect(()=>{
  if(loaded&&isPdf&&(mode==='original'||isText))requestBackgroundOcr?.(section+1);
 },[loaded,isPdf,isText,mode,section,requestBackgroundOcr]);
 useEffect(()=>{
  const wanted=awaitingText.current;
  if(mode!=='original'||wanted===null||!content||ocrDialog||editor)return;
  if(section!==wanted){awaitingText.current=null;return;}
  const currentPage=content.sections[wanted];
  const available=currentPage?.text.trim()||currentPage?.pdfTextState==='image'?wanted:-1;
  if(available<0){
   if(!content.sections[wanted]?.unloaded&&!nasOcrLabel&&!requestBackgroundOcr){
    awaitingText.current=null;if(admin||localOcr)setOcrDialog(true);else notify('此文档需要管理员先完成文字识别');
   }
   return;
  }
  awaitingText.current=null;restore.current=null;
  textTarget.current={section:available,paragraph:0,offset:0};
  setSelection(null);setRegion(false);setMode('text');
  notify('文字已就绪，可以开始阅读。');
 },[content,mode,ocrDialog,editor,section]);
 useEffect(()=>{
  if(!offline)return;
  const pull=()=>{void refreshNotes().catch(()=>{});};
  window.addEventListener('offline-sync',pull);
  return()=>window.removeEventListener('offline-sync',pull);
 },[offline,book.id,api]);
 const markFinished=()=>{setMarkedFinished(true);onChange();};
 const persistPosition=async(completed=false,manual=false)=>{
  if((previewing.current||estimated.current||current.current.lookingUp)&&!manual)return;
  const state=current.current;if(!initialized.current||!state.content||restore.current||state.isText&&(!state.textLocation.screenKey||state.content.sections[state.textLocation.anchor.section]?.unloaded||state.pendingJump))return;
  if(completed&&(state.finished||completionSaving.current||!manual&&(forwardFrom.current===null||forwardFrom.current===state.sourcePosition||!state.endVisible||document.hidden||document.querySelector('dialog[open]'))))return;
  if(completed)completionSaving.current=true;
  try{
   const value={section:state.section,mode:state.mode,scroll:Math.max(0,viewport.current?.scrollTop||0),cfi:epubSection.current===state.section?epubCfi.current:'',fraction:completed||state.finished?1:Math.min(.99,state.fraction),...(state.isText?{textAnchor:anchorWithContext(state.content.sections[state.textLocation.anchor.section]?.text||'',state.textLocation.anchor)}: {}),...(state.mode==='original'&&state.content.version.format==='pdf'?{
    pdfView:{columns:state.pdfColumns,part:state.pdfPart,ratio:Math.max(0,Math.min(1,(viewport.current?.scrollTop||0)/Math.max(1,(viewport.current?.scrollHeight||0)-(viewport.current?.clientHeight||0))))}
   }:{}),...(completed?{completed:true}:{})};
   if(offline)await api('/progress/'+versionId,'PUT',value);
   else if(await progressWriter.current!.save(value)){setSync('退出阅读后选择进度');return;}
   if(completed){markFinished();if(!manual)notify('已读到末尾，标为已读');}
   if(desktop){
    const chapter=state.resumeTitle;
    if(chapter&&chapter!==book.title){
     try{localStorage.setItem(fontScope+':chapter:'+versionId,JSON.stringify([state.section,chapter.slice(0,160)]));}catch{/* optional label */}
    }
   }
   setSync(savedLabel);
  }finally{if(completed)completionSaving.current=false;}
 };
 const queueSave=()=>{clearTimeout(progressTimer.current);progressTimer.current=setTimeout(()=>run(actions.current.persistPosition()),600);};

 useEffect(()=>{
  let live=true;
  const params=new URLSearchParams(location.hash.split('?')[1]||'');
  const targetNote=params.get('note');
  const inspecting=!params.has('restart')&&(!!targetNote||params.has('hit')||params.has('chapter'));
  previewing.current=inspecting;
  estimated.current=false;
  const initialNotes=noteStore.current;
  const notesRequest=api<Note[]>('/notes?book_id='+book.id).catch(e=>{
   if(live)notify('笔记暂未载入：'+e.message);
   return [];
  });
  const snapshot=offline?api('/progress/'+versionId).then(position=>({position,writer:null})):
   api<Snapshot>('/mobile/state/'+versionId+'?include_notes=false').then(state=>({
    position:state.progress?.position??{},
    writer:webProgress(book.title,versionId,state,op=>api('/mobile/sync','POST',op))
   }));
  const preparation=new AbortController();
  const open=async()=>{
   if(offline){
    const data=await api<Content>('/versions/'+versionId+'/content?structure=true');
    const format=data.version.format;
    if(live&&(!['epub','pdf'].includes(format)||(await snapshot).position.mode==='text')){
     await prepareLocalText({sections:data.sections,title:book.title,format},preparation.signal);
    }
    return data;
   }
   const {position}=await snapshot;
   if(!live)throw new DOMException("阅读已关闭","AbortError");
   const note=targetNote?(await notesRequest).find(item=>item.id===targetNote):undefined;
   const anchor=params.has('restart')?0:note?.anchor?.section??(note?.page?note.page-1:params.has('section')?Number(params.get('section')):position.textAnchor?.section??position.section??0);
   if(!live)throw new DOMException('阅读已关闭','AbortError');
   return openingWindow(versionId,anchor,path=>readingChunk(path,preparation.signal));
  };
  const readPreferences=async()=>{
   if(!offline){
    try{
     const record=await api<{values:Preferences;specific:boolean}>(preferencePath);
     if(live){specific.current=record.specific;setScopeAvailable(true);}
     return record.values;
    }catch{/* Older NAS servers only expose the global preference record. */}
   }
   return api<Preferences>('/preferences').catch(()=>defaults);
  };
  const readyPreferences=readPreferences().then(async pr=>{await prepareFont(fontScope,pr.font);return pr;});
  Promise.all([open(),snapshot,readyPreferences]).then(async ([c,saved,pr])=>{
   if(!live)return;
   progressWriter.current=saved.writer;
   let p=saved.position;
   const n=targetNote?await notesRequest:[];
   if(params.get('restart')==='1'){
    const url=location.hash;
    const mode=p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text');
    const start={section:0,mode,scroll:0,cfi:'',fraction:0};
    if(saved.writer)await saved.writer.save({...start,restart:true});
    else await api('/progress/'+versionId,'PUT',{...start,restart:true});
    if(!live||location.hash!==url)return;
    p=start;setRestarted(true);
    for(const key of ['restart','note','section'])params.delete(key);
    const search=params.toString();history.replaceState(history.state,'',url.split('?')[0]+(search?'?'+search:''));
   }
   const source=n.find(x=>x.id===params.get('note'));
   const sourceTarget=source?noteReadingTarget(source,c.version.format):null;
   const initial=sourceTarget?.section??(params.has('section')?Number(params.get('section')):p.section||0);
   textTarget.current=sourceTarget?{section:initial,paragraph:sourceTarget.paragraph??0,offset:sourceTarget.textOffset??0}:(!params.has('section')&&p.textAnchor&&recoverAnchor(c.sections[p.textAnchor.section]?.text||'',p.textAnchor))||{section:initial,paragraph:0,offset:0};
   if(!sourceTarget&&!params.has('section')&&!p.textAnchor&&p.mode==='text'&&p.fraction&&!params.has('hit')){
    estimated.current=true;
    notify('已按旧进度估算阅读位置，翻页后保存新位置。');
    const paragraphs=(c.sections[initial]?.text||'').split(/\n+/).filter(Boolean);let remaining=Math.max(0,Math.min(1,p.fraction*c.sections.length-initial))*paragraphs.reduce((sum,text)=>sum+text.length,0);
    for(let i=0;i<paragraphs.length;i++){
     if(remaining<paragraphs[i].length||i===paragraphs.length-1){
      let offset=Math.min(paragraphs[i].length-1,Math.floor(remaining));
      if(offset>0&&/[\uDC00-\uDFFF]/.test(paragraphs[i][offset]))offset--;
      textTarget.current={section:initial,paragraph:i,offset};break;
     }
     remaining-=paragraphs[i].length;
    }
   }
   if(inspecting&&params.has('chapter')&&params.has('section')&&!sourceTarget){
    p={mode:c.version.format==='pdf'?'original':'text',scroll:0};
    textTarget.current.paragraph=Math.max(0,parseInt(params.get('chapter')||'0')||0);
   }
   const hit=params.get('hit')?.match(/^(\d{1,9})\.(\d{1,9})\.(\d{1,3})$/);
   if(inspecting){
    previewing.current=true;setPassagePreview(true);setChromeVisible(true);
   }
   if(hit&&params.has('section')&&c.sections[initial]){
    const paragraph=Number(hit[1]),offset=Number(hit[2]),length=Number(hit[3]);
    const line=c.sections[initial].text.split(/\n+/).filter(Boolean)[paragraph];
    if(line&&length>0&&offset+length<=line.length){
     const anchor={section:initial,paragraph,offset};
     textTarget.current=anchor;
     setTextHit({...anchor,length,pre:'',match:line.slice(offset,offset+length),post:''});
     p={mode:'text',scroll:0};
    }
   }
   setContent(c);setSection(Math.max(0,Math.min(initial,Math.max(0,c.sections.length-1))));
   setMode(sourceTarget?sourceTarget.mode:p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text'));
   const initialCfi=sourceTarget?sourceTarget.cfi||'':(p.mode==='text'?'':p.cfi)||'';
   setEpubTarget(initialCfi);epubCfi.current=initialCfi;epubSection.current=initialCfi?initial:null;
   setEpubFraction(p.fraction||0);setPrefs(preferenceDefaults(pr));
   void notesRequest.then(rows=>{
    if(!live)return;
    const changed=noteStore.current;
    publishNotes(changed===initialNotes?rows:[...changed,...rows.filter(row=>!changed.some(item=>item.id===row.id))]);
   });
   restore.current=sourceTarget?{top:sourceTarget.scroll||0,paragraph:sourceTarget.scroll===undefined?sourceTarget.paragraph:undefined}:{top:params.has('section')?0:p.scroll||0};
   if(!sourceTarget&&!params.has('section')&&p.mode==='original'&&p.pdfView){
    const {columns,part,ratio}=p.pdfView;
    if([0,1,2,3].includes(columns)&&[0,1,2].includes(part)){
     setPdfColumns(columns);setPdfPart(part);setPdfCount(columns||Math.max(1,part+1));
     if(Number.isFinite(ratio))restore.current={ratio};
    }
   }
   initialized.current=true;setLoaded(true);
  }).catch(e=>{if(live)setSync(e.message);});
  return()=>{live=false;preparation.abort();clearTimeout(progressTimer.current);};
 },[book.id,versionId]);
 useEffect(()=>{
  if(offline||!content?.layout_pending||!isText&&panel!=='navigate')return;
  let active=true,timer:ReturnType<typeof setTimeout>;
  const apply=(latest:Content)=>{
   if(!active)return;
   const c=current.current;
   if(readingPointer.current||c.selection||c.editor||document.querySelector('dialog[open]')||window.getSelection()?.toString().trim()||Date.now()-lastActivity.current<800){timer=setTimeout(()=>apply(latest),500);return;}
   setContent(previous=>previous===content?latest:previous);
  };
  const poll=async()=>{
   try{
    const jobs=await api<Job[]>('/jobs');if(!active)return;
    if(jobs.some(j=>j.type==='layout'&&j.version_id===versionId&&['queued','running'].includes(j.status))){timer=setTimeout(poll,2000);return;}
    const start=content.windowStart??0,end=content.windowEnd??content.sections.length;
    const latest=await readingChunk('/versions/'+versionId+'/content?structure=true'+(partial?'&start='+start+'&limit='+(end-start):''));if(!active)return;
    if(partial){
     const sections=content.sections.slice();
     for(const row of latest.sections)sections[row.n]=row;
     Object.assign(latest,{sections,windowStart:start,windowEnd:end,outline:start?content.outline:latest.outline});
    }
    if(latest.layout_pending)timer=setTimeout(poll,2000);else apply(latest);
   }catch{if(active)timer=setTimeout(poll,5000);}
  };
  timer=setTimeout(poll,1500);return()=>{active=false;clearTimeout(timer);};
 },[content,versionId,partial,isText,panel]);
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
  if(!pdfReady||!view||!page){setPdfEdges(0);setPdfBottomVisible(false);return;}
  let frame=0;
  const measure=()=>{const box=view.getBoundingClientRect();setScreenLabel(pdfScreenLabel(view.scrollTop,view.clientHeight,view.scrollHeight));setPdfEdges((view.scrollTop>1?1:0)|(view.scrollHeight-view.clientHeight-view.scrollTop>1?2:0));setPdfBottomVisible(pdfEndVisible(section,count,!restore.current,page.getBoundingClientRect().bottom-box.top,box.height));};
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
  let lastY=0;
  const track=(direction:number)=>{
   if(!direction||restore.current)return;
   const c=current.current;
   if(direction<0)cancelCompletion();
   else if(!c.endVisible&&!c.panel&&!c.lookingUp&&view.scrollTop+view.clientHeight<view.scrollHeight-1)forwardFrom.current=c.sourcePosition;
  };
  const wheel=(e:WheelEvent)=>track(e.deltaY);
  const begin=(e:TouchEvent)=>{lastY=e.touches[0]?.clientY??0;};
  const pan=(e:TouchEvent)=>{if(e.touches.length===1)track(lastY-e.touches[0].clientY);begin(e);};
  view.addEventListener('wheel',wheel,{passive:true});
  view.addEventListener('touchstart',begin,{passive:true});
  view.addEventListener('touchmove',pan,{passive:true});
  const observer=new ResizeObserver(schedule);observer.observe(view);observer.observe(page);
  view.addEventListener('scroll',schedule,{passive:true});measure();
  return()=>{observer.disconnect();cancelAnimationFrame(frame);view.removeEventListener('scroll',schedule);view.removeEventListener('wheel',wheel);view.removeEventListener('touchstart',begin);view.removeEventListener('touchmove',pan);};
 },[pdfReady,section,count,pdfPart]);
 useEffect(()=>{
  if(forwardFrom.current===null||forwardFrom.current===sourcePosition)return;
  if(lookingUp||passagePreview||finished||panel||editor||ocrDialog||region)return cancelCompletion();
  if(isText&&(textLocation.pending||windowed.pending)||!isText&&!isEpub&&!pdfReady)return;
  if(pdfReady&&pdfOnLast&&pdfPart===pdfCount-1&&!pdfBottomVisible)return;
  if(!endVisible||partial&&isText&&content?.windowEnd!==count)return cancelCompletion();
  const timer=setTimeout(()=>run(actions.current.persistPosition(true)),1800);
  const invalidate=()=>{if(document.hidden)cancelCompletion();};
  document.addEventListener('visibilitychange',invalidate);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',invalidate);};
 },[sourcePosition,endVisible,finished,partial,lookingUp,passagePreview,isText,isEpub,pdfReady,pdfOnLast,pdfPart,pdfCount,pdfBottomVisible,textLocation.pending,windowed.pending,content?.windowEnd,count,panel,editor,ocrDialog,region]);
 useEffect(()=>{
  const reset=()=>cancelCompletion();
  window.addEventListener('resize',reset);
  return()=>window.removeEventListener('resize',reset);
 },[]);
 useLayoutEffect(()=>{
  if(!loaded)return;
  const visible=()=>!document.hidden&&(offline||document.hasFocus());
  const clock=activityClock(visible());
  const active=()=>{lastActivity.current=Date.now();};
  const pause=()=>record(true);
  const visibility=()=>{if(visible())clock.resume();else pause();};
  if(!offline){window.addEventListener('blur',visibility);window.addEventListener('focus',visibility);}
  window.addEventListener('pagehide',pause);window.addEventListener('pageshow',visibility);
  for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.addEventListener(event,active,true);
  document.addEventListener('visibilitychange',visibility);
  const record=(leaving=false)=>{
   const end=Date.now(),interval=clock.tick(leaving,end),c=current.current;
   if(!interval||previewing.current||c.lookingUp||!initialized.current||(!leaving&&!visible())||end-lastActivity.current>(prefs.idle||5)*60000||c.panel==='settings'||c.editor||c.ocrDialog||!c.selected)return;
   const exposures:{anchor:string;words:number}[]=[];
   if(end-lastActivity.current>=2000){
    const view=viewport.current?.getBoundingClientRect();const elements=Array.from(viewport.current?.querySelectorAll<HTMLElement>(c.isText?'.text-page-visible [data-paragraph]':'[data-word-anchor]')||[]);
    if(view)for(const el of elements){
     const r=el.getBoundingClientRect();if(r.top<view.top||r.bottom>view.bottom||r.left<view.left||r.right>view.right||r.height===0||el.dataset.paragraph!==undefined&&(!el.hasAttribute('data-reading-block')||Number(el.dataset.paragraph)<0)||Number(el.dataset.textStart)>0||el.dataset.textClipped==='true')continue;
     const txt=el.textContent||'';const words=(txt.match(/[\u3400-\u9fff]/g)||[]).length+(txt.replace(/[\u3400-\u9fff]/g,' ').match(/[A-Za-z]+|\d+/g)||[]).length;
     if(words)exposures.push({anchor:el.dataset.wordAnchor||`s${el.dataset.section??c.section}:p${el.dataset.paragraph}`,words});if(exposures.length===100)break;
    }
   }
   const event={id:readingId(),book_id:book.id,version_id:versionId,...interval,exposures};
   run(offline?api('/activity','POST',event):sendActivity(event));
  };
  finishActivity.current=pause;
  const timer=setInterval(record,15000);
  return()=>{
   finishActivity.current=()=>{};pause();clearInterval(timer);
   for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.removeEventListener(event,active,true);
   document.removeEventListener('visibilitychange',visibility);
   window.removeEventListener('blur',visibility);window.removeEventListener('focus',visibility);
   window.removeEventListener('pagehide',pause);window.removeEventListener('pageshow',visibility);
  };
 },[book.id,versionId,prefs.idle,loaded,offline]);
 useEffect(()=>{const query=matchMedia(mobileReaderQuery);const changed=()=>setMobile(query.matches);query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed);},[]);
 useEffect(()=>{const changed=()=>{const full=!!document.fullscreenElement;setMaximized(full);setChromeVisible(!full&&!mobile);if(full)setPanel('');};document.addEventListener('fullscreenchange',changed);return()=>document.removeEventListener('fullscreenchange',changed);},[mobile]);
 useEffect(()=>{
  const pointer=()=>{keyboardFocus.current=false;readingPointer.current=true;},released=()=>{readingPointer.current=false;},key=()=>{keyboardFocus.current=true;};
  window.addEventListener('pointerdown',pointer,true);window.addEventListener('touchstart',pointer,{capture:true,passive:true});window.addEventListener('keydown',key,true);
  for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.addEventListener(name,released,true);
  window.addEventListener('blur',released);
  return()=>{window.removeEventListener('pointerdown',pointer,true);window.removeEventListener('touchstart',pointer,true);window.removeEventListener('keydown',key,true);for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.removeEventListener(name,released,true);window.removeEventListener('blur',released);};
 },[]);
 useEffect(()=>{
  if(!focusReading||!chromeVisible||panel||selection||editor||ocrDialog||region||pageEditing||originalPreview)return;
  let timer:ReturnType<typeof setTimeout>;
  const hide=()=>{
   const remaining=2600-(Date.now()-lastActivity.current);
   if(remaining>0){timer=setTimeout(hide,remaining);return;}
   const active=document.activeElement;
   if(readingPointer.current||document.querySelector('dialog[open]')||active?.closest('.reader-page-form input:focus')){timer=setTimeout(hide,2600);return;}
   if(active?.closest('.reader-header,.reader-footer,.reader-scale-bar,.pdf-toolbar')){if(keyboardFocus.current){timer=setTimeout(hide,2600);return;}viewport.current?.focus({preventScroll:true});}
   setChromeVisible(false);
  };
  timer=setTimeout(hide,2600);
  return()=>clearTimeout(timer);
 },[focusReading,chromeVisible,panel,selection,editor,ocrDialog,region,pageEditing,originalPreview]);

 const goSection=(next:number,target:Restore={top:0},part=0)=>{
  const c=current.current;const limit=c.content?.sections.length||1;if(next<0||next>=limit)return;
  if(c.mode==='original'&&(next!==c.section||part!==c.pdfPart)){setPdfPart(part);setRenderedPdf(null);}
  if(c.isText){windowed.locate({section:next,paragraph:0,offset:0});setSelection(null);return;}
  if(c.content?.version.format==='epub'&&c.mode==='epub')run(Promise.resolve(epub.current?.locate(next)));
  if(next===c.section){const view=viewport.current;if(view){view.scrollTop=target.bottom?view.scrollHeight:target.ratio!==undefined?target.ratio*Math.max(0,view.scrollHeight-view.clientHeight):target.top||0;queueSave();}return;}
  restore.current=target;setSection(next);setSelection(null);setEpubTarget('');
 };
 const turn=(direction:number)=>{
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))return;setSelection(null);
  forwardFrom.current=direction>0&&!c.endVisible&&!c.panel&&!c.lookingUp&&!c.pendingJump?c.sourcePosition:null;
  if(!c.lookingUp&&!previewing.current&&!windowed.pending)estimated.current=false;
  if(c.isText){
   const edge=direction>0?c.content.windowEnd:c.content.windowStart;
   if(partial&&(direction>0?!c.textLocation.canNext&&edge<count:!c.textLocation.canPrevious&&edge>0)){
    windowed.locate({section:direction>0?edge:edge-1,paragraph:0,offset:0},'start');return;
   }
   if(windowed.pending)windowed.cancel();
   textPages.current?.turn(direction);return;
  }
  if(c.content?.version.format==='epub'&&c.mode==='epub'){run(Promise.resolve(epub.current?.turn(direction)));return;}
  if(c.content?.version.format==='pdf'&&c.mode==='original'){
   const view=viewport.current;
   if(!view||!c.pdfReady||restore.current)return;
   const stop=pdfScreen(view.scrollTop,view.clientHeight,view.scrollHeight,direction);
   if(stop!==null){view.scrollTop=stop;queueSave();return;}
   const target=direction<0?{bottom:true}:{top:0};
   const next=c.pdfPart+direction;
   if(next>=0&&next<c.pdfCount){
    restore.current=target;setRenderedPdf(null);setPdfPart(next);
   }else goSection(c.section+direction,target,direction<0?(c.pdfColumns||2)-1:0);
   return;
  }
 };
 function advanceSpokenPage(){
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))throw new Error('编辑结束后可以继续朗读。');
  if(c.isText){turn(1);return;}
  if(c.mode==='epub')return epub.current?.forward();
  if(c.content?.version.format==='pdf')goSection(c.section+1);
 }
 const setImmersive=(enabled:boolean)=>{
  cancelCompletion();
  if(mobile){
   setMobileImmersive(enabled);try{localStorage.setItem(mobileImmersiveKey,enabled?'on':'off');}catch{/* Embedded storage may be unavailable. */}
  }else setDesktopImmersive(enabled);
  if(!enabled||mobile&&maximized){
   setMaximized(false);
   if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
  }
  setChromeVisible(!enabled);setPanel('');
 };
 const toggleImmersive=()=>{setImmersive(!immersive);viewport.current?.focus({preventScroll:true});};
 const toggleFullscreen=async()=>{
  if(document.fullscreenElement){await document.exitFullscreen();return;}
  if(maximized){setMaximized(false);setChromeVisible(!mobile);return;}
  setMaximized(true);setChromeVisible(false);setPanel('');setSelection(null);window.getSelection()?.removeAllRanges();viewport.current?.focus({preventScroll:true});
  if(!setNativeFullscreen&&!embeddedBars&&document.fullscreenEnabled&&document.documentElement.requestFullscreen){try{await document.documentElement.requestFullscreen({navigationUI:'hide'});}catch{/* Full-window reading remains available in embedded browsers. */}}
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
  if(!loaded||offline)return;
  return()=>{
   clearTimeout(progressTimer.current);
   const writer=progressWriter.current;
   if(!writer)return;
   // Browser Back does not call leave(). Capture the viewport before it unmounts.
   void (async()=>{
    if(!exiting.current){
     try{await actions.current.persistPosition();onChange();}
     catch{notify('阅读位置暂未保存，请稍后重试。');}
    }
    const conflict=await writer.finish();
    if(conflict)window.dispatchEvent(new CustomEvent('reader-progress-choice',{detail:conflict}));
   })();
  };
 },[loaded,offline]);
 useLayoutEffect(()=>{
  if(!loaded||!registerExitSave)return;
  return registerExitSave(async()=>{clearTimeout(progressTimer.current);await actions.current.persistPosition();});
 },[loaded,registerExitSave]);
 useEffect(()=>{const handler=(event:KeyboardEvent)=>{
   actions.current.shortcut(event);
  };window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[]);
 const handleGesture=(result:ReadingGesture|null)=>{
  const c=current.current;if(!result||c.panel||c.region||c.editor||c.ocrDialog||c.selection||document.querySelector('dialog[open]'))return;
  lastActivity.current=Date.now();
  if(result.action==='figure'){previewPage(result.page);return;}
  if(result.action==='controls'){if(c.focusReading)setChromeVisible(value=>!value);return;}
  if(result.source==='swipe'&&!canSwipe())return;
  if(result.source==='swipe'||c.prefs.tapToTurn!==false)turn(result.action==='previous'?-1:1);
 };
 const canSwipe=()=>{const c=current.current;return !c.panel&&!c.region&&!c.editor&&!c.ocrDialog&&!c.selection&&!document.querySelector('dialog[open]')&&readingSwipeAllowed({enabled:c.prefs.swipeToTurn,pdfPanning:c.content?.version.format==='pdf'&&c.mode==='original'&&c.zoom>1,viewportScale:window.visualViewport?.scale});};
 const hasReadingSelection=()=>{const selected=window.getSelection();return !!selected?.toString().trim()&&!!viewport.current?.contains(selected.anchorNode)&&!selected.anchorNode?.parentElement?.closest('.text-page-measure');};
 const interactiveTarget=(target:EventTarget|null)=>!!(target as Element)?.closest?.('button:not(.inline-figure),a,input,select,textarea,[contenteditable=true],.pdf-mark,.pdf-toolbar');
 const pointerSample=(event:ReactPointerEvent|ReactMouseEvent)=>({id:(event as ReactPointerEvent).pointerId??0,x:event.clientX,y:event.clientY,at:Date.now(),touch:(event as ReactPointerEvent).pointerType==='touch',button:event.button,selected:hasReadingSelection(),interactive:interactiveTarget(event.target),figure:event.type==='pointermove'?undefined:hitFigure(event.target,event.clientX,event.clientY)});
 const touchSample=(touch:Pick<Touch,'identifier'|'clientX'|'clientY'>,target:EventTarget|null,moving=false)=>({id:touch.identifier,x:touch.clientX,y:touch.clientY,at:Date.now(),touch:true,selected:hasReadingSelection(),interactive:interactiveTarget(target),figure:moving?undefined:hitFigure(target,touch.clientX,touch.clientY)});
 const inputContext=()=>{const box=viewport.current?.getBoundingClientRect();return{left:box?.left||0,width:box?.width||0,blocked:false,edgeTurns:current.current.prefs.tapToTurn!==false};};
 const pointerDown=(event:ReactPointerEvent)=>gesture.current.start('pointer',pointerSample(event));
 const pointerMove=(event:ReactPointerEvent)=>gesture.current.move('pointer',pointerSample(event));
 const pointerUp=(event:ReactPointerEvent)=>{
  handleGesture(gesture.current.end('pointer',pointerSample(event),inputContext()));
 };
 // EPUB page margins belong to the renderer host, outside its iframe. Capture
 // that stream before foliate's host listeners so it shares our settings and
 // deduplication. Events from the inner document use EpubPage's own adapter.
 const touchStart=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.start('touch',touchSample(touch,event.target));};
 const touchMove=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();let claimed=false;for(const touch of Array.from(event.changedTouches))if(gesture.current.move('touch',touchSample(touch,event.target,true),inputContext()))claimed=true;return claimed&&canSwipe();};
 const touchEnd=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))handleGesture(gesture.current.end('touch',touchSample(touch,event.target),inputContext()));};
 const touchCancel=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.cancel('touch',touch.identifier);};
 const nativeTouch=useRef({start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel});nativeTouch.current={start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel};
 useEffect(()=>{const target=viewport.current;if(target)return bindReadingTouch(target,{start:e=>nativeTouch.current.start(e),move:e=>nativeTouch.current.move(e),end:e=>nativeTouch.current.end(e),cancel:e=>nativeTouch.current.cancel(e)});},[loaded]);
 const linkIndex=useRef<ReturnType<typeof markdownAnchors>|null>(null);
 useEffect(()=>{linkIndex.current=null;},[content,windowed.map]);
 const visitTextLink=(target:TextAnchor)=>{
  cancelCompletion();
  const home={mode,section,anchor:{...textTarget.current},scroll:0,part:pdfPart,cfi:''};
  setLookingUp(true);setSearchHome(previous=>previous??home);windowed.locate(target,'start');
 };
 const nativeClick=(event:ReactMouseEvent)=>{
  const summary=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-epub-summary]');
  if(summary&&isText&&content?.version.format==='epub'&&summary.dataset.label){
   changeMode('epub');
   setSection(Number(summary.dataset.epubSummary));
   setEpubTarget({summary:summary.dataset.label});
   return;
  }
  const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button.sheet-open');
  if(button){setTablePreview(tableData.get(button));return;}
  const original=(event.target as HTMLElement).closest<HTMLElement>('[data-original-page]');
  // Pointer/touch ends have already resolved tap vs swipe and the
  // painted bounds. Only keyboard/accessibility activation needs click.
  if(original){
   if(event.detail===0)previewPage(Number(original.dataset.originalPage));
   return;
  }
  const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-book-link]');
  if(link){
   event.preventDefault();event.stopPropagation();
   const href=link.dataset.bookLink||'';
   if(href.startsWith('#')){
    let label=href.slice(1);
    try{label=decodeURIComponent(label);}catch{/* Match a literal fragment. */}
    if(!content)return;
    const links=linkIndex.current??=markdownAnchors(content.sections,windowed.map?.links);
    const item=links.get(label)??links.get(label.toLowerCase())??textOutline.find(h=>h.label===label);
    if(item){
     const note=label.startsWith('fn-')&&textPages.current?.footnote(item);
     if(note)setFootnote({key:label.slice(3),text:note,target:item});
     else visitTextLink(item);
    }else notify(label.startsWith('fn-')?'没有找到对应的脚注。':'没有找到链接对应的章节。');
   }else run(copyPassage(href).then(()=>notify('已复制外部链接。')));
   return;
  }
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
  if(!savedHighlight(key))setUndoKey(key);
  setSelection({...value,key,status:savedHighlight(key)?'saved':'saving'});
  const progress=(status:HighlightSelection['status'])=>setSelection(current=>current?.key===key?{...current,status}:current);
  void ensureHighlight(value).then(()=>progress('saved'),()=>progress('error'));
 };
 const undoMark=async(key:string)=>{
  const mark=savedHighlight(key);
  if(!mark||mark.note||mark.revision!==1||key!==undoKey)return;
  await api('/notes/'+mark.id+'?undo_highlight=true','DELETE');
  publishNotes(noteStore.current.filter(note=>note.id!==mark.id));
  setUndoKey('');setSelection(value=>value?.key===key?null:value);
  notify('已撤销本次划线');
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
  if(isText){const target=textPages.current?.location().anchor||textTarget.current;return saveNote({quote:'',anchor:{section:target.section,offset:target.paragraph,textOffset:target.offset,mode:'text'}},'bookmark',`阅读第 ${windowed.here+1} 页`);}
  const view=viewport.current;const box=view?.getBoundingClientRect();
  const paragraph=box?Array.from(view?.querySelectorAll<HTMLElement>('[data-paragraph]')||[]).find(element=>element.getBoundingClientRect().bottom>box.top):undefined;
  return saveNote({quote:'',anchor:{section,mode,scroll:view?.scrollTop||0,offset:Number(paragraph?.dataset.paragraph||0),cfi:isEpub&&epubSection.current===section?epubCfi.current:undefined}},'bookmark',selected?.title||'书签');
 };
 const jump=(note:Note)=>{
  cancelCompletion();
  if(note.version_id&&note.version_id!==versionId){go('/read/'+book.id+'/'+note.version_id+'?note='+encodeURIComponent(note.id));return;}
  cancelCompletion();
  setSearchHome(previous=>previous??{mode,section,anchor:{...textTarget.current},scroll:viewport.current?.scrollTop||0,part:pdfPart,cfi:epubCfi.current});
  setLookingUp(true);
  const target=noteReadingTarget(note,content?.version.format||'txt');
  const nextMode=target.mode;
  if(nextMode==='text'){
   textTarget.current={section:target.section,paragraph:target.paragraph??0,offset:target.textOffset??0};
   windowed.locate(textTarget.current);
   setSection(target.section);setMode('text');setPanel('');setSelection(null);restore.current=null;return;
  }
  goSection(target.section);
  setMode(nextMode);
  if(note.anchor.cfi){setEpubTarget(note.anchor.cfi);run(Promise.resolve(epub.current?.locate(note.anchor.cfi)));}
  restore.current=nextMode==='epub'?null:{top:target.scroll||0,paragraph:target.scroll===undefined?target.paragraph:undefined};
  if(nextMode!=='epub'&&target.section===section&&nextMode===mode)requestAnimationFrame(restorePosition);
  setPanel('');
 };
 const changeScope=async()=>{
  if(switching.current)return;
  switching.current=true;setChangingScope(true);
  try{
   await preferencesSave.current!.flush();
   const next=!specific.current;
   const saved=await api<Preferences>(preferencePath,next?'PATCH':'DELETE',next?current.current.prefs:undefined);
   await prepareFont(fontScope,saved.font);
   specific.current=next;setPrefs(preferenceDefaults(saved));
  }finally{switching.current=false;setChangingScope(false);}
 };
 const savePrefs=(value:Preferences)=>{
  cancelCompletion();
  if(switching.current)return;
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
 const openOcr=()=>{setPanel('');setOcrError('');setOcrReady(null);setOcrDialog(true);};
 const changeMode=(next:string)=>{
  cancelCompletion();
  if(next==='text'&&selected?.unloaded&&isPdf){awaitingText.current=section;notify('正在读取当前页文字。');return;}
  awaitingText.current=null;
  if(next==='text'&&isPdf&&!selected?.text.trim()&&!content?.version.text_pages&&!content?.sections.some(s=>s.text.trim()||s.pdfTextState==='image')){
   if(requestBackgroundOcr){awaitingText.current=section;requestBackgroundOcr(section+1);notify('正在优先处理当前页，文字就绪后会打开重排。');}
   else if(nasOcrLabel){awaitingText.current=section;notify('正在识别文字，就绪后会打开重排。');}
   else{notify('此文档需要文字识别后才能重排');if(admin&&!offline||localOcr)openOcr();}
   return;
  }
  if(next==='text'){
   if(textTarget.current.section!==section)textTarget.current={section,paragraph:0,offset:0};
   if(selected?.unloaded)windowed.locate(textTarget.current);
  }
  if(next==='original'){setPdfPart(0);setRenderedPdf(null);}
  if(next==='epub'){setEpubAtEnd(false);setEpubTarget(epubSection.current===section?epubCfi.current:'');}
  restore.current=next==='text'?null:{top:0};setMode(next);setSelection(null);setRegion(false);
 };
 const useIndexedEpub=(detail:string)=>{
  // The reader API still authorizes the indexed text independently of
  // original-file availability. Don't replace a saved CFI on mere fallback.
  if(!isEpub||!content?.sections.some(s=>!s.unloaded&&s.text.trim())&&!content?.version.text_pages)return false;
  estimated.current=true;
  changeMode('text');
  notify('已切换到图文重排，原书不可用时仅显示缓存文字。'+detail);
  return true;
 };
 const seek=(value:number)=>{
  cancelCompletion();
  estimated.current=false;
  const ratio=Math.max(0,Math.min(1,value/100));if(isEpub){run(Promise.resolve(epub.current?.seek(ratio)));return;}
  if(isText){windowed.seek(ratio);return;}
  if(isPdf&&mode==='original'){goSection(Math.min(count-1,Math.floor(ratio*count)));return;}
  const target=Math.min(count-1,Math.floor(ratio*count));goSection(target,{ratio:ratio===1?1:ratio*count-target});queueSave();
 };
 const leave=async(after=onExit)=>{finishActivity.current();exiting.current=true;clearTimeout(progressTimer.current);try{await persistPosition();await preferencesSave.current!.flush();}catch{notify('阅读设置或位置暂未保存，请稍后重试。');}if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});onChange();after();};
 const backLabel=returnLabel||(offline?'返回离线书库':shelfReading?'返回书单':'返回书库');
 useEffect(()=>desktop?.subscribe(command=>{
  if(!content||document.querySelector('dialog[open]'))return;
  if(command==='search'||command==='toc'||command==='bookmarks')openNav(command);
  if(command==='annotations')openNav('notes');
  if(command==='leave')run(leave());
  if(command==='layout'){setChromeVisible(true);setPanel('settings');}
  if(command==='mark')run(bookmark());
  if(command==='listen'){setChromeVisible(true);setPanel('listen');}
  if(command==='focus'){setPanel('');toggleImmersive();}
 }));
 if(!content)return <div className="page"><button onClick={onExit}>{backLabel}</button><Loading/>{sync&&<p className="error">{sync}</p>}</div>;
 const toggle=(value:string)=>{setPanel(panel===value?'':value);setChromeVisible(true);};
 const clearHit=(next:string)=>{setQuery(next);setActiveMatch(-1);setTextHit(undefined);epub.current?.clearSearch();};
 const jumpMatch=(index:number)=>{
  cancelCompletion();
  const foundText=!isEpub?textMatches[index]:undefined,foundEpub=isEpub?epubMatches[index]:undefined;
  if(!foundText&&!foundEpub)return;
  const before={mode,section,anchor:{...textTarget.current},scroll:viewport.current?.scrollTop||0,part:pdfPart,cfi:epubCfi.current};
  setLookingUp(true);setSearchHome(previous=>previous??before);
  lastActivity.current=Date.now();setSelection(null);setRegion(false);setActiveMatch(index);
  if(foundEpub)run(Promise.resolve(epub.current?.locate(foundEpub.cfi)));
  if(foundText){
   const {section,paragraph,offset}=foundText;
   const target={section,paragraph,offset,align:'start' as const};
   textTarget.current=target;restore.current=null;setTextHit(foundText);
   windowed.locate(target,'start');
   if(!isText){setMode('text');setSection(section);}
  }
  if(mobile||innerWidth<1000)setPanel('');
 };
 const returnToReading=()=>{
  cancelCompletion();
  if(!searchHome)return;
  clearHit('');setLookingUp(false);setSearchHome(null);setPanel('');setSelection(null);setRegion(false);
  if(searchHome.mode==='text'){
   textTarget.current=searchHome.anchor;restore.current=null;
   windowed.locate(searchHome.anchor);
  }else if(searchHome.mode==='epub'){
   restore.current=null;
   if(isEpub)run(Promise.resolve(epub.current?.locate(searchHome.cfi||searchHome.section)));
   else setEpubTarget(searchHome.cfi);
  }else{
   setPdfPart(searchHome.part);restore.current={top:searchHome.scroll};
   if(mode===searchHome.mode&&section===searchHome.section)requestAnimationFrame(restorePosition);
  }
  setMode(searchHome.mode);setSection(searchHome.section);
 };
 const directory:TextOutlineItem[]=isText?textOutline:(content.outline||[]).map(item=>({...item,paragraph:item.paragraph??0,offset:item.offset??0}));
 const continued=panel==='navigate'?new Set(windowed.map?.continuations):undefined;
 const contentsList=panel==='navigate'&&partial&&windowed.map&&!content.outline?.length?windowed.map.titles.map((title,n)=>({section:n,paragraph:0,level:1,offset:0,label:title?.replace(/^#{1,6}\s+/,'')||'第 '+(n+1)+' 节'})).filter(item=>!continued?.has(item.section)):null;
 const activeDirectory=currentChapterIndex(directory,section,isText?textTarget.current.paragraph:undefined,isEpub?epubToc:undefined);
 if(desktop)current.current.resumeTitle=directory[activeDirectory]?.label;
 const navDirectory=contentsList&&!isPdf?contentsList:directory;
 const activeChapter=navDirectory===directory?activeDirectory:currentChapterIndex(navDirectory,section);
 const goDirectory=(item:TextOutlineItem)=>{cancelCompletion();estimated.current=false;if(isText){windowed.locate(item,'start');setSelection(null);}else if(isEpub&&item.href&&!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(item.href)){setEpubTarget(item.href);run(Promise.resolve(epub.current?.locate(item.href)));setSelection(null);}else goSection(item.section);if(mobile||innerWidth<1000)setPanel('');};
 const previousDisabled=isText?partial&&content.windowStart!>0?false:textLocation.canPrevious!==undefined?!textLocation.canPrevious:textLocation.page===0:!isEpub&&section===0&&(!isPdf||pdfPart===0&&!(pdfEdges&1));
 const nextDisabled=isText?partial&&content.windowEnd!<count?false:textLocation.canNext!==undefined?!textLocation.canNext:textLocation.page===textLocation.pages-1:!isEpub&&section===count-1&&(!isPdf||pdfPart>=pdfCount-1&&!(pdfEdges&2));
 const modes=isPdf?[['original','原页'],['text','文字重排']]:content.version.format==='epub'?[['epub','原书排版'],['text','图文重排']]:[];
 const pdfOriginal=!!isPdf&&mode==='original';
 const epubFixed=isEpub&&epubLayout==='fixed';
 const publisherText=isEpub&&prefs.epubTypography!=='custom';
 const adjustable=!pdfOriginal&&!epubFixed;
 const columnChoice=prefs.readingColumns??'auto';
 const fixedWidth=prefs.textWidthMode==='fixed';
 const {columns,paperWidth,layoutFont}=readerPaper(stageWidth,prefs,{
  layout:isEpub?epubLayout:'reflow',publisher:publisherText,desktop:!!desktop,maximized,height:stageHeight});
 const dual=columns===2&&(isEpub?epubSpread:!textLocation.singleLeaf);
 const columnLabel=dual?'双栏':'单栏';
 const chooseColumns=(choice:ReaderColumns)=>savePrefs({readingColumns:choice});
 const spreadAvailable=adjustable&&(!isEpub||epubLayout==='reflow');
 const layoutHint=columnChoice===2&&columns===1?'当前正文宽度不足，暂用单栏。阅读区变宽后会恢复双栏。':
  columns===2&&!dual?'本屏只有一页，已居中显示。':'当前显示'+columnLabel+'。自动模式按正文区宽度、字号和页边距选择版式。';
 // The settings pane reduces stageWidth; keep its controls available while
 // still using the actual remaining paper width to decide how many pages fit.
 const showPageOptions=!!desktop||stageWidth>760;
 const navEntries=panel!=='navigate'?[]:navDirectory.length?navDirectory.map((item,index)=>({key:item.section+':'+item.paragraph+':'+index,label:item.label,level:item.level,active:index===activeChapter,open:()=>goDirectory(item)})):
  content.sections.map(item=>({key:String(item.n),label:item.title||windowed.map?.titles[item.n]||(isPdf?'第 '+(item.n+1)+' 页':'第 '+(item.n+1)+' 节'),level:1,active:item.n===section,open:()=>{goSection(item.n);if(mobile||innerWidth<1000)setPanel('');}}));
 const navMatches=panel!=='navigate'?[]:isEpub?epubMatches.map(item=>({...item,key:item.cfi})):textMatches.map(item=>({...item,key:item.section+':'+item.paragraph+':'+item.offset,label:isPdf?'原第 '+(item.section+1)+' 页':content.sections[item.section]?.title||windowed.map?.titles[item.section]||'正文'}));
 const widthChoice=fixedWidth?String(prefs.textWidth??TEXT_WIDTH_DEFAULT):prefs.textWidthMode??'auto';
 const changeWidth=(choice:string)=>{
  if(choice==='auto'){savePrefs({textWidthMode:'auto',textWidth:TEXT_WIDTH_DEFAULT});return;}
  if(choice==='fill'){savePrefs({textWidthMode:'fill'});return;}
  savePrefs({textWidthMode:'fixed',textWidth:+choice});
 };
 const pdfColumnChoice=<select className="pdf-column-choice" aria-label="PDF 分栏阅读" value={pdfColumns} onChange={e=>{
  cancelCompletion();const columns=Number(e.target.value);restore.current={top:0};setRenderedPdf(null);setPdfPart(0);setPdfColumns(columns);setPdfCount(columns||1);setZoom(1);
 }}><option value="1">不分栏</option><option value="0">自动识别双栏</option><option value="2">逐栏 · 双栏</option><option value="3">逐栏 · 三栏</option></select>;
 const modeSwitch=<div className="reader-mode">{modes.length?<><div className="segmented" aria-label="阅读模式">{modes.map(([value,label])=><button key={value} className={mode===value?'selected':''} aria-pressed={mode===value} onClick={()=>{changeMode(value);setPanel('');}}>{label}</button>)}</div><select className="reader-mode-select" aria-label="阅读模式" value={mode} onChange={event=>{changeMode(event.target.value);setPanel('');}}>{modes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></>:<span className="reader-text-mode"><BookOpen size={16}/>文字阅读</span>}</div>;
 const bookActions=<><ShelfReadingFinish book={book} shelf={shelfReading} leave={leave} finished={finished} onMarked={markFinished} saveFinished={offline?()=>persistPosition(true,true):undefined}/><IconButton label={mobile?(maximized?'退出全屏':'全屏'):(maximized?'还原阅读窗口':'最大化阅读窗口')} onClick={()=>{setPanel('');run(toggleFullscreen());}} active={maximized}>{maximized?<Minimize2 size={19}/>:<Maximize2 size={19}/>}{compact&&<span className="tool-caption">{maximized?"退出全屏":"全屏"}</span>}</IconButton></>;
 const quickActions=<><IconButton label="添加书签" onClick={()=>{setPanel('');run(bookmark());}}><Bookmark size={20}/><span className="tool-caption">书签</span></IconButton>{!compact&&searchHome&&<IconButton label="返回原阅读位置" onClick={returnToReading}><RotateCcw size={19}/></IconButton>}<IconButton label="本地朗读" onClick={()=>toggle('listen')} active={panel==='listen'||speech.phase!=='idle'}><Volume2 size={20}/><span className="tool-caption">朗读</span></IconButton></>;
 const focusTool=<button type="button" className={'icon-button'+(immersive?' active':'')} aria-label={immersive?'退出沉浸阅读':'沉浸阅读'} title={immersive?'退出沉浸阅读':'沉浸阅读'} aria-pressed={immersive} onClick={()=>{setPanel('');toggleImmersive();}}><Focus size={20}/></button>;
 const toolsById={
  toc:{icon:List,action:()=>openNav('toc')},
  search:{icon:SearchIcon,action:()=>openNav('search')},
  notes:{icon:NotebookPen,action:()=>openNav('notes')},
  bookmark:{icon:Bookmark,action:()=>{setPanel('');run(bookmark());}},
  listen:{icon:Volume2,action:()=>toggle('listen')},
  focus:{icon:Focus,action:()=>{setPanel('');toggleImmersive();}}
 };
 function openNav(tab:ReaderNavTab){setNavTab(tab);setPanel('navigate');setChromeVisible(true);}
 const pinned=ui.tools.slice(0,compact?2:3);
 const renderTool=(id:string,caption=false)=>{
  const key=id as keyof typeof toolsById;
  const {icon:Icon,action}=toolsById[key];
  const name=key==='focus'&&immersive?'退出沉浸阅读':key==='bookmark'?'添加书签':readerTools[key];
  return <button key={key} type="button" title={name} aria-label={name} className={caption?'ui-tool-item':'icon-button'} onClick={action}><Icon size={19}/>{caption&&name}</button>;
 };
 const extraTools=Object.keys(toolsById).filter(id=>!pinned.includes(id)&&!(id==='focus'&&immersive));
 const displayControls=<>
  {adjustable&&<div className="reader-scale-bar" onFocusCapture={()=>setChromeVisible(true)}>
   <div className="reader-scale-controls" role="group" aria-label="文字缩放"><span className="reader-scale-label">文字缩放</span><button aria-label="缩小文字" title="缩小文字" disabled={layoutFont<=TEXT_SIZE_MIN} onClick={()=>changeTextSize(-1)}>−</button><output className="reader-scale-value" aria-label="文字缩放比例" aria-live="polite">{publisherText?'原书':compact?layoutFont+' px':Math.round(layoutFont/TEXT_SIZE_DEFAULT*100)+'%'}</output><button aria-label="放大文字" title="放大文字" disabled={layoutFont>=TEXT_SIZE_MAX} onClick={()=>changeTextSize(1)}>+</button><button className="reader-scale-reset" aria-label={isEpub?'恢复原书字号':'恢复默认文字大小'} disabled={isEpub?publisherText:layoutFont===TEXT_SIZE_DEFAULT} onClick={()=>savePrefs(isEpub?{epubTypography:'publisher'}:{fontSize:TEXT_SIZE_DEFAULT})}>{isEpub?'原书字号':compact?'默认字号':'恢复 100%'}</button></div>
   {!desktop&&spreadAvailable&&<select className="reader-spread-select" aria-label="宽屏排版" value={columnChoice} onChange={event=>chooseColumns(event.target.value==='auto'?'auto':event.target.value==='2'?2:1)}>{layoutChoices.map(([value,label])=><option key={value} value={value}>{value==='auto'?'自动 · '+columnLabel:value===2&&columns===1?'双栏 · 暂用单栏':label}</option>)}</select>}
   {isText&&(isPdf||content.version.format==='epub')&&<button type="button" className="reader-original-figures"
    aria-label={isPdf?'查看原页图表':'查看 EPUB 原书图表'} title={isPdf?'查看原页图表':'查看 EPUB 原书图表'}
    onClick={()=>{setPanel('');if(isPdf){previewPage(Math.max(1,Math.min(count,textLocation.anchor.section+1)));}else changeMode('epub');}}>
    <Image size={16} aria-hidden="true"/><span>原图表</span>
   </button>}</div>}
  {isPdf&&mode==='original'&&<div className="pdf-toolbar" role="group" aria-label="PDF 原页工具" onFocusCapture={()=>setChromeVisible(true)}><button aria-pressed={(prefs.pdfFit??'width')==='width'} onClick={()=>{savePrefs({pdfFit:'width'});setZoom(1);}}>适宽</button><button aria-pressed={prefs.pdfFit==='page'} onClick={()=>{savePrefs({pdfFit:'page'});setZoom(1);}}>整页</button><button aria-pressed={!!prefs.pdfCrop} onClick={()=>savePrefs({pdfCrop:!prefs.pdfCrop})}>裁白边</button><button aria-label="缩小" onClick={()=>{cancelCompletion();setZoom(value=>Math.max(.5,value-.1));}}>−</button><span>{Math.round(zoom*100)}%</span><button aria-label="放大" onClick={()=>{cancelCompletion();setZoom(value=>Math.min(3,value+.1));}}>+</button>{pdfColumnChoice}<button className={region?'selected':''} onClick={()=>{setRegion(!region);setPanel('');}}><ScanLine size={16}/>{region?'退出框选':'区域笔记'}</button>{(localOcr||admin&&!offline&&!canText)&&<button onClick={openOcr}>识别文字</button>}</div>}
 </>;
 const layoutPanel=(pdfOriginal||epubFixed||showPageOptions)&&(
    <fieldset className="reader-layout-picker">
     <legend>{pdfOriginal?'原页导航':'宽屏排版'}</legend>
     {pdfOriginal?<>
      <p>每次前进一屏，读完当前栏再换栏。也可直接切换原页。</p>
      <div className="type-presets">{[-1,1].map(d=><button key={d} disabled={section+d<0||section+d>=count} onClick={()=>{cancelCompletion();goSection(section+d);setPanel('');}}>{d<0?'上一原页':'下一原页'}</button>)}</div>
      <button type="button" onClick={()=>changeMode('text')}>切换到文字重排</button>
     </>:isEpub&&epubLayout!=='reflow'?<p>{epubFixed?'这本书采用固定版式，保留原书的版面和比例。':'这一章采用竖排，以单页保留原书的文字方向。'}</p>:<>
      <div className="reader-layout-choices">
       {layoutChoices.map(([value,label])=><label key={value}><input type="radio" name="reader-layout-columns" value={value} checked={columnChoice===value}
        onChange={()=>chooseColumns(value)}/><span>{label}</span></label>)}
      </div>
      <p>{layoutHint}</p>
     </>}
    </fieldset>
 );
 const chapterHint=isText&&!isPdf&&!textLocation.pending&&textLocation.chapterScreens!==undefined&&prefs.chapterInfo!=='off'&&prefs.chapterInfo?
  (textLocation.chapterScreens===0?'本节最后一屏':prefs.chapterInfo==='screens'?'本节余 '+textLocation.chapterScreens+' 屏':'本节约余 '+Math.max(1,Math.ceil((textLocation.remainingChars??0)/400))+' 分钟'):'';
 const style={...textIndexStyles(prefs),'--reading-measure':paperWidth===null?'100%':paperWidth+'px'} as CSSProperties;
 return <div ref={readerRoot} data-paper={prefs.paperEffect} className={`reader reader-refined reader-desk theme-${activeTheme}${panel?' has-panel':''}${focusReading?' is-immersive':''}${mobile?' is-mobile-reader':''}${chromeShown?' chrome-visible':' chrome-hidden'}${maximized?' is-maximized':''}`} style={style}>
  <header className="reader-header" aria-label="阅读工具栏" onFocusCapture={()=>setChromeVisible(true)}>
   <div className="reader-back"><IconButton label={backLabel} onClick={()=>run(leave())}><ArrowLeft size={20}/></IconButton></div>
   {compact&&searchHome?<button className="reader-return" aria-label="返回原阅读位置" onClick={returnToReading}><RotateCcw size={16}/>回原文</button>:<div className="reader-identity"><strong className="reader-title" title={book.title}>{book.title}</strong><span className={pdfOriginal&&pdfCount>1?"pdf-part-label":undefined}>{pdfOriginal&&(pdfCount>1||screenLabel)?[pdfCount>1?'第 '+(pdfPart+1)+' / '+pdfCount+' 栏':'',screenLabel].filter(Boolean).join(' · '):isText&&textLocation.pending?'正在排版 '+layoutPercent+'%':chapterHint||(isText&&directory[activeDirectory]?.label!==book.title?directory[activeDirectory]?.label:'')||book.author||'私人书库'}<span className="reader-format">{content.version.format.toUpperCase()}</span></span></div>}
   {desktop&&<nav className="desk-reader-commands" aria-label="阅读操作">
    <IconButton label="阅读导航" onClick={()=>toggle('navigate')} active={panel==='navigate'}><List size={19}/></IconButton>
    {searchHome&&<IconButton label="返回原阅读位置" onClick={returnToReading}><RotateCcw size={19}/></IconButton>}
    {!customTools&&<IconButton label="添加书签" onClick={()=>{setPanel('');run(bookmark());}}><Bookmark size={19}/></IconButton>}
    {customTools&&pinned.filter(k=>k!=='toc'&&k!=='focus').map(k=>renderTool(k))}
    {modes.length>0&&<button type="button" className="desk-source-mode"
     title={'切换到'+(isText?modes[0][1]:modes[1][1])}
     onClick={()=>{changeMode(isText?modes[0][0]:'text');setPanel('');}}>
     {isText?modes[0][1]:modes[1][1]}
    </button>}
    {spreadAvailable&&<div className="desk-column-modes" role="group" aria-label="排版模式" title={layoutHint}>
     {layoutChoices.map(([value,label])=><button type="button" key={value} aria-pressed={columnChoice===value}
      onClick={()=>chooseColumns(value)}>{value===1?<RectangleVertical size={14} aria-hidden="true"/>:
       value===2?<Columns2 size={15} aria-hidden="true"/>:null}{label}</button>)}
    </div>}
    {spreadAvailable&&columnChoice===2&&columns===1&&<span className="desk-layout-hint" role="status">暂用单栏</span>}
    <button className="icon-button desk-type" aria-label="排版与背景" title="排版与背景" aria-pressed={panel==='settings'} onClick={()=>toggle('settings')}>{pdfOriginal?'PDF':'Aa'}</button>
    {focusTool}
    <IconButton label="更多阅读操作" onClick={()=>toggle('extras')} active={panel==='extras'}><Ellipsis size={20}/></IconButton>
   </nav>}
   {!desktop&&<>{!compact&&modeSwitch}
   {!compact&&displayControls}
   <nav className="reader-actions" aria-label="阅读操作">
    {customTools?<>{pinned.map(id=>renderTool(id))}
     <IconButton label="更多阅读操作" onClick={()=>toggle('extras')} active={panel==='extras'}><Ellipsis size={20}/></IconButton>
     {!compact&&searchHome&&<IconButton label="返回原阅读位置" onClick={returnToReading}><RotateCcw size={19}/></IconButton>}</>:
     <><IconButton label="阅读导航" onClick={()=>toggle('navigate')} active={panel==='navigate'}><List size={20}/></IconButton>{!compact&&quickActions}</>}
    <IconButton label="排版与背景" onClick={()=>toggle('settings')} active={panel==='settings'}><Settings size={20}/></IconButton>
   </nav>
   <div className="reader-view-actions">{!compact&&bookActions}{(!customTools||immersive&&!pinned.includes('focus'))&&focusTool}</div></>}
  </header>
  <div className="reader-body">
   {(windowed.error||windowed.pending||windowed.loading)&&<div className="reading-window-status" role="status">
    {windowed.error?<>{windowed.error}<button onClick={windowed.retry}>重试</button></>:windowed.pending||'正在读取章节…'}
    {windowed.pending&&<button onClick={windowed.cancel}>取消</button>}
   </div>}
   {panel==='extras'&&<aside className="reader-panel settings-panel ui-reader-more" aria-label="更多阅读操作">
    <div className="section-heading"><h3>更多阅读操作</h3><IconButton label="关闭更多操作" onClick={()=>setPanel('')}><X size={20}/></IconButton></div>
    {desktop?<>{['search','notes','bookmark','listen'].filter(k=>!(customTools?pinned.includes(k):k==='bookmark')).map(id=>renderTool(id,true))}
     <div className="reader-utilities">{bookActions}</div>
    </>:extraTools.map(id=>renderTool(id,true))}
    <button className="ui-tool-item" onClick={()=>openNav('bookmarks')}><Bookmark size={18}/>查看书签</button>
    <EditorButton settings tab="reader"/>
   </aside>}
   {panel==='navigate'&&<ReaderNavigator tab={navTab} onTab={setNavTab} onClose={()=>setPanel('')} entries={navEntries} query={query} onQuery={clearHit} results={navMatches} activeIndex={activeMatch} searching={searching} searchError={searchError} onMatch={jumpMatch} canReturn={!!searchHome} onReturn={returnToReading} notes={notes} onAddNote={()=>setEditor({kind:'book',quote:'',anchor:{}})} onJump={jump} onEdit={note=>offline?setEditor({kind:note.kind,quote:note.quote,anchor:note.anchor,editId:note.id,draft:note.note}):go('/notes?note='+note.id)}/>}
   <div className="reading-stage" data-layout={adjustable?(dual?'spread':'single'):undefined}>
      <main ref={viewport} className={'reading-viewport '+(isText?'is-text-pages':isEpub?'is-epub':isPdf?'is-pdf'+(zoom>1?' can-pan':''):'')} aria-label="阅读正文" tabIndex={0} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={event=>gesture.current.cancel('pointer',event.pointerId)} onClick={nativeClick} onScroll={queueSave}>
     {content.version.error&&content.version.format!=='epub'&&<p className="error">{content.version.error}；可尝试阅读原页。</p>}
      {isEpub?<Suspense fallback={<Loading/>}><EpubPage onUnavailable={useIndexedEpub} key={versionId} ref={epub} paperWidth={paperWidth} versionId={versionId} localFile={localFile} section={section} target={epubTarget} prefs={{...prefs,theme:activeTheme}} columns={columns} onLayout={setEpubLayout} onSpread={setEpubSpread} notes={pageNotes} canSwipe={canSwipe} onSelection={(quote,anchor,clear)=>showPassage({quote,anchor},clear)} onBlankTap={()=>setSelection(null)} onLocation={({index,visibleCfi,resumeCfi,fraction,toc,atEnd})=>{setEpubAtEnd(atEnd);setEpubScreen(visibleCfi||String(index));setSection(index);setEpubToc(toc);epubCfi.current=resumeCfi;epubSection.current=index;if(fraction!==undefined)setEpubFraction(fraction);lastActivity.current=Date.now();queueSave();}} onInteraction={()=>{lastActivity.current=Date.now();}} onGesture={handleGesture} onKey={event=>actions.current.shortcut(event)}/></Suspense>:isPdf&&mode==='original'?<>
      <Suspense fallback={<Loading/>}><PdfPage versionId={versionId} localFile={localFile} page={section+1} zoom={zoom} fit={prefs.pdfFit} crop={prefs.pdfCrop} region={region} notes={pageNotes} columns={pdfColumns} part={pdfPart} onReady={columns=>{
       setPdfCount(columns);
       if(pdfPart>=columns){setPdfPart(columns-1);return;}
       requestAnimationFrame(()=>{if(current.current.section===section&&current.current.pdfPart===pdfPart&&current.current.zoom===zoom){restorePosition();setRenderedPdf({section,zoom});}});
      }} onRegion={rect=>{setRegion(false);setEditor({kind:'region',quote:'原第 '+(section+1)+' 页区域',anchor:{section,rect}});}}/></Suspense>
     </>:<TextPages typography={offline?undefined:content.typography} panel={panel} onTableMatch={setTablePreview} pageLabel={windowed.pages?(isPdf?'原第 '+(section+1)+' 页':'参考页 '+(windowed.here+1)+' / '+windowed.pages):''} chapter={directory[activeDirectory]?.label||selected?.title||''} ref={textPages} format={content.version.format} outline={content.outline} onOutline={setTextOutline} sections={content.sections} title={book.title} pdf={!!isPdf} prefs={prefs} notes={pageNotes} search={textHit} allowSpread={columns===2} initial={textTarget.current} suspended={mobile&&pageEditing} indexStore={indexStore} onIndexProgress={setLayoutPercent} onLocation={location=>{textTarget.current=location.anchor;setTextLocation(location);setSection(location.anchor.section);restore.current=null;queueSave();}}/>}
    </main>
    {panel==='settings'&&<button type="button" className="reader-settings-dismiss" aria-label="收起阅读设置" onClick={()=>setPanel('')}/>}
    {speech.follow&&speech.focus&&speech.focus.key===surfaceKey&&<SpeechFocusHighlight focus={speech.focus} paused={speech.phase==='paused'} surface={getSpeechSurface}/>}
    {!region&&!panel&&!selection&&<><button className="reader-edge reader-edge-previous" aria-label="向前翻页" disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={22}/></button><button className="reader-edge reader-edge-next" aria-label="向后翻页" disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={22}/></button></>}
   </div>
   {panel==='listen'&&<ReaderSpeechPanel speech={speech} onClose={()=>setPanel('')} canRead={!!readingAudioKey} selection={selection?.quote} surfaceKey={surfaceKey} paragraphs={getSpeechParagraphs} onStartParagraph={startParagraph}/>}
   {panel==='settings'&&<aside ref={settingsPanel} data-tab={settingsTab} className="reader-panel settings-panel" aria-label="阅读设置"><div className="section-heading"><div role="group" aria-label="设置分类" className="reader-tabs">{['常用','版式','更多'].map(name=><button key={name} aria-pressed={settingsTab===name} onClick={()=>setSettingsTab(name)}>{name}</button>)}</div><IconButton label="关闭设置" onClick={()=>setPanel('')}><X size={18}/></IconButton></div>
    {settingsTab==='常用'&&<>
    {(compact||desktop)&&<div className="compact-reader-tools">
     {!desktop&&<div className="reader-utilities">{!customTools&&quickActions}{bookActions}</div>}
     {modes.length>0&&modeSwitch}{displayControls}
    </div>}
    <fieldset className="reader-theme-picker"><legend>{pdfOriginal||epubFixed?'阅读区背景':'书页背景'}</legend>{[['light','浅色'],['warm','暖纸'],['dark','夜间'],['system','系统']].map(([value,label])=><button key={value} className={'theme-swatch swatch-'+value+(prefs.theme===value?' active':'')} aria-pressed={prefs.theme===value} onClick={()=>savePrefs({theme:value,...(isEpub&&!epubFixed?{epubColors:'reader' as const}:{})})}><span>{prefs.theme===value?<Check size={18}/>:<BookOpen size={18}/>}</span>{label}</button>)}</fieldset>
    {adjustable&&<ReaderTypography prefs={prefs} save={savePrefs} epub={isEpub} compact={compact} advanced={false}/>}
    </>}
    {settingsTab==='版式'&&<>
    {desktop&&layoutPanel}
    {adjustable&&<ReaderTypography prefs={prefs} save={savePrefs} epub={isEpub} compact={compact} advanced/>}
    {isText&&<label className="reader-toggle"><span>章节另起一页</span><input type="checkbox" checked={!!prefs.chapterPage} onChange={e=>savePrefs({chapterPage:e.target.checked})}/></label>}
    {isText&&<label className="reader-toggle"><span>书眉与参考页码</span><input type="checkbox" checked={!!prefs.runningHead} onChange={e=>savePrefs({runningHead:e.target.checked})}/></label>}
    {adjustable&&showPageOptions&&<label>阅读宽度<select aria-label="阅读宽度" value={widthChoice} onChange={event=>changeWidth(event.target.value)}>
     <option value="auto">自适应（默认）</option>
     {![640,800,1040].includes(prefs.textWidth??TEXT_WIDTH_DEFAULT)&&fixedWidth&&<option value={prefs.textWidth}>固定 · {prefs.textWidth}px</option>}
     <option value="640">紧凑 · 640px</option><option value="800">舒适 · 800px</option><option value="1040">宽屏 · 1040px</option>
     <option value="fill">铺满阅读区</option>
    </select><small>固定宽度按每页计算，仍受阅读区宽度限制。</small></label>}
    {!desktop&&layoutPanel}
    {adjustable&&showPageOptions&&<label>书页外观<select value={prefs.paperEffect} onChange={e=>savePrefs({paperEffect:e.target.value as Preferences['paperEffect']})}><option value="flat">无阴影</option><option value="soft">轻纸张</option><option value="book">仿真书籍</option></select></label>}
    {isText&&!isPdf&&<label>章节提示<select value={prefs.chapterInfo} onChange={e=>savePrefs({chapterInfo:e.target.value as Preferences['chapterInfo']})}><option value="off">关闭</option><option value="screens">剩余屏数</option><option value="time">预计时间（约 400 字/分钟）</option></select></label>}
    </>}
    {settingsTab==='更多'&&<>
    {scopeAvailable&&<label className="reader-toggle scope-choice"><span>仅本书使用独立设置</span><input type="checkbox" checked={specific.current} disabled={changingScope} onChange={()=>run(changeScope())}/></label>}
    {offline&&<p className="muted fine">排版设置单独保存在本机这本书中。</p>}
    <label className="reader-toggle reader-keep-screen">
     <span><Sun size={18} aria-hidden="true"/>保持屏幕常亮</span><input type="checkbox" checked={keepReadingAwake} disabled={!wakeSupported} onChange={toggleWake}/>
    </label>
    {!wakeSupported?<p className="muted fine reader-wake-help">{desktop?'当前设备不支持屏幕常亮，请检查系统电源设置。':'当前浏览器不支持常亮，可试用手机 App 或通过 HTTPS 打开。'}</p>:
     keepReadingAwake&&<p className="muted fine reader-wake-help" role="status">{awake?'仅在前台阅读时保持常亮。':'正在申请常亮，系统可能限制此功能。'}</p>}
    <h3 className="reading-section-label">翻页与计时</h3>
    <label className="reader-toggle"><span>点击左右两侧翻页</span><input type="checkbox" checked={prefs.tapToTurn!==false} onChange={event=>savePrefs({tapToTurn:event.target.checked})}/></label><label className="reader-toggle"><span>左右滑动翻页</span><input type="checkbox" checked={prefs.swipeToTurn!==false} onChange={event=>savePrefs({swipeToTurn:event.target.checked})}/></label><label>静读计时暂停<select value={prefs.idle} onChange={event=>savePrefs({idle:+event.target.value})}><option value="2">2 分钟无操作</option><option value="5">5 分钟无操作</option><option value="10">10 分钟无操作</option></select></label>
    <details className="reader-shortcuts"><summary>阅读操作与快捷键</summary><p>每次翻动一屏，点击两侧或左右滑动翻页；全屏和沉浸时点击中间显示工具栏。选文、长按、双指缩放不会触发翻页，PDF 原页放大后优先平移。</p><dl><dt>上一屏 / 下一屏</dt><dd>← / → 或 Page Up / Down</dd><dt>下一屏 / 上一屏</dt><dd>空格 / Shift + 空格</dd><dt>最大化 / 沉浸</dt><dd>F / I</dd><dt>退出面板或沉浸</dt><dd>Esc</dd></dl></details>
    <div className="reader-position-card" aria-label="当前位置">
     <strong>{directory[activeDirectory]?.label||selected?.title||book.title}</strong>
     {isText?<small>{textLocation.pending?'文字重排 '+layoutPercent+'%':partial?'参考页 '+(windowed.here+1)+' / '+(windowed.pages??'…'):'本机第 '+(textLocation.page+1)+' / '+textLocation.pages+' 屏'}{isPdf?'　原书第 '+(textLocation.anchor.section+1)+' 页':''}</small>:
      <small>{isPdf?'原书第 '+(section+1)+' / '+count+' 页':'本书进度 '+Math.round(fraction*100)+'%'}</small>}
     {isText&&!isPdf&&<small>底栏用参考页定位，字号和屏幕大小只改变本机分页。</small>}
     {nasOcrLabel&&<small>{nasOcrLabel}</small>}
    </div>

    <button onClick={()=>run(leave(onBookInfo??(()=>go('/book/'+book.id))))}>{offline?'查看本书详情':'本书资料与阅读统计'}</button><button className="text-button" onClick={()=>savePrefs(defaults)}>恢复默认设置</button>
    </>}
   </aside>}
  </div>
  <footer className="reader-footer" aria-label="阅读进度与翻页" onFocusCapture={()=>setChromeVisible(true)}>
   {(passagePreview||lookingUp)&&<div className="passage-preview" role="status">
    <span>{textHit?'检索预览':'原文查阅'} · 原进度已保留</span>
    <button disabled={!!windowed.pending} onClick={()=>{
     const external=previewing.current;
     previewing.current=false;estimated.current=false;
     setLookingUp(false);setSearchHome(null);setPassagePreview(false);setTextHit(undefined);
     if(external){
      const [path,query]=location.hash.split('?'),params=new URLSearchParams(query);
      for(const key of ['hit','section','note','chapter'])params.delete(key);
      history.replaceState(history.state,'',path+(params.size?'?'+params:''));
      onAcceptPreview?.();
     }
     queueSave();
    }}>从这里继续读</button>
   </div>}
   <div className="reader-progress-row"><span className="reader-location-label">{isText?(isPdf?'原书第 '+(textLocation.anchor.section+1)+' 页':directory[activeDirectory]?.label||selected?.title||'正文'):isPdf?'原第 '+(section+1)+' 页':selected?.title||'正文'}</span><input aria-label="快速跳转阅读进度" disabled={isText&&!windowed.pages} type="range" min="0" max="100" step="0.1" value={Math.max(0,Math.min(100,fraction*100))} onChange={event=>seek(+event.target.value)}/><span className="reader-percent">{Math.round(fraction*100)+'%'}</span></div><div className="reader-footer-row"><span className="reader-tap-hint">{prefs.tapToTurn!==false?'点击两侧或左右滑动翻页':'左右滑动或方向键翻页'}</span><div className="reader-pagination"><button className="icon-button" aria-label="上一页" disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={20}/></button><ReaderPageJump key={mode} page={isText?windowed.here+1:section+1} total={isText?windowed.pages??1:count} unit={isText||isPdf?'页':'节'} pending={isText&&!windowed.pages} reference={isText&&!isPdf} onEditing={mobile&&isText?setPageEditing:undefined} onJump={index=>{cancelCompletion();estimated.current=false;lastActivity.current=Date.now();if(isText)windowed.page(index);else goSection(index);}}/><button className="icon-button" aria-label="下一页" disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={20}/></button></div><span className="sync-state">{passagePreview?(textHit?'检索预览':'原文查阅'):lookingUp?'查阅中 · 保留原进度':isText&&textLocation.pending?'正在排版 '+layoutPercent+'%':nasOcrLabel||sync||'阅读位置自动保存'}</span></div></footer>
  {focusReading&&!chromeShown&&!mobile&&!maximized&&<><button className="reader-restore-chrome" aria-label="显示阅读工具栏" onClick={()=>setChromeVisible(true)}><PanelTop size={20}/><span>工具栏</span></button><div className="reader-immersive-progress" role="progressbar" aria-label="沉浸阅读进度" aria-valuenow={Math.round(fraction*100)} aria-valuemin={0} aria-valuemax={100}><span style={{width:Math.max(0,Math.min(100,fraction*100))+'%'}}/></div></>}
  {footnote&&<Dialog title={'脚注 '+footnote.key} className="reader-footnote" dismissOnBackdrop onClose={()=>setFootnote(undefined)}>
   <p>{footnote.text}</p>
   <div><button className="text-button" onClick={()=>{setFootnote(undefined);visitTextLink(footnote.target);}}>查看原文</button>
    <button className="primary" onClick={()=>setFootnote(undefined)}>继续阅读</button></div>
  </Dialog>}
  {tablePreview&&<ReaderTable target={tablePreview} close={()=>setTablePreview(undefined)}/>}
  {illustration.preview&&<EpubImagePreview src={illustration.preview} close={illustration.close}/>}
  {originalPreview!==null&&<Dialog title={`原第 ${originalPreview} 页 · 原书图表`} className="reader-original-preview" onClose={()=>setOriginalPreview(null)}>
   <div className="reader-preview-controls" role="group" aria-label="原页预览操作">
    <button className="icon-button" aria-label="上一原页" disabled={originalPreview<=1} onClick={()=>setOriginalPreview(value=>Math.max(1,(value??1)-1))}><ChevronLeft size={18}/></button>
    <button className="icon-button" aria-label="下一原页" disabled={originalPreview>=count} onClick={()=>setOriginalPreview(value=>Math.min(count,(value??1)+1))}><ChevronRight size={18}/></button>
    <button className="preview-fit" onClick={()=>{setPreviewZoom(1);setPreviewFit(value=>value==='page'?'width':'page');}}>{previewFit==='page'?'适合宽度':'整页显示'}</button>
    <button aria-label="缩小原页" disabled={previewZoom<=1} onClick={()=>setPreviewZoom(value=>Math.max(1,value-.25))}>−</button>
    <button aria-label="放大原页" disabled={previewZoom>=2.5} onClick={()=>setPreviewZoom(value=>Math.min(2.5,value+.25))}>+</button>
   </div>
   <div className="reader-preview-page" ref={previewScroll}><Suspense fallback={<Loading/>}>
    <PdfPage versionId={versionId} localFile={localFile} page={originalPreview} fit={previewFit} zoom={previewZoom} notes={[]} region={false} onRegion={()=>{}}/>
   </Suspense></div>
  </Dialog>}
  {selection&&!editor&&<div className="selection-toolbar reader-passage-toolbar" role="group" aria-label="选文操作">
   <div className="reader-passage-status" role="status"><Highlighter size={15} aria-hidden="true"/>
    {selection.status==='saved'?'已标为重点':selection.status==='saving'?'正在保存高亮…':'暂未保存高亮'}
    {selection.status==='error'&&<button className="text-button" onClick={()=>commitHighlight(selection)}>重试</button>}
    {selection.status==='saved'&&undoKey===selection.key&&savedHighlight(selection.key)?.revision===1&&!savedHighlight(selection.key)?.note&&
     <button className="text-button" onClick={()=>run(undoMark(selection.key))}><RotateCcw size={14}/>撤销划线</button>}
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
    }else{
     const task=await api<{id:string}>('/jobs','POST',{type:'ocr',version_id:versionId,start_page:start,end_page:end});
     setNasOcr(task.id);
    }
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
