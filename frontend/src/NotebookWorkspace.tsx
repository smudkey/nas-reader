import {desktop} from './desktop';
import {ToolbarSearch} from './DesktopBar';
import {useEffect,useState,type ReactNode} from 'react';
import {ArrowLeft,BookOpen,ChevronRight,Search,Shuffle} from 'lucide-react';
import {api,notify,saveFile,type Note} from './api';
import {notesMarkdown,noteKind} from './noteBooks';
import './note-library.css';
import './workspace.css';

export type Entry=Note&{title:string;author:string;readable?:string;amount?:number;excerpt?:string};
type Query={view:'notes'|'books'|'review';q?:string;kind?:string;book?:string;note?:string;page?:number;size?:number};
type Result={items:Entry[];books:number;total:number};
type Load=(body:Query,signal?:AbortSignal)=>Promise<Result>;
export const browseNotes:Load=(body,signal)=>api('/catalog/notes','POST',body,signal);
const date=(s:string)=>new Date(s).toLocaleDateString('zh-CN');
const kinds=[['all','全部类型'],['important','重点笔记'],['annotated','有注释'],['highlight','划线'],['annotation','注释'],['bookmark','书签'],['region','区域笔记'],['book','整书备注']];

function usePage(load:Load,query:Query|undefined,revision:number){
 const key=JSON.stringify([query,revision]);
 const [value,setValue]=useState<{key:string;result?:Result;error?:string}>();
 useEffect(()=>{
  if(!query)return;
  const controller=new AbortController();
  const timer=setTimeout(()=>void load(query,controller.signal).then(result=>{
   if(!controller.signal.aborted)setValue({key,result});
  }).catch(error=>{if(!controller.signal.aborted)setValue({key,error:error.message||'笔记载入失败'});}),query.q?180:0);
  return()=>{clearTimeout(timer);controller.abort();};
 },[load,key]);
 return value?.key===key?value:undefined;
}

