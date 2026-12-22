const {app, BrowserWindow, dialog, ipcMain, session, shell, screen} = require('electron');
const {spawn,execFile} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');
const fs = require('node:fs');

app.setName('书香纳馆');
// Keep a single profile across language changes. Explicit test profiles take precedence.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile=path.join(app.getPath('appData'),'Shuxiang');
  fs.mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
  app.setPath('sessionData',profile);
}
if (process.platform==='win32') app.setAppUserModelId('DongKuifeng.Shuxiang');
const runtime = path.join(process.resourcesPath, 'library');
const profile=app.getPath('userData');
const mac=process.platform==='darwin';
const install=mac?path.resolve(process.execPath,'../../..'):path.dirname(process.execPath);
const defaultData=mac?path.join(path.dirname(install),'Shuxiang Library'):path.join(install,'Library');
let data=defaultData;
const python=path.join(runtime,'python',mac?'bin/python3.12':'python.exe');

function libraryData(action,folder){
  const args=['-I','-B','-X','utf8',path.join(runtime,'library_data.py'),action,profile,install,defaultData];
  if(folder)args.push(folder);
  return new Promise((resolve,reject)=>{
    execFile(python,args,{windowsHide:true,encoding:'utf8'},(error,out,err)=>{
      if(error)reject(new Error(err.trim()||'无法访问书库目录，请检查权限及磁盘空间。'));
      else resolve(out.trim());
    });
  });
}
async function changeData(event){
  const owner=localWindow?.(event);
  if(!owner||quitting)return null;
  try{
    const pick=await dialog.showOpenDialog(owner,{title:'选择空文件夹或已有书库',properties:['openDirectory','createDirectory']});
    if(pick.canceled)return null;
    const dest=pick.filePaths[0];
    const existing=fs.existsSync(path.join(dest,'reader.sqlite3'));
    const choice=await dialog.showMessageBox(owner,{type:'question',buttons:['取消','确认并重启'],defaultId:0,cancelId:0,
      message:existing?'切换到已有书库？':'复制当前书库并切换目录？',
      detail:dest+'\n\n'+(existing?'将打开该目录中的书库，不合并当前内容。':'重启时复制并校验图书、笔记和阅读记录，数据量大时请耐心等待。')+'原目录保留，不移动外部原书。'});
    if(choice.response!==1)return null;
    await libraryData('schedule',dest);
    child.once('exit',()=>{app.relaunch();app.quit();});
    stop();
    return {path:dest};
  }catch(error){return {error:error.message};}
}
let child, win, localWindow, quitting = false, origin;
const secret = randomBytes(32).toString('hex');
const isLocal = url => origin && url.startsWith(origin + '/');

async function uninstallMac(event){
  const owner=localWindow?.(event);
  if(!mac||!owner||quitting||!install.endsWith('.app'))return;
  const {response}=await dialog.showMessageBox(owner,{
    type:'question',buttons:['保留并备份…','不保留书库数据…','取消'],defaultId:0,cancelId:2,
    message:'卸载书香纳馆',detail:'应用将移到废纸篓。扫描目录中的原书不受影响。当前书库：\n'+data});
  if(response===2)return;
  let dest;
  if(response===0){
    const picked=await dialog.showOpenDialog(owner,{title:'选择书库备份位置',properties:['openDirectory','createDirectory']});
    if(picked.canceled)return;
    dest=picked.filePaths[0];
  }else{
    const confirm=await dialog.showMessageBox(owner,{
      type:'warning',buttons:['取消','永久删除并卸载'],defaultId:0,cancelId:0,
      message:'永久删除当前书库数据？',detail:'导入副本、数据库、笔记及安装位置旁的旧书库副本将被删除。此操作不可撤销。'});
    if(confirm.response!==1)return;
  }
  child.once('exit',async()=>{
    try{
      await libraryData(dest?'backup':'discard',dest);
      await shell.trashItem(install);
      if(dest)shell.showItemInFolder(dest);
    }catch(error){dialog.showErrorBox('未能完成卸载',error.message);}
    finally{app.quit();}
  });
  stop();
}

