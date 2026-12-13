import {useEffect,useRef,useState} from 'react';
import {Download,Files,FileUp,Info} from 'lucide-react';
import {api,askConfirm,run} from './api';
import NavGlyph from './NavGlyph';
import './backupSettings.css';

type VersionProof={id:string;book_id:string|null;hash:string};
type Proof={schema:1;versions:VersionProof[]};
type Preview={plan:string;count:number;needs_review:number;examples:{duplicate:string;keep:string}[]};
type DownloadState={state:'waiting'|'preparing'|'sending'|'done'|'failed';percent:number;detail?:string};
const downloadLabel={waiting:'正在启动备份…',preparing:'正在生成备份…',sending:'正在发送备份…',done:'NAS 已发送备份',failed:'备份失败'};
// getRandomValues is also available on HTTP NAS addresses.
const newAttempt=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');

function proofFrom(value:unknown):Proof {
 const data=value as {schema?:unknown;tables?:{versions?:unknown}};
 if(data?.schema!==1||!Array.isArray(data.tables?.versions))throw new Error('请选择造成重复的那份原始书库 JSON 备份。');
 return {schema:1,versions:data.tables.versions.map(row=>{
  if(!row||typeof row.id!=='string'||(typeof row.book_id!=='string'&&row.book_id!==null)||typeof row.hash!=='string')
   throw new Error('这份备份缺少原文件标识，无法核对重复书目。');
  return {id:row.id,book_id:row.book_id,hash:row.hash};
 })};
}

