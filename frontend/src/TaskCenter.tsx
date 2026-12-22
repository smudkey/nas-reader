import {desktop} from './desktop';
import {useEffect,useState,useRef,type ReactNode} from 'react';
import {Archive,CircleAlert,Wrench,FolderSearch,Image,ListChecks,RefreshCw,ScanText,Upload} from 'lucide-react';
import {Dialog} from './components';
import {BackgroundStatus,type Background} from './BackgroundPolicy';
import MaintenanceTools from './MaintenanceTools';
import type {UploadTools,UploadBatch} from './TaskPage';
import {api,notify,run,type Job} from './api';

type Summary={total:number;queued:number;running:number;done:number;failed:number;cancelled:number};
type ImportResult={discovered?:number;phase:'discovering'|'importing'|'covers'|'finished';added:number;unchanged:number;relinked:number;failed:number;skipped_directories:number;hashed?:number;quick_skips?:number;issues:{file:string;reason:string}[]};
type Task=Job&{batch?:UploadBatch;created:string;updated:string;parent_id:string|null;book_title?:string;filename?:string;directory_name?:string;display_path?:string;summary?:Summary;result?:ImportResult;strategy?:'incremental'|'full'|null};
type Page={items:Task[];total:number;page:number;pages:number;page_size:number;summary?:Summary};
type Center={background?:Background;active:Page&{running:number;queued:number};archive:Page;scans:ScanState[];attention_count:number;latest_scan_id:string|null};
export type UploadState={uploading:string;batch?:UploadBatch;recentUploads:UploadBatch[]};
const statuses:Record<string,string>={queued:'排队中',running:'运行中',done:'已完成',failed:'失败',cancelled:'已取消'};
const taskName=(job:Task)=>job.type==='scan'?(desktop?'本机目录扫描':'NAS 目录扫描'):job.type==='covers'?'补齐缺失封面':job.type==='ocr'?'PDF 文字识别':'原书结构整理';
const stamp=(value:string)=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{hour12:false}):'时间未知';};

// Poll serially, pause collapsed lists, and ignore responses from an older page.
function useTasks<T>(url:string,revision:string,enabled=true,locate=''){
 const [updated,setUpdated]=useState(0);
 const [data,setData]=useState<T>(),[error,setError]=useState(''),[loadedUrl,setLoadedUrl]=useState('');
 useEffect(()=>{
  if(!enabled)return;
  let timer:ReturnType<typeof setTimeout>,controller:AbortController|undefined;
  setError('');
  let target=locate;
  const load=async()=>{
   if(document.hidden)return;
   let delay=4000;
   const request=new AbortController();
   controller=request;
   try{
    const path=target?url+'&locate='+encodeURIComponent(target):url;
    const result=await api<T>(path,'GET',undefined,request.signal);
    target='';
    const center=result as Partial<Center>;
    if(center.active&&(!center.active.total&&center.background?.index_percent==null||center.background?.paused))delay=30000;
    if(!request.signal.aborted){setUpdated(Date.now());setData(result);setLoadedUrl(url);setError('');}
   }catch(error){if(!request.signal.aborted)setError(error instanceof Error?error.message:'任务暂未载入');}
   finally{if(!request.signal.aborted)timer=setTimeout(()=>void load(),delay);}
  };
  const stop=()=>{controller?.abort();clearTimeout(timer);};
  const visible=()=>{stop();if(!document.hidden)void load();};
  document.addEventListener('visibilitychange',visible);
  void load();
  return()=>{stop();document.removeEventListener('visibilitychange',visible);};
 },[url,revision,enabled]);
 return{data,error,updated,loading:!data||loadedUrl!==url};
}

function Pager({page,pages,label,onPage}:{page:number;pages:number;label:string;onPage:(page:number)=>void}){
 if(pages<2)return null;
 return <nav className="task-pager" aria-label={label}><button disabled={page<=1} onClick={()=>onPage(page-1)}>上一页</button><span>第 {page} / {pages} 页</span><button disabled={page>=pages} onClick={()=>onPage(page+1)}>下一页</button></nav>;
}