export function NotebookWorkspace({load=browseNotes,hash,actions,revision=0,phone=false}:{
 load?:Load;hash:string;actions?:(n:Entry)=>ReactNode;revision?:number;phone?:boolean;
}){
 const params=new URLSearchParams(hash.split('?')[1]);
 const book=params.get('book')||'',note=params.get('note')||'';
 const q=params.get('q')||'',kind=params.get('kind')||'all';
 const page=Math.max(1,parseInt(params.get('page')||'1')||1);
 const [retry,setRetry]=useState(0),[exporting,setExporting]=useState(false);
 const [word,setWord]=useState(q);
 const [wide,setWide]=useState(()=>!phone&&innerWidth>=1060);
 useEffect(()=>{
  const handler=()=>setWide(!phone&&innerWidth>=1060);
  window.addEventListener('resize',handler);return()=>window.removeEventListener('resize',handler);
 },[phone]);
 const link=(patch:Record<string,string>)=>{
  const target=new URLSearchParams(params);
  for(const [k,v] of Object.entries(patch))v?target.set(k,v):target.delete(k);
  return (phone?'#notes':'#/notes')+(target.size?'?'+target:'');
 };
 useEffect(()=>{setWord(q);},[q,book]);
 useEffect(()=>{
  if(word===q)return;
  const timer=setTimeout(()=>{location.replace(link({q:word,page:'',note:''}));},220);
  return()=>clearTimeout(timer);
 },[word,hash]);
 const query:Query={view:book?'notes':'books',book,q,kind,page,size:24};
 const list=usePage(load,query,revision+retry);
 const detail=usePage(load,note?{view:'notes',note,book}:undefined,revision+retry);
 const rows=list?.result?.items||[],total=list?.result?.total??0;
 const pages=Math.max(1,Math.ceil((book?total:list?.result?.books??0)/24));
 const selected=note?detail?.result?.items[0]:wide&&book?rows[0]:undefined;
 const bookLink=(id:string,search:string)=>link({book:id,note:'',page:'',q:search,...(!book?{fromPage:String(page),fromQuery:q,fromKind:kind}:{})});
 const back=note?link({note:''}):link({book:'',note:'',page:params.get('fromPage')||'',q:params.get('fromQuery')||'',kind:params.get('fromKind')||'',fromPage:'',fromKind:'',fromQuery:''});
 const openNote=(item:Entry)=>link({book:item.book_id,note:item.id});
 const review=async()=>{
  try{
   const item=(await load({...query,view:'review',size:1,page:1})).items[0];
   if(item)location.hash=bookLink(item.book_id,'')+'&note='+encodeURIComponent(item.id);
  }catch(e){notify((e as Error).message);}
 };
 const download=async(format:string)=>{
  setExporting(true);
  try{
   const all:Entry[]=[];
   for(let i=1;all.length<total;i++){
    const chunk=await load({...query,view:'notes',page:i,size:100});
    if(!chunk.items.length||chunk.total!==total)throw Error('笔记有变化，请刷新后重新导出。');
    all.push(...chunk.items);
   }
   if(new Set(all.map(n=>n.id)).size!==total)throw Error('笔记已更新，请重新导出。');
   if(format==='json')saveFile('阅读笔记.json',JSON.stringify(all,null,2));
   else saveFile('阅读笔记.md',notesMarkdown(all.map(n=>({title:n.title,author:n.author,note:n,bookKey:n.book_id}))),'text/markdown;charset=utf-8');
  }catch(e){notify((e as Error).message);}finally{setExporting(false);}
 };
 const error=list?.error||detail?.error;
 const showList=!note||wide;
 return <section className="notebook pro-notebook" aria-label="按图书浏览笔记">
  {(book||note)&&<a className="notebook-back" href={back}><ArrowLeft size={16}/>{note?'返回本书笔记':'返回笔记书目'}</a>}
  {error&&<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
  {showList&&<><div className="notebook-heading"><div><h2>{book?selected?.title||rows[0]?.title||'本书笔记':'笔记书目'}</h2>
   <p aria-live="polite">{list?.result?(book?'':list.result.books+' 本书 · ')+total+' 条记录':'正在读取笔记…'}</p></div></div>
   <div className="notebook-tools">
    <ToolbarSearch><label className="notebook-search"><Search size={17}/><input type="search" aria-label={book?'搜索本书笔记':'搜索书名、作者、原文或备注'} placeholder={book?'搜索本书笔记':'书名、作者、原文或 #标签'} maxLength={160} value={word} onChange={e=>setWord(e.target.value)}/></label></ToolbarSearch>
    <select aria-label="笔记类型" value={kind} onChange={e=>{location.hash=link({kind:e.target.value,page:'',note:''});}}>{kinds.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
    <button disabled={!total} onClick={review}><Shuffle size={16}/>随机回顾</button>
    {!phone&&<select aria-label="导出笔记" disabled={exporting||!total} value="" onChange={e=>void download(e.target.value)}>
     <option value="" disabled>{exporting?'导出中…':'导出匹配记录（'+total+'）'}</option><option value="md">Markdown</option><option value="json">JSON</option>
    </select>}
   </div></>}
  <div className={'notebook-columns'+(book&&wide?' split':'')}>
   {showList&&<div><ul className="notebook-list">
    {rows.map(n=>book?<li key={n.id}><a className="notebook-row notebook-note-row" data-color={n.color} aria-current={selected?.id===n.id?'true':undefined} href={openNote(n)}>
     <span><span className="notebook-preview">{n.note||n.quote||noteKind(n.kind)}</span><small>{noteKind(n.kind)} · {date(n.updated)} {n.important?' · 重点':''}</small></span><ChevronRight size={17}/></a></li>:
     <li key={n.book_id}><a className="notebook-row notebook-book-row" href={bookLink(n.book_id,[n.title,n.author].some(a=>a?.toLowerCase().includes(q.toLowerCase()))?'':q)}>
      <span className="notebook-icon"><BookOpen size={19}/></span><span><strong>{n.title}</strong><small>{[n.author,date(n.updated)].filter(Boolean).join(' · ')}</small><span className="notebook-excerpt">{n.excerpt||noteKind(n.kind)}</span></span>
      <span className="notebook-count">{n.amount} 条</span><ChevronRight size={17}/></a></li>)}
   </ul>{list?.result&&!rows.length&&<p className="notebook-status">{q||kind!=='all'?'没有找到符合条件的笔记':desktop?'本机暂无笔记':'NAS 暂无笔记'}</p>}
   {(pages>1||page>1)&&<div className="pro-pages"><button disabled={page<=1} onClick={()=>{location.hash=link({page:String(page-1),note:''});}}>上一页</button>{page} / {pages}<button disabled={page>=pages} onClick={()=>{location.hash=link({page:String(page+1),note:''});}}>下一页</button></div>}</div>}
   {selected?<article className="notebook-detail" data-color={selected.color} aria-label="笔记详情">
    <p className="notebook-book-label">{selected.title}</p><h2>笔记详情</h2>
    <p className="notebook-meta">{noteKind(selected.kind)} · {date(selected.updated)} {selected.important?' · 重点':''}</p>
    {selected.quote&&<><h3>原文摘录</h3><blockquote>{selected.quote}</blockquote></>}
    <h3>我的注释</h3><p className="notebook-body">{selected.note||'尚未添加个人注释。'}</p>
    <div className="notebook-actions">{actions?.(selected)}</div>
   </article>:note&&!error&&<p>{detail?'未找到这条笔记':'正在打开…'}</p>}
  </div>
 </section>;
}
