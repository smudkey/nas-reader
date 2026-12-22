import {createContext,useContext,useState,type ReactNode} from 'react';
import {BookmarkPlus,Check,X} from 'lucide-react';
import {Dialog} from './components';
import type {Rule} from './SmartShelves';
import {useInterface} from './interfaceState';
import './readingHome.css';

export type Topic={name:string;count:number;icon?:string};
export type Board={topics:Topic[];unsorted:number};
export const emptyBoard:Board={topics:[],unsorted:0};
export const BoardContext=createContext(emptyBoard);
export const useBoard=()=>useContext(BoardContext);


export function HomeTabs({all,total,change,children}:{all:boolean;total:number;change:(all:boolean)=>void;children?:ReactNode}){
 const {preset}=useInterface();
 const tabs=preset==='catalog'?[true,false]:[false,true];
 return <div className="home-switch"><div role="group" aria-label="书库视图">
  {tabs.map(isAll=><button key={isAll?'all':'home'} aria-pressed={isAll===all} onClick={()=>change(isAll)}>
   {isAll?<>全部图书 <small>{total}</small></>:'阅读首页'}
  </button>)}
 </div>{children}</div>;
}

export function TopicTiles({topics,unsorted,open,manage}:{topics:Topic[];unsorted:number;open:(name:string)=>void;manage?:()=>void}){
 return <section className="home-topics"><div className="home-section-title">
  <h2>按主题找书</h2><div>
   {unsorted>0&&<button onClick={()=>open('待分类')}>待分类 {unsorted}</button>}
   {manage&&<button onClick={manage}>管理分类</button>}
  </div></div>
  <div className="topic-tiles">{topics.map((topic,i)=><button key={topic.name} data-tone={i%6} onClick={()=>open(topic.name)}>
   <strong>{topic.name}</strong><span>{topic.count} 本</span></button>)}</div>
 </section>;
}

export function TopicFilter({topics,topic,pick,tags,tag,chooseTag,counts}:{counts?:Record<string,number>;topics:Topic[];topic:string;pick:(value:string)=>void;tags:{value:string;count:number}[];tag:string;chooseTag:(v:string)=>void}){
 const related=counts&&[...topics.map(t=>t.name),'待分类'].filter(name=>counts[name]>0);
 return <div className="topic-refine">
  <select value={topic} aria-label="主分类" onChange={e=>pick(e.target.value)}><option value="">全部主题</option>
   {topics.map(t=><option key={t.name} value={t.name}>{t.name}（{t.count}）</option>)}<option>待分类</option>
  </select>
  {topic&&<button aria-pressed="true" onClick={()=>pick('')}>{topic}<X size={14}/></button>}
  {tag&&<button className="compact-tag" aria-pressed="true" onClick={()=>chooseTag('')}><Check size={14}/>{tag}<X size={14}/></button>}
  {tag&&counts&&related&&related.length>0&&<div className="related-topics" role="group" aria-label="标签所在主题">
   <button aria-pressed={!topic} onClick={()=>pick('')}>全部主题 {Object.values(counts).reduce((a,b)=>a+b,0)}</button>
   {related.map(name=><button key={name} aria-pressed={name===topic} onClick={()=>pick(name)}>{name} {counts[name]}</button>)}
  </div>}
  {!tag&&tags.slice(0,6).map(t=><button key={t.value} onClick={()=>chooseTag(t.value)}>{t.value} <small>{t.count}</small></button>)}
 </div>;
}

export function SaveFilter({rule,total,save}:{rule:Omit<Rule,'name'>;total:number;save:(rule:Rule)=>Promise<unknown>}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const description=[rule.topic,rule.tag,rule.keyword,rule.format.toUpperCase(),({reading:'在读',finished:'已读',to_read:'待读'} as Record<string,string>)[rule.status],rule.favorite&&'收藏'].filter(Boolean).join(' · ');
 return <><button className="text-button save-filter" onClick={()=>{setOpen(true);setError('');}}><BookmarkPlus size={16}/>保存为智能书单</button>
 {open&&<Dialog title="保存为智能书单" className="save-filter-dialog" onClose={()=>{if(!busy)setOpen(false);}}>
  <form onSubmit={async e=>{
   e.preventDefault();const name=String(new FormData(e.currentTarget).get('name')||'').trim();
   if(!name||busy)return;
   setBusy(true);try{await save({...rule,name,pinned:new FormData(e.currentTarget).has('pinned')});setOpen(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }}>
   <label>书单名称<input name="name" required maxLength={60} defaultValue={description.slice(0,60)}/></label>
   <p>{description}</p><strong>当前匹配 {total} 本</strong><p className="muted">每次打开时，自动显示符合条件的图书。</p>
   <label className="pin-filter"><input type="checkbox" name="pinned"/>固定在阅读首页（最多 3 个）</label>
   {error&&<p role="alert">{error}</p>}<button disabled={busy} className="primary">保存书单</button>
  </form></Dialog>}</>;
}
