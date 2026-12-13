import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {BookOpen,CircleUserRound,Cloud,DatabaseBackup,FolderOpen,PanelsTopLeft} from 'lucide-react';
import NavGlyph from '@reader/NavGlyph.tsx';
import MobileNav from './MobileNav.jsx';

const marks={
 library:[BookOpen,'library'],appearance:[PanelsTopLeft,'library'],catalog:[FolderOpen,'shelves'],
 connection:[Cloud,'settings'],backup:[DatabaseBackup,'stats'],about:[CircleUserRound,'notes']
};
createRoot(document.getElementById('settings-navigation')).render(<><MobileNav active="settings"/>
 {[...document.querySelectorAll('[data-settings-mark]')].map((host,index)=>{
  const [icon,tone]=marks[host.dataset.settingsMark];
  return createPortal(<NavGlyph icon={icon} tone={tone}/>,host,String(index));
 })}</>);
