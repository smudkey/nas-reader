import {useEffect,useRef,useState} from 'react';
import {ArrowDown,RefreshCw} from 'lucide-react';

const threshold=80;
const ignore='input,textarea,select,[contenteditable=true],dialog,.offline-nav,.sync-attention ul';

export default function LibraryPullRefresh({busy,connected,onRefresh}){
 const indicator=useRef(null),refresh=useRef(onRefresh);
 const [phase,setPhase]=useState('');
 refresh.current=onRefresh;
 useEffect(()=>{
  const node=indicator.current,library=node.parentElement;
  document.documentElement.classList.add('library-pull-enabled');
  let start=null,dragging=false,ready=false;
  const cancel=()=>{
   start=null;
   if(dragging)setPhase('');
   dragging=ready=false;
  };
  const begin=event=>{
   cancel();
   if(busy||window.scrollY>0||event.touches.length!==1||event.target.closest(ignore)||document.querySelector('dialog[open]'))return;
   start=event.touches[0];
  };
  const move=event=>{
   if(!start)return;
   const point=event.touches[0];
   if(event.touches.length!==1||point.identifier!==start.identifier||window.scrollY>0||!event.cancelable)return cancel();
   const dy=point.clientY-start.clientY,dx=Math.abs(point.clientX-start.clientX);
   if(!dragging){
    if(Math.max(dx,Math.abs(dy))<6)return;
    // Decide the direction once so a horizontal carousel swipe never turns into a refresh.
    if(dy<dx*1.35||dy<=0)return cancel();
    dragging=true;
    setPhase('pull');
   }
   event.preventDefault();
   if(dy<=0)return cancel();
   const armed=dy>=threshold;
   if(ready!==armed){ready=armed;setPhase(ready?'ready':'pull');}
   node.style.setProperty('--pull-distance',Math.min(48,dy*.5)+'px');
  };
  const finish=event=>{
   const trigger=ready&&!event.touches.length&&!document.hidden&&!document.querySelector('dialog[open]');
   cancel();
   if(trigger)void refresh.current();
  };
  library.addEventListener('touchstart',begin,{passive:true});
  library.addEventListener('touchmove',move,{passive:false});
  library.addEventListener('touchend',finish);
  library.addEventListener('touchcancel',cancel);
  document.addEventListener('visibilitychange',cancel);
  return ()=>{
   cancel();
   document.documentElement.classList.remove('library-pull-enabled');
   library.removeEventListener('touchstart',begin);
   library.removeEventListener('touchmove',move);
   library.removeEventListener('touchend',finish);
   library.removeEventListener('touchcancel',cancel);
   document.removeEventListener('visibilitychange',cancel);
  };
 },[busy]);
 const syncing=busy==='sync';
 return <div className="library-pull" ref={indicator} data-phase={syncing?'sync':phase} role="status">
  {(phase||syncing)&&<span>
   {syncing?<RefreshCw size={16} aria-hidden="true"/>:<ArrowDown size={17} aria-hidden="true"/>}
   {syncing?(connected?'正在同步书库…':'正在刷新…'):phase==='ready'?'松开刷新':'下拉刷新'}
  </span>}
 </div>;
}
