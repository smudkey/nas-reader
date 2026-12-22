const path = require('node:path');
const {app, BrowserWindow, Menu, ipcMain, shell, nativeTheme} = require('electron');
const mac = process.platform === 'darwin';

module.exports = function commands(win, data, isLocal) {
  const page = win.webContents;
  const trusted = e => !win.isDestroyed() && e.senderFrame === page.mainFrame && isLocal(e.senderFrame.url);
  let preferences;
  function showPreferences(pane='appearance'){
    if (!mac || !isLocal(page.getURL())) return;
    if (preferences && !preferences.isDestroyed()) {preferences.focus();return;}
    const child=new BrowserWindow({
      parent:win,modal:true,show:false,width:780,height:690,minWidth:580,minHeight:460,
      minimizable:false,maximizable:false,fullscreenable:false,title:'书香纳馆设置',
      backgroundColor:nativeTheme.shouldUseDarkColors?'#1c1c1e':'#ffffff',
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.cjs')}
    });
    preferences=child;
    child.webContents.on('will-navigate',(e,url)=>{if(!isLocal(url))e.preventDefault();});
    child.webContents.setWindowOpenHandler(({url})=>{
      if(url==='https://github.com/smudkey/nas-reader')void shell.openExternal(url);
      return {action:'deny'};
    });
    let target='';
    child.webContents.on('did-navigate-in-page',(_event,url,mainFrame)=>{
      if(!mainFrame||!isLocal(url))return;
      const hash=new URL(url).hash;
      if(/^#\/settings(?:\/(appearance|backup|about|catalog|tasks))?(?:\?.*)?$/.test(hash))return;
      if(/^#\/(library|book|read|settings)(?:[/?]|$)/.test(hash))target=hash;
      child.close();
    });
    child.once('closed',()=>{
      preferences=undefined;
      if(win.isDestroyed()||!isLocal(page.getURL()))return;
      page.send('desktop-command','preferencesClosed');
      if(target)void page.loadURL(new URL(target,page.getURL()).href);
    });
    child.once('ready-to-show',()=>child.show());
    child.loadURL(new URL('/?preferences=1#/settings/'+pane,page.getURL()).href).catch(()=>{
      if(!child.isDestroyed())child.close();
    });
  }
  ipcMain.handle('desktop-preferences',(event,pane)=>{if(trusted(event))showPreferences(['about','backup'].includes(pane)?pane:'appearance');});
  const send = id => {
    if(preferences){preferences.focus();return;}
    if(mac&&(id==='settings'||id==='backup'))return showPreferences(id==='backup'?'backup':'appearance');
    if (!isLocal(page.getURL())) return;
    if (id === 'import') {
      // File input requires a transient user gesture even for a native menu command.
      void page.executeJavaScript('document.getElementById("desktop-file-picker")?.click()',true);
    } else page.send('desktop-command',id);
  };
  const separator = {type:'separator'};
  // Keep the platform's application menu on macOS, with no document menu strip.
  // Hidden native editing roles keep Command+C/V, undo and text selection working.
  Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([{label:app.name,submenu:[
    {label:'关于书香纳馆',role:'about'},separator,
    {role:'services'},separator,{role:'hide'},{role:'hideOthers'},{role:'unhide'},separator,{role:'quit'},
    ...['undo','redo','cut','copy','paste','selectAll','close','minimize'].map(role=>({role,visible:false,acceleratorWorksWhenHidden:true}))
  ]}]) : null);
  const updateTheme = () => {
    const dark=nativeTheme.shouldUseDarkColors;
    win.setBackgroundColor(dark?'#1c1c1e':'#ffffff');
    if(!mac)win.setTitleBarOverlay({color:dark?'#222327':'#f3f5f8',symbolColor:dark?'#f5f5f7':'#20252b'});
  };
  nativeTheme.on('updated',updateTheme);
  win.once('closed',()=>nativeTheme.off('updated',updateTheme));
  updateTheme();
  const syncWindow = () => page.send('desktop-fullscreen',win.isFullScreen());
  win.on('enter-full-screen',syncWindow);
  win.on('leave-full-screen',syncWindow);
  page.on('did-finish-load',syncWindow);

  // Commands are scoped to this window. Do not register any system-wide shortcuts.
  let state={};
  ipcMain.on('desktop-state',(event,next)=>{if(trusted(event))state=next;});
  page.on('did-start-navigation',(_event,_url,inPlace,main)=>{if(main&&!inPlace)state={};});
  const library={
    KeyO:'import','Shift+KeyO':'folder',KeyN:'shelf',Comma:'settings',
    'Shift+KeyS':'sidebar',Digit1:'library',Digit2:'shelves',Digit3:'notes',
    Digit4:'statistics',Digit5:'wishlist',KeyF:'search',
    ...(mac?{BracketLeft:'back',BracketRight:'forward',KeyR:'refresh'}:{})
  };
  const reader={KeyF:'search',KeyD:'mark','Shift+KeyT':'toc','Shift+KeyN':'annotations',
    'Shift+KeyB':'bookmarks','Shift+KeyL':'leave'};
  page.on('before-input-event',(event,key)=>{
    if(key.type!=='keyDown'||key.isComposing||preferences||!isLocal(page.getURL()))return;
    const mod=mac?key.meta&&!key.control:key.control&&!key.meta;
    const code=key.code;
    const plain=!key.alt&&!key.control&&!key.meta&&!key.shift;
    if((!mac&&plain&&code==='F11')||(mac&&key.meta&&key.control&&!key.alt&&!key.shift&&code==='KeyF')){
      event.preventDefault();
      if(!key.isAutoRepeat)win.setFullScreen(!win.isFullScreen());
      return;
    }
    if(mod&&!key.alt&&['Equal','Minus','Digit0','NumpadAdd','NumpadSubtract','Numpad0'].includes(code)){
      event.preventDefault();
      const direction=code==='Minus'||code==='NumpadSubtract'?-1:1;
      page.setZoomLevel(code.endsWith('0')?0:Math.min(4,Math.max(-3,page.getZoomLevel()+direction)));
      return;
    }
    if(!state.active&&!state.reading)return;
    let id;
    if(mod&&!key.alt)id=(state.reading?reader:library)[(key.shift?'Shift+':'')+code];
    if(!mac&&state.active){
      if(plain&&code==='F5')id='refresh';
      if(key.alt&&!key.control&&!key.meta&&!key.shift)id=({ArrowLeft:'back',ArrowRight:'forward'})[code];
    }
    if(!id||(['import','folder'].includes(id)&&!state.admin)||(['back','forward'].includes(id)&&!state[id]))return;
    event.preventDefault();
    if(!key.isAutoRepeat)send(id);
  });
  function localWindow(event){
    if(trusted(event))return win;
    if(preferences&&!preferences.isDestroyed()&&event.senderFrame===preferences.webContents.mainFrame&&isLocal(event.senderFrame.url))return preferences;
    return null;
  }
  ipcMain.handle('desktop-data',event=>localWindow(event)?shell.openPath(data):'无法打开数据目录');
  ipcMain.handle('desktop-book-menu',(event,favorite)=>{
    if (!trusted(event)) return null;
    return new Promise(resolve=>{
      const choice=(label,value)=>({label,click:()=>resolve(value)});
      Menu.buildFromTemplate([
        choice('打开阅读','read'),choice('显示图书详情','detail'),separator,
        choice('加入书单…','shelf'),choice(favorite?'取消收藏':'收藏图书','favorite')
      ]).popup({window:win,callback:()=>setImmediate(()=>resolve(null))});
    });
  });
  page.on('context-menu',(_event,params)=>{
    if (!params.isEditable && !params.selectionText) return;
    const items=params.isEditable?['undo','redo','cut','copy','paste','selectAll']:['copy'];
    Menu.buildFromTemplate(items.map(role=>({role}))).popup({window:win});
  });
  return localWindow;
};
