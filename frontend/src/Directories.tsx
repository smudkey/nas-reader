import {useEffect,useRef,useState} from 'react';
import {Folder,FolderMinus,FolderSearch,CircleCheck,CircleAlert,Upload,Plus,Ellipsis,RefreshCw,ChevronRight,ArrowUp,ScanLine} from 'lucide-react';
import {api,askConfirm,notify} from './api';
import {Dialog} from './components';
import './directories.css';
import {desktop} from './desktop';
import type {UploadTools} from './TaskPage';
import type {ScanState} from './TaskCenter';

type Directory={id:string;name:string;path:string;display_path:string;recursive:boolean;available:boolean;last_scan?:{updated:string;added:number|null}};
type Root=Pick<Directory,'path'|'display_path'>;
type DirectoryRow=Directory | (Root & {id:null;name:string;recursive:true;last_scan?:never});
type Listing={path:string|null;display_path?:string;parent:string|null;directories:{path:string;display_path:string;name:string}[]};

const folderName=(path:string)=>path.split(/[\\/]/).filter(Boolean).at(-1)||path;

function within(path:string,parent:string){
 const prefix=parent.replace(/[\\/]$/,'');
 return path.startsWith(prefix+'/')||path.startsWith(prefix+'\\');
}

type DirectoryProps={
 onScan:(job?:string,page?:number)=>void;onRefresh:()=>void;roots?:Root[];
 upload:UploadTools;scans:ScanState[];revision:number;standalone?:boolean;
};
function lastTime(iso:string){
 const date=new Date(iso),today=new Date(),yesterday=new Date();
 yesterday.setDate(today.getDate()-1);
 const day=date.toDateString()===today.toDateString()?'今天':date.toDateString()===yesterday.toDateString()?'昨天':date.toLocaleDateString('zh-CN');
 return day+' '+date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
}

