import {useId,useState,type ReactNode} from 'react';
import {desktop} from './desktop';
import {ChevronRight} from 'lucide-react';

// Both groups reserve the last column for a creation button, even when it is absent.
export default function SidebarGroup({title,manage,create,children}:{
 title:string;manage:ReactNode;create?:ReactNode;children:ReactNode;
}){
 const [open,setOpen]=useState(true);
 const id=useId();
 return <section className={desktop?'desk-group':'sidebar-group'} aria-labelledby={id+'-title'}>
  <header>
   <h2 id={id+'-title'}><button type="button" onClick={()=>setOpen(!open)} aria-expanded={open} aria-controls={id}>
    <ChevronRight size={14} aria-hidden="true"/>{title}
   </button></h2>
   {manage}{create}
  </header>
  <div id={id} hidden={!open}>{children}</div>
 </section>;
}