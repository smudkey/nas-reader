import React,{useState} from 'react';
import {canEraseRecords} from './offline-state.mjs';

const bytes=row=>row.bytes||row.file?.bytes||row.textBytes||0;
const size=n=>n>0&&n<1048576?Math.ceil(n/1024)+' KB':n>0?(n/1048576).toFixed(2)+' MB':'大小未知';

export function OfflineSpace({books,busy,onManage}){
 const [filter,setFilter]=useState('all');
 const rows=books.filter(row=>filter==='all'||(filter==='pending'?!canEraseRecords(row.state):filter==='import'?row.local:!row.local))
  .sort((a,b)=>bytes(b)-bytes(a));
 return <section className="offline-panel pro-storage">
  <a href="/settings.html#catalog">返回目录与导入</a>
  <h2>{books.length} 本 · {books.some(bytes)?'已知大小 '+size(books.reduce((n,b)=>n+bytes(b),0)):'离线文件'}</h2>
  <p>仅统计已知原件或离线正文，不含排版和识别缓存。释放副本前，请先同步阅读记录。</p>
  <div className="pro-switch">{[['all','全部'],['import','本机导入'],['nas','NAS 下载'],['pending','待同步']].map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</div>
  {!rows.length&&<p>此分类暂无离线文件。</p>}
  {rows.map(row=><div key={row.key}><span><span className="book-title-preview">{row.book.title}</span><small>{row.local?'本机导入':'NAS 下载'} · {size(bytes(row))}{!canEraseRecords(row.state)?' · 待同步':''}</small></span>
   <button disabled={!!busy} onClick={()=>onManage(row)}>管理</button></div>)}
 </section>;
}

export function DownloadQueue({batch,running,stop,close,retry}){
 const {done,total,failed,pending}=batch;
 return <section className="offline-panel pro-download" aria-label="书单下载">
  <p role="status">{running?'正在下载':pending.length?'已停止':'下载结束'} · 成功 {done-failed.length} / {total} 本</p>
  <progress aria-label="下载进度" value={done} max={total}/>
  {failed.map(({book,reason})=><p key={book.id}><span className="book-title-preview">{book.title}</span>{reason}</p>)}
  {running?<button onClick={stop}>本书完成后停止</button>:<>
   <button onClick={()=>retry([...failed,...pending])}>继续下载剩余 {failed.length+pending.length} 本</button>
   <button onClick={close}>关闭</button></>}
 </section>;
}
