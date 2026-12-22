import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight} from 'lucide-react';
import {pageJumpTarget} from './readerNavigation';
import {notify} from './api';

export default function ReaderPageJump({page,total,unit,pending,reference,onJump,onEditing}:{page:number;total:number;unit:string;pending:boolean;reference?:boolean;onJump:(index:number)=>void;onEditing?:(editing:boolean)=>void}){
 const [draft,setDraft]=useState<string|null>(null),[invalid,setInvalid]=useState(false);
 const input=useRef<HTMLInputElement>(null);
 const settle=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const callback=useRef(onEditing);callback.current=onEditing;
 useEffect(()=>()=>{clearTimeout(settle.current);callback.current?.(false);},[]);
 const reset=()=>{setDraft(null);setInvalid(false);input.current?.blur();};
 const submit=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const index=pageJumpTarget(draft??String(page),pending?Number.MAX_SAFE_INTEGER:total);
  if(index===null){setInvalid(true);notify(`请输入 1 至 ${total} 的${unit==='节'?'章节序号':'页码'}。`);return;}
  onJump(index);reset();
 };
 return <form className="page-jump reader-page-form" aria-label="跳转阅读位置" onSubmit={submit}>
  <label className="page-jump-field">
   <input ref={input} aria-label={unit==='节'?'章节序号':'阅读页码'} aria-invalid={invalid} type="text" inputMode="numeric" enterKeyHint="go" autoComplete="off" spellCheck={false} value={draft??String(page)} onFocus={event=>{clearTimeout(settle.current);callback.current?.(true);event.currentTarget.select();}} onBlur={()=>{settle.current=setTimeout(()=>callback.current?.(false),380);}} onChange={event=>{setDraft(event.currentTarget.value);setInvalid(false);}} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();reset();}}}/>
  </label>
  <span title={pending?'正在更新页数':reference?'跨设备定位使用固定页码，不随字号变化。':undefined} aria-live="polite">
   {' / '}{pending?'…':total}{!pending&&!reference&&(' '+(unit==='页'?'原页':unit))}
  </span>
  <button type="submit" className="icon-button page-jump-submit" aria-label="跳转到输入位置" title="跳转" onPointerDown={event=>{if(document.activeElement===input.current)event.preventDefault();}}><ArrowRight size={17}/></button>
 </form>;
}
