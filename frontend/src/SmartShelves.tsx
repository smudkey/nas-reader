import {desktop} from './desktop';
import {useEffect,useRef,useState} from 'react';
import {BookOpen,ChevronRight,Heart,NotebookPen,Plus,RefreshCw,Sparkles} from 'lucide-react';
import {api,go,type Book} from './api';
import {Dialog,Loading} from './components';
import './discovery.css';

export type Rule={pinned?:boolean;topic?:string;tag?:string;name:string;keyword:string;status:string;format:string;favorite:boolean;annotated:boolean;sort:string};
type Smart={id?:string;revision?:string;rule:Rule};
type SmartBook=Book&{localKey?:string};
type Command={action:string;id?:string;revision?:string;rule?:Rule;page?:number};
type Props={home?:boolean;canPin?:boolean;scope?:string;send?:(command:Command)=>Promise<any>;onBook?:(book:SmartBook)=>void};
const blank:Rule={name:'',keyword:'',status:'',format:'',favorite:false,annotated:false,sort:'recent'};
const presets=[
 {icon:BookOpen,rule:{...blank,name:'正在阅读',status:'reading',sort:'progress'}},
 {icon:Heart,rule:{...blank,name:'收藏待读',status:'to_read',favorite:true}},
 {icon:NotebookPen,rule:{...blank,name:'有笔记的书',annotated:true,sort:'progress'}}
];
const states:Record<string,string>={reading:'在读',finished:'已读',to_read:'待读'};
const remote=(command:Command)=>api('/smart-shelves','POST',command);
const criteria=(rule:Rule)=>[rule.topic,rule.tag,rule.keyword,states[rule.status],rule.format.toUpperCase(),rule.favorite&&'已收藏',rule.annotated&&'有笔记或书签'].filter(Boolean).join(' · ')||'整个书库';

