import {desktop} from './desktop';
import {useEffect,useRef,useState} from 'react';
import {CircleHelp} from 'lucide-react';
import {api} from './api';
import Directories from './Directories';
import TaskCenter,{type ScanState} from './TaskCenter';
import type {UploadTools} from './TaskPage';
import './catalogImport.css';
import './taskCenter.css';

type Config={library_roots:string[];library_display_roots?:string[];data_dir:string};
type Props={upload:UploadTools;onRefresh?:()=>void;standalone?:boolean};

export default function Catalog({upload,onRefresh,standalone}:Props){
 const [config,setConfig]=useState<Config>();
 const [error,setError]=useState('');
 const [scans,setScans]=useState<ScanState[]>([]);
 const [target,setTarget]=useState<{id?:string;page:number}>();
 const [revision,setRevision]=useState(0);
 const previous=useRef<string|null|undefined>(undefined);
 const params=new URLSearchParams(location.hash.split('?')[1]);
 useEffect(()=>{
  const controller=new AbortController();
  setError('');
  api<Config>('/config','GET',undefined,controller.signal).then(setConfig)
   .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
  return()=>controller.abort();
 },[revision]);
 function updateScans(next:ScanState[],latest:string|null){
  if(previous.current!==undefined&&latest!==previous.current){
   setRevision(n=>n+1);onRefresh?.();
  }
  previous.current=latest;
  setScans(old=>old.length===next.length&&old.every((s,i)=>s.id===next[i].id&&s.page===next[i].page)?old:next);
 }
 function refresh(){
  setRevision(n=>n+1);onRefresh?.();
 }
 return <div className="catalog-import">
  <Directories roots={config?.library_roots.map((path,i)=>({path,display_path:config.library_display_roots?.[i]||path}))} revision={revision} scans={scans}
    onScan={(id,page=1)=>setTarget({id,page})} upload={upload} standalone={standalone} onRefresh={refresh}/>
  <TaskCenter upload={upload} target={target} onScans={updateScans} onRefresh={refresh}
    initialDirectory={params.get('directory')} jump={params.has('progress')}/>
  <details className="settings-disclosure catalog-help">
   <summary><CircleHelp size={16}/>{desktop?'如何添加本机文件夹？':'如何设置根目录和访问权限？'}</summary>
   {desktop?<p>点「添加文件夹」，在系统窗口中选取藏书位置，再确认扫描范围。应用仅扫描选定的文件夹，不移动原件。请保持外接磁盘的路径不变。</p>:<p>在飞牛应用中心打开「NAS 书库 → 应用配置」，填写文档根目录的绝对路径，再到「授权目录」授予应用用户对该目录及子目录的读取权限。回到此页添加目录并扫描，原书保留在 NAS。</p>}
   {config?<dl><div><dt>{desktop?'已选择的本机目录':'已配置的 NAS 根目录'}</dt><dd>{(config.library_display_roots||config.library_roots).join('、')||'尚未授权'}</dd></div><div><dt>应用数据目录</dt><dd>{config.data_dir}</dd></div></dl>:
    error?<p role="alert">{error}</p>:<p role="status">正在获取目录信息…</p>}
  </details>
 </div>;
}
