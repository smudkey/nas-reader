import {useEffect,useState} from 'react';
import {ArrowLeft,ImagePlus,Pin,Send} from 'lucide-react';
import {api} from './api';
import {levels,platforms,type Announcement,type Platform} from './messages';

export const stamp=(n:number)=>new Date(n).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'});
function formatDate(ms?:number){
 return ms?new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
}
function inline(text:string){
 return text.split(/(\*\*[^*]+\*\*)/).map((part,i)=>i%2?<strong key={i}>{part.slice(2,-2)}</strong>:part);
}
// Render only our supported Markdown subset. Neither HTML nor remote images execute.
export function MessageBody({item}:{item:Announcement}){
 return <article className="msg-body">
  <h3>{item.title}</h3>
  {item.image&&<img src={item.image} alt="公告配图"/>}
  {item.body.split(/\r?\n/).map((line,i)=>{
   if(/^#{1,3} /.test(line))return <h4 key={i}>{inline(line.replace(/^#+ /,''))}</h4>;
   if(line.startsWith('> '))return <blockquote key={i}>{inline(line.slice(2))}</blockquote>;
   if(/^[-*] /.test(line))return <p key={i}>• {inline(line.slice(2))}</p>;
   return line.trim()?<p key={i}>{inline(line)}</p>:null;
  })}
 </article>;
}
const blank:Announcement={id:'',revision:0,priority:'normal',published:0,title:'',body:''};
function state(m:Announcement){
 return m.withdrawn?'已撤回':m.end&&m.end<=Date.now()?'已到期':m.start&&m.start>Date.now()?'定时发布':'已发布';
}
export default function MessageEditor({done,refresh}:{done:()=>void;refresh:()=>void}){
 const [entries,setEntries]=useState<Announcement[]>(),[draft,setDraft]=useState<Announcement>();
 const [users,setUsers]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [preview,setPreview]=useState(false),[withdraw,confirm]=useState('');
 async function load(){
  try{
   const [list,accounts]=await Promise.all([api<Announcement[]>('/announcements','POST',{action:'list'}),api<{username:string}[]>('/accounts')]);
   setEntries(list);setUsers(['admin',...accounts.map(a=>a.username)]);
  }catch(e){setError((e as Error).message);}
 }
 useEffect(()=>{void load();},[]);
 async function save(item:Announcement,action:'publish'|'withdraw'){
  if(busy)return;
  const {id,revision,published,withdrawn,...content}=item;
  setBusy(true);setError('');
  try{
   await api('/announcements','POST',{action,id,revision,content:action==='publish'?content:undefined});
   setDraft(undefined);confirm('');setPreview(false);await load();refresh();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function patch(change:Partial<Announcement>){setDraft(d=>d&&{...d,...change});}
 const back=()=>{setError('');confirm('');setPreview(false);if(draft)setDraft(undefined);else done();};
 async function pick(file?:File){
  if(!file)return;
  setError('');
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>65536){setError('请选择 64 KB 以内的 PNG、JPG 或 WebP 图片。');return;}
  const reader=new FileReader();
  reader.onload=()=>patch({image:String(reader.result)});
  reader.onerror=()=>setError('读取图片失败，请重新选择。');
  reader.readAsDataURL(file);
 }
 return <>
  <div className="msg-tools"><button onClick={back} disabled={busy}><ArrowLeft/> {draft?'返回管理':'消息列表'}</button>
   {!draft?<button className="primary" onClick={()=>{setDraft(blank);setError('');confirm('');}}>新建公告</button>
    :<button onClick={()=>setPreview(!preview)}>{preview?'继续编辑':'预览'}</button>}</div>
  {error&&<p role="alert">{error}</p>}
  {!draft?<div className="msg-list">
   {!entries&&!error&&<p>正在读取公告…</p>}
   {entries?.length===0&&<p className="msg-empty">尚未发布书库公告。点击「新建公告」通知本书库的读者。</p>}
   {entries?.map(m=><div key={m.id} className="msg-admin-row">
    <strong>{m.pinned&&<Pin/>} {m.title}</strong>
    <small>{state(m)} · {stamp(m.start||m.published)} · {m.recipients?.join('、')||'全部读者'}</small>
    {withdraw===m.id?<div>撤回后，读者刷新将不再可见。<button disabled={busy} onClick={()=>void save(m,'withdraw')}>确认撤回</button><button onClick={()=>confirm('')}>取消</button></div>
     :<div><button onClick={()=>{setDraft(m);confirm('');setError('');}}>编辑</button>
     {!m.withdrawn&&<button disabled={busy} onClick={()=>confirm(m.id)}>撤回</button>}</div>}
   </div>)}
  </div>:<form className="msg-form" onSubmit={e=>{e.preventDefault();if(!preview)void save(draft,'publish');}}>
   {preview?<MessageBody item={draft}/>:<>
    <label>标题<input required maxLength={80} value={draft.title} placeholder="例如：本周新书已入库" onChange={e=>patch({title:e.target.value})}/></label>
    <label>正文<textarea required rows={5} maxLength={8000} value={draft.body} onChange={e=>patch({body:e.target.value})} placeholder="支持 ## 标题、**加粗**、- 列表、> 引用"/></label>
    <div className="msg-tools">
     <label className="msg-image"><ImagePlus/>添加配图<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>void pick(e.target.files?.[0])}/></label>
     {draft.image&&<button type="button" onClick={()=>patch({image:undefined})}>移除配图</button>}
     <select aria-label="优先级" value={draft.priority} onChange={e=>patch({priority:e.target.value as Announcement['priority']})}>
      {Object.entries(levels).map(([v,n])=><option value={v} key={v}>{n}</option>)}
     </select>
     <label><input type="checkbox" checked={!!draft.pinned} onChange={e=>patch({pinned:e.target.checked})}/>置顶</label>
    </div>
    <details open={!!(draft.start||draft.end||draft.platforms?.length||draft.recipients?.length||draft.minimum||draft.maximum)}>
     <summary>定时发布与接收范围</summary>
     <div className="msg-grid">
      <label>发布时间（留空立即）<input type="datetime-local" value={formatDate(draft.start)} onChange={e=>patch({start:Date.parse(e.target.value)||0})}/></label>
      <label>下线时间（留空长期）<input type="datetime-local" value={formatDate(draft.end)} onChange={e=>patch({end:Date.parse(e.target.value)||0})}/></label>
      {(['minimum','maximum'] as const).map(k=><label key={k}>{k==='minimum'?'最低版本':'最高版本'}<input value={draft[k]||''} placeholder="例如 1.3.1" pattern="[0-9]{1,5}[.][0-9]{1,5}[.][0-9]{1,5}(-r[0-9]{1,6})?" onChange={e=>patch({[k]:e.target.value})}/></label>)}
     </div>
     <fieldset><legend>平台（不选表示全部）</legend>{Object.entries(platforms).map(([value,label])=>{
      const list=draft.platforms||[],p=value as Platform;
      return <label key={p}><input type="checkbox" checked={list.includes(p)} onChange={e=>patch({platforms:e.target.checked?[...list,p]:list.filter(v=>v!==p)})}/>{label}</label>;
     })}</fieldset>
     <fieldset><legend>接收账户（不选表示全部）</legend>{users.map(name=>{
      const list=draft.recipients||[];
      return <label key={name}><input type="checkbox" checked={list.includes(name)} onChange={e=>patch({recipients:e.target.checked?[...list,name]:list.filter(v=>v!==name)})}/>{name}</label>;
     })}</fieldset>
    </details>
    <footer><small>{draft.recipients?.length?'已指定 '+draft.recipients.length+' 个账户':'本书库全部账户'} · {draft.start&&draft.start>Date.now()?stamp(draft.start):'立即发布'}</small>
     <button className="primary" disabled={!draft.title.trim()||!draft.body.trim()||busy}><Send/>{draft.id?'更新并发布':'发布公告'}</button></footer>
   </>}
  </form>}
 </>;
}
