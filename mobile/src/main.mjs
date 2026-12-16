import {Capacitor,registerPlugin} from '@capacitor/core';
import {parseNasOrigin} from './origin.mjs';
import {modePreference,saveMode} from './local-collection.mjs';
import {readLibraryView,saveLibraryView} from '@reader/libraryView.ts';
import {version} from '../package.json';

const reader=registerPlugin('NasReader'),form=document.querySelector('#connect-form'),address=document.querySelector('#address');
const http=document.querySelector('#allow-http'),options=document.querySelector('#connection-options'),status=document.querySelector('#status');
const username=document.querySelector('#nas-username');
username.value=localStorage.getItem('reader:username')||'admin';
username.addEventListener('focus',()=>username.select());
const password=document.querySelector('#nas-password');
const badge=document.querySelector('#nas-status'),buttons=[...form.querySelectorAll('button')];
document.querySelector('#app-version').textContent=version;
const categories=document.querySelector('.settings-category-list'),header=document.querySelector('#settings-heading');
const back=document.querySelector('#settings-back'),panels=[...document.querySelectorAll('[data-settings-panel]')];
let lastPanel=null;
function showPanel(initial=false){
 const current=panels.find(panel=>panel.dataset.settingsPanel===location.hash.slice(1));
 categories.hidden=header.hidden=!!current;
 back.hidden=!current;
 for(const panel of panels)panel.hidden=panel!==current;
 if(!initial){
  window.scrollTo(0,0);
  const focus=current?.querySelector('h2')??(lastPanel?categories.querySelector('[data-settings-link="'+lastPanel.dataset.settingsPanel+'"]'):header.querySelector('h1'));
  focus?.focus({preventScroll:true});
 }
 lastPanel=current;
}
window.addEventListener('hashchange',()=>showPanel());
showPanel(true);
const modes=document.querySelector('#reader-mode');
const view=document.querySelector('#library-view');
const restoreChoices=()=>{
 view.querySelector(`input[value="${readLibraryView('list')}"]`).checked=true;
 modes.querySelector(`input[value="${modePreference()}"]`).checked=true;
};
restoreChoices();window.addEventListener('pageshow',restoreChoices);
view.addEventListener('change',event=>{if(event.target.checked)saveLibraryView(event.target.value);});
const taskButton=document.querySelector('#nas-tasks'),taskStatus=document.querySelector('#nas-tasks-status');
const backupButton=document.querySelector('#nas-backup'),backupStatus=document.querySelector('#nas-backup-status');
const android=Capacitor.getPlatform()==='android';
if(android){
 form.hidden=true;
 import('./NasConnection.jsx').then(m=>m.mountConnection(form,reader,check)).catch(()=>{badge.textContent='无法加载连接设置，请重新打开。';});
}
let configuredOrigin='';
taskStatus.textContent='先设置 NAS 地址。';
if(!android)backupStatus.textContent='请在系统浏览器打开对应的 NAS 书库地址，再进入「设置 → 备份与恢复」。';
taskButton.addEventListener('click',async()=>{
 if(!configuredOrigin)return;
 taskButton.disabled=true;taskStatus.textContent='正在打开 NAS 书籍导入…';
 try{await reader.connect({origin:configuredOrigin,allowHttp:configuredOrigin.startsWith('http:'),tasks:true});}
 catch(error){taskStatus.textContent=error.message||'暂时无法打开 NAS 书籍导入。';}
 finally{if(taskStatus.textContent==='正在打开 NAS 书籍导入…')taskStatus.textContent='';taskButton.disabled=!configuredOrigin;}
});
backupButton.addEventListener('click',async()=>{
 if(!configuredOrigin||!android)return;
 backupButton.disabled=true;backupStatus.classList.remove('error');backupStatus.textContent='';
 try{await reader.openBackupPage();}
 catch(error){backupStatus.textContent=error.message||'无法打开系统浏览器，请手动打开 NAS 书库。';backupStatus.classList.add('error');}
 finally{backupButton.disabled=!configuredOrigin;}
});
modes.addEventListener('change',event=>saveMode(event.target.value));
let checking=0;
const message=(value,error=false)=>{status.textContent=value;status.classList.toggle('error',error);status.hidden=!value;};
const label=(value,state='local')=>{badge.textContent=value;badge.dataset.state=state;};
function fill(origin){address.value=origin;http.checked=origin.startsWith('http:');options.open=http.checked;}
async function check(load=false){
 if(!Capacitor.isNativePlatform())return;
 const ticket=++checking;
 try{
  const {origin,temporary,mode}=await reader.getProfile();
  if(ticket!==checking)return;
  if(origin!==configuredOrigin||!origin){
   taskStatus.textContent=origin?'':'先设置 NAS 地址。';
   if(android){backupStatus.classList.remove('error');backupStatus.textContent=origin?'':'请先配置 NAS 地址。';}
  }
  configuredOrigin=origin;taskButton.disabled=!origin;
  backupButton.disabled=!android||!origin;
  if(temporary){
   taskButton.disabled=backupButton.disabled=true;
   taskStatus.textContent=backupStatus.textContent='公网 HTTP 临时连接不支持管理操作。';
   label('临时连接 · 暂停同步','unavailable');return;
  }
  if(!android&&load&&origin&&!address.value)fill(origin);
  if(!origin){label('尚未设置');return;}
  label('检查登录状态…');
  const {value:identity}=await reader.offlineRequest({path:'/api/mobile/identity'});
  if(ticket!==checking)return;
  const personal=identity.role==='reader';
  if((personal?identity.library:'')!==(localStorage.getItem('reader:partition')||'')){
   label('请重新登录以切换书库账号','login');return;
  }
  taskButton.disabled=personal;backupButton.disabled=personal||!android;
  if(personal){taskStatus.textContent='扫描与上传由管理员操作。';backupStatus.textContent='仅管理员可维护公共书库。';}
  const via={lan:'家庭局域网',tailscale:'Tailscale 专网',https:'HTTPS'}[mode];
  label((via?'当前连接：'+via:'已登录')+' · '+(identity.username||'admin')+(personal?'（读者）':'（管理员）'),'connected');
  if(location.hash!=='#connection')import('./offline-client.mjs').then(module=>module.syncOffline()).catch(()=>{});
 }catch(error){
  if(ticket===checking){const needsLogin=String(error.code)==='401';label(needsLogin?'尚未登录':'暂不可用',needsLogin?'local':'unavailable');}
 }
}
window.addEventListener('focus',()=>void check());
window.addEventListener('online',()=>void check());window.addEventListener('offline',()=>void check());
window.addEventListener('nas-network-change',()=>{if(!document.hidden)void check();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void check();});
void check(true);
const clearFeedback=()=>{address.removeAttribute('aria-invalid');message('');};
address.addEventListener('input',clearFeedback);http.addEventListener('change',clearFeedback);
password.addEventListener('input',()=>{password.removeAttribute('aria-invalid');message('');});
form.addEventListener('submit',async event=>{
 event.preventDefault();
 if(buttons.some(button=>button.disabled))return;
 let origin;
 try{origin=parseNasOrigin(address.value,http.checked);address.removeAttribute('aria-invalid');}catch(error){message(error.message||'地址无效。',true);address.setAttribute('aria-invalid','true');address.focus();return;}
 if(!Capacitor.isNativePlatform()){message('请在安装后的手机应用中设置 NAS。');return;}
 const login=event.submitter?.value!=='save';
 const submit=event.submitter;
 const caption=submit?.textContent;
 for(const button of buttons)button.disabled=true;
 if(submit)submit.textContent=login?'正在登录…':'正在保存…';
 message('');
 try{
  checking++;
  if(login){
   const supplied=password.value;
   password.value='';
   const name=username.value.trim().toLowerCase();
   if(!name)throw Error('请输入书库账号。');
   await reader.loginNas({origin,allowHttp:http.checked,username:name,password:supplied});
   const {value:identity}=await reader.offlineRequest({path:'/api/mobile/identity'});
   if((identity.username||'admin')!==name)throw Error('当前登录账号不符。切换账号请填写密码并确认 NAS 已升级。');
   localStorage.setItem('reader:partition',identity.role==='reader'?identity.library:'');
   localStorage.setItem('reader:username',name);
   saveMode('nas');
   location.replace('/index.html#library');
   return;
  }
  await reader.saveProfile({origin,allowHttp:http.checked});
  fill(origin);password.value='';
  message('NAS 地址已保存。暂不连接也能使用本机书库。');
 }catch(error){
  if(login&&String(error.code)==='401'){
   password.setAttribute('aria-invalid','true');password.focus();
   message('账号或密码不正确，或账户已停用。',true);
  }else message(error.message||'无法连接 NAS，已保留本机书库。',true);
 }finally{if(submit)submit.textContent=caption;for(const button of buttons)button.disabled=false;void check();}
});
