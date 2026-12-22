import {useState,useEffect} from 'react';
import {InterfaceContext,useInterfaceState} from '@reader/interfaceState.tsx';
import {FineSettings,InterfaceSettings} from '@reader/HomeEditor.tsx';
import {BoardContext} from '@reader/ReadingHome.tsx';
import {homeKey} from '@reader/homeLayout.ts';
import {modePreference} from './local-collection.mjs';
import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {BookOpen,CircleUserRound,Cloud,DatabaseBackup,FolderOpen,PanelsTopLeft} from 'lucide-react';
import NavGlyph from '@reader/NavGlyph.tsx';
import MobileNav from './MobileNav.jsx';

const marks={
 library:[BookOpen,'library'],appearance:[PanelsTopLeft,'library'],catalog:[FolderOpen,'shelves'],
 connection:[Cloud,'settings'],backup:[DatabaseBackup,'stats'],about:[CircleUserRound,'notes']
};
function SettingsNav(){
 const key=()=>modePreference()==='nas'?localStorage.getItem('reader:layout-library')||'':'';
 const [library,set]=useState(key),[source,connect]=useState(null);
 const partition=localStorage.getItem('reader:partition')||'';
 const scope=homeKey(library?'nas:'+library:'phone',partition||localStorage.getItem('reader:username')||'admin');
 useEffect(()=>{
  let live=true;
  const refresh=async()=>{
   const target=key();
   set(target);
   if(!target){connect(null);return;}
   try{
    const client=await import('./offline-client.mjs');
    const origin=await client.profile(),id=await client.checkNas();
    if(live&&key()===target&&target===id.library&&id.capabilities?.includes('interface-layout')){
     connect({library:target,send:body=>client.nasDiscovery({...id,origin},'catalog/layout',body)});
    }
   }catch{/* Local settings are available without the NAS. */}
  };
  void refresh();window.addEventListener('reader-source',refresh);
  return()=>{live=false;window.removeEventListener('reader-source',refresh);};
 },[]);
 const model=useInterfaceState(scope,true,library&&source?.library===library?source.send:undefined,!partition);
 let topics=[];
 try{topics=JSON.parse(localStorage.getItem(scope+':topics')||'[]');}catch{}
 return <InterfaceContext.Provider value={model}><MobileNav active="settings"/>
 {createPortal(<BoardContext.Provider value={{topics,unsorted:0}}><InterfaceSettings openLibrary={()=>location.assign('/index.html#library?preview='+encodeURIComponent(library||'phone'))}/><FineSettings/></BoardContext.Provider>,document.getElementById('interface-settings'))}
 {[...document.querySelectorAll('[data-settings-mark]')].map((host,index)=>{
  const [icon,tone]=marks[host.dataset.settingsMark];
  return createPortal(<NavGlyph icon={icon} tone={tone}/>,host,String(index));
 })}</InterfaceContext.Provider>;
}
createRoot(document.getElementById('settings-navigation')).render(<SettingsNav/>);
