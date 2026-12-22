import {desktop} from './desktop';
import {useAccount} from './account';
import {useEffect,useState} from 'react';
import {ChartNoAxesCombined,ChevronLeft,ChevronRight,Download} from 'lucide-react';
import {api,duration,saveFile,wordLabel} from './api';
import {Dialog,Loading} from './components';
import {localTotals,periodDates,review,type Period,type Range,type RecordRow,type Totals} from './reviewMetrics';
import './discovery.css';

type Props={fetchStats?:(path:string)=>Promise<Totals>;rows?:RecordRow[]};
const labels={week:'周报',month:'月报',year:'年报'};
const rangeLabel=({start,end}:Range)=>start+' 至 '+end;
const storedGoal=(key:string)=>{try{const goal=Number(localStorage.getItem(key));return goal>=1&&goal<=1440?goal:30;}catch{return 30;}};
const net=(path:string)=>api<Totals>(path);

export default function ReadingReview(props:Props){
 const [open,setOpen]=useState(false);
 return <><button className="review-open" onClick={()=>setOpen(true)}><ChartNoAxesCombined size={17} aria-hidden="true"/>阅读报告</button>
  {open&&<Dialog title="阅读报告" className="discovery-dialog" onClose={()=>setOpen(false)}><Report {...props}/></Dialog>}</>;
}
function Report({fetchStats,rows}:Props){
 const account=useAccount();
 let suffix=account.role==='reader'?account.username:'';
 if(!suffix)try{suffix=localStorage.getItem('reader:partition')||'';}catch{/* Device preferences unavailable. */}
 const key='reader:review-daily-minutes'+(suffix?':'+suffix:'');
 const [weekly,setWeekly]=useState(()=>{
  try{const n=Number(localStorage.getItem(key+':days'));return Number.isInteger(n)&&n>=1&&n<=7?n:5;}catch{return 5;}
 });
 const [period,setPeriod]=useState<Period>('week'),[offset,setOffset]=useState(0);
 const [goal,setGoal]=useState(()=>storedGoal(key)),[draft,setDraft]=useState(''),[retry,setRetry]=useState(0);
 const [data,setData]=useState<Totals[]>(),[error,setError]=useState(''),[copy,setCopy]=useState(false);
 const [warning,setWarning]=useState('');
 const today=new Intl.DateTimeFormat('sv-SE',rows?{}:{timeZone:'Asia/Shanghai'}).format(new Date());
 const {current,previous}=periodDates(today,period,offset);
 const source=rows||desktop?'本机':'NAS';
 const mobile=!!rows||!!fetchStats;
 useEffect(()=>{
  let live=true;setError('');setData(undefined);setCopy(false);
  const load=async(range:Range)=>rows?localTotals(rows,range):
   (fetchStats??net)('/statistics?start='+range.start+'&end='+range.end);
  void Promise.all([load(current),load(previous)]).then(items=>{if(live)setData(items);})
   .catch(e=>{if(live)setError(e.message);});
  return()=>{live=false;};
 },[period,offset,today,fetchStats,rows,retry]);
 const result=data&&review(data[0],current,goal);
 const todaySeconds=data?.[0].daily[today]??0;
 const remaining=Math.ceil(goal*60-todaySeconds);
 const daysLeft=Math.max(0,7-(result?.days.length||0)+(remaining>0?1:0));
 const missing=Math.max(0,weekly-(result?.achieved||0));
 const difference=result&&data?Math.round(result.seconds-review(data[1],previous,goal).seconds):0;
 const delta=!difference?'持平':(difference>0?'多读 ':'少读 ')+duration(Math.abs(difference));
 const title=source+' 阅读'+labels[period];
 const description=result&&[
  '# '+title,rangeLabel(current),
  '阅读时长：'+duration(result.seconds)+'，与 '+rangeLabel(previous)+' 相比'+delta,
  '阅读天数：'+result.active+' 天，最长连续阅读 '+result.longest+' 天',
  '计划：每周 '+weekly+' 天，每天 '+goal+' 分钟，达标 '+result.achieved+' / '+result.days.length+' 天',
  result.words!==undefined?'估算新增字数：'+result.words:'',
  result.best.seconds?'阅读最多：'+result.best.date+'，'+duration(result.best.seconds):'',
  '## 阅读书目',...result.books.map((b,i)=>(i+1)+'. '+b.title+'　'+duration(b.seconds)),
  '## 每日时长',...result.days.filter(d=>d.seconds).map(d=>d.date+'　'+duration(d.seconds))
 ].filter(Boolean).join('\n\n');
 return <div className="review-content">
  <div className="review-switch">{(Object.keys(labels) as Period[]).map(id=><button key={id} aria-pressed={period===id}
   onClick={()=>{setOffset(0);setPeriod(id);}}>{labels[id]}</button>)}</div>
  <div className="review-date">
   <button aria-label="上一期" disabled={previous.start<'1900-01-01'} onClick={()=>setOffset(offset-1)}><ChevronLeft size={17}/></button>
   <span>{rangeLabel(current)}</span>
   <button aria-label="下一期" disabled={offset===0} onClick={()=>setOffset(offset+1)}><ChevronRight size={17}/></button>
  </div>
  {error?<p role="alert">{error} <button onClick={()=>setRetry(v=>v+1)}>重试</button></p>:!result?<Loading/>:<>
   <section className="review-summary">
    <span>{source}阅读时长</span><strong>{duration(result.seconds)}</strong>
    <small>与 {rangeLabel(previous)} 相比，{delta}</small>
    <dl><div><dt>读过图书</dt><dd>{result.books.length} 本</dd></div>
     <div><dt>阅读天数</dt><dd>{result.active} 天</dd></div>
     <div><dt>最长连续</dt><dd>{result.longest} 天</dd></div>
     {result.words!==undefined&&<div><dt>字数估算</dt><dd>{wordLabel(result.words)}</dd></div>}
    </dl>
   </section>
   <div className="review-goal"><strong>每周 {weekly} 天，每天 {goal} 分钟</strong>
    <button className="text-button" onClick={()=>setDraft(draft?'':String(goal))}>{draft?'取消':'调整目标'}</button></div>
   {draft&&<form className="goal-form" onSubmit={e=>{
    e.preventDefault();const minutes=Number(new FormData(e.currentTarget).get('goal'));
    if(!Number.isInteger(minutes)||minutes<1||minutes>1440)return;
    const days=Number(new FormData(e.currentTarget).get('weekdays'));
    if(!Number.isInteger(days)||days<1||days>7)return;
    setWeekly(days);setGoal(minutes);setDraft('');
    try{localStorage.setItem(key+':days',String(days));localStorage.setItem(key,String(minutes));setWarning('');}catch{setWarning('当前设备无法保存目标，只在本次查看时生效。');}
   }}><label>每日目标（分钟）<input aria-label="每日目标分钟数" name="goal" required min={1} max={1440} type="number" defaultValue={draft}/></label>
    <label>每周目标（天）<input name="weekdays" type="number" min={1} max={7} required defaultValue={weekly}/></label>
    <button className="primary">保存到此设备</button></form>}
   {warning&&<small role="status">{warning}</small>}
   {offset===0?<div className="goal-today">
    <progress max={goal*60} value={Math.min(goal*60,todaySeconds)} aria-label="今日目标进度"/>
    <span>{remaining<=0?'今日已达标':'还差 '+(remaining<60?remaining+' 秒':Math.ceil(remaining/60)+' 分钟')}</span>
   </div>:<progress max={result.days.length} value={result.achieved} aria-label="达标天数"/>}
   {period==='week'&&<div className="week-plan">
    <div aria-label="本周打卡">{Array.from('一二三四五六日').map((day,i)=>{
     const seconds=result.days[i]?.seconds,done=(seconds??0)>=goal*60;
     return <span key={day} data-done={done} aria-label={'周'+day+(done?'已达标':seconds===undefined?'尚未到来':'未达标')}>{day}<b>{done?'✓':seconds===undefined?'—':'○'}</b></span>;
    })}</div>
    <small>{!missing?'本周已达标':offset!==0?'该周未达标':missing>daysLeft?'本周还可打卡 '+daysLeft+' 天':'再完成 '+missing+' 天达到周目标'}</small>
   </div>}
   <p className="discovery-caption review-achieved"><span>按当前目标达标 {result.achieved} / {result.days.length} 天</span>
    {result.best.seconds>0&&<span>读得最多：{result.best.date}，{duration(result.best.seconds)}</span>}</p>
   {result.books.length>0?<><h3>阅读时间最多的书</h3>
    <ol className="review-ranking">{result.books.slice(0,5).map((b,i)=><li key={i}><span>{i+1}</span><strong>{b.title}</strong><span>{duration(b.seconds)}</span></li>)}</ol></>:
    <p className="discovery-caption">这段时间没有阅读记录，可切换到上一期查看。</p>}
   <button className="review-export" onClick={()=>mobile?setCopy(!copy):saveFile(title+'-'+current.start+'.md',description!,'text/markdown;charset=utf-8')}>
    <Download size={16}/>{mobile?(copy?'收起文本':'导出报告文本'):'导出 Markdown 报告'}</button>
   {copy&&<label>长按复制报告<textarea readOnly rows={7} value={description} onFocus={e=>e.currentTarget.select()}/></label>}
  </>}
 </div>;
}
