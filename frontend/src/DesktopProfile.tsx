import {useEffect,useRef,useState} from 'react';
import {Archive,BadgeHelp,BookOpenText,ChevronsUpDown,CircleUserRound,DatabaseBackup,FolderOpen,LogOut,RefreshCw,Settings} from 'lucide-react';
import {useAccount} from './account';
import {api,askConfirm,go,notify} from './api';
import {Dialog} from './components';
import {desktop,productName} from './desktop';
import {useMenuDismiss} from './useMenuDismiss';

export function DesktopTitle(){
 return <div className="desk-caption" aria-hidden="true"><BookOpenText size={21}/>{productName}</div>;
}

export function ProfileMenu({active,refresh,removed,showRemoved}:{active:boolean;refresh:()=>void;removed:number;showRemoved:boolean}){
 const {username,role}=useAccount();
 const [open,setOpen]=useState(false);
 const [help,setHelp]=useState(false);
 const triggerFocus=useRef(false);
 const {trigger,panel}=useMenuDismiss(open,()=>setOpen(false));
 const mac=desktop?.platform==='darwin';
 useEffect(()=>{
  if(!open)return;
  if(triggerFocus.current)panel.current?.querySelector('button')?.focus();
  triggerFocus.current=false;
  const close=()=>setOpen(false);
  window.addEventListener('hashchange',close);
  window.addEventListener('blur',close);
  return ()=>{window.removeEventListener('hashchange',close);window.removeEventListener('blur',close);};
 },[open,panel]);
 const settings=(pane:'appearance'|'backup'|'about')=>{
  if(mac)void desktop?.preferences(pane);
  else go(pane==='appearance'?'/settings':'/settings/'+pane);
 };
 const logout=async()=>{
  if(!await askConfirm('退出当前账户？本机图书和阅读记录会保留。'))return;
  try{await api('/auth/logout','POST');location.hash='/library';location.reload();}
  catch(e){notify((e as Error).message);}
 };
 const admin=role==='admin';
 const shortcuts=[
  ['搜索书库或当前内容','Ctrl+F','⌘F'],['打开设置','Ctrl+,','⌘,'],
  ['切换侧栏','Ctrl+Shift+S','⇧⌘S'],['刷新书库','F5','⌘R'],
  ...admin?[['导入文件','Ctrl+O','⌘O'],['扫描文件夹','Ctrl+Shift+O','⇧⌘O']]:[],
  ['新建书单','Ctrl+N','⌘N'],['书库 / 书单 / 笔记 / 统计 / 心愿单','Ctrl+1 至 5','⌘1 至 5'],
  ['目录 / 笔记 / 书签','Ctrl+Shift+T / N / B','⇧⌘T / N / B'],
  ['添加书签','Ctrl+D','⌘D'],['退出阅读','Ctrl+Shift+L','⇧⌘L'],['全屏','F11','⌃⌘F']
 ];
 return <div className="desk-profile" onBlur={e=>{
  if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))setOpen(false);
 }} onKeyDown={e=>{
  if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);trigger.current?.focus();}
  if(!['ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  if(!open){triggerFocus.current=true;setOpen(true);return;}
  const items=Array.from(panel.current?.querySelectorAll('button')??[]);
  const i=items.findIndex(b=>b===document.activeElement);
  items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
 }}>
  <button className="desk-account" aria-label={'用户菜单：'+username} aria-controls="desk-account-actions" aria-expanded={open} data-active={active}
   ref={trigger} onClick={e=>{triggerFocus.current=e.detail===0;setOpen(!open);}}>
   <span className="desk-avatar" aria-hidden="true">{Array.from(username.trim())[0]?.toUpperCase()||'书'}</span>
   <span className="desk-user"><strong title={username}>{username}</strong><small>{admin?'管理员':'读者'} · 本机</small></span>
   <ChevronsUpDown size={16}/>
  </button>
  {open&&<div className="desk-account-actions" id="desk-account-actions" role="group" aria-label="用户操作" ref={panel}
   onClick={e=>{if((e.target as Element).closest('button')){setOpen(false);trigger.current?.focus();}}}>
   <button onClick={()=>settings('appearance')}><Settings/>设置<kbd>{mac?'⌘,':'Ctrl+,'}</kbd></button>
   <button onClick={()=>settings('about')}><CircleUserRound/>账户与关于</button>
   {admin&&<button aria-current={showRemoved?'page':undefined} onClick={()=>go('/library/removed')}><Archive/>已移出图书<small>{removed}</small></button>}
   {admin&&<button onClick={()=>settings('backup')}><DatabaseBackup/>备份与恢复</button>}
   {admin&&<button onClick={()=>void desktop?.openData().then(error=>{if(error)notify(error);})}><FolderOpen/>打开数据目录</button>}
   <hr/>
   <button onClick={refresh}><RefreshCw/>刷新书库<kbd>{mac?'⌘R':'F5'}</kbd></button>
   <button onClick={()=>setHelp(true)}><BadgeHelp/>帮助与快捷键</button>
   <hr/>
   <button onClick={()=>void logout()}><LogOut/>退出登录</button>
  </div>}
  {help&&<Dialog title="帮助与快捷键" className="desk-help" dismissOnBackdrop onClose={()=>setHelp(false)}>
   {admin&&<p>在书库点「添加」。导入文件会复制到本机，扫描文件夹只读取原书。扫描进度可在「设置 → 文件夹与任务」中查看。可从左下角用户菜单打开「已移出图书」。</p>}
   <p>点击封面查看详情，右键打开图书操作。阅读时点击「Aa」或「PDF」调整排版，使用左右方向键翻页。</p>
   <dl>{shortcuts.map(([name,win,apple])=><div key={name}><dt>{name}</dt><dd><kbd>{mac?apple:win}</kbd></dd></div>)}</dl>
  </Dialog>}
 </div>;
}