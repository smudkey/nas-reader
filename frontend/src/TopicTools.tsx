import SidebarGroup from './SidebarGroup';
import {desktop} from './desktop';
import {useEffect,useState} from 'react';
import {TopicIcon,TopicIconPicker} from './TopicIcons';
import {ArrowDown,ArrowUp,Pencil,Merge,Plus} from 'lucide-react';
import {api,askConfirm,go,notify,type Book} from './api';
import {useAdmin} from './account';
import {Dialog} from './components';
import {useBoard} from './ReadingHome';
import {suggestTopic} from './topicSuggestions';
export function topicLink(name:string){
 const params=new URLSearchParams({view:'all',topic:name});
 if(location.hash.split('?')[0]==='#/library'){
  const prior=new URLSearchParams(location.hash.split('?')[1]);
  for(const key of ['facet','value'])if(prior.has(key))params.set(key,prior.get(key)!);
 }
 return '/library?'+params;
}

export function TopicNavigation({active,refresh}:{active:string;refresh:()=>void}){
 const {topics,unsorted}=useBoard(),admin=useAdmin();
 const [manage,setManage]=useState<'list'|'create'>();
 const [review,setReview]=useState(false);
 const edit=admin&&<button aria-label="管理主题分类" onClick={()=>setManage('list')}>管理</button>;
 const list=(
  <nav className={desktop?undefined:"sidebar-topics"} aria-label="主题分类">{[...topics,...(unsorted?[{name:'待分类',count:unsorted,icon:undefined}]:[])].map(item=>
   <a key={item.name} href={'#'+topicLink(item.name)} aria-current={active===item.name?'page':undefined} className={active===item.name?'active':''}>{desktop&&<TopicIcon {...item}/>}<span title={item.name}>{item.name}</span><small>{item.count}</small></a>)}</nav>);
 return <>
  <SidebarGroup title="主题分类" manage={edit} create={admin&&<button type="button" aria-label="新建主题" title="新建主题" onClick={()=>setManage('create')}><Plus size={18}/></button>}>{list}</SidebarGroup>
  {manage&&<TopicManager active={active} refresh={refresh} createOnly={manage==='create'} close={()=>setManage(undefined)} review={()=>{setManage(undefined);setReview(true);}}/>}
  {review&&<Assignments close={()=>setReview(false)} refresh={refresh}/>}
 </>;
}

