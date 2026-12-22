import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ChevronLeft,ChevronRight,ChevronDown,FolderPlus,FilePlus2,PanelLeft,Plus,Search,LibraryBig} from 'lucide-react';
import {go,notify} from './api';
import {desktop} from './desktop';
import MessageCenter from './MessageCenter';
import {useMenuDismiss} from './useMenuDismiss';

type Props={
 messageScope:string;catalogView:boolean;admin:boolean; hash:string; title:string; reading:boolean; busy:boolean;
 importFiles:()=>void; addFolder:()=>void; addShelf:()=>void; refresh:()=>void; drop:(files:File[])=>void;
};
type NavigationState={canGoBack:boolean;canGoForward:boolean};
const routes:Record<string,string>={library:'/library',notes:'/notes',statistics:'/statistics',settings:'/settings',
 shelves:'/shelves',wishlist:'/wishlist',catalog:'/settings/catalog',backup:'/settings/backup'};
const inDialog=()=>!!document.querySelector('dialog[open]');
const compactQuery='(max-width:970px)';

// Keep query, filters and paging in their own workspace, even when the input is in the window toolbar.
export function ToolbarSearch({children}:{children:ReactNode}){
 const [host,setHost]=useState<HTMLElement|null>(null);
 useLayoutEffect(()=>{if(desktop)setHost(document.getElementById('desk-search'));},[]);
 return host?createPortal(children,host):<>{children}</>;
}

