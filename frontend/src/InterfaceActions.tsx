import {createPortal} from 'react-dom';
import {Children,useState,type ReactNode} from 'react';
import {Ellipsis,Share2} from 'lucide-react';
import {useMenuDismiss} from './useMenuDismiss';
import {useInterface} from './interfaceState';
import {Dialog} from './components';

export function MoreActions({children,title='更多操作',label}:{children:ReactNode;title?:string;label?:ReactNode}){
 const [open,set]=useState(false);
 const menu=useMenuDismiss(open,()=>set(false));
 if(!Children.toArray(children).length)return null;
 return <span className="ui-more" onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();set(false);menu.trigger.current?.focus();}}}>
  <button type="button" className={label?"menu-label":"icon-button"} aria-label={title} title={title} aria-expanded={open} ref={menu.trigger} onClick={()=>set(!open)}>{label||<Ellipsis size={19}/>}</button>
  <div ref={menu.panel} className="ui-menu" hidden={!open} onClick={e=>{if((e.target as Element).closest('button,a'))set(false);}}>{children}</div>
 </span>;
}
export function ShareTitle({title,author}:{title:string;author?:string}){
 const [copy,set]=useState(false);
 const text='《'+title+'》'+(author?' · '+author:'');
 return <><button onClick={async()=>{
  if(navigator.share){try{await navigator.share({text});return;}catch(e){if((e as Error).name==='AbortError')return;}}
  set(true);
 }}><Share2 size={16}/>分享书名</button>
 {copy&&createPortal(<Dialog title="分享书名" onClose={()=>set(false)}><p>选中并复制以下内容：</p><input readOnly aria-label="书名与作者" value={text} onFocus={e=>e.target.select()}/></Dialog>,document.body)}</>;
}
export function DetailButtons({actions,includeMore=false}:{actions:Record<string,ReactNode>;includeMore?:boolean}){
 const {ui,phone}=useInterface();
 const available=Object.keys(actions).filter(k=>!!actions[k]);
 const direct=(k:string)=>ui.mode==='classic'&&phone?k==='download':ui.detailActions.includes(k);
 return <>{available.filter(direct).map(k=><span className="ui-direct" key={k}>{actions[k]}</span>)}
 {(includeMore||ui.mode==='advanced')&&<MoreActions title="更多图书操作" label={includeMore?<><Ellipsis size={17}/>更多</>:undefined}>{available.filter(k=>!direct(k)).map(k=><span className="ui-direct" key={k}>{actions[k]}</span>)}</MoreActions>}</>;
}
