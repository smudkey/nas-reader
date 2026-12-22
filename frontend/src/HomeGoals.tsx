import {useInterface} from './interfaceState';
import {Flame,Timer,BookOpenCheck,ChevronRight,PencilLine,Target} from 'lucide-react';
import {useState} from 'react';
import {Dialog} from './components';
export type Metrics={minutes:number;streak:number;month:number;year:number};
function Bar({label,done,goal}:{label:string;done:number;goal:number}){
 return <progress className="goal-track" aria-label={label} max={goal} value={Math.min(done,goal)}/>;
}
function goal(key:string,max:number,fallback:number){
 try{const n=Number(localStorage.getItem(key));if(Number.isInteger(n)&&n>=1&&n<=max)return n;}catch{}
 return fallback;
}
export function HomeGoals({data,storage,focus=false,desktopHome=false}:{data:Metrics;storage:string;focus?:boolean;desktopHome?:boolean}){
 const {minutes,month,streak,year}=data;
 const {ui}=useInterface();
 const show=(id:string)=>ui.metrics.includes(id);
 const [expand,toggle]=useState(false),[edit,setEdit]=useState(false),[error,setError]=useState('');
 const [goals,setGoals]=useState(()=>({minutes:goal(storage,1440,30),books:goal(storage+':year',9999,12)}));
 const cap=year>=goals.books?100:Math.min(99,Math.round(year*100/goals.books));
 const save=(minutes:number,books:number)=>{
  try{
   localStorage.setItem(storage,String(minutes));localStorage.setItem(storage+':year',String(books));
   setGoals({minutes,books});setEdit(false);setError('');
  }catch{setError('设备未允许保存目标，请检查存储设置。');}
 };
 return <>
 {focus?<section className="focus-goals" aria-label="阅读目标">
   <div className="daily-header"><h2><Target size={19}/>{desktopHome?<a href="#/statistics" title="查看完整阅读统计">阅读统计与目标</a>:'阅读目标'}</h2>
    <button onClick={()=>setEdit(true)}><PencilLine size={15}/>设置目标</button></div>
   {show('today')&&<div className="focus-today"><div>今日 <b>{minutes}</b> / {goals.minutes} 分钟</div>
    <strong>{minutes>=goals.minutes?'今日已达成':'还差 '+(goals.minutes-minutes)+' 分钟'}</strong>
    <Bar label="今日阅读进度" done={minutes} goal={goals.minutes}/></div>}
   {(show('streak')||show('month')||show('year'))&&<div className="focus-facts">
    {show('streak')&&<div><span><Flame size={15}/>连续阅读</span><b>{streak}</b> 天</div>}
    {show('month')&&<div><span><BookOpenCheck size={15}/>本月读完</span><b>{month}</b> 本</div>}
    {show('year')&&<div title={'年度进度 '+cap+'%'}><span><Target size={15}/>年度目标</span><b>{year}</b> / {goals.books} 本</div>}
   </div>}
  </section>:<>
 <div className="goal-compact"  data-custom={ui.metrics.length!==4}>
   {show('today')&&<div className="quick-time"><Timer size={16}/>今日 <b>{minutes}</b><span>/ {goals.minutes} 分钟</span><Bar label="今日阅读进度" done={minutes} goal={goals.minutes}/></div>}
   {show('streak')&&<div><Flame size={16}/>连读 <b>{streak}</b> 天</div>}
   {show('month')&&<div className="quick-month"><BookOpenCheck size={16}/>本月读完 <b>{month}</b> 本</div>}
   {show('year')&&<div className="quick-year"><Target size={16}/>年度 <b>{year}</b> / {goals.books} 本<span>{cap}%</span></div>}
   <button className="open-data" onClick={()=>toggle(!expand)} aria-expanded={expand}>{expand?'收起':'目标'}<ChevronRight size={15}/></button>
   <button className="pc-edit" onClick={()=>setEdit(true)}><PencilLine size={15}/>设置目标</button>
 </div>
 <section className="reading-strip rs-detail" data-show={expand} aria-label="阅读数据与目标">
  {show('month')&&<div className="rs-month"><div className="rs-label"><BookOpenCheck size={16}/>本月读完</div><div className="rs-val"><b>{month}</b>本</div></div>}
  <div className="rs-year">
   {show('year')&&<><div className="rs-label"><Target size={16}/>年度目标</div>
   <div className="rs-val"><b>{year}</b><span>/ {goals.books} 本</span></div>
   <Bar label="年度阅读目标" done={year} goal={goals.books}/><strong>{cap}%</strong>
   </>}<button className="rs-edit" aria-label="设置阅读目标" title="设置阅读目标" onClick={()=>setEdit(true)}><PencilLine size={17}/><span>设置目标</span></button>
  </div>
 </section>
 </>}
 {edit&&<Dialog title="设置阅读目标" className="rs-dialog" onClose={()=>setEdit(false)}>
  <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);save(Number(f.get('minutes')),Number(f.get('books')))}}>
   <label>每日阅读时长（分钟）<input type="number" inputMode="numeric" name="minutes" min="1" max="1440" step="1" required defaultValue={goals.minutes}/></label>
   <label>年度读完图书（本）<input type="number" inputMode="numeric" name="books" min="1" max="9999" step="1" required defaultValue={goals.books}/></label>
   <p>今天已读 {minutes} 分钟，今年已读完 {year} 本。修改目标会立即更新进度。</p>
   {error&&<p role="alert">{error}</p>}<footer><button type="button" onClick={()=>setEdit(false)}>取消</button><button className="primary">保存目标</button></footer>
  </form>
 </Dialog>}
 </>
}
