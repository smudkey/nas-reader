import {useEffect,useRef} from 'react';

/** Attach the two refs only to the active trigger and its action panel. */
export function useMenuDismiss<T extends HTMLElement=HTMLButtonElement>(open:boolean,onClose:()=>void){
 const trigger=useRef<T>(null),panel=useRef<HTMLDivElement>(null);
 const close=useRef(onClose);
 close.current=onClose;
 useEffect(()=>{
  if(!open)return;
  // Wait for click rather than pointerdown: collapsing an inline panel during
  // a press could move the next row out from under the user's finger.
  const outside=(event:MouseEvent)=>{
   const path=event.composedPath();
   if(trigger.current&&path.includes(trigger.current)||panel.current&&path.includes(panel.current))return;
   close.current();
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return;
   event.preventDefault();
   trigger.current?.focus({preventScroll:true});
   close.current();
  };
  document.addEventListener('click',outside);
  document.addEventListener('keydown',escape);
  return()=>{
   document.removeEventListener('click',outside);
   document.removeEventListener('keydown',escape);
  };
 },[open]);
 return {trigger,panel};
}
