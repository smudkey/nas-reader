import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {BookOpen,Check,ChevronLeft,ChevronRight,CircleUserRound,DatabaseBackup,FolderOpen,Image,Info,LayoutGrid,List,ListChecks,LogOut,PanelsTopLeft} from 'lucide-react';
import ReleaseInformation from './ReleaseInformation';
import BackupSettings from './BackupSettings';
import Directories from './Directories';
import NavGlyph,{type NavTone} from './NavGlyph';
import {api,askConfirm,notify,type Book} from './api';
import {readLibraryView,saveLibraryView} from './libraryView';
import './settingsLayout.css';

const categories=[
 {id:'appearance',title:'阅读与显示',summary:'默认视图、排版入口',description:'调整书库的浏览方式，找到阅读器里的排版选项。',icon:PanelsTopLeft,tone:'library'},
 {id:'catalog',title:'目录与导入',summary:'文档目录、任务、封面',description:'指定从哪里读书、查看导入任务，或为已有书籍补齐封面。',icon:FolderOpen,tone:'shelves'},
 {id:'backup',title:'备份与恢复',summary:'下载、合并、重复书目修复',description:'下载书库数据、合并旧备份，或修复历史重复书目。',icon:DatabaseBackup,tone:'stats'},
 {id:'about',title:'账户与关于',summary:'管理员、版本、隐私',description:'查看当前账户、应用版本和数据保存方式。',icon:CircleUserRound,tone:'notes'},
] as const satisfies readonly {id:string;title:string;summary:string;description:string;icon:typeof BookOpen;tone:NavTone}[];
const root='#/settings';

function SettingRow({icon,tone,title,children,action}:{icon:typeof BookOpen;tone:NavTone;title:string;children:ReactNode;action:ReactNode}){
 return <div className="settings-item"><NavGlyph icon={icon} tone={tone}/><div className="settings-item-copy"><h4>{title}</h4><p>{children}</p></div>{action}</div>;
}

function Appearance({books}:{books:Book[]}){
 const [view,setView]=useState(()=>readLibraryView('grid'));
 const latest=useMemo(()=>{
  let choice:{id:string;vid:string;updated:string}|undefined;
  for(const book of books){
   if(book.removed||!book.progress||choice&&choice.updated>=book.progress.updated)continue;
   const version=book.versions.find(version=>version.available&&version.id===book.progress?.version_id)
    ??book.versions.find(version=>version.available);
   if(version)choice={id:book.id,vid:version.id,updated:book.progress.updated};
  }
  return choice;
 },[books]);
 return <>
  <section className="settings-block"><h3>书库视图</h3>
   <fieldset className="settings-view"><legend>全部图书默认视图</legend><div className="settings-view-choices">
    {([{id:'grid',label:'封面缩略图',icon:LayoutGrid},{id:'list',label:'图书列表',icon:List}] as const).map(({id,label,icon:Icon})=><label key={id}>
     <input type="radio" name="settings-library-view" value={id} checked={view===id} onChange={()=>{setView(id);saveLibraryView(id);}}/>
     <Icon size={18} aria-hidden="true"/><span>{label}</span>{view===id&&<Check size={17} aria-hidden="true"/>}
    </label>)}
   </div><p className="settings-hint"><Info size={15} aria-hidden="true"/>只保存在当前浏览器，可随时切换。</p></fieldset>
  </section>
  <section className="settings-block"><h3>阅读器设置</h3>
   <SettingRow icon={BookOpen} tone="library" title="排版与背景" action={<a className="settings-action" href={latest?'#/read/'+latest.id+'/'+latest.vid:'#/library/reading'}>{latest?'打开最近阅读':'查看在读图书'}</a>}>
    打开一本书，从阅读器的齿轮入口调整字号、背景、单双栏和翻页手势。
   </SettingRow>
   <p className="settings-hint">阅读器中支持同步的排版偏好保存在 NAS。</p>
  </section>
 </>;
}

type CatalogConfig={library_roots:string[];library_display_roots?:string[];data_dir:string};
function Catalog({onRefresh}:{onRefresh:()=>void}){
 const [config,setConfig]=useState<CatalogConfig>();
 const [configError,setConfigError]=useState('');
 const [starting,setStarting]=useState(false),[queued,setQueued]=useState(false);
 const [coverError,setCoverError]=useState('');
 useEffect(()=>{
  let live=true;
  void api<CatalogConfig>('/config').then(value=>{if(live)setConfig(value);}).catch(error=>{if(live)setConfigError(error.message);});
  return()=>{live=false;};
 },[]);
 const recover=async()=>{
  if(starting)return;
  setStarting(true);setCoverError('');
  try{
   const result=await api<{reused:boolean}>('/jobs','POST',{type:'covers'});
   setQueued(true);notify(result.reused?'缺失封面提取任务正在队列中':'已排队提取缺失封面');
  }catch(error){setCoverError((error as Error).message);}
  finally{setStarting(false);}
 };
 return <>
  <Directories onScan={onRefresh}/>
  <section className="settings-block"><h3>导入与封面维护</h3>
   <SettingRow icon={ListChecks} tone="library" title="书籍导入" action={<a className="settings-action" href="#/settings/tasks">{queued?'查看封面任务':'查看任务'}</a>}>
    查看上传、扫描及结构整理的进度和历史。
   </SettingRow>
   <SettingRow icon={Image} tone="notes" title="补齐缺失封面" action={<button className="settings-action" disabled={starting} onClick={()=>void recover()}>{starting?'正在提交…':'补齐封面'}</button>}>
    只处理缺封面的 PDF 和 EPUB，保留已经设置的封面。
   </SettingRow>
   {coverError&&<p className="settings-error" role="alert">{coverError}</p>}
   <details className="settings-disclosure"><summary>查看目录授权与数据位置</summary>
    {config?<dl><div><dt>已授权的 NAS 根目录</dt><dd>{(config.library_display_roots||config.library_roots).join('、')||'尚未授权'}</dd></div><div><dt>应用数据目录</dt><dd>{config.data_dir}</dd></div></dl>:
     configError?<p className="settings-error" role="alert">{configError}</p>:<p role="status">正在获取目录信息…</p>}
    <p>添加新的根目录须先在飞牛应用设置中配置并授权。</p>
   </details>
  </section>
 </>;
}