export default function Directories({onScan,roots,onRefresh,upload,scans,revision,standalone}:DirectoryProps){
 const [dirs,setDirs]=useState<Directory[]>();
 const [error,setError]=useState(''),[adding,setAdding]=useState(false);
 const [operation,setOperation]=useState('');
 const [initialPath,setInitialPath]=useState<string>();
 const [options,setOptions]=useState<DirectoryRow>();
 // A configured mount is only a suggestion. Never register it on page load,
 // include it in scheduled scans, or replace a user's narrower selection.
 const candidates:DirectoryRow[]=dirs?(roots??[])
  .filter(root=>!dirs.some(d=>d.path===root.path||within(d.path,root.path)||d.recursive&&within(root.path,d.path)))
  .map(root=>({...root,id:null,name:folderName(root.display_path),recursive:true})):[];
 const rows=[...(dirs??[]),...candidates];
 const open=(path?:string)=>{setInitialPath(path);setAdding(true);};
 useEffect(()=>{
  if(!desktop||!upload.pickedFolder||!dirs)return;
  open(upload.pickedFolder);upload.consumeFolder?.();
 },[upload.pickedFolder,dirs]);
 const add=async()=>{
  if(!desktop)return open();
  try{
   const folder=await desktop.pickDirectory();
   if(folder?.error)setError(folder.error);
   if(folder?.path)open(folder.path);
  }catch{setError('无法选择本机文件夹');}
 };
 const request=useRef<AbortController|null>(null);
 const refresh=async()=>{
  request.current?.abort();
  const controller=new AbortController();request.current=controller;
  setError('');
  try{
   const data=await api<Directory[]>('/directories','GET',undefined,controller.signal);
   if(!controller.signal.aborted)setDirs(data);
  }catch(error){if(!controller.signal.aborted)setError((error as Error).message);}
 };
 useEffect(()=>{void refresh();return()=>request.current?.abort();},[revision]);
 const scan=async(id?:string,added=false,strategy='incremental',root?:Root)=>{
  if(operation)return;setOperation(id||'all');setError('');
  try{
   if(root){
    const saved=await api<Directory&{existing?:boolean}>('/directories','POST',{path:root.path,recursive:true});
    id=saved.id;added=!saved.existing;
    await refresh();
   }
   const task=await api<{id:string;reused:boolean}>('/jobs','POST',{type:'scan',directory_id:id,strategy});
   notify(task.reused?'已定位到队列中的扫描任务':added?'已添加目录，扫描已排队':strategy==='full'?'完整校验已排队':'扫描已排队');
   onScan(task.id);
  }catch(error){setError((added?'目录已保存，扫描未启动。':'')+(error as Error).message);}
  finally{setOperation('');}
 };
 const remove=async(d:Directory)=>{
  if(operation||!await askConfirm('移除扫描目录「'+d.name+'」？原文件、已导入图书和笔记都会保留。'))return;
  setOperation(d.id);setError('');
  try{await api('/directories/'+d.id,'DELETE');await refresh();notify('已移除扫描目录');}
  catch(error){setError((error as Error).message);}
  finally{setOperation('');}
 };
 return <>
  <header className="catalog-title">
   {standalone?<h1>书籍导入</h1>:<h2 id="settings-heading-catalog" tabIndex={-1}>{desktop?'文件夹与任务':'目录与导入'}</h2>}
   {desktop?<button className="primary" disabled={!dirs||!!operation} onClick={()=>void add()}><Plus size={17}/>添加文件夹</button>:<div><button disabled={!!upload.uploading} onClick={upload.onUpload} aria-label={desktop?"导入图书":"上传图书"}><Upload size={16}/><span>{desktop?"导入":"上传"}<span className="wide-label">图书</span></span></button>
   <button className="primary" onClick={()=>void add()} disabled={!dirs||!!operation}><Plus size={17}/>添加目录</button></div>}
  </header>
  <section className="directory-settings catalog-card" aria-label="文档目录">
   <header className="catalog-head">
    <h3>文档目录 {dirs&&<span className="catalog-count">{rows.length}</span>}</h3>
    {!!dirs?.length&&<button className="catalog-link" disabled={!!operation||!dirs.some(d=>d.available)||scans.some(s=>!s.directory_id)} onClick={()=>void scan()}><ScanLine size={16}/>{candidates.length?'扫描已添加目录':'扫描全部'}</button>}
   </header>
  {error&&<div className="settings-error" role="alert">{error}<button className="settings-text-action" onClick={()=>void refresh()}>重新加载目录</button></div>}
  {!dirs&&!error&&<p className="settings-hint" role="status">正在获取目录…</p>}
  {dirs&&roots&&!rows.length&&<p className="settings-hint">{desktop?'点「添加文件夹」选择电脑中的图书文件夹。扫描只读取原书。':'请在飞牛应用配置中填写文档根目录，并给 NAS 书库授予读取权限。'}</p>}
  {!!rows.length&&<div className="catalog-dir labels" aria-hidden="true"><span>目录名称与路径</span><span>扫描范围</span><span>最近完成</span><span>操作</span></div>}
  {rows.map((d,index)=>{
   const running=d.id!==null&&(scans.find(s=>s.directory_id===d.id)??scans.find(s=>!s.directory_id));
   return <div className="catalog-dir" key={d.path}>
    <div className="dir-main">
     <svg className="folder-art" viewBox="0 0 48 44" aria-hidden="true">
      <path fill={index%2?'#4184cf':'#e99331'} d="M2 10Q2 6 6 6H18L23 11H40Q44 11 44 15V37H2Z"/>
      <rect x="9" y="11" width="27" height="25" rx="2" fill="#f9faff" transform="rotate(-7 24 22)"/>
      <path fill={index%2?'#83bcfa':'#ffd574'} d="M2 19H19L24 15H43Q47 15 46 20L43 36Q42 39 39 39H6Q2 39 2 35Z"/>
      <path fill={index%2?'#639feb':'#ffb841'} d="M2 25H45L43 36Q42 39 39 39H6Q2 39 2 35Z"/>
      <path d="M29 32H37" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"/>
     </svg>
     <div><h4>{d.id===null?<button className="root-browse" onClick={()=>open(d.path)} disabled={!!operation}>{d.name}</button>:d.name}
      {d.id===null?<small className="root-pending">待添加</small>:<small data-available={d.available}>{d.available?<><CircleCheck size={14}/>可访问</>:<><CircleAlert size={14}/>不可访问</>}</small>}</h4>
     <p className="directory-path">{d.display_path||d.path}</p></div>
    </div>
    <div className="dir-scope">{d.recursive?'包含子目录':'仅当前目录'}</div>
    <div className="dir-last">{d.last_scan?<><span>上次完成：</span>{lastTime(d.last_scan.updated)}
     {d.last_scan.added!=null&&<small>{d.last_scan.added?'新增 '+d.last_scan.added+' 本':'无新增'}</small>}</>:d.id===null?'尚未扫描':'暂无完成记录'}</div>
    <div className="dir-actions">
     {running?<button className="view-scan" onClick={()=>onScan(running.id,running.page)}>查看进度</button>:
      <button disabled={!!operation||d.id!==null&&!d.available}
       onClick={()=>void (d.id===null?scan(undefined,false,'incremental',d):scan(d.id))}>立即扫描</button>}
     <button className="catalog-more" disabled={!!operation} aria-label={d.name+'目录选项'} onClick={()=>setOptions(d)}><Ellipsis size={19}/></button>
    </div>
   </div>;
  })}
  {!!candidates.length&&<p className="root-note">首次扫描会添加该根目录并包含子目录。只扫描部分文件夹，请点「…」选择子目录。</p>}
  {options&&<Dialog dismissOnBackdrop title={options.name} className="catalog-dialog" onClose={()=>setOptions(undefined)}>
   <p className="directory-path">{options.display_path||options.path}</p>
   <div className="dir-menu">
    <button onClick={()=>{setOptions(undefined);open(options.path);}}><Folder size={17}/>{options.id===null?'选择子目录或调整扫描范围':'浏览子目录'}</button>
    {options.id!==null&&<button disabled={!options.available} onClick={()=>{setOptions(undefined);void scan(options.id,false,'full');}}><FolderSearch size={17}/>完整校验此目录</button>}
    <button onClick={()=>{setOptions(undefined);onRefresh();}}><RefreshCw size={17}/>刷新目录与书库</button>
    {options.id!==null&&<button className="dir-remove" onClick={()=>{setOptions(undefined);void remove(options);}}><FolderMinus size={17}/>移除目录</button>}
   </div>
  </Dialog>}
  {adding&&dirs&&<DirectoryPicker initialPath={initialPath} existing={dirs} onClose={()=>setAdding(false)} onScan={async(id,added)=>{
   setAdding(false);if(added)await refresh();await scan(id,added);
  }}/>}
 </section></>;
}