export default function BackupSettings({onRefresh}:{onRefresh:()=>void}){
 const importInput=useRef<HTMLInputElement>(null),repairInput=useRef<HTMLInputElement>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[operationError,setOperationError]=useState('');
 const [attempt,setAttempt]=useState(newAttempt),[download,setDownload]=useState<DownloadState>();
 const downloading=!!download&&download.state!=='done'&&download.state!=='failed';
 const [pending,setPending]=useState<{proof:Proof;preview:Preview}>();
 useEffect(()=>{
  if(!downloading)return;
  let closed=false,timer:ReturnType<typeof setTimeout>|undefined,last=0,started=false;
  const deadline=Date.now()+15000;
  const finish=(status:DownloadState)=>{setDownload(status);setAttempt(newAttempt());};
  const poll=async()=>{
   try{
    const status=await api<DownloadState>('/backup/download/status?attempt='+attempt);
    if(closed)return;
    if(status.state==='waiting'){
     if(started)throw new Error('NAS 已丢失本次备份的状态。请先检查下载列表，然后重试。');
     if(Date.now()>deadline)throw new Error('NAS 未收到备份下载请求。如果在飞牛 App 内打开，请改用系统浏览器重试。');
    }else{
     started=true;last=status.percent;
     if(status.state==='done'||status.state==='failed'){finish(status);return;}
     setDownload(status);
    }
    timer=setTimeout(()=>void poll(),500);
   }catch(error){
    if(!closed)finish({state:'failed',percent:last,detail:error instanceof Error?error.message:'无法查询备份进度，请重试。'});
   }
  };
  void poll();
  return ()=>{closed=true;clearTimeout(timer);};
 },[attempt,downloading]);
 const read=async(file:File,repair:boolean)=>{
  if(busy)return;
  setBusy(true);setMessage('');setOperationError('');setPending(undefined);
  try{
   const data:unknown=JSON.parse(await file.text());
   if(repair){
    const proof=proofFrom(data),preview=await api<Preview>('/backup/duplicates/preview','POST',proof);
    if(preview.count)setPending({proof,preview});
    else setMessage(preview.needs_review?'没有能安全合并的条目。证据不足的条目保持原样。':'这份备份未匹配到可修复的重复书目。请确认选的是产生重复之前的原始备份。');
   }else{
    if(!await askConfirm('将备份合并到当前书库？相同原文件会复用当前书目；现有文件和记录会保留。'))return;
    const result=await api<{matched_books:number;repaired_books:number}>('/restore','POST',data);
    onRefresh();
    setMessage(`已合并恢复。复用 ${result.matched_books} 个现有书目，修复 ${result.repaired_books} 条旧重复记录。`);
   }
  }catch(error){setOperationError((error as Error).message);}
  finally{setBusy(false);}
 };
 const repair=async()=>{
  if(!pending||busy)return;
  setBusy(true);setOperationError('');
  try{
   const result=await api<{merged:number;needs_review:number}>('/backup/duplicates/repair','POST',{...pending.proof,plan:pending.preview.plan});
   setPending(undefined);onRefresh();
   setMessage(`已修复 ${result.merged} 条重复书目。${result.needs_review?`另有 ${result.needs_review} 条需核对，未修改。`:''}`);
  }catch(error){setOperationError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <>
  <section className="settings-block settings-backup-export"><h3>导出完整备份</h3>
  <p>JSON 包含图书资料、来源位置、书单、封面、笔记、进度及阅读统计。</p>
   <a className="backup-download primary" href={'/api/backup/download?attempt='+attempt} download aria-disabled={downloading||undefined}
    onClick={event=>{if(downloading)event.preventDefault();else setDownload({state:'waiting',percent:0});}}>
    <Download size={16} aria-hidden="true"/>{download?.state==='failed'?'重试下载 JSON 备份':'下载完整 JSON 备份'}
   </a>
  {download&&<div className="backup-progress" data-state={download.state}>
   <div className="backup-progress-label"><span role="status">{downloadLabel[download.state]}</span><span>{download.percent}%</span></div>
   <progress aria-label="备份进度" max={100} value={download.percent}/>
   {download.state==='failed'&&<p className="error fine" role="alert">{download.detail}</p>}
   {download.state==='done'?<p className="muted fine">请在浏览器的下载列表中查看 JSON 文件。如果飞牛 App 内未保存，请用系统浏览器重试。</p>:
    download.state!=='failed'&&<p className="muted fine">生成完成后，浏览器会开始保存文件。</p>}
  </div>}
  <p className="settings-scope-note"><Info size={15} aria-hidden="true"/>备份不包含原书文件或登录密码，请另行备份原书。</p>
  </section>
  <section className="settings-block"><h3>从备份恢复与修复</h3>
  <div className="settings-item"><NavGlyph icon={FileUp} tone="library"/><div className="settings-item-copy"><h4>从备份合并恢复</h4><p>相同原文件会复用当前书目，保留现有文件和记录。</p></div>
   <button className="settings-action" disabled={busy} onClick={()=>importInput.current?.click()}>选择备份文件</button></div>
  <div className="settings-item"><NavGlyph icon={Files} tone="shelves"/><div className="settings-item-copy"><h4>修复旧版重复书目</h4><p>选择当时导入的原始备份，先预览可安全合并的条目。</p></div>
   <button className="settings-action" disabled={busy} onClick={()=>repairInput.current?.click()}>选择原始备份</button></div>
  {[{input:importInput,repair:false},{input:repairInput,repair:true}].map(({input,repair})=>
   <input key={String(repair)} hidden ref={input} type="file" accept=".json,application/json" onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)run(read(file,repair));
   }}/>)}
  {busy&&<p role="status">正在处理，请稍候…</p>}
  {operationError&&<p className="settings-error" role="alert">{operationError}</p>}
  {message&&<p role="status">{message}</p>}
  {pending&&<div aria-label="重复书目修复预览">
   <p role="status">找到 {pending.preview.count} 条可安全合并的重复书目。{pending.preview.needs_review?`另有 ${pending.preview.needs_review} 条需核对，将保持原样。`:''}</p>
   <ul aria-label="修复示例">{pending.preview.examples.map(({duplicate,keep},i)=><li key={i}>{duplicate} → {keep}</li>)}</ul>
   <div className="row wrap"><button className="primary" disabled={busy} onClick={()=>run(repair())}>合并 {pending.preview.count} 条重复书目</button>
    <button disabled={busy} onClick={()=>setPending(undefined)}>取消</button></div>
  </div>}
 </section></>;
}
