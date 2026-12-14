import {useEffect,useRef,useState} from 'react';
import {Download,Files,FileUp,Info} from 'lucide-react';
import {api,run} from './api';
import NavGlyph from './NavGlyph';
import './backupSettings.css';

type VersionProof={id:string;book_id:string|null;hash:string};
type Proof={schema:1;versions:VersionProof[]};
type Preview={plan:string;count:number;needs_review:number;examples:{duplicate:string;keep:string}[]};
type RestoreState={state:'checking'|'ready'|'applying'|'done'|'failed';detail?:string;books:number;reused:number;repaired_books:number;notes:number;shelves:number;progress:number};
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
 const [restoreId,setRestoreId]=useState(()=>sessionStorage.getItem('reader:restore')??'');
 const [preview,setPreview]=useState<RestoreState>(),[snapshot,setSnapshot]=useState(false);
 const [poll,setPoll]=useState(0);
 useEffect(()=>{void api('/restore/snapshot').then(value=>{if(value.available)setSnapshot(true);}).catch(()=>{});},[]);
 const remember=(id:string)=>{
  setRestoreId(id);
  if(id)sessionStorage.setItem('reader:restore',id);else sessionStorage.removeItem('reader:restore');
 };
 useEffect(()=>{
  if(!restoreId)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  const check=async()=>{
   try{
    const value=await api<RestoreState>('/restore/'+restoreId);
    if(!live)return;
    setPreview(value);
    if(value.state==='checking'||value.state==='applying'){timer=setTimeout(check,800);return;}
    setBusy(false);
    if(value.state==='ready')return;
    remember('');
    if(value.state==='failed'){setOperationError(value.detail||'恢复失败');return;}
    setMessage('恢复完成。新增 '+value.books+' 本，复用 '+value.reused+' 本，修复 '+value.repaired_books+' 条重复记录。');
    setSnapshot(true);onRefresh();
   }catch(e){
    if(!live)return;
    if((e as {status?:number}).status===404)remember('');
    setOperationError((e as Error).message);setBusy(false);
   }
  };
  setBusy(true);void check();
  return()=>{live=false;clearTimeout(timer);};
 },[restoreId,poll]);
 const decide=async(apply:boolean)=>{
  setBusy(true);setOperationError('');
  try{
   await api('/restore/'+restoreId+(apply?'/apply':''),apply?'POST':'DELETE');
   setPreview(undefined);
   if(apply)setPoll(n=>n+1);
   else{remember('');setBusy(false);}
  }catch(e){setOperationError((e as Error).message);setBusy(false);}
 };
 const read=async(file:File,repair:boolean)=>{
  if(busy)return;
  setBusy(true);setMessage('');setOperationError('');setPending(undefined);
  try{
   if(repair){
    const data:unknown=JSON.parse(await file.text());
    const proof=proofFrom(data),preview=await api<Preview>('/backup/duplicates/preview','POST',proof);
    if(preview.count)setPending({proof,preview});
    else setMessage(preview.needs_review?'没有能安全合并的条目。证据不足的条目保持原样。':'这份备份未匹配到可修复的重复书目。请确认选的是产生重复之前的原始备份。');
   }else{
    const body=new FormData();body.append('file',file);
    const value=await api<{attempt:string}>('/restore/preview','POST',body);
    setPreview(undefined);remember(value.attempt);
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
  <section className="settings-block settings-backup-export"><h3>导出书库数据（JSON）</h3>
  <p>JSON 包含图书资料、来源位置、书单、封面、笔记、进度及阅读统计。</p>
   <a className="backup-download primary" href={'/api/backup/download?attempt='+attempt} download aria-disabled={downloading||undefined}
    onClick={event=>{if(downloading)event.preventDefault();else setDownload({state:'waiting',percent:0});}}>
    <Download size={16} aria-hidden="true"/>{download?.state==='failed'?'重试下载 JSON 备份':'下载书库数据备份'}
   </a>
  {download&&<div className="backup-progress" data-state={download.state}>
   <div className="backup-progress-label"><span role="status">{downloadLabel[download.state]}</span><span>{download.percent}%</span></div>
   <progress aria-label="备份进度" max={100} value={download.percent}/>
   {download.state==='failed'&&<p className="error fine" role="alert">{download.detail}</p>}
   {download.state==='done'?<p className="muted fine">请在浏览器的下载列表中查看 JSON 文件。如果飞牛 App 内未保存，请用系统浏览器重试。</p>:
    download.state!=='failed'&&<p className="muted fine">生成完成后，浏览器会开始保存文件。</p>}
  </div>}
  <p className="settings-scope-note"><Info size={15} aria-hidden="true"/>JSON 包含公共书目和管理员个人记录，不含原书、账号密码或其他读者的个人记录。完整迁移请停服备份应用数据目录和原书。</p>
  </section>
  <section className="settings-block"><h3>从备份恢复与修复</h3>
  <div className="settings-item"><NavGlyph icon={FileUp} tone="library"/><div className="settings-item-copy"><h4>从备份合并恢复</h4><p>相同原文件会复用当前书目，保留现有文件和记录。</p></div>
   <button className="settings-action" disabled={busy||!!restoreId} onClick={()=>importInput.current?.click()}>选择备份文件</button></div>
  <div className="settings-item"><NavGlyph icon={Files} tone="shelves"/><div className="settings-item-copy"><h4>修复旧版重复书目</h4><p>选择当时导入的原始备份，先预览可安全合并的条目。</p></div>
   <button className="settings-action" disabled={busy||!!restoreId} onClick={()=>repairInput.current?.click()}>选择原始备份</button></div>
  {[{input:importInput,repair:false},{input:repairInput,repair:true}].map(({input,repair})=>
   <input key={String(repair)} hidden ref={input} type="file" accept=".json,application/json" onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)run(read(file,repair));
   }}/>)}
  {busy&&<p role="status">{preview?.state==='applying'?'正在保存恢复前快照并合并书库…':restoreId?'正在核对备份和书库…':'正在处理，请稍候…'}</p>}
  {restoreId&&preview?.state==='ready'&&<div aria-label="恢复预检">
   <p>预计新增 {preview.books} 本，复用 {preview.reused} 本，修复 {preview.repaired_books} 条重复书目。</p>
   <p>笔记净增 {preview.notes} 条，书单净增 {preview.shelves} 个，进度净增 {preview.progress} 条。</p>
   <p className="muted fine">尚未写入。确认后会保留最近一次恢复前的快照。备份不含原书，缺失文件请另行挂载。预检 15 分钟内有效。</p>
   <div className="row wrap"><button disabled={busy} className="primary" onClick={()=>decide(true)}>确认合并恢复</button>
    <button disabled={busy} onClick={()=>decide(false)}>取消恢复</button></div>
  </div>}
  {restoreId&&operationError&&<button onClick={()=>{setOperationError('');setPoll(n=>n+1);}}>重新查询恢复状态</button>}
  {snapshot&&<a href="/api/restore/previous" download>下载恢复前快照</a>}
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
