import {useId,useState} from 'react';
import {Check} from 'lucide-react';
import {useBoard} from './ReadingHome';
import {TopicIcon} from './TopicIcons';
import './bookTopics.css';

type Props={current?:string;onAssign:(topic:string)=>Promise<void>;local?:boolean;disabled?:boolean};

export default function BookTopicPicker({current='',onAssign,local,disabled}:Props){
 const {topics}=useBoard();
 const [busy,setBusy]=useState(false),[expanded,setExpanded]=useState(false),[error,setError]=useState('');
 const id=useId();
 const visible=expanded?topics:topics.filter((t,i)=>i<7||t.name===current);
 async function assign(topic:string){
  if(busy||disabled||topic===current)return;
  setBusy(true);setError('');
  try{await onAssign(topic);}
  catch(e){setError(e instanceof Error?e.message:'主题保存失败，请重试。');}
  finally{setBusy(false);}
 }
 return <section className="book-topics" aria-labelledby={id}>
  <h2 id={id}>主题分类{local&&<small>仅本机</small>}</h2>
  <div role="group" aria-label="点击切换图书主题" aria-busy={busy}>
   {[...visible,{name:'',icon:undefined}].map(t=><button type="button" key={t.name} disabled={busy||disabled}
     aria-pressed={t.name===current} onClick={()=>void assign(t.name)}>
     <TopicIcon name={t.name||'待分类'} icon={t.icon}/>{t.name||'待分类'}
     {t.name===current&&<Check size={14} aria-hidden="true"/>}</button>)}
   {(expanded||topics.length>visible.length)&&<button type="button" aria-expanded={expanded}
    onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'全部主题（'+topics.length+'）'}</button>}
  </div>
  {error&&<p className="error" role="alert">{error}</p>}
 </section>;
}
