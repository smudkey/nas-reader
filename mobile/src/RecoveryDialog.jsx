import {useEffect,useState} from 'react';
import {Dialog} from '@reader/components.tsx';
import {recoveryDestination} from './offline-client.mjs';

export default function RecoveryDialog({entries,onConfirm,onClose,running,progress,result,error}){
 const [destination,setDestination]=useState(null),[problem,setProblem]=useState('');
 useEffect(()=>{
  let live=true;
  recoveryDestination().then(value=>{if(live)setDestination(value);},e=>{if(live)setProblem(e.message||'连接失败，请重新登录。');});
  return ()=>{live=false;};
 },[]);
 const upload=entries.some(e=>e.local&&!e.released);
 const failure=problem||error;
 const count=entries.length;
 const remaining=result?count-result.linked-result.added-result.errors.length:0;
 return <Dialog title={upload?'上传与关联':'重新关联图书'} className="offline-info-dialog recovery-dialog" onClose={onClose}>
  {destination&&<p>目标书库：{destination.origin} · {destination.username}</p>}
  {failure?<p role="alert">{failure}</p>:running?<div role="status">
   <strong>{progress?.step??'正在准备'} {progress&&progress.index+' / '+progress.total}</strong>
   <p>{progress?.title}</p><progress aria-label="上传进度" value={progress?.ratio} max={1}/>
   <p>可关闭窗口，留在应用内等待同步完成。</p>
  </div>:result?<>
   <p role="status">已关联 {result.linked} 本，已补传 {result.added} 本{remaining>0?'，未处理 '+remaining+' 本':''}。</p>
   {!!result.shelves&&<p>旧书单无法直接迁移，请在新书库中重新添加书目。</p>}
   {!!result.conflicts&&<p>有 {result.conflicts} 本进度不同，请返回书库选择阅读位置。</p>}
   {!!result.errors.length&&<ul>{result.errors.map(e=><li key={e.key}>《{e.title}》：{e.message}</li>)}</ul>}
  </>:!destination?<p role="status">正在核对书库和账号…</p>:<>
   <p>{count===1?'《'+entries[0].book.title+'》':'共 '+count+' 本图书'} · 按文件内容匹配，已有原件不会重复上传。</p>
   {count>1&&<ul>{entries.map(e=><li key={e.key}>{e.book.title}</li>)}</ul>}
   <p>{upload?'缺少的手机导入原件将上传。':'离线副本只关联，不上传文件。'}确认后将同步本机笔记和进度，替换这些图书的旧关联。</p>
   <button className="primary" onClick={()=>onConfirm(destination)}>{upload?'确认上传与关联':'确认关联'}</button>
  </>}
  {(failure||!!result?.errors.length)&&<a href="/settings.html#connection">连接设置 · 重新登录</a>}
  {result&&<button onClick={onClose}>返回书库</button>}
 </Dialog>;
}
