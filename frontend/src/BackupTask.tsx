import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {ChevronDown,ChevronUp,Download,X} from 'lucide-react';
import {api} from './api';
import './backupSettings.css';

type Task={state:'idle'|'preparing'|'ready'|'failed';id?:string;items?:string[];percent?:number;detail?:string;size?:number};
const TaskContext=createContext<{task:Task;start:(items:string[])=>Promise<void>;expand:()=>void}|null>(null);
export const useBackupTask=()=>useContext(TaskContext)!;

export function BackupProvider({admin,children}:{admin:boolean;children:ReactNode}){
 const [task,setTask]=useState<Task>({state:'idle'});
 const [mini,collapse]=useState(false),[error,setError]=useState('');
 const [revision,recheck]=useState(0);
 useEffect(()=>{
  if(!admin)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const value=await api<Task>('/backup/task');
    if(!live)return;
    setTask(value);setError('');
    if(value.state==='preparing')timer=setTimeout(poll,500);
    if(value.state==='ready'||value.state==='failed')timer=setTimeout(poll,30000);
   }catch{
    if(live){setError('暂时无法查询备份进度，正在重试。');timer=setTimeout(poll,5000);}
   }
  };
  void poll();
  return ()=>{live=false;clearTimeout(timer);};
 },[admin,revision]);
 async function start(items:string[]){
  collapse(false);setError('');
  try{
   const next=await api<Task>('/backup/task?items='+encodeURIComponent(items.join(',')),'POST');
   setTask(next);
  }finally{recheck(n=>n+1);}
 }
 async function dismiss(){
  try{
   await api('/backup/task?attempt='+task.id,'DELETE');
   setTask({state:'idle'});recheck(n=>n+1);
  }catch(e){setError((e as Error).message);}
 }
 const ready=task.state==='ready',running=task.state==='preparing';
 const title=ready?'备份已生成':running?'正在后台备份':'备份失败';
 return <TaskContext.Provider value={{task,start,expand:()=>collapse(false)}}>
  {children}
  {admin&&task.state!=='idle'&&<aside aria-label="后台备份" className={'backup-float'+(mini?' mini':'')}>
   <div className="backup-float-head">
    <button onClick={()=>collapse(!mini)} aria-expanded={!mini} title={mini?'展开备份':'收起备份'}>
     <Download size={16}/><span role="status">{title}</span> {task.percent??0}% {mini?<ChevronUp size={17}/>:<ChevronDown size={17}/>}
    </button>
    {!mini&&!running&&<button aria-label="关闭备份任务" onClick={()=>void dismiss()}><X size={16}/></button>}
   </div>
   {!mini&&<>
    {running&&<progress aria-label="备份进度" max={100} value={task.percent??0}/>}
    {ready&&<div className="backup-save"><span>{(task.size??0)<104858?Math.max(1,Math.ceil((task.size??0)/1024))+' KB':((task.size??0)/1048576).toFixed(2)+' MB'} · 保留 15 分钟</span>
     <a download href={'/api/backup/task/file?attempt='+task.id}>保存 JSON</a></div>}
    {(error||task.detail)&&<p role="alert">{error||task.detail}</p>}
   </>}
  </aside>}
 </TaskContext.Provider>;
}
