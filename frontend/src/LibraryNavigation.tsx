import SidebarGroup from './SidebarGroup';
import {ProfileMenu} from './DesktopProfile';
import {useInterface} from './interfaceState';
import {desktop} from './desktop';
import {Folder,BookMarked,BookOpen,BookCheck,Pin,FolderOpen} from 'lucide-react';
import {useAdmin} from './account';
import {Archive,Heart,Plus,Settings,Sparkles} from 'lucide-react';
import NavGlyph from './NavGlyph';
import type {Shelf} from './api';
import {statusNames} from './Library';
import './libraryNavigation.css';

const statusIcons:Record<string,typeof BookOpen>={to_read:BookMarked,reading:BookOpen,finished:BookCheck};
const icons:Record<string,string>={to_read:'📚',reading:'📖',finished:'✅'};

export function ReadingNavigation({counts,filter,wishlist,wishCount}:{counts:Record<string,number>;filter?:string;wishlist:boolean;wishCount:number}){
 const {ui}=useInterface();
 const current=(selected:boolean)=>selected?'page':undefined;
 return <>
  <h2 className="sidebar-reading-title">阅读</h2>
  <nav className="sidebar-reading" aria-label="阅读分类">
   {ui.navItems.map(id=>{
    if(id==='favorite')return <a key={id} href="#/library/favorite" aria-current={current(filter===id)} className={filter===id?'active':undefined}><NavGlyph icon={Heart} tone="favorite"/><span>收藏</span><small>{counts.favorite}</small></a>;
    if(id==='wishlist')return <a key={id} href="#/wishlist" aria-current={current(wishlist)} className={wishlist?'active':undefined}><NavGlyph icon={Sparkles} tone="wish"/><span>心愿单</span><small>{wishCount}</small></a>;
    const Status=statusIcons[id];
    return statusNames[id]&&<a key={id} href={'#/library/'+id} aria-current={current(filter===id)} className={filter===id?'active':undefined}>
     {desktop&&Status?<Status size={17}/>:<span className="sidebar-reading-emoji" aria-hidden="true">{icons[id]}</span>}<span>{statusNames[id]}</span><small>{counts[id]}</small>
    </a>;
   })}
  </nav>
 </>;
}

export function SidebarTools({removed,showRemoved,settings,catalog,refresh}:{refresh:()=>void;catalog?:boolean;removed:number;showRemoved:boolean;settings:boolean}){
 const admin=useAdmin(),{ui}=useInterface();
 if(desktop)return <ProfileMenu active={settings||showRemoved} refresh={refresh} removed={removed} showRemoved={showRemoved}/>;
 return <nav className="sidebar-tools" aria-label="书库管理">
   {admin&&ui.navItems.includes('import')&&<a href="#/settings/catalog" aria-current={catalog?"page":undefined} className={catalog?"active":undefined}><FolderOpen size={17}/>目录与导入</a>}
  {admin&&ui.navItems.includes('removed')&&<a href="#/library/removed"  aria-current={showRemoved?'page':undefined} className={showRemoved?'active':undefined}><NavGlyph icon={Archive} tone="archive"/>
   <span>已移出</span><small>{removed}</small></a>}
  <a href="#/settings" aria-current={settings?'page':undefined} className={settings?'active':undefined}><NavGlyph icon={Settings} tone="settings"/><span>设置</span></a>
 </nav>;
}

export function ShelfNavigation({shelves,filter,managing,count,onCreate}:{shelves:Shelf[];filter?:string;managing:boolean;count:(s:Shelf)=>number;onCreate:()=>void}){
 const {ui,save}=useInterface();
 const pinned=ui.pinned;
 const ordered=[...shelves].sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id)));
 const manage=<a className="sidebar-shelf-action" href="#/shelves" aria-label="管理书单" aria-current={managing?'page':undefined}>管理</a>;
 const create=<button className="sidebar-shelf-action" type="button" aria-label="新建书单" title="新建书单" onClick={onCreate}><Plus size={18} aria-hidden="true"/></button>;
 const list=(
  <nav className="sidebar-shelf-list" aria-label="我的书单">
   {shelves.length?ordered.map(shelf=><div className="ui-shelf-link" key={shelf.id}><a href={'#/library/'+shelf.id} className={filter===shelf.id?'active':undefined}
    aria-current={filter===shelf.id?'page':undefined}><span>{desktop&&<Folder size={16}/>}{shelf.name}</span><small>{count(shelf)}</small></a>
    {ui.mode==='advanced'&&<button aria-label={(pinned.includes(shelf.id)?'取消置顶':'置顶')+shelf.name} aria-pressed={pinned.includes(shelf.id)}
     onClick={()=>save({pinned:pinned.includes(shelf.id)?pinned.filter(k=>k!==shelf.id):[shelf.id,...pinned].slice(0,12)})}><Pin size={14}/></button>}</div>):
    <p className="sidebar-shelf-empty">还没有自建书单</p>}
  </nav>);
 return <SidebarGroup title="我的书单" manage={manage} create={create}>{list}</SidebarGroup>;
}
