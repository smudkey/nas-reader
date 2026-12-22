import {useState} from 'react';
import {Gauge, Leaf, Zap} from 'lucide-react';
import {Dialog} from './components';
import {api, notify} from './api';

const modes={
 eco:{name:'节能',icon:Leaf,description:'8 MiB/s · 降低负载，适合夜间整理'},
 balanced:{name:'均衡',icon:Gauge,description:'32 MiB/s · 兼顾日常阅读和入库速度'},
 performance:{name:'性能',icon:Zap,description:'不限速 · 适合集中导入，磁盘负载较高'},
};
export type Policy={io_mode:keyof typeof modes;window_start:string|null;window_end:string|null};
export type Background={mode:Policy['io_mode'];rate:number;start:string|null;end:string|null;paused:boolean;index_percent:number|null;layouts:number;layout_running:boolean};
const windowLabel=(start:string|null,end:string|null)=>start&&end?start+' – '+(end<start?'次日 ':'')+end:'全天可运行';

export function PolicyTool<T extends Policy>({prefs,onSaved}:{prefs?:T;onSaved:(value:T)=>void}){
 const [open,setOpen]=useState(false);
 const mode=prefs&&modes[prefs.io_mode];
 return <>
  <div className="tool-entry">
   <span className="task-symbol"><Gauge size={21}/></span>
   <strong>后台运行策略</strong>
   <p>{mode&&prefs?mode.name+' · '+windowLabel(prefs.window_start,prefs.window_end):'读取运行策略…'}</p>
   <button disabled={!mode} onClick={()=>setOpen(true)}>调整策略</button>
  </div>
  {open&&prefs&&<PolicyDialog prefs={prefs} onSaved={onSaved} close={()=>setOpen(false)}/>}
 </>;
}

function PolicyDialog<T extends Policy>({prefs,onSaved,close}:{prefs:T;onSaved:(value:T)=>void;close:()=>void}){
 const [mode,setMode]=useState(prefs.io_mode);
 const [limited,setLimited]=useState(!!prefs.window_start);
 const [start,setStart]=useState(prefs.window_start||'01:00'),[end,setEnd]=useState(prefs.window_end||'07:00');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const invalid=limited&&start===end;
 const save=async()=>{
  if(invalid||busy)return;
  setBusy(true);setError('');
  try{
   const result=await api<T>('/maintenance','PATCH',{io_mode:mode,window_start:limited?start:null,window_end:limited?end:null});
   onSaved(result);close();notify('后台运行策略已保存');
  }catch(e){setError((e as Error).message);setBusy(false);}
 };
 return <Dialog title="后台运行策略" className="catalog-dialog io-policy" onClose={()=>{if(!busy)close();}}>
  <form onSubmit={e=>{e.preventDefault();void save();}}>
   <fieldset disabled={busy}><legend>处理模式</legend>
    {(Object.keys(modes) as Array<keyof typeof modes>).map(key=>{
     const {name,icon:Icon,description}=modes[key];
     return <label key={key} className="io-choice" data-active={mode===key}>
      <Icon size={20} aria-hidden="true"/>
      <span>{name}{key==='balanced'&&<small>默认</small>}<span>{description}</span></span>
      <input type="radio" name="io-mode" checked={mode===key} onChange={()=>setMode(key)}/>
     </label>;
    })}
    <p>速度为后台处理目标，解析和写入可能短时超过。阅读与手动上传不受此限制。</p>
    <label className="io-hours"><input type="checkbox" checked={limited} onChange={e=>setLimited(e.target.checked)}/>仅在指定时段运行（北京时间）</label>
    {limited&&<>
     <div className="io-window">
      <label>开始时间<input type="time" required value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>结束时间<input type="time" required value={end} onChange={e=>setEnd(e.target.value)}/></label>
     </div>
     {invalid?<p role="alert">开始和结束时间不能相同。全天运行请取消勾选。</p>:
      <p>每天 {windowLabel(start,end)} 执行。扫描、封面、排版、识别和索引会在当前文件或批次完成后暂停，错过的定时扫描会补做。</p>}
    </>}
   </fieldset>
   {error&&<p role="alert">{error}</p>}
   <footer><button type="button" disabled={busy} onClick={close}>取消</button>
    <button className="primary" disabled={busy||invalid}>{busy?'正在保存…':'保存设置'}</button></footer>
  </form>
 </Dialog>;
}

export function BackgroundStatus({data}:{data:Background}){
 const {mode,rate,paused,start,end,index_percent:percent,layouts,layout_running}=data;
 return <div className="io-status">
  <div><strong>{modes[mode].name}模式</strong><span>{rate?rate+' MiB/s':'不限速'} · {windowLabel(start,end)}</span>
  </div>
  {paused&&<p>当前在运行时段外，后续任务将在北京时间 {start} 恢复。</p>}
  {layouts>0&&<p>原书排版 · {layout_running?'正在处理 1 项，':''}等待 {layouts-Number(layout_running)} 项</p>}
  {percent!=null&&<div className="io-index"><span>全文索引 · {paused?'等待恢复':'更新进度'}</span><strong>约 {percent}%</strong>
   <progress max={100} value={percent} aria-label="全文索引进度"/></div>}
 </div>;
}
