import {useRef,useState} from 'react';
import {api,askConfirm,notify,run,saveFile} from './api';

type VersionProof={id:string;book_id:string|null;hash:string};
type Proof={schema:1;versions:VersionProof[]};
type Preview={plan:string;count:number;needs_review:number;examples:{duplicate:string;keep:string}[]};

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
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [pending,setPending]=useState<{proof:Proof;preview:Preview}>();
 const read=async(file:File,repair:boolean)=>{
  if(busy)return;
  setBusy(true);setMessage('');setPending(undefined);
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
  }finally{setBusy(false);}
 };
 const repair=async()=>{
  if(!pending||busy)return;
  setBusy(true);
  try{
   const result=await api<{merged:number;needs_review:number}>('/backup/duplicates/repair','POST',{...pending.proof,plan:pending.preview.plan});
   setPending(undefined);onRefresh();
   setMessage(`已修复 ${result.merged} 条重复书目。${result.needs_review?`另有 ${result.needs_review} 条需核对，未修改。`:''}`);
  }finally{setBusy(false);}
 };
 return <section><h2>备份与恢复</h2>
  <p className="muted">备份保存图书资料、来源位置、笔记、书单、封面、进度及阅读统计，不包含原书文件和登录密码。恢复时自动复用内容相同的原文件。</p>
  <div className="row wrap">
   <button onClick={()=>run(api('/backup').then(d=>saveFile('NAS书库备份-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(d,null,2))))}>下载完整 JSON 备份</button>
   <button disabled={busy} onClick={()=>importInput.current?.click()}>从备份合并恢复</button>
  </div>
  <h3>修复旧版重复书目</h3>
  <p className="muted">选择当时导入的那份原始备份。只核对文件内容完全相同的条目，不会重新导入整份备份或删除原书。</p>
  <button disabled={busy} onClick={()=>repairInput.current?.click()}>选择原始备份并检查</button>
  {[{input:importInput,repair:false},{input:repairInput,repair:true}].map(({input,repair})=>
   <input key={String(repair)} hidden ref={input} type="file" accept=".json,application/json" onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)run(read(file,repair));
   }}/>)}
  {busy&&<p role="status">正在处理，请稍候…</p>}
  {message&&<p role="status">{message}</p>}
  {pending&&<div aria-label="重复书目修复预览">
   <p role="status">找到 {pending.preview.count} 条可安全合并的重复书目。{pending.preview.needs_review?`另有 ${pending.preview.needs_review} 条需核对，将保持原样。`:''}</p>
   <ul aria-label="修复示例">{pending.preview.examples.map(({duplicate,keep},i)=><li key={i}>{duplicate} → {keep}</li>)}</ul>
   <div className="row wrap"><button className="primary" disabled={busy} onClick={()=>run(repair())}>合并 {pending.preview.count} 条重复书目</button>
    <button disabled={busy} onClick={()=>setPending(undefined)}>取消</button></div>
  </div>}
 </section>;
}
