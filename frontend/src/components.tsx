import {useLayoutEffect,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {X,BookOpen} from 'lucide-react';
import type {Book} from './api';
import {coverImageRequest} from './bookCover';
import './bookCover.css';
export function IconButton({label,children,onClick,active=false}:{label:string;children:ReactNode;onClick:()=>void;active?:boolean}){return <button className={'icon-button '+(active?'active':'')} aria-label={label} title={label} onClick={onClick}>{children}</button>;}
const coverColors=['#205b62','#233f69','#894a35','#286957','#52617b','#71496b','#25485b','#934843','#3d526b'];
export function Cover({book,small=false,src}:{book:Book;small?:boolean;src?:string|null}){
 let tone=0;
 for(const char of book.title)tone=(tone+char.charCodeAt(0))%coverColors.length;
 const request=coverImageRequest(book,src,0);
 return <div className={'cover'+(small?' small':'')} style={{background:coverColors[tone]}} role="img" aria-label={book.title+'，封面'}>
  <strong aria-hidden="true">{book.title}</strong><span aria-hidden="true">{book.author}</span>
  {request&&<CoverPicture key={request.url} book={book} src={src}/>}
 </div>;
}
function CoverPicture({book,src}:{book:Book;src?:string|null}){
 const slot=useRef<HTMLDivElement>(null);
 const [near,setNear]=useState(false),[started,setStarted]=useState(false),[shown,setShown]=useState(false);
 const [attempt,setAttempt]=useState(0),[failed,setFailed]=useState(false);
 const request=coverImageRequest(book,src,attempt);
 const retryAfter=request?.retryAfterMs;
 useEffect(()=>{
  const element=slot.current;
  if(!element||shown)return;
  if(typeof IntersectionObserver==='undefined'){setNear(true);setStarted(true);return;}
  const observer=new IntersectionObserver(([entry])=>{
   setNear(entry.isIntersecting);
   if(entry.isIntersecting)setStarted(true);
  },{rootMargin:'120px'});
  observer.observe(element);
  return()=>observer.disconnect();
 },[shown]);
 useEffect(()=>{
  if(!near||!failed||retryAfter===undefined)return;
  const timer=setTimeout(()=>{setFailed(false);setAttempt(value=>value+1);},retryAfter);
  return()=>clearTimeout(timer);
 },[near,failed,retryAfter]);
 return <div ref={slot} className="cover-picture" aria-hidden="true">
  {started&&!failed&&request&&<img key={request.url} src={request.url} alt="" data-loaded={shown} decoding="async" onLoad={()=>setShown(true)} onError={()=>setFailed(true)}/>}
 </div>;
}
export function Empty({title,children}:{title:string;children?:ReactNode}){return <div className="empty"><BookOpen size={36}/><h2>{title}</h2><div>{children}</div></div>;}
export function Dialog({title,children,onClose,className,dismissOnBackdrop=false}:{title:string;children:ReactNode;onClose:()=>void;className?:string;dismissOnBackdrop?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),titleId=useId();
 const onBackdrop=(event:{target:EventTarget;currentTarget:HTMLDialogElement;clientX:number;clientY:number})=>{
  if(!dismissOnBackdrop||event.target!==event.currentTarget)return false;
  const box=event.currentTarget.getBoundingClientRect();
  return event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom;
 };
 const pressedOutside=useRef(false);
 useLayoutEffect(()=>{
 const d=ref.current!,trigger=document.activeElement;
 d.showModal();
 return()=>{
  d.close();
  if(trigger instanceof HTMLElement&&trigger.isConnected)trigger.focus({preventScroll:true});
 };
},[]);return <dialog ref={ref} className={className} aria-labelledby={titleId}
 onPointerDown={event=>{pressedOutside.current=onBackdrop(event);}}
 onClick={event=>{if(pressedOutside.current&&onBackdrop(event))onClose();pressedOutside.current=false;}}
 onCancel={e=>{e.preventDefault();onClose();}}><header><h2 id={titleId}>{title}</h2><IconButton label="关闭" onClick={onClose}><X size={20}/></IconButton></header>{children}</dialog>;}
export function Loading(){return <div className="loading" role="status">正在载入…</div>;}
