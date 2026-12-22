import {useEffect,useState} from 'react';
import {CalendarClock,Image,ScanText,FolderSearch} from 'lucide-react';
import {api,notify} from './api';
import {Dialog} from './components';
import {PolicyTool,type Policy} from './BackgroundPolicy';

type Option='daily'|'reading_first'|'full'|'covers';
type Preferences=Policy&{daily:string|null;reading_first:boolean};
type Folder={name:string;id:string;display_path:string;available:boolean};
type Props={refresh:()=>void;directory:string|null;onStart:(id:string)=>void};
const options=[
 {key:'daily',icon:CalendarClock,title:'定时扫描',action:'调整计划'},
 {key:'covers',icon:Image,title:'补齐缺失封面',action:'开始补齐'},
 {key:'reading_first',icon:ScanText,title:'后台文字识别',action:'识别设置'},
 {key:'full',icon:FolderSearch,title:'完整校验',action:'开始校验'},
] as const;

export default function MaintenanceTools({directory,onStart,refresh}:Props){
 const [prefs,setPrefs]=useState<Preferences>();
 const [mode,setMode]=useState<Option|undefined>(directory?'full':undefined);
 const [time,setTime]=useState('03:00'),[enabled,setEnabled]=useState(false);
 const [scope,setScope]=useState(directory||''),[folders,setFolders]=useState<Folder[]>();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState('');
 const [reload,setReload]=useState(0);
 useEffect(()=>{
  const c=new AbortController();
  setLoadError('');
  api<Preferences>('/maintenance','GET',undefined,c.signal).then(setPrefs).catch(e=>{if(!c.signal.aborted)setLoadError(e.message);});
  return()=>c.abort();
 },[reload]);
 useEffect(()=>{
  if(mode!=='full')return;
  const c=new AbortController();
  setFolders(undefined);
  api<Folder[]>('/directories','GET',undefined,c.signal).then(setFolders).catch(e=>{if(!c.signal.aborted)setError(e.message);});
  return()=>c.abort();
 },[mode]);
 const selected=folders?.find(f=>f.id===scope);
 const ready=mode!=='full'||folders?.some(f=>f.available&&(!scope||f.id===scope));
 const descriptions={
  daily:prefs?.daily?'每天 '+prefs.daily+'（北京时间）· 增量扫描全部目录':prefs?'未开启 · 每天自动检查新增或变更的文件':'正在读取计划…',
  covers:'仅提取缺少封面的 PDF 和 EPUB，保留已有封面。',
  reading_first:prefs?(prefs.reading_first?'在读图书优先':'按队列处理')+' · 跳过已有可用文字的页面':'正在读取识别设置…',
  full:'逐一读取文件内容，适合迁移目录或排查漏扫时使用。',
 };
 function open(option:Option){
  setError('');setMode(option);setScope('');setTime(prefs?.daily||'03:00');
  setEnabled(option==='daily'?!!prefs?.daily:!!prefs?.reading_first);
 }
 async function submit(){
  if(!mode||!ready||busy)return;
  setBusy(true);setError('');
  try{
   if(mode==='daily'||mode==='reading_first'){
    setPrefs(await api<Preferences>('/maintenance','PATCH',mode==='daily'?{daily:enabled?time:null}:{reading_first:enabled}));
    setMode(undefined);notify('维护设置已保存');
   }else{
    const result=await api<{id:string;reused:boolean}>('/jobs','POST',mode==='covers'?{type:'covers'}:{type:'scan',strategy:'full',directory_id:scope||undefined});
    setMode(undefined);onStart(result.id);notify(result.reused?'任务已在队列中':'任务已加入队列');
   }
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 return <>
  {loadError&&<p role="alert">{loadError} <button onClick={()=>setReload(n=>n+1)}>重新加载</button></p>}
  {!loadError&&<PolicyTool prefs={prefs} onSaved={p=>{setPrefs(p);refresh();}}/>}
  {options.map(({key,icon:Icon,title,action})=><div key={key} className="tool-entry">
   <span className="task-symbol" data-icon={key}><Icon size={21}/></span>
   <strong>{title}</strong><p>{loadError&&(key==='daily'||key==='reading_first')?'设置暂不可用':descriptions[key]}</p>
   <button disabled={!prefs&&(key==='daily'||key==='reading_first')} onClick={()=>open(key)}>{action}</button>
  </div>)}
  {mode&&<Dialog title={options.find(o=>o.key===mode)!.title} className="catalog-dialog" onClose={()=>{if(!busy)setMode(undefined);}}>
   <form onSubmit={e=>{e.preventDefault();void submit();}}>
    {mode==='daily'?<>
     <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>每天增量扫描全部文档目录</label>
     <label>开始时间（北京时间）<input type="time" required disabled={!enabled} value={time} onChange={e=>setTime(e.target.value)}/></label>
     <p>已有相同扫描时不会重复创建任务。离线错过计划后，下次运行时补扫一次。</p>
    </>:mode==='reading_first'?<>
     <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>优先识别在读图书</label>
     <p>适用于已提交的 PDF 识别任务。已有可用文字的页面自动跳过，不会批量启动新任务。</p>
    </>:mode==='full'?<>
     <label>校验范围<select value={scope} disabled={!folders||busy} onChange={e=>setScope(e.target.value)}>
      <option value="">全部目录</option>
      {scope&&!selected&&<option disabled value={scope}>目录已移除，请重新选择</option>}
      {folders?.map(f=><option value={f.id} key={f.id} disabled={!f.available}>{f.name}{!f.available?'（不可访问）':''}</option>)}
     </select></label>
     {selected&&<p>{selected.display_path}</p>}
     <p>{folders&&!ready?'请先添加可访问的目录。':'会重新读取文件并更新书库索引，耗时较长，不修改原书。'}</p>
    </>:<p>{descriptions.covers}</p>}
    {error&&<p role="alert">{error}</p>}
    <footer><button type="button" disabled={busy} onClick={()=>setMode(undefined)}>取消</button>
     <button type="submit" className="primary" disabled={busy||!ready}>{busy?'正在提交…':mode==='covers'||mode==='full'?'加入队列':'保存设置'}</button></footer>
   </form>
  </Dialog>}
 </>;
}
