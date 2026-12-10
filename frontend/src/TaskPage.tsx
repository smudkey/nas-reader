import {useState} from 'react';
import {ArrowLeft,FolderSearch,RefreshCw,Upload} from 'lucide-react';
import {api,notify,run} from './api';
import TaskCenter from './TaskCenter';

type TaskWindow = Window & {
 NasTaskWindow?:{postMessage:(command:string)=>void};
 webkit?:{messageHandlers?:{NasTaskWindow?:{postMessage:(command:string)=>void}}};
};

export default function TaskPage({onUpload,uploading,uploadRevision}:{onUpload:()=>void;uploading:string;uploadRevision:number}){
 const [revision,setRevision]=useState(0),[scanning,setScanning]=useState(false);
 const nativeWindow=window as TaskWindow;
 const host=nativeWindow.NasTaskWindow??nativeWindow.webkit?.messageHandlers?.NasTaskWindow;
 const refresh=()=>setRevision(value=>value+1);
 const scan=async()=>{
  if(scanning)return;
  setScanning(true);
  try{await api('/jobs','POST',{type:'scan'});refresh();notify('目录扫描已排队');}
  finally{setScanning(false);}
 };
 return <main className="page task-center-page">
  {host?<button className="text-button task-back" onClick={()=>host.postMessage('close')}><ArrowLeft size={17} aria-hidden="true"/>返回手机设置</button>:
   <a className="task-back" href="#/settings"><ArrowLeft size={17} aria-hidden="true"/>返回 NAS 设置</a>}
  <div className="page-heading task-page-heading"><div><h1>书籍导入</h1><p className="muted">上传文件或扫描已添加的 NAS 目录，将书籍加入书库。</p></div>
   <div className="row wrap"><button className="primary" disabled={!!uploading} onClick={onUpload}><Upload size={16} aria-hidden="true"/>选择文件上传</button>
    <button disabled={scanning} onClick={()=>run(scan())}><FolderSearch size={16} aria-hidden="true"/>{scanning?'正在排队…':'扫描已添加目录'}</button></div>
  </div>
  {uploading&&<p className="upload-state" role="status">{uploading}</p>}
  <div className="section-heading task-section-heading"><h2>处理进度</h2><button onClick={refresh}><RefreshCw size={16} aria-hidden="true"/>刷新进度</button></div>
  <TaskCenter refreshVersion={revision+uploadRevision}/>
 </main>;
}