type Actions={pending:string;onAction:(job:Task,action:'cancel'|'retry'|'review')=>Promise<void>;revision:string};
function TaskActions({job,pending,onAction}:{job:Task}&Pick<Actions,'pending'|'onAction'>){
 const active=['queued','running'].includes(job.status),childrenActive=!!job.summary&&(job.summary.queued+job.summary.running)>0;
 return <div className="row task-actions">{(active||childrenActive)&&<button disabled={!!pending} onClick={()=>run(onAction(job,'cancel'))}>{job.type==='scan'?active?'取消扫描及整理':'取消待处理整理':'取消任务'}</button>}{!childrenActive&&['failed','cancelled'].includes(job.status)&&<button disabled={!!pending} onClick={()=>run(onAction(job,'retry'))}>重试</button>}</div>;
}

function JobLine({job,...actions}:{job:Task}&Actions){
 return <div className="task-child"><div><strong>{job.book_title||job.filename||taskName(job)}</strong><p className="task-meta">{taskName(job)} · {statuses[job.status]||job.status} · {job.progress} / {job.total} {job.type==='ocr'?'页':'项'}</p>{job.filename&&job.filename!==job.book_title&&<p className="task-filename">{job.filename}</p>}{job.status==='running'&&<progress value={job.progress} max={Math.max(1,job.total)} aria-label="任务进度"/>}{job.detail&&<details className="task-reason"><summary>查看原因</summary><pre>{job.detail}</pre></details>}</div><TaskActions job={job} {...actions}/></div>;
}

function ScanChildren({job,open,...actions}:{job:Task;open:boolean}&Actions){
 const [page,setPage]=useState(1);
 const {data,error,loading}=useTasks<Page>(`/jobs/${job.id}/children?page=${page}`,actions.revision,open);
 if(!open)return null;
 return <div className="task-children" aria-label="扫描结构整理明细">{error&&<p role="alert" className="error">{error}</p>}{loading&&!error&&<p className="muted fine" role="status">正在载入整理明细…</p>}{!loading&&data?.total===0&&<p className="muted fine">本次扫描没有新增结构整理任务。已整理的文件会复用现有结果。</p>}{!loading&&data?.items.map(child=><JobLine key={child.id} job={child} {...actions}/>)}{data&&!loading&&<Pager page={data.page} pages={data.pages} label="结构整理明细分页" onPage={setPage}/>}</div>;
}

function ImportProgress({job}:{job:Task}){
 const result=job.result,cover=job.type==='covers',discovering=job.status==='running'&&result?.phase==='discovering';
 const warnings=(result?.failed??0)+(result?.skipped_directories??0);
 const phase=discovering?'正在统计可导入文件':job.status==='running'?(cover?'正在从原书提取':'正在核对与导入'):job.status==='done'&&warnings?'已完成，有项目需检查':statuses[job.status];
 return <>
  <p className="scan-progress">{phase}{discovering?` · 已发现 ${result.discovered??job.total} 个文件`:job.status==='queued'?'':` · ${job.progress} / ${job.total} ${cover?'本':'个文件'}`}</p>
  {job.status==='running'&&<progress value={discovering?undefined:job.progress} max={Math.max(1,job.total)} aria-label={cover?'封面提取进度':'目录扫描进度'}/>}
  {result&&!discovering&&<dl className="import-results">
   <div><dt>{cover?'补齐封面':'新增文件'}</dt><dd>{result.added}</dd></div>
   <div><dt>{cover?'无需更新':'已收录，跳过'}</dt><dd>{result.unchanged}</dd></div>
   {!cover&&<div><dt>重新关联</dt><dd>{result.relinked}</dd></div>}
   <div><dt>{cover?'未能提取':'需检查'}</dt><dd>{warnings}</dd></div>
  </dl>}
  {!cover&&!discovering&&result?.hashed!==undefined&&<p className="scan-verification">内容校验 {result.hashed} · 快速跳过 {result.quick_skips??0}</p>}
  {!!result?.issues.length&&<details className="task-reason import-issues"><summary>查看未处理项目</summary><ul>{result.issues.map((item,index)=><li key={index}><strong>{item.file}</strong><span>{item.reason}</span></li>)}</ul>{warnings>result.issues.length&&<p className="muted fine">显示前 {result.issues.length} 项。</p>}</details>}
 </>;
}

