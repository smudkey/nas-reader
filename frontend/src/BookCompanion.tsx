import {BookMarked,NotebookPen} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api,askConfirm,notify,type Book,type Content,type Shelf,type Version} from './api';
import {browseNotes,type Entry} from './NotebookWorkspace';
import {Cover} from './components';
import type {ReadingMap} from './contentWindow';

function useMatches(q:string,exclude:string,versions=false){
 const [state,setState]=useState<{q:string;books:Book[];error?:string}>();
 useEffect(()=>{
  if(!q.trim())return;
  const ctrl=new AbortController();
  const timer=setTimeout(()=>void api<{books:Book[]}>(versions?'/catalog/versions/'+exclude:'/catalog/page?size=10&q='+encodeURIComponent(q.trim()),'GET',undefined,ctrl.signal)
   .then(r=>{if(!ctrl.signal.aborted)setState({q,books:r.books.filter(b=>b.id!==exclude)});})
   .catch(e=>{if(!ctrl.signal.aborted)setState({q,books:[],error:e.message});}),250);
  return()=>{ctrl.abort();clearTimeout(timer);};
 },[q,exclude,versions]);
 return state?.q===q?state:undefined;
}

export function BookCompanion({book,shelves}:{book:Book;shelves:Shelf[]}){
 const [notes,setNotes]=useState<Entry[]>(),[error,setError]=useState('');
 const own=shelves.filter(s=>s.book_ids.includes(book.id));
 const term=book.series||book.author||book.tags[0]||'';
 const related=useMatches(term,book.id);
 useEffect(()=>{
  const ctrl=new AbortController();
  browseNotes({view:'notes',book:book.id,size:3},ctrl.signal).then(r=>setNotes(r.items)).catch(e=>{if(!ctrl.signal.aborted)setError(e.message);});
  return()=>ctrl.abort();
 },[book.id]);
 const url='#/notes?book='+book.id;
 return <div className="pro-overview">
  <section><h3>最近笔记 <a href={url}>查看全部</a></h3>
   {error||(!notes?'正在读取…':!notes.length?<div className="companion-empty">
     <NotebookPen size={21}/><span><strong>还没有笔记</strong>阅读时选中文字，即可添加高亮与笔记。</span>
    </div>:notes.map(n=>
    <a className="pro-quote" key={n.id} href={url+'&note='+n.id}>{n.note||n.quote||'书签'}</a>))}
  </section>
  <section><h3>所在书单</h3>{own.length?own.map(s=><a key={s.id} href={'#/library/'+s.id}>{s.name}</a>):<div className="companion-empty"><BookMarked size={20}/>尚未加入书单</div>}</section>
  {!!related?.books.length&&<section className="pro-related"><h3>书库中与「{term}」相关的书</h3>
   {related.books.slice(0,4).map(b=><a key={b.id} href={'#/book/'+b.id}><Cover small book={b}/>{b.title}</a>)}</section>}
 </div>;
}

export function Chapters({version}:{version:Version}){
 const [rows,setRows]=useState<Content['outline']>(),[error,setError]=useState('');
 useEffect(()=>{
  const ctl=new AbortController();
  async function load(){
   const base='/versions/'+version.id;
   const content=await api<Content>(base+'/content?structure=true&start=0&limit=1','GET',undefined,ctl.signal);
   if(content.outline?.length||version.format==='pdf')return content.outline||[];
   const map=await api<ReadingMap>(base+'/reading-map','GET',undefined,ctl.signal);
   const skip=new Set(map.continuations);
   return map.titles.map((label,section)=>({label,section,level:1})).filter(row=>row.label&&!skip.has(row.section));
  }
  load().then(setRows).catch(e=>{if(!ctl.signal.aborted)setError(e.message);});
  return()=>ctl.abort();
 },[version.id]);
 return <nav className="pro-chapters" aria-label="章节目录">{error||(!rows?'正在读取目录…':!rows.length?'此版本没有可用目录。':rows.map((item,i)=>
  <a key={i} style={{paddingInlineStart:12*Math.max(1,Math.min(5,item.level))}} href={'#/read/'+version.book_id+'/'+version.id+'?section='+item.section+'&chapter='+(item.paragraph||0)}>{item.label}</a>))}</nav>;
}

export function AssociateVersion({book,onRefresh}:{book:Book;onRefresh:()=>void}){
 const [q,setQ]=useState(book.title),[busy,setBusy]=useState(false);
 const matches=useMatches(q,book.id,q===book.title);
 const info=(b:Book)=>[b.author,b.publisher,b.year,b.isbn,...b.versions.map(v=>v.format.toUpperCase())].filter(Boolean).join(' · ');
 const merge=async(other:Book)=>{
  if(!await askConfirm('将《'+other.title+'》('+info(other)+') 合并到《'+book.title+'》？保留本书资料及双方文件、笔记和阅读记录。此操作不能直接撤销。'))return;
  setBusy(true);
  try{await api('/books/'+book.id+'/merge','POST',{other_id:other.id});setQ('');onRefresh();notify('已关联文件版本');}
  catch(e){notify((e as Error).message);}finally{setBusy(false);}
 };
 return <section className="pro-merge"><p>保留《{book.title}》 · {info(book)}</p>
  <p>默认按 ISBN 或规范化书名查找。请核对作者、译者、出版社和版次，确认是同一作品后再合并。</p>
  <input aria-label="搜索要关联的记录" placeholder="书名、作者或 ISBN" type="search" value={q} onChange={e=>setQ(e.target.value)}/>
  {matches?.error||(!q.trim()?null:!matches?'正在查找…':!matches.books.length?'未找到其他记录':matches.books.map(b=>
   <div key={b.id}><span>{b.title}<small>{info(b)}</small></span><button disabled={busy} onClick={()=>void merge(b)}>合并到本书</button></div>))}
 </section>;
}
