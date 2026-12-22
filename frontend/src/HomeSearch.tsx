import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowRight,Search} from 'lucide-react';
import type {Book} from './api';

export default function HomeSearch({query,setQuery,submit,find,detail,cover,children}:{
 query:string;setQuery:(q:string)=>void;submit:()=>void;children:ReactNode;
 find:(q:string,signal:AbortSignal)=>Promise<{total:number;books:Book[]}>;
 detail:(b:Book)=>void;cover:(b:Book)=>ReactNode;
}){
 const [show,pop]=useState(false),[result,setResult]=useState<{total:number;books:Book[]}>(),[error,setError]=useState('');
 const ref=useRef(find);ref.current=find;
 const term=query.trim();
 useEffect(()=>{
  setResult(undefined);setError('');
  if(!term||!show)return;
  const controller=new AbortController();
  const timer=setTimeout(()=>void ref.current(term,controller.signal).then(data=>{
   if(!controller.signal.aborted)setResult(data);
  }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}),180);
  return()=>{clearTimeout(timer);controller.abort();};
 },[show,term]);
 const all=()=>{pop(false);submit();};
 return <div className="q-find" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))pop(false);}} onKeyDown={e=>{if(e.key==='Escape')pop(false);}}>
  <Search size={18}/><input aria-label="搜索图书" type="search" enterKeyHint="search" placeholder="搜索书名、作者或标签" value={query} onFocus={()=>pop(true)}
   onChange={e=>{setQuery(e.target.value);pop(true);}} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)all();}}/>
  {children}
  {show&&term&&<div className="q-panel" onMouseDown={e=>e.preventDefault()}>
   <p role="status">{error||(!result?'搜索中…':result.total?'找到 '+result.total+' 本':'未找到图书，试试作者名或标签')}</p>
   {result?.books.slice(0,4).map(b=><button className="quick-result" key={b.id} onClick={()=>{pop(false);detail(b);}}>
     {cover(b)}<span>{b.title}<small>{[b.author,b.topic].filter(Boolean).join(' · ')}</small></span></button>)}
   {!!result?.total&&<button onClick={all}>查看全部结果与筛选 <ArrowRight size={15}/></button>}
  </div>}
 </div>;
}