function TaskRow({job,onReview,...actions}:{job:Task;onReview:boolean}&Actions){
 const [open,setOpen]=useState(false);
 const scan=job.type==='scan',cover=job.type==='covers',summary=job.summary;
 const childActive=!!summary&&(summary.running+summary.queued)>0;
 const processing=childActive&&!['queued','running'].includes(job.status);
 const active=job.status==='running'||!!summary?.running;
 const queued=!active&&(job.status==='queued'||childActive);
 const issues=(job.result?.failed||0)+(job.result?.skipped_directories||0)+(summary?.failed||0);
 const status=active?'running':queued?'queued':job.status;
 const state=status==='done'&&issues?'需检查':statuses[status]||status;
 const discovering=scan&&job.result?.phase==='discovering'&&job.status==='running';
 const total=processing?summary!.total:job.total;
 const done=processing?total-summary!.running-summary!.queued:job.progress;
 const unit=processing?'项':scan?'个文件':cover?'本':job.type==='ocr'?'页':'项';
 const progress=discovering?'已发现 '+(job.result?.discovered??total)+' 个文件':total?done+' / '+total+' '+unit:'';
 const title=scan?(job.directory_name||(job.version_id?'已移除的目录':'全部目录')):cover?taskName(job):job.book_title||job.filename||taskName(job);
 const kind=processing?'结构整理':discovering?'统计可导入文件':scan?job.strategy==='full'?'完整校验':'增量扫描':taskName(job);
 const Icon=scan?FolderSearch:cover?Image:job.type==='ocr'?ScanText:ListChecks;
 const result=job.result;
 const summaryText=processing&&scan?'文件 '+job.progress+' / '+job.total:result&&!discovering?(cover?'补齐 ':'新增 ')+result.added+' 本 · 跳过 '+result.unchanged+' 本':'';
 const pageRange=job.type==='ocr'&&job.end_page?'第 '+(job.start_page||1)+'–'+job.end_page+' 页':'';
 const name=title===kind?title:title+' · '+kind;
 const retry=job.status==='failed'||job.status==='cancelled'||onReview&&!!result&&(result.failed+result.skipped_directories)>0;
 return <article className="task-record" data-job={job.id} data-state={state==='需检查'?'failed':status} aria-label={name+' · '+state}>
  <div className="task-line">
   <span className="task-symbol" data-icon={job.type}><Icon size={20} aria-hidden="true"/></span>
   <div className="task-label"><strong>{name}</strong><span className="task-badge">{state}</span>
    {active&&!!total&&!discovering&&<b>{Math.min(100,Math.floor(done/total*100))}%</b>}
   </div>
   {active&&<progress value={discovering||!total?undefined:done} max={Math.max(1,total)} aria-label={title+'处理进度'}/>}
   <div className="task-caption"><span>{active?progress||'正在准备…':queued?[pageRange,stamp(job.created)].filter(Boolean).join(' · '):stamp(job.updated)}</span>
    <span>{issues?issues+' 项需检查':summaryText||(!active&&!queued?progress:'')}</span></div>
   <div className="task-buttons">
    <button className="catalog-link" onClick={()=>setOpen(true)}>{onReview?'查看原因':active||queued?'详情':'查看报告'}</button>
    {retry&&<button disabled={!!actions.pending} onClick={()=>run(actions.onAction(job,'retry'))}>{scan&&job.strategy==='full'?'重新校验':'重试'}</button>}
   </div>
  </div>
  {open&&<Dialog title={name} className="catalog-dialog task-report" onClose={()=>setOpen(false)}>
   {job.display_path&&<p>{job.display_path}</p>}
   <p>{state} · {stamp(job.created)} 创建</p>
   {(scan||cover)?<ImportProgress job={job}/>:<p>{[pageRange,progress].filter(Boolean).join(' · ')}</p>}
   {job.filename&&job.filename!==title&&<p className="task-filename">{job.filename}</p>}
   {job.detail&&<p className="task-detail-message">{job.detail}</p>}
   {scan&&!!summary?.total&&<>
    <p className="task-summary">结构整理：已完成 {summary.done} · 处理中 {summary.running} · 排队 {summary.queued} · 失败 {summary.failed} · 已取消 {summary.cancelled}</p>
    <ScanChildren job={job} open {...actions}/>
   </>}
   <footer>
    {onReview&&<button disabled={!!actions.pending} onClick={()=>run(actions.onAction(job,'review'))}>标记已处理</button>}
    <TaskActions job={job} {...actions}/>
    <button onClick={()=>setOpen(false)}>关闭</button>
   </footer>
  </Dialog>}
 </article>;
}

