import {useEffect,useRef,useState} from 'react';
import {Folder,FolderMinus,FolderPlus,ChevronRight,ArrowUp,ScanLine} from 'lucide-react';
import {api,askConfirm,notify} from './api';
import {Dialog} from './components';
import NavGlyph from './NavGlyph';

type Directory={id:string;name:string;path:string;display_path:string;recursive:boolean;available:boolean};
type Listing={path:string|null;display_path?:string;parent:string|null;directories:{path:string;display_path:string;name:string}[]};

export default function Directories({onScan}:{onScan:()=>void}){
 const [dirs,setDirs]=useState<Directory[]>();
 const [error,setError]=useState(''),[adding,setAdding]=useState(false),[busy,setBusy]=useState(false);
 const [listing,setListing]=useState<Listing>(),[manual,setManual]=useState(''),[name,setName]=useState(''),[recursive,setRecursive]=useState(true);
 const [browseError,setBrowseError]=useState(''),[formError,setFormError]=useState(''),[operation,setOperation]=useState('');
 const browseTicket=useRef(0);
 const refresh=async()=>{
  setError('');
  try{setDirs(await api<Directory[]>('/directories'));}
  catch(error){setError((error as Error).message);}
 };
 useEffect(()=>{void refresh();},[]);
 const browse=async(path?:string)=>{
  const ticket=++browseTicket.current;setBrowseError('');
  try{
   const data=await api<Listing>('/filesystem'+(path?'?path='+encodeURIComponent(path):''));
   if(ticket===browseTicket.current){setListing(data);setManual(data.path||'');}
  }catch(error){if(ticket===browseTicket.current)setBrowseError((error as Error).message);}
 };
 const open=()=>{setAdding(true);setName('');setManual('');setListing(undefined);setFormError('');setRecursive(true);void browse();};
 const close=()=>{if(!busy){browseTicket.current++;setAdding(false);}};
 const scan=async(id?:string)=>{
  if(operation)return;setOperation(id||'all');setError('');
  try{
   await api('/jobs','POST',{type:'scan',directory_id:id});
   notify(id?'此目录已加入扫描队列':'所有文档目录已加入扫描队列');onScan();
  }catch(error){setError((error as Error).message);}
  finally{setOperation('');}
 };
 const remove=async(d:Directory)=>{
  if(operation||!await askConfirm('移除扫描目录「'+d.name+'」？原文件、已导入图书和笔记都会保留。'))return;
  setOperation(d.id);setError('');
  try{await api('/directories/'+d.id,'DELETE');await refresh();notify('已移除扫描目录');}
  catch(error){setError((error as Error).message);}
  finally{setOperation('');}
 };
 return <section className="settings-block">
  <div className="settings-block-heading"><div><h3>文档目录 {dirs&&<span className="settings-count">{dirs.length}</span>}</h3><p>只读扫描，不移动或修改原书。</p></div>
   <button className="primary" onClick={open}><FolderPlus size={17} aria-hidden="true"/>添加文档目录</button></div>
  {error&&<div className="settings-error" role="alert">{error}{!dirs&&<button className="settings-text-action" onClick={()=>void refresh()}>重新加载目录</button>}</div>}
  {!dirs&&!error&&<p className="settings-hint" role="status">正在获取目录…</p>}
  {dirs?.length===0&&<p className="settings-empty">尚未添加文档目录。可以从已授权的 NAS 根目录中选择，也可以粘贴目录路径。</p>}
  {dirs?.map(d=><div className="settings-item settings-directory" key={d.id}>
   <NavGlyph icon={Folder} tone="shelves"/><div className="settings-item-copy"><h4>{d.name} <small className="settings-directory-status" data-available={d.available}>{d.available?'可访问':'暂不可访问'}</small></h4>
    <p>{d.display_path||d.path}</p><small>{d.recursive?'包含子目录':'仅当前层目录'}</small></div>
   <div className="settings-inline-actions">
    <button className="settings-action" disabled={!!operation||!d.available} onClick={()=>void scan(d.id)}>扫描此目录</button>
    <button className="settings-action settings-danger settings-icon-action" disabled={!!operation} aria-label={'移除目录：'+d.name} title="移除目录" onClick={()=>void remove(d)}><FolderMinus size={17} aria-hidden="true"/></button>
   </div>
  </div>)}
  <div className="settings-inline-actions settings-directory-actions">
   <button className="settings-action" disabled={!!operation||!dirs?.some(d=>d.available)} onClick={()=>void scan()}><ScanLine size={17} aria-hidden="true"/>扫描全部目录</button>
   <button className="settings-text-action" onClick={()=>{onScan();notify('已请求刷新书库显示');}}>刷新书库显示</button>
  </div>
  {adding&&<Dialog title="添加文档目录" onClose={close}>
   <div className="folder-browser"><div className="row"><button onClick={()=>void browse(listing?.parent||undefined)}><ArrowUp size={16}/>上一级</button><span className="file-path">{listing?.display_path||'已授权的 NAS 根目录'}</span></div>
    {browseError&&<p className="error" role="alert">{browseError}</p>}
    {listing?.directories.length===0&&<p className="muted">此目录没有可见子目录，可直接选择当前目录。</p>}
    {listing?.directories.map(d=><button className="folder-row" key={d.path} onClick={()=>void browse(d.path)}><Folder size={18}/><span>{d.name}</span><ChevronRight size={17}/></button>)}</div>
   <form onSubmit={async event=>{
    event.preventDefault();if(busy)return;setBusy(true);setFormError('');
    try{
     const d=await api<Directory>('/directories','POST',{path:manual,name,recursive});
     await refresh();
     setAdding(false);browseTicket.current++;
     try{await api('/jobs','POST',{type:'scan',directory_id:d.id});notify('文档目录已添加并开始扫描');onScan();}
     catch(error){setError('目录已添加，未能启动扫描。'+(error as Error).message);}
    }catch(error){setFormError((error as Error).message);}
    finally{setBusy(false);}
   }}>
    <label>选中的目录路径<input value={manual} onChange={event=>{browseTicket.current++;setManual(event.target.value);}} placeholder="选择上方目录，或粘贴 NAS 绝对路径" required/></label>
    <label>显示名称（可选）<input value={name} onChange={event=>setName(event.target.value)} placeholder="例如：理财、技术文档"/></label>
    <label className="checkbox-row"><input type="checkbox" checked={recursive} onChange={event=>setRecursive(event.target.checked)}/>包含所有子目录</label>
    <p className="muted fine">未显示的位置需先在飞牛应用设置中授权，并配置为文档根目录。移除扫描目录不会删除文件。</p>
    {formError&&<p className="error" role="alert">{formError}</p>}
    <button className="primary" disabled={busy||!manual}>{busy?'正在添加…':'添加并扫描'}</button>
   </form>
  </Dialog>}
 </section>;
}