export default function SmartShelves({home=false,canPin=true,scope=desktop?'本机':'NAS',send=remote,onBook}:Props){
 const [saved,setSaved]=useState<Smart[]>([]),[current,setCurrent]=useState<Smart>();
 const [editing,setEditing]=useState(false),[deleting,setDeleting]=useState(false),[saving,setSaving]=useState(false);
 const [page,setPage]=useState(1),[matches,setMatches]=useState<{books:SmartBook[];total:number}>();
 const [issue,setIssue]=useState(''),[listError,setListError]=useState(''),[revision,refresh]=useState(0);
 const transport=useRef(send);transport.current=send;
 const retry=()=>refresh(v=>v+1);
 useEffect(()=>{
  let live=true;
  setListError('');
  void transport.current({action:'list'}).then(result=>{if(live)setSaved(result.items);})
    .catch(e=>{if(live)setListError(e.message);});
  return()=>{live=false;};
 },[revision]);
 useEffect(()=>{
  if(!current||editing)return;
  let live=true;setIssue('');setMatches(undefined);
  void transport.current({action:'match',rule:current.rule,page}).then(result=>{
   if(live)setMatches(result);
  }).catch(e=>{if(live)setIssue(e.message);});
  return()=>{live=false;};
 },[current,editing,page,revision]);
 const open=(item:Smart,edit=false)=>{
  setCurrent(item);setEditing(edit);setDeleting(false);setMatches(undefined);setIssue('');setPage(1);
 };
 const save=async(action:'save'|'delete')=>{
  if(!current||saving)return;
  setSaving(true);setIssue('');
  try{
   const result=await send({...current,action,rule:{...current.rule,name:current.rule.name.trim(),keyword:current.rule.keyword.trim()}});
   if(action==='delete')setCurrent(undefined);else open(result);
   retry();
  }catch(e){setIssue((e as Error).message);}finally{setSaving(false);}
 };
 const patch=(change:Partial<Rule>)=>setCurrent(old=>old&&({...old,rule:{...old.rule,...change}}));
 const rule=current?.rule;
 const shown=home?saved.filter(item=>item.rule.pinned).slice(0,3):saved;
 if(home&&!shown.length)return null;
 return <section className="smart-shelves" aria-label="智能书单">
  <header><h2><Sparkles size={18} aria-hidden="true"/>智能书单</h2>
   {!home&&<button type="button" className="text-button" onClick={()=>open({rule:blank},true)}><Plus size={16}/>新建规则</button>}</header>
  {!home&&<>
  <p className="discovery-caption">{scope}书库 · 按条件实时归类，不改变手工书单。</p>
  {listError&&<p className="error" role="alert">{listError} <button onClick={retry}>重试</button></p>}
  <div className="smart-presets">{presets.map(({icon:Icon,rule})=><button key={rule.name} onClick={()=>open({rule})}>
   <Icon size={18} aria-hidden="true"/>{rule.name}</button>)}</div>
  </>}
  {shown.map(item=><button key={item.id} className="smart-row" onClick={()=>open(item)}>
   <span><strong>{item.rule.name}{!home&&item.rule.pinned?' · 已固定':''}</strong><small>{criteria(item.rule)}</small></span><ChevronRight size={17}/>
  </button>)}
  {current&&rule&&<Dialog title={editing?current.id?'编辑智能书单':'新建智能书单':rule.name} className="discovery-dialog" onClose={()=>{if(!saving)setCurrent(undefined);}}>
   {issue&&<p className="error" role="alert">{issue} {!editing&&<button onClick={retry}>刷新</button>}</p>}
   {editing?<form className="rule-form" onSubmit={e=>{e.preventDefault();void save('save');}}>
    <label>名称<input required autoFocus maxLength={60} value={rule.name} placeholder="例如：投资类待读" onChange={e=>patch({name:e.target.value})}/></label>
    {canPin&&<div><label>主分类<input maxLength={32} placeholder="不限" value={rule.topic??''} onChange={e=>patch({topic:e.target.value})}/></label>
     <label>标签<input maxLength={120} placeholder="精确匹配" value={rule.tag??''} onChange={e=>patch({tag:e.target.value})}/></label></div>}
    <label>书目关键词<input maxLength={100} value={rule.keyword} placeholder="书名、作者、标签、出版社、系列或 ISBN" onChange={e=>patch({keyword:e.target.value})}/></label>
    <div><label>阅读状态<select value={rule.status} onChange={e=>patch({status:e.target.value})}>
     <option value="">不限</option>{Object.entries(states).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
     <label>文件格式<select value={rule.format} onChange={e=>patch({format:e.target.value})}><option value="">不限</option>
     {['pdf','epub','txt','md'].map(fmt=><option key={fmt} value={fmt}>{fmt.toUpperCase()}</option>)}</select></label></div>
    <div><label className="rule-check"><input type="checkbox" checked={rule.favorite} onChange={e=>patch({favorite:e.target.checked})}/>仅收藏</label>
     <label className="rule-check"><input type="checkbox" checked={rule.annotated} onChange={e=>patch({annotated:e.target.checked})}/>有笔记或书签</label></div>
    <label>显示顺序<select value={rule.sort} onChange={e=>patch({sort:e.target.value})}>
     <option value="recent">最近添加</option><option value="progress">最近阅读</option><option value="title">按书名</option></select></label>
    {canPin&&<label className="rule-check"><input type="checkbox" checked={!!rule.pinned} onChange={e=>patch({pinned:e.target.checked})}/>固定在阅读首页（最多 3 个）</label>}
    <small>只收录同时满足所选条件的图书。规则保存在{scope}。</small>
    <button className="primary" disabled={saving||!rule.name.trim()}>保存智能书单</button>
   </form>:<>
    <p className="discovery-caption">{criteria(rule)}{matches?'　共 '+matches.total+' 本':''}</p>
    <div className="smart-actions">
     <button onClick={()=>open(current,true)}>{current.id?'编辑规则':'另存为新规则'}</button>
     <button aria-label="刷新书单" onClick={retry}><RefreshCw size={16}/></button>
     {current.id&&<button className="text-button" onClick={()=>setDeleting(!deleting)}>删除规则</button>}
    </div>
    {deleting&&<p>只删除这条规则，图书和笔记会保留。 <button disabled={saving} onClick={()=>void save('delete')}>确认删除规则</button></p>}
    {!matches&&!issue&&<Loading/>}
    {matches?.total===0&&<p>暂无匹配图书。可以修改条件，或等待新书入库。</p>}
    {matches?.books.map(book=><button className="smart-row" key={book.localKey??book.id}
     onClick={()=>{setCurrent(undefined);if(onBook)onBook(book);else go('/book/'+book.id);}}>
     <span><strong>{book.title}</strong><small>{[book.author,states[book.status],book.versions.map(v=>v.format.toUpperCase()).join(' / ')].filter(Boolean).join(' · ')}</small></span><ChevronRight size={17}/></button>)}
    {matches&&(page>1||matches.total>24)&&<div className="smart-actions">
     <button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><span>{page} / {Math.ceil(matches.total/24)}</span>
     <button disabled={page*24>=matches.total} onClick={()=>setPage(page+1)}>下一页</button></div>}
   </>}
  </Dialog>}
 </section>;
}