function UploadRow({batch,uploading,retry,review}:{batch:UploadBatch;uploading?:string;retry?:()=>void;review?:ReactNode}){
 return <article className="task-record" data-state={uploading?'running':batch.review?'failed':'done'}>
  <div className="task-line">
   <span className="task-symbol"><Upload size={18} aria-hidden="true"/></span>
   <div className="task-label"><strong>{desktop?'导入图书':'上传图书'} · {batch.total} 个文件</strong><span className="task-badge">{uploading?(desktop?'导入中':'上传中'):batch.review?'需检查':'已完成'}</span></div>
   {uploading&&<progress value={batch.processed} max={batch.total} aria-label="批量上传进度"/>}
   <div className="task-caption">{uploading||<>新增 {batch.added} · 复用 {batch.reused}{batch.archives?' · 归档 '+batch.archives:''} · 需检查 {batch.review} · {stamp(batch.started)}</>}</div>
  </div>
  {!!batch.review&&<details className="task-reason import-issues"><summary>{desktop?'查看跳过的文件和导入问题':'查看上传问题'}</summary>
   <ul>{batch.issues.map((item,index)=><li key={index}><strong>{item.file}</strong><span>{item.reason}</span></li>)}</ul>
   {batch.review>batch.issues.length&&<p>仅列出前 {batch.issues.length} 项。</p>}
   <div className="task-buttons">{review}{retry&&<button onClick={retry}>重新选择文件</button>}</div>
  </details>}
 </article>;
}

export type ScanState={directory_id:string|null;id:string;page:number};
type Props={
 upload:UploadTools;target?:{id?:string;page:number};onScans:(scans:ScanState[],latest:string|null)=>void;onRefresh:()=>void;
 initialDirectory:string|null;jump:boolean;
};
const tabs=[
 {name:'任务队列',icon:ListChecks},{name:'待处理',icon:CircleAlert},
 {name:'历史归档',icon:Archive},{name:'维护工具',icon:Wrench},
];