export default function DesktopBar(props:Props){
 const {hash,admin,reading,busy,title}=props;
 const [hidden,setHidden]=useState(()=>localStorage.getItem('shuxiang:sidebar')==='hidden');
 const [compact,setCompact]=useState(()=>matchMedia(compactQuery).matches);
 const [overlay,setOverlay]=useState(false);
 const collapsed=compact?!overlay:hidden;
 const [dragging,setDragging]=useState(false);
 const [modal,setModal]=useState(false);
 const [adding,setAdding]=useState(false);
 const addMenu=useMenuDismiss(adding,()=>setAdding(false));
 const toggle=useRef<HTMLButtonElement>(null);
 const [query,setQuery]=useState('');
 const nav=(window as Window & {navigation?:NavigationState}).navigation;
 const back=!!nav?.canGoBack,forward=!!nav?.canGoForward;
 const mac=desktop?.platform==='darwin';
 const section=hash.split(/[/?]/)[1];
 const local=['library','shelves','notes'].includes(section);
 const showAdd=admin&&(section==='library'&&hash.split('?')[0]!=='/library/removed'||section==='shelves');
 useEffect(()=>{
  const media=matchMedia(compactQuery);
  const resize=()=>{setCompact(media.matches);setOverlay(false);};
  media.addEventListener('change',resize);
  const observer=new MutationObserver(records=>{
   if(records.some(r=>r.target instanceof HTMLDialogElement||[...r.addedNodes,...r.removedNodes].some(n=>n instanceof HTMLDialogElement)))setModal(inDialog());
  });
  observer.observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true,childList:true});
  return ()=>{media.removeEventListener('change',resize);observer.disconnect();desktop?.state({active:false});};
 },[]);
 useEffect(()=>{setOverlay(false);setAdding(false);setQuery('');},[hash]);
 useLayoutEffect(()=>{
  const el=document.documentElement;
  el.dataset.sidebar=collapsed?'hidden':compact?'overlay':'visible';
  const main=document.querySelector<HTMLElement>('.main-content');
  if(main)main.inert=overlay;
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&!inDialog()&&!e.defaultPrevented){setOverlay(false);toggle.current?.focus();}
  };
  if(overlay){
   document.addEventListener('keydown',key);
   document.querySelector<HTMLElement>('.sidebar [aria-current=page],.sidebar a')?.focus();
  }
  return ()=>{delete el.dataset.sidebar;if(main)main.inert=false;document.removeEventListener('keydown',key);};
 },[collapsed,compact,overlay,reading]);
 const command=(id:string)=>{
  if(inDialog()||reading)return;
  setAdding(false);
  if(id==='back'&&back)history.back();
  if(id==='forward'&&forward)history.forward();
  if(id==='sidebar'){
   if(compact)setOverlay(!overlay);
   else{localStorage.setItem('shuxiang:sidebar',hidden?'visible':'hidden');setHidden(!hidden);}
   return;
  }
  setOverlay(false);
  if(id==='shelf')props.addShelf();
  if(id==='folder'&&admin)props.addFolder();
  if(id==='search'){
   const input=document.querySelector<HTMLInputElement>('#desk-search input,.desk-bar input[type=search]');
   input?.focus();input?.select();
  }
  if(id==='refresh'){props.refresh();notify('正在刷新书库');}
  if(routes[id])go(routes[id]);
 };
 useEffect(()=>desktop?.subscribe(command));
 useEffect(()=>{
  desktop?.state({active:!modal&&!reading,reading:reading&&!modal,admin:admin&&!busy,sidebar:true,search:true,back,forward,refresh:true,
   libraryView:props.catalogView});
 },[modal,admin,busy,reading,back,forward,hash,section,props.catalogView]);
 useEffect(()=>{
  const allow=()=>admin&&!busy&&!reading&&!inDialog();
  const over=(e:DragEvent)=>{
   if(!e.dataTransfer?.types.includes('Files')||inDialog())return;
   e.preventDefault();e.dataTransfer.dropEffect=allow()?'copy':'none';setDragging(allow());
  };
  const leave=(e:DragEvent)=>{if(!e.relatedTarget)setDragging(false);};
  const drop=(e:DragEvent)=>{
   setDragging(false);
   if(!e.dataTransfer?.types.includes('Files')||inDialog())return;
   e.preventDefault();
   if(allow())props.drop(Array.from(e.dataTransfer.files));
  };
  window.addEventListener('dragover',over);window.addEventListener('dragleave',leave);window.addEventListener('drop',drop);
  return ()=>{window.removeEventListener('dragover',over);window.removeEventListener('dragleave',leave);window.removeEventListener('drop',drop);};
 });
 if(reading)return null;
 const mod=mac?'⌘':'Ctrl+';
 return <>
  <header className="desk-bar" aria-label="书库工具栏">
   <button ref={toggle} aria-label="切换侧边栏" title="切换侧边栏" aria-expanded={!collapsed} onClick={()=>command('sidebar')}><PanelLeft/></button>
   <button title="后退" aria-label="后退" disabled={!back} onClick={()=>command('back')}><ChevronLeft/></button>
   <button title="前进" aria-label="前进" disabled={!forward} onClick={()=>command('forward')}><ChevronRight/></button>
   <strong title={title}>{title}</strong>
   {showAdd&&<div className="desk-actions">
    <button ref={addMenu.trigger} aria-expanded={adding} aria-label="添加图书" disabled={busy}
     onClick={()=>{setOverlay(false);setAdding(!adding);}}><Plus/>添加<ChevronDown/></button>
    {adding&&<div className="desk-add-menu" ref={addMenu.panel} role="group" aria-label="添加到书库">
     <button onClick={()=>{setAdding(false);props.importFiles();}}><FilePlus2/><span>导入文件<small>复制到书库，保留原文件</small></span><kbd>{mod}O</kbd></button>
     <button onClick={()=>command('folder')}><FolderPlus/><span>扫描文件夹<small>从原位置读取，不复制文件</small></span><kbd>{mac?'⇧⌘O':'Ctrl+Shift+O'}</kbd></button>
     <button onClick={()=>command('shelf')}><LibraryBig/><span>新建书单</span><kbd>{mod}N</kbd></button>
    </div>}
   </div>}
   <MessageCenter key={props.messageScope} scope={props.messageScope} admin={admin} home={section==='library'}/>
   <div id="desk-search" role="search" title={'查找 ('+mod+'F)'}>
    {!local&&<form onSubmit={e=>{e.preventDefault();go('/library?view=all&find='+encodeURIComponent(query.trim()));}}>
     <Search/><input type="search" value={query} aria-label="搜索整个书库" placeholder="搜索书库" maxLength={150}
      onKeyDown={e=>{if(e.key==='Escape'){setQuery('');e.currentTarget.blur();}}} onChange={e=>setQuery(e.target.value)}/>
    </form>}
   </div>
  </header>
  {overlay&&<button className="desk-scrim" aria-label="收起侧边栏" onClick={()=>{setOverlay(false);toggle.current?.focus();}}/>}
  {dragging&&<div className="desk-drop"><LibraryBig size={38}/>松开以导入图书</div>}
 </>;
}