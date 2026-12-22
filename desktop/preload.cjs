const {contextBridge,ipcRenderer}=require('electron');
if (process.isMainFrame) contextBridge.exposeInMainWorld('readerDesktop',{
  platform:process.platform,
  preferences:pane=>ipcRenderer.invoke('desktop-preferences',pane),
  onFullscreen:listener=>{
    const handler=(_event,full)=>listener(full);
    ipcRenderer.on('desktop-fullscreen',handler);
    return ()=>ipcRenderer.removeListener('desktop-fullscreen',handler);
  },
  uninstall:()=>ipcRenderer.invoke('desktop-uninstall'),
  changeData:()=>ipcRenderer.invoke('desktop-change-data'),
  openData:()=>ipcRenderer.invoke('desktop-data'),
  bookMenu:favorite=>ipcRenderer.invoke('desktop-book-menu',favorite),
  state:value=>ipcRenderer.send('desktop-state',value),
  subscribe:fn=>{
    const handler=(_event,command)=>fn(command);
    ipcRenderer.on('desktop-command',handler);
    return ()=>ipcRenderer.removeListener('desktop-command',handler);
  },
  pickDirectory:()=>ipcRenderer.invoke('pick-directory')
});
