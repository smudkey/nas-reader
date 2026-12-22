import {desktop} from './desktop';
import {createContext,useContext,useCallback,useEffect,useMemo,useReducer,useRef,useState} from 'react';
import {homePreset,loadProfile,normalizeProfile,syncDecision,visibleProfile,type Profile} from './interfaceProfile';
import './interfaceLayout.css';

type Snapshot={revision:number;profile:Profile|null;conflict?:boolean};
export type Transport=(body:{revision?:number;profile?:Profile})=>Promise<Snapshot>;
type State={desktopHome?:boolean;profile:Profile;revision:number;enabled:boolean;dirty:boolean};
const eventName='reader-interface-change';

function read(scope:string,phone:boolean):State{
 const key=scope+':interface';
 try{
  const value=JSON.parse(localStorage.getItem(key)||'null');
  if(value?.profile){
   const profile=normalizeProfile(value.profile,phone);
   // Before r55, 'last' was the implicit default even on a newly enabled reading homepage.
   if(desktop&&!value.desktopHome&&profile.landing==='last'&&homePreset(profile)==='reading')profile.landing='home';
   return {profile,revision:Number.isSafeInteger(value.revision)?value.revision:0,enabled:value.enabled===true,dirty:value.dirty===true};
  }
 }catch{}
 const profile=loadProfile(scope,phone,localStorage,window.innerWidth>760);
 if(desktop)profile.landing='home';
 return {profile,revision:0,enabled:false,dirty:false};
}
function write(scope:string,state:State){
 localStorage.setItem(scope+':interface',JSON.stringify(desktop?{...state,desktopHome:true}:state));
 window.dispatchEvent(new CustomEvent(eventName,{detail:scope}));
}

export function useInterfaceState(scope:string,phone:boolean,remote?:Transport,admin=true){
 const [revision,redraw]=useReducer(x=>x+1,0);
 const [message,setMessage]=useState(''),[conflict,setConflict]=useState<Snapshot>();
 const transport=useRef(remote);transport.current=remote;
 const current=useRef(scope);current.current=scope;
 const running=useRef(new Set<string>());
 const synchronize=useCallback(async(choice?:'mine'|'nas',expected?:number)=>{
  if(!scope||!transport.current||running.current.has(scope))return;
  const stored=read(scope,phone);
  if(!stored.enabled)return;
  const send=transport.current;
  running.current.add(scope);setMessage('同步中…');
  let again=false;
  try{
   let result=await send({});
   const fresh=()=>current.current===scope&&read(scope,phone).enabled;
   if(!fresh())return;
   const local=read(scope,phone);
   if(choice&&JSON.stringify(stored.profile)!==JSON.stringify(local.profile)){
    setMessage('本机布局已修改，请重新选择');setConflict(result);return;
   }
   const same=JSON.stringify(local.profile)===JSON.stringify(result.profile&&normalizeProfile(result.profile,phone));
   const how=choice&&expected===result.revision?(choice==='mine'?'push':'pull'):
    syncDecision(local.revision,result.revision,local.dirty,same);
   if(how==='conflict'){setConflict(result);setMessage('两台设备的布局不同');return;}
   if(how==='push'){
    result=await send({revision:result.revision,profile:local.profile});
    if(!fresh())return;
    if(result.conflict){setConflict(result);setMessage('另一台设备刚修改了布局');return;}
   }
   const latest=read(scope,phone);
   again=JSON.stringify(local.profile)!==JSON.stringify(latest.profile);
   write(scope,{enabled:true,revision:result.revision,dirty:again,profile:again||!result.profile?latest.profile:normalizeProfile(result.profile,phone)});
   setConflict(undefined);setMessage('布局已同步');
  }catch{if(current.current===scope)setMessage('暂未同步，已保留本机设置，联网后重试');}
  finally{
   running.current.delete(scope);
   if(again&&current.current===scope)void synchronize();
  }
 },[scope,phone]);
 const canSync=!!remote;
 useEffect(()=>{
  setConflict(undefined);setMessage('');
  const update=(e:Event)=>{if((e as CustomEvent).detail===scope)redraw();};
  const restore=()=>{redraw();if(document.visibilityState!=='hidden')void synchronize();};
  const storage=(e:StorageEvent)=>{if(e.key===scope+':interface'||e.key===scope+':catalog-view')redraw();};
  window.addEventListener(eventName,update);
  window.addEventListener('pageshow',restore);
  window.addEventListener('online',restore);
  window.addEventListener('storage',storage);
  document.addEventListener('visibilitychange',restore);
  void synchronize();
  return()=>{
   window.removeEventListener(eventName,update);window.removeEventListener('pageshow',restore);
   window.removeEventListener('online',restore);window.removeEventListener('storage',storage);
   document.removeEventListener('visibilitychange',restore);
  };
 },[scope,canSync,synchronize]);
 const state=useMemo(()=>read(scope,phone),[scope,phone,revision]);
 const {profile}=state;
 const preset=profile.mode==='advanced'?homePreset(profile):undefined;
 // The management shelf has its own device-local view. Never overwrite the regular shelf.
 const viewKey=scope+':catalog-view';
 const ui=visibleProfile(profile,phone);
 const view=preset==='catalog'?(localStorage.getItem(viewKey)==='list'?'list':'grid'):ui.view;
 function setShelfView(next:Profile['view']){
  if(preset!=='catalog')return save({view:next});
  localStorage.setItem(viewKey,next);redraw();
 }
 function save(change:Partial<Profile>){
  const latest=read(scope,phone);
  write(scope,{...latest,profile:normalizeProfile({...latest.profile,...change},phone),dirty:true});
  if(latest.enabled)void synchronize();
 }
 function enable(enabled:boolean){
  const latest=read(scope,phone);
  // A pre-upgrade custom layout also counts as a local edit on first sync.
  write(scope,{...latest,enabled,dirty:latest.dirty||(!latest.revision&&latest.profile.mode==='advanced')});
  setConflict(undefined);setMessage('');
  if(enabled)void synchronize();
 }
 return {scope,phone,admin,profile,ui,preset,shelfView:view,setShelfView,save,canSync,enabled:state.enabled,enable,message,conflict,synchronize};
}
export const InterfaceContext=createContext<ReturnType<typeof useInterfaceState>|null>(null);
export function useInterface(){
 const state=useContext(InterfaceContext);
 if(!state)throw new Error('书库界面未初始化');
 return state;
}
