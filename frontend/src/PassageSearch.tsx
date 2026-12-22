import {desktop} from './desktop';
import {useEffect,useRef,useState} from 'react';
import {BookOpenText,ChevronRight,Search} from 'lucide-react';
import {api,go} from './api';
import {Dialog} from './components';
import {createPortal} from 'react-dom';
import './discovery.css';

type Hit={book:string;title:string;author:string;version:string;format:string;chapter:string;section:number;paragraph:number;offset:number;length:number;pre:string;match:string;post:string};
type Cursor=number|string;
type Results={items:Hit[];next:Cursor|null};
type Props={scope?:string;initial:string;search?:(query:string,after:Cursor,signal:AbortSignal)=>Promise<Results>;onOpen?:(hit:Hit)=>void|Promise<void>};
const remote=(query:string,after:Cursor)=>api<Results>('/search/text','POST',{query,after});
export const passageLink=(hit:Hit)=>'section='+hit.section+'&hit='+[hit.paragraph,hit.offset,hit.length].join('.');
export default function PassageSearch({scope='NAS',initial,search=remote,onOpen}:Props){
 const [open,setOpen]=useState(false),[text,setText]=useState(''),[submitted,setSubmitted]=useState('');
 const [result,setResult]=useState<Results>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 const close=()=>{controller.current?.abort();setBusy(false);setOpen(false);};
 const find=async(term:string,cursor:Cursor=0)=>{
  term=term.trim();
  if(!term)return;
  controller.current?.abort();
  const job=new AbortController();controller.current=job;
  setBusy(true);setError('');
  if(!cursor){setSubmitted(term);setResult(undefined);}
  try{
   const next=await search(term,cursor,job.signal);
   if(!job.signal.aborted)setResult(old=>cursor&&old?{...next,items:[...old.items,...next.items]}:next);
  }catch(e){if(!job.signal.aborted)setError((e as Error).message);}
  finally{if(!job.signal.aborted)setBusy(false);}
 };
 const show=()=>{
  setOpen(true);setError('');
  const term=(initial.trim()||submitted).slice(0,120);
  setText(term);if(term)void find(term);
 };
 const read=async(hit:Hit)=>{
  try{
   if(onOpen)await onOpen(hit);
   else go('/read/'+hit.book+'/'+hit.version+'?'+passageLink(hit));
   close();
  }catch(e){setError((e as Error).message);}
 };
 return <>
  <button type="button" className="open-passages" aria-label="全文检索" title="全文检索" onClick={show}><BookOpenText size={17} aria-hidden="true"/>全文</button>
  {open&&createPortal(<Dialog title={desktop?'书库全文检索':scope+' 全文检索'} className="discovery-dialog" onClose={close}>
   <form className="passage-form" onSubmit={e=>{e.preventDefault();void find(text);}}>
    <input aria-label="正文关键词" maxLength={120} type="search" placeholder="输入要查找的原文" autoFocus value={text} onChange={e=>setText(e.target.value)}/>
    <button className="primary" disabled={!text.trim()}><Search size={16}/>搜索</button>
   </form>
   <p className="discovery-caption">搜索已提取的正文和已识别的扫描页。每页或每节展示首处匹配。</p>
   {error&&<p role="alert" className="error">{error}</p>}
   {result&&<><p className="discovery-caption" role="status">“{submitted}”　{result.items.length?'已找到 '+result.items.length+' 处'+(result.next?'，还有更多':''):'没有匹配内容，请更换关键词。'}</p>
    <ol className="passage-list">{result.items.map(item=><li key={item.version+':'+item.section}>
     <button type="button" onClick={()=>void read(item)}>
      <strong>{item.title}</strong><small>{item.format.toUpperCase()}　{item.format==='pdf'?'原第 '+(item.section+1)+' 页':'第 '+(item.section+1)+' 节'}</small>
      <span>{item.pre}<mark>{item.match}</mark>{item.post}</span><ChevronRight size={17} aria-hidden="true"/>
     </button>
    </li>)}</ol>
    {result.next!=null&&!busy&&<button onClick={()=>void find(submitted,result.next!)}>查看更多匹配</button>}
   </>}
   {busy&&<p role="status">正在搜索正文…</p>}
  </Dialog>,document.body)}
 </>;
}
