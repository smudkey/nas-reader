declare global {
 interface Window {
  readerDesktop?:{
  platform:string;
  preferences:(pane?:'appearance'|'backup'|'about')=>Promise<void>;
  onFullscreen:(listener:(full:boolean)=>void)=>()=>void;
  uninstall:()=>Promise<void>;
  changeData:()=>Promise<{error?:string;path?:string}|null>;
  openData:()=>Promise<string>;
  bookMenu:(favorite:boolean)=>Promise<'read'|'detail'|'shelf'|'favorite'|null>;
  state:(state:Record<string,boolean>)=>void;
  subscribe:(listener:(id:string)=>void)=>()=>void;
  pickDirectory:()=>Promise<{path?:string;error?:string}|null>};
 }
}
export const desktop=window.readerDesktop;
export const preferencesWindow=desktop?.platform==='darwin'&&new URLSearchParams(location.search).has('preferences');
if(preferencesWindow)document.documentElement.dataset.preferences='true';
export const productName=desktop?'书香纳馆':'NAS 书库';
if(desktop){
 document.documentElement.dataset.desktop=desktop.platform;
 document.title=productName;
 if(!preferencesWindow)desktop.onFullscreen(full=>document.documentElement.toggleAttribute('data-native-fullscreen',full));
}