export default function TaskCenter({target,upload,onScans,onRefresh,initialDirectory,jump}:Props){
 const [directory,setDirectory]=useState(initialDirectory);
 const [tab,setTab]=useState(initialDirectory?3:0),[archivePage,setArchivePage]=useState(1);
 const [filter,setFilter]=useState('all');
 const [activePage,setActivePage]=useState(1),[changes,setChanges]=useState(0),[pending,setPending]=useState('');
 const [focus,setFocus]=useState('');
 const region=useRef<HTMLElement>(null);
 const {uploading,batch,recentUploads,uploadRevision}=upload;
 const revision=uploadRevision+':'+changes;
 const attention=tab===1,history=tab===2;
 const params=new URLSearchParams({include_archive:String(history),include_attention:String(attention),
  archive_status:history?filter:'all',archive_page:String(history||attention?archivePage:1),active_page:String(activePage)});
 const {data,error,loading,updated}=useTasks<Center>('/jobs/overview?'+params,revision,true,focus);
 const refresh=()=>setChanges(value=>value+1);
 function select(index:number){
  setTab(index);setArchivePage(1);setFocus('');
  if(index!==3)setDirectory(null);
  if(!index)setActivePage(1);
 }
 function queue(id?:string,page=1){
  select(0);setActivePage(page);setFocus(id||'');refresh();
  requestAnimationFrame(()=>region.current?.scrollIntoView({block:'nearest'}));
 }
 useEffect(()=>{if(target)queue(target.id,target.page);},[target]);
 useEffect(()=>{if(uploading)select(0);},[batch?.started]);
 useEffect(()=>{if(jump)region.current?.scrollIntoView({block:'start'});},[]);
 const onAction=async(job:Task,action:'cancel'|'retry'|'review')=>{
  if(pending)return;setPending(job.id);
  try{
   const result=await api<{id?:string;reused?:boolean}>('/jobs/'+job.id+'/'+action,'POST');
   if(action==='retry')queue(result.id||job.parent_id||job.id);
   else refresh();
   notify(action==='retry'?result.reused?'任务已在队列中':'任务已重新排队':action==='review'?'已处理，报告保留在历史归档':'已请求取消任务');
  }finally{setPending('');}
 };
 useEffect(()=>{
  if(!data||loading)return;
  onScans(data.scans,data.latest_scan_id);
  setActivePage(data.active.page);
  if(history||attention)setArchivePage(data.archive.page);
  if(focus){
   if(data.active.page!==activePage)return;
   const row=Array.from(region.current?.querySelectorAll<HTMLElement>('[data-job]')||[]).find(r=>r.dataset.job===focus);
   if(row){
    row.scrollIntoView({block:'nearest'});
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)row.animate?.([{backgroundColor:'#e7f0ff'},{backgroundColor:'transparent'}],{duration:1500});
   }
   setFocus('');
  }
 },[data,loading]);
 const actions={pending,onAction,revision};
 const count=(data?.active.total||0)+Number(!!uploading)+Number(data?.background?.index_percent!=null);
 const warnings=(data?.attention_count||0)+recentUploads.filter(item=>item.review>0).length;
 const local=recentUploads.filter(item=>attention?item.review>0:filter==='all'||filter==='done');
 const counts=[count,warnings];
 return <section ref={region} className="task-center catalog-card" aria-label="导入与维护">
  <header className="catalog-head">
   <h3>导入与维护</h3>
   <div>{!!updated&&!error&&<small>更新于 {new Date(updated).toLocaleTimeString('zh-CN',{hour12:false})}</small>}
    <button className="task-refresh catalog-more" onClick={()=>{refresh();onRefresh();}} aria-label="刷新进度" title="刷新进度"><RefreshCw size={16}/></button>
   </div>
  </header>
  <div className="import-tabs" role="group" aria-label="任务分类">
   {tabs.map(({name,icon:Icon},index)=><button key={name} aria-pressed={index===tab} onClick={()=>select(index)}>
    <Icon size={17}/>{name}{!!counts[index]&&<span className="catalog-count" title={String(counts[index])}>{counts[index]>99?'99+':counts[index]}</span>}
   </button>)}
  </div>
  {error&&<p role="alert" className="error">{error} <button onClick={refresh}>重新载入任务</button></p>}
  {loading&&!error&&tab!==3&&<p role="status" className="muted">正在载入任务…</p>}
  {tab===0&&<>
   {data?.background&&<BackgroundStatus data={data.background}/>}
   {uploading&&batch&&<UploadRow uploading={uploading} batch={batch}/>}
   {data&&!loading&&<>
    {!count&&!error&&<p className="task-quiet">暂无运行或排队中的任务。</p>}
    {data.active.items.map(job=><TaskRow key={job.id} job={job} onReview={false} {...actions}/>)}
    <Pager page={data.active.page} pages={data.active.pages} label="当前任务分页" onPage={setActivePage}/>
   </>}
  </>}
  {(history||attention)&&<div className="task-archive-content">
   {history&&<div className="catalog-filter">
    <span>{!loading&&data?'共 '+(data.archive.total+local.length)+' 条记录':''}</span>
    <select aria-label="按状态筛选" value={filter} onChange={e=>{setFilter(e.target.value);setArchivePage(1);}}>
     <option value="all">全部状态</option><option value="done">已完成</option><option value="failed">失败</option><option value="cancelled">已取消</option>
    </select>
   </div>}
   {archivePage===1&&!!local.length&&<>
    <h4>本次会话未写入书库的上传记录</h4>
    {local.map(item=><UploadRow batch={item} key={item.started} retry={upload.onUpload}/>)}
    <h4>{desktop?'本机':'NAS'} 任务记录</h4>
   </>}
   {!loading&&data&&<>
    {!data.archive.total&&!local.length&&<p className="task-quiet">{attention?'暂无待处理问题。':'暂无符合条件的归档记录。'}</p>}
    {data.archive.items.map(job=>job.batch?<UploadRow key={job.id} batch={job.batch} retry={upload.onUpload}
     review={attention?<button disabled={!!pending} onClick={()=>run(onAction(job,'review'))}>标记已处理</button>:null}/>:
     <TaskRow key={job.id} job={job} onReview={attention} {...actions}/>)}
    <Pager page={data.archive.page} pages={data.archive.pages} label={attention?'待处理任务分页':'归档任务分页'} onPage={setArchivePage}/>
   </>}
  </div>}
  {tab===3&&<MaintenanceTools refresh={refresh} directory={directory} onStart={queue}/>}
 </section>;
}
