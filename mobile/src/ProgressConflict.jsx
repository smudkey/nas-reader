import {useEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronLeft,Cloud,GitCompareArrows,Smartphone} from 'lucide-react';
import {progressChoiceHref,progressConflictRevision,progressComparison,progressLocation} from './progress-conflicts.mjs';

export function ProgressConflictAlert({entries,onOpen}){
 if(!entries.length)return null;
 const href=progressChoiceHref(entries);
 return <div className="offline-progress-alert">
  <a href={href} onClick={event=>{event.preventDefault();onOpen(href);}}>
   <GitCompareArrows size={20} aria-hidden="true"/><span><strong>{entries.length===1?'《'+entries[0].book.title+'》的阅读进度不同':entries.length+' 本书的阅读进度不同'}</strong>
    <small>选择保留的阅读位置</small></span><ArrowRight size={17} aria-hidden="true"/>
  </a>
 </div>;
}

export default function ProgressConflictPage({entries,selected,loaded,busy,onOpen,onReturn,onConfirm,error}){
 const entry=entries.find(item=>item.key===selected);
 const revision=progressConflictRevision(entry?.state);
 const [choice,setChoice]=useState(null),title=useRef(null);
 const active=choice?.revision===revision?choice.side:'';
 useEffect(()=>{window.scrollTo(0,0);title.current?.focus({preventScroll:true});},[selected]);
 const phone=entry?.state.position,nas=entry?.state.conflict.progress?.position;
 const labels=entry?progressComparison(phone,entry.state.status,nas,entry.state.conflict.status):[];
 const sameLabel=entry&&progressLocation(phone,entry.state.status)===progressLocation(nas,entry.state.conflict.status);
 const options=entry?[
  ['phone','手机进度',labels[0],Smartphone],
  ['nas','NAS 进度',labels[1],Cloud]
 ]:[];
 return <main className="offline-shelf offline-progress-page">
  <header className="offline-header"><button type="button" className="offline-shelf-back" aria-label="返回" onClick={onReturn} disabled={busy}><ChevronLeft size={24} aria-hidden="true"/></button>
   <div className="offline-heading"><h1 tabIndex={-1} ref={title}>{entry?'选择阅读进度':'待处理的阅读进度'}</h1></div>
  </header>
  {!loaded?<p role="status">正在读取本机进度…</p>:entry?<>
   <div className="offline-progress-intro"><p className="offline-progress-eyebrow">手机与 NAS 的位置不同</p><h2>{entry.book.title}</h2><p>确认后会从你选的位置继续阅读。</p>
   {sameLabel&&<p>两边的简略进度显示相同，请比较下方的具体位置。</p>}</div>
   <fieldset className="offline-progress-options" disabled={busy}>
    <legend className="sr-only">选择保留的位置</legend>
    {options.map(([side,label,position,Icon])=><label key={side} className="offline-progress-option">
     <input type="radio" name="progress-side" value={side} checked={active===side} onChange={()=>setChoice({revision,side})}/>
     <Icon size={20} aria-hidden="true"/><span><small>{label}</small><strong>{position}</strong></span>
    </label>)}
   </fieldset>
   <div className="offline-progress-confirm"><button type="button" className="primary" disabled={!active||busy}
    onClick={()=>onConfirm(entry,revision,active==='phone')}>{busy?'正在保存…':'确认保留'}</button>
    <button type="button" onClick={onReturn} disabled={busy}>稍后处理</button></div>
   {entries.length>1&&<button type="button" className="text-button offline-progress-more" onClick={()=>onOpen(progressChoiceHref(entries))} disabled={busy}>查看其他待处理图书</button>}
  </>:entries.length>0?<ul className="offline-progress-list">{entries.map(item=>{
   const [phone,nas]=progressComparison(item.state.position,item.state.status,item.state.conflict.progress?.position,item.state.conflict.status);
   return <li key={item.key}><a href={progressChoiceHref([item])} onClick={event=>{event.preventDefault();onOpen(progressChoiceHref([item]));}}>
    <GitCompareArrows size={19} aria-hidden="true"/><span><strong>{item.book.title}</strong><small>手机 {phone} · NAS {nas}</small></span><ArrowRight size={17} aria-hidden="true"/>
   </a></li>;
  })}</ul>:<p role="status">目前没有需要选择的阅读进度。</p>}
  {error&&<p role="alert" className="offline-progress-error">{error}</p>}
 </main>;
}