function stop() {
  quitting = true;
  if (child?.stdin.writable) child.stdin.end();
}
function fail(reason) {
  if (quitting) return;
  stop();
  dialog.showErrorBox('本机书库未能启动', reason + '\n数据目录：' + data);
  app.quit();
}
async function start() {
  app.setAboutPanelOptions({applicationName:'书香纳馆 · Shuxiang',applicationVersion:app.getVersion(),copyright:'Dong Kuifeng'});
  try{
    data=await libraryData('prepare');
  }catch(error){
    const location=path.join(profile,'library-location.json');
    if(fs.existsSync(location)&&JSON.parse(fs.readFileSync(location,'utf8')).path)throw error;
    const pick=await dialog.showOpenDialog({title:'默认位置不可用，请选择可写的书库文件夹',properties:['openDirectory','createDirectory']});
    if(pick.canceled){app.quit();return;}
    data=await libraryData('prepare',pick.filePaths[0]);
  }
  ipcMain.handle('desktop-change-data',changeData);
  if(mac)ipcMain.handle('desktop-uninstall',uninstallMac);
  child = spawn(python, ['-I', '-B', '-X', 'utf8', '-u', path.join(runtime,'server.py')], {
    cwd: data, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  const errors = [];
  child.stderr.on('data', chunk => {
    errors.push(chunk.toString().slice(-1024));
    if (errors.length > 6) errors.shift();
  });
  child.stdin.on('error', () => {});
  child.once('error', err => fail(err.message));
  child.once('exit', () => fail('本机服务已退出。' + errors.join('').slice(-450)));
  child.stdin.write(JSON.stringify({secret, node:process.execPath}) + '\n');
  const timeout = setTimeout(() => fail('等待本机服务超时，请检查可用磁盘空间。'), 90000);
  const lines = readline.createInterface({input: child.stdout});
  let pending;
  lines.on('line', line => {
    if (line.startsWith('READY ')) {
      clearTimeout(timeout);
      origin = 'http://127.0.0.1:' + Number(line.slice(6));
      libraryData('ready').then(showLibrary).catch(error=>fail(error.message));
    } else if (line.startsWith('FOLDER ') && pending) {
      pending(JSON.parse(line.slice(7)));
      pending = null;
    }
  });
  ipcMain.handle('pick-directory', async event => {
    const owner=localWindow?.(event);
    if (!owner || pending) return null;
    const picked = await dialog.showOpenDialog(owner, {title:'选择本机图书目录', properties:['openDirectory']});
    if (picked.canceled || pending || !child.stdin.writable) return null;
    return new Promise(resolve => {
      pending = resolve;
      child.stdin.write(JSON.stringify({folder:picked.filePaths[0]}) + '\n');
    });
  });
}
function showLibrary(){
  const local = session.defaultSession;
  local.webRequest.onBeforeSendHeaders((details, done) => {
    if (isLocal(details.url)) details.requestHeaders['X-Reader-Desktop'] = secret;
    done({requestHeaders: details.requestHeaders});
  });
  local.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'fullscreen'));
  local.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({title:'另存为', defaultPath:path.join(app.getPath('downloads'), path.basename(item.getFilename()))});
  });
  const stateFile = path.join(app.getPath('userData'),'window.json');
  let bounds={};
  try {
    const saved=JSON.parse(fs.readFileSync(stateFile,'utf8'));
    if (['width','height','x','y'].every(k=>Number.isSafeInteger(saved[k]))) {
      const area=screen.getDisplayMatching(saved).workArea;
      if (saved.x>=area.x && saved.y>=area.y && saved.x+saved.width<=area.x+area.width && saved.y+saved.height<=area.y+area.height)
        bounds={x:saved.x,y:saved.y,width:saved.width,height:saved.height,maximized:!!saved.maximized};
    }
  } catch { /* First launch uses the default bounds. */ }
  win = new BrowserWindow({
    titleBarStyle:'hidden',
    ...(mac ? {trafficLightPosition:{x:16,y:16}, titleBarOverlay:true}
            : {titleBarOverlay:{height:46,color:'#f3f5f8',symbolColor:'#20252b'}}),
    title:'书香纳馆', width:1360, height:880, ...bounds, minWidth:860, minHeight:600,
    icon:path.join(__dirname,'icon.png'), backgroundColor:'#f6f7fa', show:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, preload:path.join(__dirname,'preload.cjs')}
  });
  win.webContents.setWindowOpenHandler(({url}) => {
    if (url === 'https://github.com/smudkey/nas-reader') void shell.openExternal(url);
    return {action:'deny'};
  });
  win.webContents.on('will-navigate', (event,url) => {if (!isLocal(url)) event.preventDefault();});
  localWindow=require('./commands.cjs')(win,data,isLocal);
  win.on('close',()=>{
    try { fs.writeFileSync(stateFile,JSON.stringify({...win.getNormalBounds(),maximized:win.isMaximized()})); }
    catch { /* Window preferences are optional on read-only or full disks. */ }
  });
  if (bounds.maximized) win.maximize();
  win.once('ready-to-show',()=>win.show());
  win.loadURL(origin + '/#/library').catch(err=>fail(err.message));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',stop);
  app.whenReady().then(start).catch(err=>fail(err.message));
}