export function TopicManager({active,refresh,close,review,createOnly=false}:{createOnly?:boolean;active:string;refresh:()=>void;close:()=>void;review:()=>void}){
 const {topics,unsorted}=useBoard();
 const [name,setName]=useState(''),[target,setTarget]=useState(''),[merge,setMerge]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [icon,setIcon]=useState('');
 const iconOnly=!!name&&!merge&&target.trim()===name;
 const changedIcon=desktop&&icon!==(topics.find(t=>t.name===name)?.icon??'');
 const reset=()=>{setIcon('');setName('');setTarget('');setMerge(false);setError('');};
 const change=async(order?:string[])=>{
  const action=order?'order':!name?'create':merge?'merge':iconOnly?'icon':'rename';
  if(busy||merge&&!order&&!await askConfirm('将「'+name+'」的图书及智能书单条件合并到「'+target+'」？此操作会影响所有读者。'))return;
  setBusy(true);
  try{
   await api('/catalog/topics','POST',{action,name,target:target.trim(),order,icon:desktop&&!order&&!merge?icon:undefined});
   if(!order&&!iconOnly&&name&&active===name)go(topicLink(target.trim()));
   await refresh();
   if(createOnly)close();else reset();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 };
 const move=(i:number,d:number)=>{
  const order=topics.map(t=>t.name);order.splice(i+d,0,...order.splice(i,1));void change(order);
 };
 const editing=!!desktop&&!!name&&!merge;
 return <Dialog title={createOnly?'新建主题':editing?'编辑主题':'管理主题分类'} className="topics-dialog" onClose={close}>
  {!createOnly&&!editing&&<><p className="muted">公共分类对全部读者生效，不改变原文件。</p>
  <div className="topic-admin-list">{topics.map((item,i)=><div key={item.name}>
   {desktop&&<TopicIcon {...item}/>}<span>{item.name} · {item.count}</span>
   <button aria-label={'上移 '+item.name} disabled={busy||!i} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
   <button aria-label={'下移 '+item.name} disabled={busy||i===topics.length-1} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
   <button aria-label={(desktop?'编辑 ':'改名 ')+item.name} title={desktop?'编辑名称与图标':'改名'} onClick={()=>{setIcon(item.icon??'');setName(item.name);setMerge(false);setTarget(item.name);}}><Pencil size={16}/></button>
   <button aria-label={'合并 '+item.name} disabled={topics.length<2} onClick={()=>{setName(item.name);setMerge(true);setTarget('');}}><Merge size={16}/></button>
  </div>)}</div></>}
  <form onSubmit={e=>{e.preventDefault();void change();}}>
   <label>{createOnly||editing?'主题名称':!name?'新增分类':merge?'将「'+name+'」合并到':'重命名「'+name+'」'}
    {merge?<select required value={target} onChange={e=>setTarget(e.target.value)}><option value="">选择目标分类</option>{topics.filter(t=>t.name!==name).map(t=><option key={t.name}>{t.name}</option>)}</select>
     :<input autoFocus={createOnly||editing} required maxLength={32} placeholder="例如：历史人文" value={target} onChange={e=>setTarget(e.target.value)}/>}</label>
   {desktop&&!merge&&<TopicIconPicker name={target.trim()} value={icon} onChange={setIcon}/>}
   {error&&<p role="alert">{error}</p>}
   <div className="row wrap"><button className="primary" disabled={busy||!target.trim()||target.trim()===name&&!changedIcon}>{createOnly?'创建':!name?'新增':merge?'确认合并':desktop?'保存':'保存名称'}</button>
    {(name||createOnly)&&<button type="button" onClick={createOnly?close:reset}>取消</button>}
    {!createOnly&&!editing&&unsorted>0&&<button type="button" onClick={review}>试分待分类图书（{unsorted}）</button>}</div>
  </form>
 </Dialog>;
}

export function Assignments({ids,refresh,close}:{ids?:string[];refresh:()=>void;close:()=>void}){
 const {topics}=useBoard(),choices=topics.map(t=>t.name);
 const [rows,setRows]=useState<{id:string;title:string;topic:string;tags:string[]}[]>([]);
 const [topic,setTopic]=useState(''),[tags,setTags]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [page,setPage]=useState(1),[total,setTotal]=useState(0);
 const [dirty,setDirty]=useState(false);
 const turn=async(next:number)=>{
  if(dirty&&!await askConfirm('切换批次会放弃本页未保存的修改，是否继续？'))return;
  setDirty(false);setPage(next);
 };
 useEffect(()=>{
  if(ids)return;
  let live=true;
  setRows([]);setError('');
  api('/catalog/trial?page='+page).then(result=>{
   if(live){setTotal(result.total);setRows(result.books.map((book:Book)=>({id:book.id,title:book.title,...suggestTopic(book,choices)})));}
  }).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};
 },[page,ids]);
 const items=ids?ids.map(id=>({id,topic,tags:tags.split(/[,，]/).map(s=>s.trim()).filter(Boolean)})):rows.filter(row=>row.topic).map(({id,topic,tags})=>({id,topic,tags:tags.map(t=>t.trim()).filter(Boolean)}));
 const save=async()=>{
  if(!items.length||busy)return;
  if(ids&&(!topic||items.length>1)&&!await askConfirm('将 '+items.length+' 本书的主分类改为「'+(topic||'待分类')+'」？已有标签保留。'))return;
  setBusy(true);
  try{
   const result=await api('/catalog/assign','POST',{items,only_missing:!ids});
   notify('已整理 '+result.changed+' 本图书');close();refresh();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 };
 const options=choices.map(name=><option key={name}>{name}</option>);
 return <Dialog title={ids?'批量分类 · '+ids.length+' 本':'待分类试分'} className="topics-dialog" onClose={()=>{if(!busy)close();}}>
  {ids?<><label>主分类<select value={topic} onChange={e=>setTopic(e.target.value)}><option value="">待分类</option>{options}</select></label>
   <label>追加标签<input value={tags} placeholder="最多 3 个，用逗号分隔" onChange={e=>setTags(e.target.value)}/></label></>:<>
   <p className="muted">本页 {rows.length} 本。只保存已选分类，不确定的可跳过。支持修改建议标签。</p>
   <div className="suggest-list" onChange={()=>setDirty(true)}>{rows.map((row,i)=><div key={row.id}><strong>{row.title}</strong>
    <select aria-label={'分类 '+row.title} value={row.topic} onChange={e=>setRows(rows.map((r,j)=>i===j?{...r,topic:e.target.value}:r))}><option value="">跳过</option>{options}</select>
    <input aria-label={'标签 '+row.title} value={row.tags.join('，')} placeholder="标签" onChange={e=>setRows(rows.map((r,j)=>i===j?{...r,tags:e.target.value.split(/[,，]/)}:r))}/>
   </div>)}</div>
   {total>30&&<div className="row"><button disabled={page===1} onClick={()=>void turn(page-1)}>上一批</button>第 {page} 批<button disabled={page*30>=total} onClick={()=>void turn(page+1)}>下一批</button></div>}</>}
  {error&&<p role="alert">{error}</p>}
  {items.some(row=>row.tags.filter(t=>t.trim()).length>3)&&<p role="alert">一次最多追加三个标签。</p>}
  <button className="primary" disabled={busy||!items.length||items.some(x=>x.tags.length>3)} onClick={save}>确认整理 {items.length} 本</button>
 </Dialog>;
}
