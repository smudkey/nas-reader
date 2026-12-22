import {useLayoutEffect,useRef} from 'react';
import {Bookmark,List,LocateFixed,NotebookPen,Search,X} from 'lucide-react';
import {IconButton} from './components';
import type {Note} from './api';

export type ReaderNavTab='toc'|'search'|'bookmarks'|'notes';
export type ReaderMatchView={key:string;label:string;pre:string;match:string;post:string};
const tabs=[['toc','目录',List],['search','搜索',Search],['bookmarks','书签',Bookmark],['notes','笔记',NotebookPen]] as const;
type Props={tab:ReaderNavTab;onTab:(next:ReaderNavTab)=>void;onClose:()=>void;
 entries:{key:string;label:string;level:number;active:boolean;open:()=>void}[];
 query:string;onQuery:(next:string)=>void;results:ReaderMatchView[];activeIndex:number;searching:boolean;searchError:boolean;
 onMatch:(index:number)=>void;canReturn:boolean;onReturn:()=>void;
 notes:Note[];onAddNote:()=>void;onJump:(note:Note)=>void;onEdit:(note:Note)=>void};

export default function ReaderNavigator({tab,onTab,onClose,entries,query,onQuery,results,activeIndex,searching,searchError,onMatch,canReturn,onReturn,notes,onAddNote,onJump,onEdit}:Props){
 const bar=useRef<HTMLDivElement>(null);
 const scroller=useRef<HTMLDivElement>(null);
 const current=useRef<HTMLButtonElement>(null);
 const chapterKey=tab==='toc'?entries.find(item=>item.active)?.key:undefined;
 function centerChapter(){
  const box=scroller.current,row=current.current;
  if(!box||!row)return;
  // Scroll only the directory, never the reader or its outer WebView.
  box.scrollTop=row.offsetTop-(box.clientHeight-row.offsetHeight)/2;
 }
 useLayoutEffect(()=>{
  const box=scroller.current,row=current.current;
  if(chapterKey===undefined||!box||!row)return;
  centerChapter();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(centerChapter);
  observer.observe(box);observer.observe(row);
  return()=>observer.disconnect();
 },[chapterKey]);
 const list=notes.filter(note=>tab==='bookmarks'?note.kind==='bookmark':note.kind!=='bookmark');
 return <aside className="reader-panel toc-panel reader-navigator" aria-label="阅读导航">
  <div className="section-heading">
   <h2>阅读导航</h2>
   {chapterKey!==undefined&&<IconButton label="定位当前章节" onClick={centerChapter}><LocateFixed size={18}/></IconButton>}
   <IconButton label="关闭面板" onClick={onClose}><X size={18}/></IconButton>
  </div>
  <div ref={bar} className="reader-nav-tabs" role="tablist" aria-label="本书导航" onKeyDown={event=>{
   const index=tabs.findIndex(([id])=>id===tab);
   const target=event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:-1;
   if(target<0)return;event.preventDefault();event.stopPropagation();onTab(tabs[target][0]);bar.current?.querySelectorAll('button')[target]?.focus();
  }}>
   {tabs.map(([id,label,Icon])=><button type="button" key={id} role="tab" id={'reader-nav-'+id} aria-controls="reader-nav-content" aria-selected={tab===id} tabIndex={tab===id?0:-1} onClick={()=>onTab(id)}><Icon size={16} aria-hidden="true"/>{label}</button>)}
  </div>
  <div key={tab} ref={scroller} id="reader-nav-content" role="tabpanel" aria-labelledby={'reader-nav-'+tab} className="reader-nav-content">
   {tab==='toc'&&<div className="chapter-list">{entries.map(item=><button key={item.key} ref={item.active?current:undefined} data-outline-level={item.level} style={{paddingInlineStart:10+(item.level-1)*12}} className={item.active?'active':''} aria-current={item.active?'location':undefined} onClick={item.open}><span>{item.label}</span></button>)}</div>}
   {tab==='search'&&<>
    <input type="search" aria-label="搜索本书内容" placeholder="输入关键词" maxLength={160} value={query} onChange={event=>onQuery(event.target.value)}/>
    <div className="reader-search-status"><small role="status">{searching?'正在搜索…':searchError?'暂时无法搜索原书，请重试。':!query.trim()?'按段落查找本书内容':results.length>=300?'显示前 300 处命中':results.length?'找到 '+results.length+' 处':'没有找到匹配的文字'}</small>{canReturn&&<button className="text-button" onClick={onReturn}>返回原阅读位置</button>}</div>
    <div className="chapter-list reader-search-results">{results.map((item,index)=><button key={item.key} className={activeIndex===index?'active':''} aria-current={activeIndex===index?'location':undefined} onClick={()=>onMatch(index)}>
     <strong>{item.label}</strong><span>{item.pre}<mark>{item.match}</mark>{item.post}</span>
    </button>)}</div>
   </>}
   {(tab==='notes'||tab==='bookmarks')&&<>
    {tab==='notes'&&<button onClick={onAddNote}>添加整书备注</button>}
    {list.length===0&&<p className="muted fine">{tab==='notes'?'选中正文可高亮、写备注或添加笔记。':'点击工具栏的「添加书签」记下当前位置。'}</p>}
    {list.map(note=><div className="note-item" key={note.id}>
     {note.important&&<small className="reader-important-note">重点</small>}{note.quote&&<blockquote>{note.quote}</blockquote>}
     {tab==='notes'&&<p>{note.note}</p>}
     <button className="text-button" onClick={()=>onJump(note)}>{tab==='bookmarks'&&note.note?note.note:'前往第 '+note.page+' 页'}</button>
     {tab==='notes'&&<button className="text-button" onClick={()=>onEdit(note)}>编辑</button>}
    </div>)}
   </>}
  </div>
 </aside>;
}
