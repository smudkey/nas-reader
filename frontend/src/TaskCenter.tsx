import {useEffect,useState} from 'react';
import {api,notify,run,type Job} from './api';
import './taskCenter.css';

type Summary={total:number;queued:number;running:number;done:number;failed:number;cancelled:number};
type ImportResult={phase:'discovering'|'importing'|'covers'|'finished';added:number;unchanged:number;relinked:number;failed:number;skipped_directories:number;hashed?:number;quick_skips?:number;issues:{file:string;reason:string}[]};
type Task=Job&{created:string;updated:string;parent_id:string|null;book_title?:string;filename?:string;directory_name?:string;summary?:Summary;result?:ImportResult;strategy?:'incremental'|'full'|null};
type Page={items:Task[];total:number;page:number;pages:number;page_size:number;summary?:Summary};
type Center={latest_scan:Task|null;active_scan?:Task|null;latest_cover?:Task|null;archive:Page;active_archived:number};
const statuses:Record<string,string>={queued:'排队中',running:'处理中',done:'已完成',failed:'失败',cancelled:'已取消'};
const taskName=(job:Task)=>job.type==='scan'?'NAS 目录扫描':job.type==='covers'?'补提取图书封面':job.type==='ocr'?'PDF 文字识别':'原书结构整理';
const stamp=(value:string)=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{hour12:false}):'时间未知';};

// Poll serially, pause collapsed lists, and ignore responses from an older page.
function useTasks<T>(url:string,revision:string,enabled=true){
 const [data,setData]=useState<T>(),[error,setError]=useState(''),[loadedUrl,setLoadedUrl]=useState('');
 useEffect(()=>{
  let live=true,timer:ReturnType<typeof setTimeout>;
  setError('');
  const load=async()=>{
   try{const result=await api<T>(url);if(live){setData(result);setLoadedUrl(url);setError('');}}
   catch(error){if(live)setError(error instanceof Error?error.message:'任务暂未载入');}
   finally{if(live)timer=setTimeout(()=>void load(),4000);}
  };
  if(enabled)void load();
  return()=>{live=false;clearTimeout(timer);};
 },[url,revision,enabled]);
 return{data,error,loading:!data||loadedUrl!==url};
}

function Pager({page,pages,label,onPage}:{page:number;pages:number;label:string;onPage:(page:number)=>void}){
 if(pages<2)return null;
 return <nav className="task-pager" aria-label={label}><button disabled={page<=1} onClick={()=>onPage(page-1)}>上一页</button><span>第 {page} / {pages} 页</span><button disabled={page>=pages} onClick={()=>onPage(page+1)}>下一页</button></nav>;
}

