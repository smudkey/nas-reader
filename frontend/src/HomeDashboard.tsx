import {useInterface} from './interfaceState';
import {useState,useRef,useEffect,type ReactNode} from 'react';
import {BookOpen,ChevronDown,ChevronRight,Clock3,Quote,RefreshCw,Search,Star} from 'lucide-react';
import {api,type Book} from './api';
import {Dialog} from './components';
import {HomeGoals,type Metrics} from './HomeGoals';
import {dayString,type Layout,type Module} from './homeLayout';
import {TopicTiles,type Board} from './ReadingHome';
import './homeDashboard.css';
import './homeControls.css';
import './homePresets.css';

type Card=Book&{reason?:string};
type Entry={id:string;book_id:string;title:string;kind:string;note:string;quote:string;page:number;readable?:string};
type Review={entry:Entry|null;featured:Entry[];total:number};
type Selection={books:Card[];more:boolean};
type Query={section:'stats'|'review'|'recommend'|'latest'|'list';batch?:number;limit?:number;include_daily?:boolean};
type Source=(body:Query,signal:AbortSignal)=>Promise<unknown>;
type Actions={cover:(b:Card,small?:boolean)=>ReactNode;detail:(b:Card)=>void;read:(b:Card)=>void};
type Props=Actions&{
 desktopHome?:boolean;layout:Layout;emptyLibrary?:ReactNode;revision:unknown;local?:boolean;goals:string;load?:Source;board:Board;
 recent:Card[];total:number;allReading:()=>void;allBooks:()=>void;
 topic:(name:string)=>void;manage?:()=>void;pinned:ReactNode;
 notes:(note?:Entry)=>void;openNote:(note:Entry)=>void;
};
const remote:Source=(query,signal)=>api('/catalog/home','POST',query,signal);
function useSection<T>(source:Source,body:Query,revision:unknown,date:string,enabled=true){
 const [result,set]=useState<{data?:T;error?:string}>({});
 const [attempt,retry]=useState(0);
 const ref=useRef(source);ref.current=source;
 const key=JSON.stringify(body);
 useEffect(()=>{
  if(!enabled){set({});return;}
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   void Promise.resolve().then(()=>ref.current(body,controller.signal)).then(data=>{
    if(!controller.signal.aborted)set({data:data as T});
   }).catch(e=>{if(!controller.signal.aborted)set({error:e.message||'暂时无法载入'});});
  },0);
  return()=>{clearTimeout(timer);controller.abort();};
 },[revision,key,attempt,date,enabled]);
 return {data:result.data,issue:result.error&&<p role="alert">{result.error} <button onClick={()=>retry(n=>n+1)}>重试</button></p>};
}
const pct=(b:Book)=>Math.round((b.progress?.position.fraction??0)*100)+'%';
function age(value?:string){
 if(!value)return '在读';
 const t=Math.floor((Date.now()-Date.parse(value))/60000);
 return t<1?'刚刚':t<60?t+' 分钟前':t<1440?Math.floor(t/60)+' 小时前':Math.floor(t/1440)+' 天前';
}
function Resume({recent,total,cover,detail,read,allReading,allBooks}:Props){
 const {ui,preset}=useInterface();
 const rows=recent.slice(0,ui.recent);
 const [lead,...other]=rows;
 if(!lead)return <button className="home-browse" onClick={total?allReading:allBooks}><BookOpen size={18}/>{total?'查看全部在读':'从书库挑一本开始阅读'}<ChevronRight size={16}/></button>;
 const more=<button className="resume-more" onClick={allReading}>全部在读 {total}<ChevronRight size={15}/></button>;
 if(preset==='minimal'||preset==='review')return <section className="quiet-resume" aria-label="继续阅读">
  <button className="quiet-title" onClick={()=>detail(lead)}>{cover(lead,true)}<span><b>{lead.title}</b><small>已读 {pct(lead)}</small></span></button>
  <button className="quiet-read" onClick={()=>read(lead)}><BookOpen size={16}/>继续阅读</button>
  {preset==='review'&&more}
 </section>;
 if(ui.style==='cards')return <section className="ui-card-row">
  <div className="daily-header"><h2>最近阅读</h2>{more}</div><div>
  {rows.map(b=><div key={b.id}><button className="ui-card-title" onClick={()=>detail(b)}>{cover(b,true)}
   <span><b>{b.title}</b><small>{b.author} · {pct(b)}</small></span></button>
   <button className="primary" onClick={()=>read(b)} aria-label={'继续阅读：'+b.title}><BookOpen size={16}/>继续阅读</button></div>)}
  </div></section>;
 return <section aria-label="继续阅读"  className={'active-row'+(other.length?'':' solo')}>
  <div className="now-book"><button className="plain-cover" onClick={()=>detail(lead)} aria-label={'图书详情：'+lead.title}>{cover(lead)}</button>
   <div className="now-words"><span className="when"><Clock3 size={15}/>上次阅读 · {age(lead.progress?.updated)}</span>
    <button className="now-title" onClick={()=>detail(lead)}>{lead.title}</button><div className="byline">{lead.author||lead.topic}</div>
    <div className="meter"><progress aria-label="阅读进度" value={lead.progress?.position.fraction??0} max={1}/>已读 {pct(lead)}</div>
    <button className="primary" aria-label={'继续阅读：'+lead.title} onClick={()=>read(lead)}><BookOpen size={18}/>继续阅读</button>
   </div></div>
  {other.length>0&&<div className="other-books"><div className="daily-header"><h2>同时在读</h2></div>
   {other.slice(0,3).map(b=><div className="other-row" key={b.id}>
    <button className="other-detail" onClick={()=>detail(b)}>{cover(b,true)}<strong>{b.title}</strong></button>
    <span>{pct(b)}</span><button aria-label={'继续阅读：'+b.title} onClick={()=>read(b)}>续读<ChevronRight size={14}/></button>
   </div>)}</div>}
 </section>;
}
const jump=(id:string)=>document.getElementById('home-'+id)?.scrollIntoView({block:'start'});
function Picks({p,date,list=false,review}:{p:Props;date:string;list?:boolean;review?:Module}){
 const {ui,preset}=useInterface();
 const quiet=list&&preset==='minimal';
 const [chosen,change]=useState(false),[batch,rotate]=useState(0);
 const latest=!list&&(ui.picks==='latest'||ui.picks==='both'&&chosen);
 const {data,issue}=useSection<Selection>(p.load??remote,{section:list?'list':latest?'latest':'recommend',batch,limit:list?10:latest?ui.latest:p.layout.limit},p.revision,date);
 const rows=data?.books??[];
 return <>
 <div className="daily-header daily-pick">
  {list?<h2>{quiet?'我的书架':'图书列表'}</h2>:<div role="group" aria-label="挑选图书">
   {ui.picks!=='latest'&&<button aria-pressed={!latest} onClick={()=>change(false)}>阅读推荐 <small>{!latest&&rows.length||''}</small></button>}
   {ui.picks!=='recommend'&&<button aria-pressed={latest} onClick={()=>change(true)}>最近加入</button>}
  </div>}
  <div className="rec-tools">
   {!list&&review&&<button className="gem-jump" onClick={()=>jump(review)}>阅读回顾<ChevronDown size={14}/></button>}
   {list||latest?<button onClick={p.allBooks}>全部图书<ChevronRight size={15}/></button>:data?.more&&<button onClick={()=>rotate(n=>n+1)}><RefreshCw size={15}/>换一批</button>}
  </div>
 </div>
 {issue||(!data?<p role="status">正在载入书目…</p>:!rows.length?<p>暂无可阅读的{list||latest?'':'待读'}图书。<button onClick={p.allBooks}>浏览书库</button></p>:
 quiet?<div className="quiet-grid">{rows.map(b=>
  <button key={b.id} title={b.title} aria-label={'图书详情：'+b.title} onClick={()=>p.detail(b)}>
   {p.cover(b)}<b>{b.title}</b>
  </button>)}</div>:
 <div className={list?'home-list':'rec-grid'} aria-label={list?'图书列表':latest?'最近加入':'阅读推荐'}>
  {rows.map(b=><div className="rec-entry" key={b.id}>
   <button className="rec-cover" aria-label={'查看 '+b.title+' 详情'} onClick={()=>p.detail(b)}>{p.cover(b,list)}</button>
   <div className="rec-body"><button className="rec-title" title={b.title} onClick={()=>p.detail(b)}>{b.title}</button>
    <small>{[b.topic,latest||list?b.author:b.reason].filter(Boolean).join(' · ')}</small>
    <button className="rec-read" aria-label={'阅读：'+b.title} onClick={()=>p.read(b)}><BookOpen size={15}/>{b.status==='reading'?'继续阅读':b.status==='finished'?'重新阅读':'开始阅读'}</button>
   </div>
  </div>)}
 </div>)}
 </>;
}
const place=(n:Entry)=>n.kind!=='book'&&n.page?' · 第 '+n.page+' 页 / 节':'';
const textOf=(n:Entry)=>n.note?.trim()||n.quote?.trim();
// Examples are display-only: they have no note/book IDs and never enter sync or totals.
const dailyExamples=[
 ['学而不思则罔，思而不学则殆。','《论语·为政》'],
 ['温故而知新，可以为师矣。','《论语·为政》'],
 ['纸上得来终觉浅，绝知此事要躬行。','陆游《冬夜读书示子聿》'],
 ['不积跬步，无以至千里；不积小流，无以成江海。','《荀子·劝学》'],
 ['问渠那得清如许？为有源头活水来。','朱熹《观书有感》'],
 ['知之为知之，不知为不知，是知也。','《论语·为政》'],
 ['读书破万卷，下笔如有神。','杜甫《奉赠韦左丞丈二十二韵》']
];
const exampleNotes=[
 ['读完一章之后','合上书，试着用自己的话讲出这一章最重要的观点。讲不清的地方，值得再读一遍。'],
 ['换个角度看问题','读到一个很有说服力的结论时，先想一想：在什么条件下，它可能不成立？'],
 ['把阅读变成行动','从今天的笔记里选一个小方法，明天试一次，再把实际效果写在原来的笔记旁。']
];
function ExampleExcerpt({date,label}:{date:string;label:string}){
 const day=Math.floor(Date.parse(date+'T00:00:00Z')/86400000);
 const [quote,source]=dailyExamples[day%dailyExamples.length];
 return <article className="daily-line example-line">
  <span className="line-label"><Quote size={21}/><b>每日一摘</b><time dateTime={date}>{label}</time></span>
  <span className="line-body"><span>{quote}</span><small><span>系统选摘 · </span><span>{source}</span></small></span>
 </article>;
}
export default function HomeDashboard(p:Props){
 const {layout,revision,load=remote}=p;
 const {ui,phone,preset}=useInterface();
 const topicOrder=ui.topics.map(name=>p.board.topics.find(t=>t.name===name)).filter(t=>t!==undefined);
 const tiles=topicOrder.length?topicOrder:p.board.topics.slice(0,6);
 const [date,setDate]=useState(()=>dayString(p.local));
 useEffect(()=>{
  const update=()=>setDate(dayString(p.local));
  const timer=setInterval(update,60000);
  document.addEventListener('visibilitychange',update);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update);};
 },[p.local]);
 const [selected,open]=useState<Entry>(),[fold,toggle]=useState(false);
 const show=layout.order.filter(id=>!layout.hidden.includes(id)&&(!p.emptyLibrary||id==='daily'||id==='notes'||(p.desktopHome&&id==='stats')));
 const review=show.find(id=>id==='daily'||id==='notes');
 const metrics=useSection<Metrics>(load,{section:'stats'},revision,date,show.includes('stats'));
 const result=useSection<Review>(load,{section:'review',include_daily:show.includes('daily')},revision,date,!!review);
 const entry=result.data?.entry;
 const featured=result.data?.featured.slice(0,ui.notes)??[];
 const displayDate=date.split('-').slice(1).map(Number).join(' 月 ')+' 日';
 const reviewTarget=result.issue||result.data?review:undefined;
 const examples=result.data?.total===0;
 const focus=preset==='reading'&&ui.style==='hero'&&p.recent.length>0&&ui.metrics.length>0;
 const stats=metrics.issue||(metrics.data&&<HomeGoals desktopHome={p.desktopHome} focus={focus} storage={p.goals} data={metrics.data}/>);
 const sections:Record<Module,ReactNode>={
  resume:<>
   {preset!=='minimal'&&preset!=='review'&&ui.style!=='cards'&&p.recent.length>0&&<div className="daily-header desk-home-heading"><h2>最近阅读</h2><button onClick={p.allReading}>全部在读 {p.total}<ChevronRight size={15}/></button></div>}
   <Resume {...p}/>
  </>,
  stats,
  topics:<div className="daily-tags" data-auto={!phone&&!ui.hiddenGroups.includes('topics')&&!topicOrder.length}><TopicTiles {...p.board} topics={tiles} open={p.topic} manage={p.manage}/></div>,
  pinned:p.pinned,
  picks:<Picks p={p} date={date} review={reviewTarget}/>,
  list:<Picks p={p} date={date} list/>,
  daily:entry?<button className="daily-line" onClick={()=>open(entry)}>
    <span className="line-label"><Quote size={21}/><b>每日一摘</b><time dateTime={date}>{displayDate}</time></span>
    <span className="line-body"><span>{textOf(entry)}</span><small><span>{entry.note?.trim()?'我的笔记':'我的高亮'} · </span><span>{entry.title}</span><span>{place(entry)}</span></small></span><ChevronRight size={18}/>
  </button>:result.data&&<ExampleExcerpt date={date} label={displayDate}/>,
  notes:result.data&&<section className="gems">
   <div className="daily-header"><h2><Star size={18} fill="#f3b947" stroke="#ad7415"/>精华笔记</h2>
   <div>{(examples||!!featured.length)&&<button aria-expanded={!fold} onClick={()=>toggle(!fold)}>{fold?'展开':'收起'}</button>}
   {!examples&&<button onClick={()=>p.notes()}>全部重点 {result.data.total}<ChevronRight size={15}/></button>}</div></div>
   {!examples&&!featured.length&&entry&&<p className="example-hint">这条重点已展示在「每日一摘」中。</p>}
   {examples&&!fold&&<p className="example-hint">把笔记标为重点后，这里会展示你的笔记。</p>}
   {!fold&&(examples||!!featured.length)&&<div className="gem-grid">{examples?exampleNotes.slice(0,ui.notes).map(([title,text])=>
    <article key={title} className="gem"><strong>{title}</strong><span className="gem-text">{text}</span><span className="gem-foot">系统示例</span></article>
   ):featured.map(n=><button key={n.id} className="gem" onClick={()=>open(n)}>
    <strong>{n.title}</strong><span className="gem-text">{textOf(n)}</span><span className="gem-foot">{n.note?.trim()?'我的笔记':'我的高亮'}{place(n)}<ChevronRight size={14}/></span>
   </button>)}</div>}
  </section>
 };
 return <div data-desktop-home={p.desktopHome||undefined} data-preset={preset} className={'daily'+(layout.hidden.includes('picks')?' show-topics':'')}>
  {p.emptyLibrary}
  {show.map(id=><div key={id} id={'home-'+id} className="home-part">
   {id===reviewTarget&&preset==='review'&&result.issue}
   {id===reviewTarget&&preset!=='review'&&<div className="review-block"><div className="daily-header"><h2>阅读回顾</h2>
    {show.includes('picks')&&<button onClick={()=>jump('picks')}>{show.indexOf('picks')<show.indexOf(id)?'返回选书':'去选书'}<ChevronDown size={15} style={{transform:show.indexOf('picks')<show.indexOf(id)?'rotate(180deg)':undefined}}/></button>}</div>{result.issue}</div>}
   {sections[id]}
  </div>)}
  {selected&&<Dialog title={entry?.id===selected.id?'每日一摘':'精华笔记'} className="rs-dialog" onClose={()=>open(undefined)}>
   <h3>{selected.title}{place(selected)}</h3>
   {selected.quote&&<blockquote>{selected.quote}</blockquote>}{selected.note&&<p>{selected.note}</p>}
   <footer><button onClick={()=>{open(undefined);p.notes(selected);}}>查看完整笔记</button>
   {selected.readable&&<button className="primary" onClick={()=>{open(undefined);p.openNote(selected);}}>回到原文</button>}</footer>
  </Dialog>}
 </div>;
}