function Account({onLogout}:{onLogout:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const logout=async()=>{
  if(busy||!await askConfirm('退出登录？书库和阅读记录会保留。'))return;
  setBusy(true);setError('');
  try{await api('/auth/logout','POST');onLogout();}
  catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <>
  <section className="settings-block"><h3>当前账户</h3>
   <SettingRow icon={CircleUserRound} tone="notes" title="管理员" action={<button className="settings-action settings-danger" disabled={busy} onClick={()=>void logout()}><LogOut size={16} aria-hidden="true"/>{busy?'正在退出…':'退出登录'}</button>}>当前版本使用个人管理员账户。</SettingRow>
   {error&&<p className="settings-error" role="alert">{error}</p>}
  </section>
  <section className="settings-block"><h3>关于 NAS 书库</h3><ReleaseInformation/>
   <details className="settings-disclosure"><summary>添加到主屏幕</summary><p>在支持的浏览器中使用「安装」或「添加到主屏幕」。完整 PWA 能力需要 HTTPS。</p></details>
   <a className="settings-text-action" href="https://github.com/smudkey/nas-reader" target="_blank" rel="noreferrer">项目源码和使用文档</a>
  </section>
 </>;
}

export default function Settings({route,books,onRefresh,onLogout}:{route?:string;books:Book[];onRefresh:()=>void;onLogout:()=>void}){
 const detail=categories.find(category=>category.id===route);
 const current=detail??categories[0];
 const [visited,setVisited]=useState(()=>new Set([current.id]));
 const previous=useRef(route);
 const workspace=useRef<HTMLElement>(null);
 useEffect(()=>{
  setVisited(visited=>visited.has(current.id)?visited:new Set([...visited,current.id]));
 },[current.id]);
 useEffect(()=>{
  if(previous.current===route)return;
  const former=previous.current;previous.current=route;
  window.scrollTo(0,0);
  const element=detail?workspace.current?.querySelector<HTMLElement>('#settings-panel-'+detail.id+' h2')
   :categories.some(category=>category.id===former)?workspace.current?.querySelector<HTMLElement>('#settings-link-'+former)
   :workspace.current?.querySelector<HTMLElement>('#settings-title');
  element?.focus({preventScroll:true});
 },[route,detail]);
 return <section className="settings-workspace" ref={workspace} data-detail={!!detail} aria-label="设置">
  <header className="settings-page-heading"><h1 id="settings-title" tabIndex={-1}>设置</h1><p>管理书库视图、导入来源与备份。</p></header>
  <div className="settings-layout">
   <nav className="settings-categories" aria-label="设置分类">
    <p>设置分类</p>{categories.map(({id,title,summary,icon,tone})=><a id={'settings-link-'+id} key={id} href={root+'/'+id} aria-current={current.id===id?'page':undefined}>
     <NavGlyph icon={icon} tone={tone}/><span><strong>{title}</strong><small>{summary}</small></span><ChevronRight size={16} aria-hidden="true"/>
    </a>)}
   </nav>
   <div className="settings-content-area">
    <a className="settings-mobile-back" href={root}><ChevronLeft size={17} aria-hidden="true"/>设置</a>
    {categories.filter(({id})=>current.id===id||visited.has(id)).map(({id,title,description,icon,tone})=>
     <article className="settings-category-panel" id={'settings-panel-'+id} key={id} hidden={current.id!==id} aria-labelledby={'settings-heading-'+id}>
      <header className="settings-panel-heading"><NavGlyph icon={icon} tone={tone}/><div><h2 id={'settings-heading-'+id} tabIndex={-1}>{title}</h2><p>{description}</p></div></header>
      <div className="settings-panel-body">{id==='appearance'?<Appearance books={books}/>:id==='catalog'?<Catalog onRefresh={onRefresh}/>:id==='backup'?<BackupSettings onRefresh={onRefresh}/>:<Account onLogout={onLogout}/>}</div>
     </article>)}
   </div>
  </div>
 </section>;
}
