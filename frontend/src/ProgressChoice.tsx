import {useEffect,useState} from 'react';
import type {ProgressConflict} from './webProgress';
import {progressComparison} from './reading-location.mjs';
import {Dialog} from './components';

export default function ProgressChoice({reading,refresh}:{reading:boolean;refresh:()=>void}){
 const [pending,setPending]=useState<ProgressConflict[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const add=(event:Event)=>setPending(list=>[...list,(event as CustomEvent<ProgressConflict>).detail]);
  window.addEventListener('reader-progress-choice',add);
  return()=>window.removeEventListener('reader-progress-choice',add);
 },[]);
 const item=pending[0];
 if(reading||!item)return null;
 const [local,remote]=progressComparison(item.local,item.status,item.remote.progress?.position,item.remote.status);
 const done=()=>{setPending(list=>list.slice(1));setError('');refresh();};
 const choose=async()=>{
  setBusy(true);setError('');
  try{
   const changed=await item.keepLocal();
   if(changed){setPending(list=>[changed,...list.slice(1)]);setError('NAS 进度又有变化，请重新选择。');}
   else done();
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 };
 return <Dialog title="选择阅读进度" onClose={()=>{if(!busy)done();}}>
  <p>《{item.title}》在其他设备上有新的阅读位置。关闭窗口将保留 NAS 进度。</p>
  <p style={{overflowWrap:'anywhere'}}>本次阅读：{local}<br/>NAS：{remote}</p>
  {item.remote.progress&&<p className="muted">NAS 保存时间：{new Date(item.remote.progress.updated).toLocaleString()}</p>}
  {error&&<p role="alert" className="error">{error}</p>}
  <div className="row"><button disabled={busy} onClick={done}>保留 NAS 进度</button>
   <button disabled={busy} className="primary" onClick={choose}>保留本次进度</button></div>
 </Dialog>;
}
