import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft,Bell,CheckCheck,ChevronRight,Megaphone,Pin,RefreshCw} from 'lucide-react';
import {Dialog} from './components';
import {api} from './api';
import {desktop} from './desktop';
import {version} from '../package.json';
import bundled from './announcements.json';
import MessageEditor,{MessageBody,stamp} from './MessageEditor';
import {cached,cachedFeed,checkOfficial,keyFor,levels,remember,visibleMessages,type Announcement,type Message,type Platform} from './messages';
import './messages.css';

type Sync=(body:unknown)=>Promise<{items:Announcement[];read:string[]}>;
type Props={scope:string;admin?:boolean;platform?:Platform;sync?:Sync;toolbar?:HTMLSpanElement|null;webHeader?:boolean;home?:boolean};
const byPriority={urgent:2,important:1,normal:0};
const server:Sync=body=>api('/catalog/messages','POST',body);
const shown=new Set<string>();
const currentPlatform=desktop?.platform==='darwin'?'macos':desktop?'windows':'web';
const panels={inbox:'消息中心',edit:'公告管理',detail:'公告详情'};
export default function MessageCenter({scope,admin,platform=currentPlatform,sync,toolbar,webHeader,home=true}:Props){
 const userKey='notices:'+scope+':';
 const [official,setOfficial]=useState(()=>cachedFeed(bundled));
 const [local,setLocal]=useState<Announcement[]>([]);
 // Only reuse a private inbox after this account has been identified.
 const privateCache=userKey+'inbox';
 const [read,setRead]=useState<string[]>(()=>cached(userKey+'read',[]));
 const [muted,setMuted]=useState<string[]>(()=>cached(userKey+'muted',[]));
 const [now,setNow]=useState(Date.now);
 const [mode,panel]=useState<keyof typeof panels>();
 const [filter,tab]=useState<'all'|'official'|'library'>('all');
 const [selected,select]=useState('');
 const [syncError,setSyncError]=useState(false),[feedError,setFeedError]=useState(false);
 const [checking,setChecking]=useState(false),[loaded,setLoaded]=useState(false);
 const seq=useRef(0);
 const transport=useRef<Sync|undefined>(undefined);
 transport.current=sync??(platform==='android'||platform==='ios'?undefined:server);
 const pending=useRef<string[]>(cached(userKey+'pending',[]));
 const readRef=useRef(read);
 function updateRead(keys:string[]){
  const values=Array.from(new Set([...keys,...readRef.current])).slice(0,600);
  readRef.current=values;setRead(values);remember(userKey+'read',values);
 }
 async function refreshLocal(){
  const ticket=++seq.current;
  const fn=transport.current;
  if(!fn){setLoaded(true);return;}
  const sent=pending.current.slice(0,250);
  try{
   const result=await fn({platform,version,read:sent,...(fn===server?{library:scope}:{})});
   if(ticket!==seq.current)return;
   setNow(Date.now());setLocal(result.items);setSyncError(false);
   // Bound storage per account. Do not retain recipients or inline image bytes in the offline preview.
   remember(privateCache,result.items.slice(0,40).map(({image,recipients,...text})=>text));
   pending.current=pending.current.filter(k=>!sent.includes(k));
   remember(userKey+'pending',pending.current);
   updateRead(result.read);
  }catch{
   if(ticket!==seq.current)return;
   setSyncError(true);
   const saved=cached<Announcement[]>(privateCache,[]);
   if(Array.isArray(saved))setLocal(prev=>prev.length?prev:saved);
  }
  finally{if(ticket===seq.current)setLoaded(true);}
 }
 function refresh(force=false){
  if(document.hidden&&!force)return;
  setNow(Date.now());
  void refreshLocal();
  const work=checkOfficial(force);
  if(work){
   setChecking(true);
   void work.then(items=>{setOfficial(items);setFeedError(false);}).catch(()=>setFeedError(true)).finally(()=>setChecking(false));
  }
 }
 useEffect(()=>{
  const wake=()=>refresh();
  const first=setTimeout(wake,350);
  const poll=setInterval(wake,60000);
  document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake);
  return()=>{seq.current++;clearTimeout(first);clearInterval(poll);document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake);};
 },[scope,!!transport.current]);
 const messages=visibleMessages(official,local,platform,version,now);
 const unread=messages.filter(m=>!read.includes(keyFor(m)));
 const visible=messages.filter(m=>filter==='all'||(filter==='official')===m.official);
 const detail=messages.find(m=>keyFor(m)===selected);
 function mark(items:Message[]){
  const keys=items.map(keyFor).filter(id=>!readRef.current.includes(id));
  if(!keys.length)return;
  updateRead(keys);
  if(transport.current){
   pending.current=Array.from(new Set([...keys,...pending.current])).slice(0,500);
   remember(userKey+'pending',pending.current);void refreshLocal();
  }
 }
 function open(item:Message){
  select(keyFor(item));panel('detail');mark([item]);
 }
 function close(){panel(undefined);select('');}
 useEffect(()=>{
  if(!loaded||!home||mode||document.hidden||document.querySelector('dialog[open],.reader'))return;
  const important=unread.filter(m=>(m.official||!syncError)&&m.priority!=='normal'&&!muted.includes(keyFor(m)))
   .sort((a,b)=>byPriority[b.priority]-byPriority[a.priority])[0];
  if(!important||shown.has(scope))return;
  shown.add(scope);open(important);
 },[home,loaded,mode,now,official,local]);
 useEffect(()=>{
  window.addEventListener('hashchange',close);
  return()=>window.removeEventListener('hashchange',close);
 },[]);
 const [slot,setSlot]=useState<HTMLElement|null>(null);
 useEffect(()=>{if(webHeader)setSlot(document.getElementById('mobile-messages'));},[webHeader]);
 const bell=<button type="button" className="msg-bell" title="消息中心" aria-label={'消息中心，'+unread.length+' 条未读'}
  onClick={()=>{tab('all');panel('inbox');refresh();}}>
  <Bell size={20}/>{unread.length>0&&<span>{unread.length>99?'99+':unread.length}</span>}
 </button>;
 return <>{toolbar?createPortal(bell,toolbar):bell}{slot&&createPortal(bell,slot)}
  {mode&&createPortal(<Dialog className="msg-dialog" title={panels[mode]} dismissOnBackdrop={mode!=='edit'} onClose={close}>
   {mode==='edit'?<MessageEditor done={()=>panel('inbox')} refresh={()=>void refreshLocal()}/>:
    mode==='detail'?<>
     <div className="msg-tools"><button onClick={()=>panel('inbox')}><ArrowLeft/>消息列表</button>
      {detail&&<small>{detail.official?'官方公告':'书库公告'} · {stamp(detail.start||detail.published)}</small>}</div>
     {detail?<><MessageBody item={detail}/>
      <footer><button aria-pressed={muted.includes(selected)} onClick={()=>{
       const next=muted.includes(selected)?muted.filter(k=>k!==selected):[selected,...muted].slice(0,300);
       setMuted(next);remember(userKey+'muted',next);
      }}>{muted.includes(selected)?'已关闭提醒':'不再提醒'}</button>
      <button className="primary" onClick={close}>知道了</button></footer></>:<p>公告已更新、撤回或到期，请返回列表查看。</p>}
    </>:<>
     <div className="msg-tools"><div className="msg-tabs">
      {(['all','official','library'] as const).map((id,i)=><button key={id} aria-pressed={filter===id} onClick={()=>tab(id)}>{['全部','官方公告','书库公告'][i]}</button>)}
     </div><button title="刷新公告" aria-label="刷新公告" disabled={checking} onClick={()=>refresh(true)}><RefreshCw/></button></div>
     <div className="msg-list">{visible.length===0&&<p className="msg-empty">{!loaded?'正在获取公告…':filter==='library'&&!transport.current?'连接支持公告的书库后，可在这里查看书库通知。':'暂无公告'}</p>}
      {visible.map(m=><button key={keyFor(m)} className="msg-row" data-unread={!read.includes(keyFor(m))} onClick={()=>open(m)}>
       <span>{m.pinned&&<Pin/>}{m.title}</span><ChevronRight/>
       <small>{m.official?'官方公告':'书库公告'} · {stamp(m.start||m.published)}{m.priority!=='normal'&&<b data-level={m.priority}>{levels[m.priority]}</b>}</small>
      </button>)}</div>
     {feedError&&<small>官方公告暂时无法刷新，当前显示本机保存的内容。</small>}
     {syncError&&<small>书库公告暂时无法同步，离线内容可能已过期。</small>}
     <footer><button disabled={!unread.length} onClick={()=>mark(unread)}><CheckCheck/>全部已读{unread.length?' ('+unread.length+')':''}</button>
      {admin&&<button className="primary" onClick={()=>panel('edit')}><Megaphone/>公告管理</button>}</footer>
    </>}
  </Dialog>,document.body)}
 </>;
}