type Actions={pending:string;onAction:(job:Task,action:'cancel'|'retry')=>Promise<void>;revision:string};
function TaskActions({job,pending,onAction}:{job:Task}&Pick<Actions,'pending'|'onAction'>){
 const active=['queued','running'].includes(job.status),childrenActive=!!job.summary&&(job.summary.queued+job.summary.running)>0;
 return <div className="row task-actions">{(active||childrenActive)&&<button disabled={!!pending} onClick={()=>run(onAction(job,'cancel'))}>{job.type==='scan'?active?'取消扫描及整理':'取消待处理整理':'取消任务'}</button>}{['failed','cancelled'].includes(job.status)&&<button disabled={!!pending} onClick={()=>run(onAction(job,'retry'))}>重试</button>}</div>;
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
 const phase=discovering?'查找文件中':job.status==='running'?(cover?'正在从原书提取':'正在核对与导入'):job.status==='done'&&warnings?'已完成，有项目需检查':statuses[job.status];
 return <>
  <p className="scan-progress">{phase}{discovering?` · 已发现 ${job.total} 个文件`:job.status==='queued'?'':` · ${job.progress} / ${job.total} ${cover?'本':'个文件'}`}</p>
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

function CoverTask({job,...actions}:{job:Task}&Actions){
 return <article className="scan-task" aria-label="封面提取任务"><header><div><h3>{taskName(job)}</h3><p className="task-meta"><time dateTime={job.created}>{stamp(job.created)}</time></p></div><TaskActions job={job} {...actions}/></header>
 <ImportProgress job={job}/>{job.detail&&<p className="error">{job.detail}</p>}</article>;
}

function ScanPhases({job}:{job:Task}){
 const current=job.status==='running'?(job.result?.phase==='discovering'?0:1):-1;
 const done=job.status==='done'?3:current===1||job.progress>0?1:0;
 return <ol className="scan-phases" aria-label="扫描阶段">
  {['发现文件','核对与导入','结果'].map((label,index)=><li key={label} data-state={index===current?'current':index<done?'complete':'waiting'}
   aria-current={index===current?'step':undefined}><span aria-hidden="true"/>{label}</li>)}
 </ol>;
}

function ScanCard({job,focus='archive',...actions}:{job:Task;focus?:'latest'|'active'|'archive'}&Actions){
 const [open,setOpen]=useState(false),summary=job.summary;
 const title=focus==='active'?'正在执行的扫描':focus==='latest'?'最近一次扫描':'历史目录扫描';
 const scope=job.directory_name||(job.version_id?'已移除的目录':'全部目录');
 const strategy=job.strategy==='full'?'完整校验':job.strategy==='incremental'?'增量扫描':'';
 return <article className="scan-task" aria-label={title}>
  <header><div><div className="scan-task-heading"><h3>{scope}</h3>{focus!=='archive'&&<span className="task-current">{focus==='active'?'执行中':'最近一次'}</span>}</div>
   <p className="task-meta">{strategy&&strategy+' · '}<time dateTime={job.created}>{stamp(job.created)}</time></p>
   </div><TaskActions job={job} {...actions}/></header>
  {focus!=='archive'&&<ScanPhases job={job}/>}
  <ImportProgress job={job}/>
  {job.detail&&<details className="task-reason"><summary>查看扫描原因</summary><pre>{job.detail}</pre></details>}
  <details className="scan-disclosure" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
   <summary><span>结构整理（{summary?.total||0}）</span>{summary&&summary.total>0&&<span className="task-summary">已完成 {summary.done}{summary.running>0&&` · 处理中 ${summary.running}`}{summary.queued>0&&` · 排队 ${summary.queued}`}{summary.failed>0&&` · 失败 ${summary.failed}`}{summary.cancelled>0&&` · 已取消 ${summary.cancelled}`}</span>}</summary>
   <ScanChildren job={job} open={open} {...actions}/>
  </details>
 </article>;
}

export default function TaskCenter({refreshVersion}:{refreshVersion:number}){
 const [archiveOpen,setArchiveOpen]=useState(false),[archivePage,setArchivePage]=useState(1),[changes,setChanges]=useState(0),[pending,setPending]=useState('');
 const revision=refreshVersion+':'+changes;
 const {data,error,loading}=useTasks<Center>(`/jobs/center?include_archive=${archiveOpen}&archive_page=${archivePage}`,revision);
 const onAction=async(job:Task,action:'cancel'|'retry')=>{
  if(pending)return;setPending(job.id);
  try{await api('/jobs/'+job.id+'/'+action,'POST');setChanges(value=>value+1);notify(action==='retry'?'任务已重新排队':'已请求取消任务');}
  finally{setPending('');}
 };
 const actions={pending,onAction,revision};
 const scans=[{job:data?.active_scan,focus:'active'},{job:data?.latest_scan,focus:'latest'}] as const;
 return <section className="task-center" aria-label="任务记录">
  {error&&<div className="row wrap"><p role="alert" className="error">{error}</p><button onClick={()=>setChanges(value=>value+1)}>重新载入任务</button></div>}
  {!data&&!error&&<p role="status" className="muted">正在载入任务…</p>}
  {scans.map(({job,focus})=>job&&<ScanCard key={job.id} job={job} focus={focus} {...actions}/>)}
  {data&&!data.latest_scan&&<p className="muted">暂无扫描任务。选择目录和扫描策略后即可开始。</p>}
  {data?.latest_cover&&<CoverTask key={data.latest_cover.id} job={data.latest_cover} {...actions}/>}
  <details className="task-archive" onToggle={event=>{if(event.target===event.currentTarget)setArchiveOpen(event.currentTarget.open);}}>
   <summary>归档任务{data&&`（${data.archive.total}）`}{!!data?.active_archived&&<span className="task-summary">{data.active_archived} 项仍在排队或处理中</span>}</summary>
   {archiveOpen&&<div className="task-archive-content" aria-label="归档任务列表">
    {loading&&!error&&<p className="muted fine" role="status">正在载入归档…</p>}
    {!loading&&data?.archive.total===0&&<p className="muted fine">暂无归档任务。</p>}
    {!loading&&data?.archive.items.map(job=>job.type==='scan'?<ScanCard key={job.id} job={job} {...actions}/>:job.type==='covers'?<CoverTask key={job.id} job={job} {...actions}/>:<JobLine key={job.id} job={job} {...actions}/>)}
    {data&&!loading&&<Pager page={data.archive.page} pages={data.archive.pages} label="归档任务分页" onPage={setArchivePage}/>}
   </div>}
  </details>
 </section>;
}
