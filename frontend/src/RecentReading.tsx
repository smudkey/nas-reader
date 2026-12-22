import {desktop} from './desktop';
import {useInterface} from './interfaceState';
import {BookOpen,ChevronRight} from 'lucide-react';
import {readBook,type Book} from './api';
import {Cover} from './components';
import {inProgressReading} from './readingHistory';
import './recentReading.css';

export default function RecentReading({books,statusNames,total}:{total:number;books:readonly Book[];statusNames:Record<string,string>}){
 const {scope}=useInterface();
 const recent=inProgressReading(books).slice(0,3);
 if(!recent.length)return null;
 if(desktop)return <section className="desk-recent" aria-labelledby="desk-recent-title">
  <header><h2 id="desk-recent-title">继续阅读</h2><a href="#/library/reading">全部在读 {total}<ChevronRight size={16}/></a></header>
  <div className="desk-recent-list">{recent.map(b=>{
   const position=b.progress?.position;
   const version=b.versions.find(v=>v.id===b.progress?.version_id);
   const usable=version?.available?version:b.versions.find(v=>v.available);
   const fraction=Math.round(Math.max(0,Math.min(1,position?.fraction||0))*100);
   let chapter='';
   try{
    const [section,name]=JSON.parse(localStorage.getItem(scope+':chapter:'+version?.id)||'[]');
    if(section===position?.section&&typeof name==='string')chapter=name;
   }catch{/* A stale label never prevents reading. */}
   const label=chapter||((version?.format==='pdf'&&position?.section!=null)?'第 '+(position.section+1)+' 页':b.author||version?.format.toUpperCase()||'在读');
   return <article key={b.id}>
    <a href={'#/book/'+b.id} aria-label={'查看图书详情：'+b.title}><Cover book={b} small/></a>
    <div><h3 title={b.title}><a href={'#/book/'+b.id}>{b.title}</a></h3>
     <p title={label}>{label}</p><div className="desk-meter"><progress value={fraction} max={100} aria-label={b.title+'的阅读进度'}/><small>{fraction}%</small></div>
     <button disabled={!usable} className="recent-reading-resume" onClick={()=>readBook(b,undefined,usable?.id)} aria-label={'继续阅读：'+b.title}>{usable?'继续阅读':'文件不可用'}<ChevronRight size={15}/></button>
    </div>
   </article>;
  })}</div>
 </section>;
 return <section className="recent-reading" aria-labelledby="recent-reading-title">
  <div className="section-heading"><h2 id="recent-reading-title">最近阅读</h2><a className="library-reading-more" href="#/library/reading">全部在读 {total}<ChevronRight size={16} aria-hidden="true"/></a></div>
  <ul>{recent.map(book=>{
   const position=book.progress?.position??{},finished=book.status==='finished';
   const percent=Number.isFinite(position.fraction)?Math.round(Math.max(0,Math.min(1,position.fraction!))*100):0;
   return <li className="recent-reading-card" key={book.id}>
    <a className="recent-reading-detail" href={'#/book/'+book.id} aria-label={'查看图书详情：'+book.title}>
     <Cover book={book} small/>
     <div className="recent-reading-info">
      <h3 title={book.title}>{book.title}</h3>
      <span className="recent-reading-status" data-finished={finished}>{book.author||statusNames[book.status]||'在读'}</span>
      {!finished&&<div className="recent-reading-meter"><progress value={percent} max={100} aria-label={`${book.title}的阅读进度`}/><span>{percent}%</span></div>}
     </div>
    </a>
    <button className="recent-reading-resume" aria-label={`${finished?'再次打开':'继续阅读'}：${book.title}`} onClick={()=>readBook(book)}>
     <BookOpen size={17} aria-hidden="true"/>{finished?'再次打开':'继续阅读'}
    </button>
   </li>;
  })}</ul>
 </section>;
}