type PickerProps={initialPath?:string;existing:Directory[];onClose:()=>void;onScan:(id:string,added:boolean)=>Promise<void>};

function DirectoryPicker({initialPath,existing,onClose,onScan}:PickerProps){
 const [listing,setListing]=useState<Listing>(),[loading,setLoading]=useState(true);
 const [manual,setManual]=useState(false),[draft,setDraft]=useState('');
 const [name,setName]=useState(''),[recursive,setRecursive]=useState(true);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [failed,setFailed]=useState(false);
 const pending=useRef<AbortController|null>(null);
 const listRef=useRef<HTMLDivElement>(null);
 const path=listing?.display_path||listing?.path||'';
 const selected=listing?.path;
 const duplicate=existing.find(item=>item.path===selected&&!manual);
 const parentScope=existing.find(d=>d.recursive&&within(path,d.display_path||d.path));
 const ready=!!selected&&!manual&&!loading&&!failed&&!busy;
 async function browse(target?:string){
  pending.current?.abort();
  const request=new AbortController();pending.current=request;
  setLoading(true);setError('');setFailed(false);
  try{
   const next=await api<Listing>('/filesystem'+(target?'?path='+encodeURIComponent(target):''),'GET',undefined,request.signal);
   if(request.signal.aborted)return;
   setListing(next);setManual(false);setName('');
   if(listRef.current)listRef.current.scrollTop=0;
  }catch(e){
   if(!request.signal.aborted){setError((e as Error).message);setFailed(true);}
  }finally{if(!request.signal.aborted)setLoading(false);}
 }
 useEffect(()=>{void browse(initialPath);return()=>pending.current?.abort();},[initialPath]);
 const editPath=()=>{
  setError('');setFailed(false);setDraft(path);setManual(!manual);
 };
 const confirm=async()=>{
  if(!ready||!selected)return;
  setBusy(true);setError('');
  try{
   if(duplicate){await onScan(duplicate.id,false);return;}
   // The display path is for people. Submit the exact canonical selection returned by the server.
   const saved=await api<Directory&{existing?:boolean}>('/directories','POST',{path:selected,name:name.trim(),recursive});
   await onScan(saved.id,!saved.existing);
  }catch(e){setError((e as Error).message);setBusy(false);}
 };
 async function pickFolder(){
  if(!desktop||busy)return;
  setBusy(true);setError('');
  try{
   const folder=await desktop.pickDirectory();
   if(folder?.error)setError(folder.error);
   if(folder?.path){setManual(false);await browse(folder.path);}
  }catch{setError('无法选择文件夹，请检查本机访问权限。');}
  finally{setBusy(false);}
 }
 return <Dialog title="添加文档目录" className="directory-picker" onClose={()=>{if(!busy)onClose();}}>
  <div className="dp-scroll">
   <div className="dp-tools">
    {desktop&&<button type="button" className="primary" disabled={loading||busy} onClick={()=>void pickFolder()}><FolderSearch size={17}/>选择本机文件夹</button>}
    <button type="button" disabled={loading||busy||manual||!selected&&!failed} onClick={()=>void browse()}><Folder size={17}/>根目录</button>
    {selected&&!manual&&listing?.parent&&<button type="button" disabled={loading||busy} onClick={()=>void browse(listing.parent!)}><ArrowUp size={16}/>上一级</button>}
    <button type="button" disabled={busy||loading} onClick={editPath}>{manual?'返回浏览':'粘贴路径'}</button>
   </div>
   {manual?<form className="dp-manual" onSubmit={event=>{event.preventDefault();if(draft.trim()&&!loading)void browse(draft.trim());}}>
    <label htmlFor="dp-input">{desktop?'本机目录路径':'NAS 目录路径'}</label>
    <div><input autoFocus id="dp-input" disabled={loading} value={draft} onChange={e=>{setDraft(e.target.value);setError('');}} placeholder={desktop?'已选择文件夹的完整路径':'/vol1/1000/图书'} required/>
    <button type="submit" disabled={!draft.trim()||loading}>{loading?'定位中…':'定位目录'}</button></div>
    <small>粘贴已授权目录的完整路径，定位成功后再确认扫描范围。</small>
   </form>:<>
    <div className="dp-browser" aria-busy={loading}>
     {loading?<p role="status">正在读取目录…</p>:<>
      <div className="dp-location" data-selected={!!selected&&!failed} aria-live="polite">
       <Folder size={21} aria-hidden="true"/>
       <div><small>{selected?(failed?'上次浏览的位置':'已选目录'):'浏览位置'}</small>
       <strong className="directory-path">{path||(desktop?'已选择的本机目录':'NAS 根目录')}</strong></div>
      </div>
      <div className="dp-entries" ref={listRef}>
       {listing?.directories.map(d=><button type="button" className="folder-row" key={d.path} disabled={busy} onClick={()=>void browse(d.path)}>
        <Folder size={19} aria-hidden="true"/><span>{selected?d.name:d.display_path||d.name}</span>
        {existing.some(row=>row.path===d.path)&&<small>已添加</small>}<ChevronRight size={17} aria-hidden="true"/>
       </button>)}
       {!failed&&listing?.directories.length===0&&<p>{selected?'没有可见的子目录，可直接扫描此目录。':desktop?'请选择本机文件夹，确认扫描范围后添加。':'未找到可访问的根目录，请检查应用配置和读取授权。'}</p>}
      </div>
     </>}
    </div>
    {!selected&&!error&&!loading&&<p className="dp-tip">点击文件夹进入，选择根目录或其中的子目录。</p>}
    {selected&&!failed&&!loading&&(duplicate?<p className="dp-tip">已添加为「{duplicate.name}」，{duplicate.recursive?'包含所有子目录':'仅扫描当前目录'}。可直接重新扫描。</p>:<>
     {parentScope&&<p className="dp-tip">「{parentScope.name}」已包含此位置，可按需单独添加。</p>}
     <label className="dp-name">显示名称（可选）<input value={name} disabled={busy} maxLength={100} placeholder={folderName(path)} onChange={e=>setName(e.target.value)}/></label>
     <label className="dp-check"><input type="checkbox" checked={recursive} disabled={busy} onChange={e=>setRecursive(e.target.checked)}/>包含所有子目录</label>
    </>)}
   </>}
   {error&&<p role="alert" className="error">{error}</p>}
   <details className="dp-help"><summary>找不到需要的文件夹？</summary>
    {desktop?'通过「选择本机文件夹」授予访问权限。外接磁盘需先连接电脑。':'在飞牛应用配置中设置「文档根目录」，再到「授权目录」为 NAS 书库授予该目录及子目录的读取权限。'}</details>
  </div>
  <footer><button disabled={busy} onClick={onClose}>取消</button>
   <button className="primary" disabled={!ready} onClick={()=>void confirm()}>{busy?'正在提交…':duplicate?'重新扫描':'添加并扫描'}</button></footer>
 </Dialog>;
}
