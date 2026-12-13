import {useEffect,useState} from 'react';
import {ArrowLeft,FolderSearch,RefreshCw,Upload} from 'lucide-react';
import {api,notify,run} from './api';
import TaskCenter from './TaskCenter';

type TaskWindow = Window & {
 NasTaskWindow?:{postMessage:(command:string)=>void};
 webkit?:{messageHandlers?:{NasTaskWindow?:{postMessage:(command:string)=>void}}};
};
export type UploadBatch={total:number;processed:number;added:number;reused:number;archives:number;review:number;issues:{file:string;reason:string}[]};
type Strategy='incremental'|'full';
const strategies=[
 {id:'incremental',label:'增量扫描',description:'优先跳过没有变化的文件，适合日常更新。'},
 {id:'full',label:'完整校验',description:'逐一读取内容，适合迁盘、漏扫或文件异常时使用。'},
] as const;

export default function TaskPage({onUpload,uploading,uploadRevision,batch}:{onUpload:()=>void;uploading:string;uploadRevision:number;batch?:UploadBatch}){
 const [revision,setRevision]=useState(0),[scanning,setScanning]=useState(false);
 const [folders,setFolders]=useState<{id:string;name:string;available:boolean}[]>();
 const [folderError,setFolderError]=useState(''),[scope,setScope]=useState('');
 const [strategy,setStrategy]=useState<Strategy>('incremental');
 const nativeWindow=window as TaskWindow;
 const host=nativeWindow.NasTaskWindow??nativeWindow.webkit?.messageHandlers?.NasTaskWindow;
 const refresh=()=>setRevision(value=>value+1);
 const ready=!!folders?.some(folder=>folder.available&&(!scope||scope===folder.id))&&!folderError;
 useEffect(()=>{
  let live=true;
  void api<NonNullable<typeof folders>>('/directories').then(items=>{
   if(live){setFolders(items);setFolderError('');setScope(id=>items.some(item=>item.id===id&&item.available)?id:'');}
  }).catch(error=>{if(live)setFolderError(error.message);});
  return()=>{live=false;};
 },[revision]);
 const scan=async()=>{
  if(scanning||!ready)return;
  setScanning(true);
  try{
   const task=await api<{reused:boolean}>('/jobs','POST',{type:'scan',strategy,...(scope?{directory_id:scope}:{})});
   refresh();notify(task.reused?'已复用能覆盖此请求的扫描任务':strategy==='full'?'完整校验已排队':'增量扫描已排队');
  }
  finally{setScanning(false);}
 };
 return <main className="page task-center-page">
  {host?<button className="text-button task-back" onClick={()=>host.postMessage('close')}><ArrowLeft size={17} aria-hidden="true"/>返回手机设置</button>:
   <a className="task-back" href="#/settings/catalog"><ArrowLeft size={17} aria-hidden="true"/>返回目录与导入</a>}
  <div className="page-heading task-page-heading"><div><h1>书籍导入</h1><p className="muted">从 NAS 目录更新书库，或上传设备上的文件。</p></div>
  </div>
  <div className="import-workbench">
   <form className="scan-config" aria-labelledby="scan-source" onSubmit={event=>{event.preventDefault();run(scan());}}>
    <h2 id="scan-source"><FolderSearch size={19} aria-hidden="true"/>扫描 NAS 目录</h2>
    <p>检查已授权的位置，把新增或变化的文件收录到书库。</p>
    {folderError?<p role="alert" className="error">{folderError}</p>:folders?.length===0?<p>还没有扫描目录。{host?<button className="text-button" type="button" onClick={()=>host.postMessage('close')}>返回设置添加</button>:<a href="#/settings/catalog">前往设置添加</a>}</p>:
     <label className="task-scope">扫描范围<select value={scope} disabled={!folders||scanning} onChange={event=>setScope(event.target.value)}><option value="">{folders?'全部目录（'+folders.length+'）':'正在读取目录…'}</option>{folders?.map(folder=><option key={folder.id} value={folder.id} disabled={!folder.available}>{folder.name}{folder.available?'':' · 不可访问'}</option>)}</select></label>}
    <fieldset className="scan-modes" disabled={!ready||scanning}>
     <legend>扫描策略</legend>
     {strategies.map(item=><label key={item.id} className="scan-mode">
      <input type="radio" name="scan-strategy" value={item.id} checked={strategy===item.id} onChange={()=>setStrategy(item.id)}/>
      <span><strong>{item.label}</strong><small>{item.description}</small></span>
     </label>)}
    </fieldset>
    <div className="scan-launch"><button className="primary" type="submit" disabled={scanning||!ready}>{scanning?'正在提交…':'开始扫描'}</button><small>只读扫描，保留原书。</small></div>
   </form>
   <section className="upload-source" aria-labelledby="upload-source"><h2 id="upload-source"><Upload size={19} aria-hidden="true"/>上传文件</h2>
    <p>从本机选书，可批量上传。重复文件会复用书库里的记录。</p>
    <p className="upload-formats">PDF、EPUB、TXT、Markdown、ZIP</p>
    <button disabled={!!uploading} onClick={onUpload}>选择文件上传</button>
    {batch&&<div className="upload-batch" aria-label="本次上传">
     <h3>本次上传</h3>
     <p role="status">{uploading||`已处理 ${batch.processed} / ${batch.total} 个文件`}</p>
     {uploading&&<progress value={batch.processed} max={batch.total} aria-label="批量上传进度"/>}
     {!uploading&&<p>新增 {batch.added} · 复用 {batch.reused}{batch.archives?` · 归档 ${batch.archives}`:''} · 需检查 {batch.review}</p>}
     {!!batch.issues.length&&<details className="task-reason import-issues"><summary>查看上传问题</summary><ul>{batch.issues.map((item,index)=><li key={index}><strong>{item.file}</strong><span>{item.reason}</span></li>)}</ul>{batch.review>batch.issues.length&&<p>显示前 {batch.issues.length} 项。</p>}</details>}
    </div>}
   </section>
  </div>
  <div className="section-heading task-section-heading"><h2>处理进度</h2><button onClick={refresh}><RefreshCw size={16} aria-hidden="true"/>刷新进度</button></div>
  <TaskCenter refreshVersion={revision+uploadRevision}/>
 </main>;
}
