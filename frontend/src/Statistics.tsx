import {desktop,productName} from './desktop';
import {facetValues} from './catalogFacets';
import {useEffect,useState} from 'react';
import {api,duration,wordLabel,saveFile,notify,type Stats} from './api';
import {Loading,Empty} from './components';
import {durationAxis,trendPeriod} from './chartScale';
import './statistics.css';
import ReadingReview from './ReadingReview';

const iso=(d:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(d);
const ago=(n:number)=>iso(new Date(Date.now()-n*86400000));
const presets=[['week','7 天'],['month','30 天'],['year','本年'],['all','全部'],['custom','自定义']];
const stamp=(date:string)=>date.length===10?date.slice(5):date;

export function TimeChart({daily,hours}:{daily?:Record<string,number>;hours?:number[]}){
 const {unit,points}=trendPeriod(daily??{});
 const values=hours??points.map(([,value])=>value);
 const axis=durationAxis(values),width=hours?370:470;
 const x=(i:number)=>42+width*(i+(hours?.length ? 0.5 : values.length===1 ? 0.5 : 0))/Math.max(1,values.length-(hours?0:1));
 const y=(v:number)=>158-axis.ratio(v)*132;
 const path=values.map((v,i)=>x(i)+','+y(v)).join(' ');
 const ticks=hours?[0,6,12,18,23]:[...new Set([0,Math.floor(values.length/2),values.length-1])];
 const caption=hours?'每小时累计 · '+axis.unit:'按'+unit+'汇总 · '+axis.unit;
 return <><p className="chart-caption">{caption}</p>
  <svg className="chart" viewBox={`0 0 ${width+62} 198`} role="img" aria-label={caption}>
   {[0,.5,1].map(t=><g key={t}><line x1={42} x2={width+42} y1={158-132*t} y2={158-132*t} stroke="var(--border)"/>
    <text x="34" y={163-132*t} textAnchor="end">{+(axis.ceiling*t).toFixed(2)}</text></g>)}
   {hours?values.map((value,i)=><rect key={i} x={x(i)-5} width={10} y={y(value)} height={158-y(value)} rx={2}
    fill={value===Math.max(...values)?'#146c68':'#6595c8'}><title>{i}:00–{i}:59　{duration(value)}</title></rect>):<>
    <polygon fill="#e9f1ff" points={`42,158 ${path} ${x(values.length-1)},158`}/>
    <polyline points={path} fill="none" stroke="var(--primary)" strokeWidth={2.6} strokeLinejoin="round"/>
    {points.map(([key,value],i)=><circle key={key} cx={x(i)} cy={y(value)} r={points.length<12||value>0?3:1.4}
     fill="var(--primary)"><title>{key}　{duration(value)}</title></circle>)}
   </>}
   {ticks.map(i=><text key={i} x={x(i)} y="185" textAnchor={i===0?'start':i===values.length-1?'end':'middle'}>{hours?i+'时':stamp(points[i]?.[0]??'')}</text>)}
  </svg></>;
}

type Props={bookId?:string;counts?:{books:number;files:number;archives:number};fetchStats?:(path:string)=>Promise<Stats>};
export default function Statistics({bookId,counts,fetchStats}:Props){
 const [start,setStart]=useState(ago(29)),[end,setEnd]=useState(ago(0)),[period,setPeriod]=useState('month');
 const [data,setData]=useState<Stats>(),[table,setTable]=useState(false),[calendar,setCalendar]=useState(false);
 const [error,setError]=useState(''),[retry,setRetry]=useState(0);
 const path='/statistics?'+(period==='all'?'lifetime=true':'start='+start+'&end='+end)+(bookId?'&book_id='+bookId:'');
 useEffect(()=>{
  let active=true;
  setError('');setData(undefined);setCalendar(false);
  if(period!=='all'&&(!start||!end||start>end)){setError('请选择有效的起止日期。');return;}
  const task=fetchStats?fetchStats(path):api<Stats>(path);
  void task.then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[path,retry,fetchStats]);
 const choose=(value:string)=>{
  setPeriod(value);
  if(value==='custom'||value==='all')return;
  setEnd(ago(0));setStart(value==='year'?ago(0).slice(0,4)+'-01-01':ago(value==='week'?6:29));
 };
 const exportCsv=()=>{
  if(!data)return;
  const rows=[['书名','阅读秒数','阅读天数','新增阅读字数估算'],...Object.entries(data.per_book).map(([id,v])=>[data.titles[id]||id,v.seconds,v.days,v.words])];
  saveFile('阅读统计.csv','\uFEFF'+rows.map(r=>r.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n'),'text/csv;charset=utf-8');
 };
 const peak=data?data.hours.indexOf(Math.max(...data.hours)):0;
 const items=data?Object.entries(data.per_book).sort((a,b)=>b[1].seconds-a[1].seconds):[];
 return <section className={'reading-report '+(fetchStats?'nas-mobile-report':bookId?'book-statistics':'page statistics')}>
  {fetchStats?<ReadingReview fetchStats={fetchStats}/>:<div className="page-heading"><h1>{bookId?'本书阅读统计':'阅读统计'}</h1>
   <div className="report-actions">{!bookId&&<ReadingReview/>}<button disabled={!data} onClick={exportCsv}>导出明细</button></div></div>}
  {counts&&<p className="report-size">{productName}　<strong>{counts.books} 本图书</strong>　{counts.files} 个文件{counts.archives?'　'+counts.archives+' 个归档':''}</p>}
  <div className="report-periods" role="group" aria-label="统计日期范围">{presets.map(([id,label])=>
   <button key={id} aria-pressed={period===id} onClick={()=>choose(id)}>{label}</button>)}</div>
  {period==='custom'&&<div className="date-range"><label>开始日期<input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
   <label>结束日期<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></div>}
  {error?<p role="alert" className="error">{error} <button onClick={()=>setRetry(n=>n+1)}>重试</button></p>:!data?<Loading/>:<>
   <p className="report-scope">书库记录　{data.start} 至 {data.end}　北京时间</p>
   <div className="kpis">{[['阅读时长',duration(data.seconds)],['阅读天数',data.days+' 天'],
    bookId?['日均时长',duration(data.seconds/Math.max(1,data.days))]:['读过图书',data.books+' 本'],['新增字数（估算）',wordLabel(data.words)]].map(([label,value])=>
    <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
   {data.longest!==undefined&&<Insights data={data} single={!!bookId}/>}
   {data.seconds===0?<Empty title="这段时间没有阅读记录"><p>{desktop?'请选择其他日期范围，或打开一本书开始阅读。':'可切换日期范围，或在手机端查看本机统计。'}</p></Empty>:<>
    <div className="chart-grid"><section><div className="section-heading"><h2>阅读时长趋势</h2>
     {Object.keys(data.daily).length<=366&&<button onClick={()=>setCalendar(!calendar)}>{calendar?'折线趋势':'阅读日历'}</button>}</div>
     {calendar?<div className="calendar">{Object.entries(data.daily).map(([day,seconds])=>
      <button key={day} style={{background:seconds?'#d7e8ff':'var(--surface)',color:'#173560'}} onClick={()=>notify(day+'：'+duration(seconds))} aria-label={day+' '+duration(seconds)}>{day.slice(5)}</button>)}</div>:
      <TimeChart daily={data.daily}/>}</section>
     <section><div className="section-heading"><h2>阅读时间分布</h2><small>高峰 {peak}:00</small></div><TimeChart hours={data.hours}/></section></div>
    <div className="section-heading"><h2>{bookId?'每日明细':'逐书明细'}</h2>
     <button onClick={()=>setTable(!table)}>{table?'收起每日数据':'查看每日数据'}</button></div>
    {!bookId&&<ol className="report-books">{items.map(([id,v])=><li key={id}>
     <div>{fetchStats?<strong>{data.titles[id]||'图书记录'}</strong>:<a href={'#/book/'+id}>{data.titles[id]||'图书记录'}</a>}
      <small>{v.days} 天　约 {wordLabel(v.words)} 字</small></div>
     <progress aria-label="相对阅读时长" value={v.seconds} max={items[0][1].seconds||1}/><strong>{duration(v.seconds)}</strong>
    </li>)}</ol>}
    {table&&<div className="table-wrap"><table><thead><tr><th>日期</th><th>阅读时长</th></tr></thead><tbody>
     {Object.entries(data.daily).reverse().map(([day,v])=><tr key={day}><td>{day}</td><td>{duration(v)}</td></tr>)}</tbody></table></div>}
   </>}
   <p className="report-scope">统计有效前台阅读时间。字数按显示过的文字估算，未识别的扫描页只计时。</p>
  </>}
 </section>;
}

function Insights({data,single}:{data:Stats;single:boolean}){
 const rank=(kind:'author'|'tag')=>{
  const totals=new Map<string,number>();
  for(const [id,item] of Object.entries(data.per_book)){
   if(!item.seconds)continue;
   const values=facetValues({title:'',...data.subjects?.[id]},kind);
   for(const key of values.length?values:[kind==='tag'?'未分类':'作者未知'])
    totals.set(key,(totals.get(key)||0)+item.seconds);
  }
  return [...totals].sort((a,b)=>b[1]-a[1]).slice(0,5);
 };
 return <section className="pro-insights" aria-label="阅读洞察">
  <div><span>最长连续 <b>{data.longest} 天</b></span><span>读完 <b>{data.completed} 本</b></span>
   <span>新增笔记 <b>{data.new_notes} 条</b></span>
   {data.seconds>=60&&data.words>0&&<span>每小时新增约 <b>{wordLabel(Math.round(data.words*3600/data.seconds))}</b></span>}</div>
  <details><summary>{single?'统计说明':'作者与分类偏好 · 统计说明'}</summary>
   {!single&&data.seconds>0&&<div className="pro-ranking">{(['author','tag'] as const).map(kind=>
    <div key={kind}><h3>{kind==='author'?'常读作者':'常读分类'}</h3>{rank(kind).map(([name,time])=>
     <p key={name}><span>{name}</span><strong>{duration(time)}</strong></p>)}</div>)}</div>}
   <p>读完按书库记录完成的日期去重，升级前没有时间的记录不补算。新增笔记含书签和划线。{!single&&'合著或多个标签分别计入对应时长。'}</p>
  </details>
 </section>;
}
