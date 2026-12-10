import {BarChart3,BookMarked,LibraryBig,NotebookPen,Settings2} from 'lucide-react';
import NavGlyph from '@reader/NavGlyph.tsx';
import './mobile-nav.css';

export const mobileSections=[['library','我的书库',LibraryBig],['shelves','我的书单',BookMarked],['notes','笔记',NotebookPen],['stats','统计',BarChart3],['settings','设置',Settings2]];

export default function MobileNav({active,onSelect}){
 return <nav className="offline-nav" aria-label="阅读器菜单">{mobileSections.map(([value,label,Icon])=>{
  const content=<><NavGlyph icon={Icon} tone={value}/><span>{label}</span></>;
  const current=active===value?'page':undefined;
  return value==='settings'||!onSelect?<a key={value} href={value==='settings'?'/settings.html':'/index.html#'+value} aria-current={current}>{content}</a>:
    <button key={value} type="button" aria-current={current} onClick={()=>onSelect(value)}>{content}</button>;
 })}</nav>;
}
