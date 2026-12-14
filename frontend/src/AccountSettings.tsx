import {useEffect,useState} from 'react';
import {Plus,UsersRound} from 'lucide-react';
import {api,askConfirm,notify} from './api';
import {Dialog} from './components';
import {useAccount} from './account';
import './account.css';

type Reader={username:string;enabled:boolean};
type Edit={action:'create'|'reset'|'self';name:string};
export default function AccountSettings({logout}:{logout:()=>void}){
 const {username,role}=useAccount();
 const [list,setList]=useState<Reader[]>(),[edit,setEdit]=useState<Edit>(),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[problem,setProblem]=useState('');
 const refresh=()=>api<Reader[]>('/accounts').then(rows=>{setList(rows);setError('');}).catch(e=>setError(e.message));
 useEffect(()=>{if(role==='admin')void refresh();},[role]);
 const open=(action:Edit['action'],name='')=>{setProblem('');setEdit({action,name});};
 const toggle=async(row:Reader)=>{
  if(row.enabled&&!await askConfirm('停用「'+row.username+'」？该读者将退出 NAS 登录，个人阅读记录会保留。'))return;
  setBusy(true);
  try{await api('/accounts/'+encodeURIComponent(row.username),'PATCH',{enabled:!row.enabled});await refresh();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 };
 const submit=async(form:FormData)=>{
  if(busy||!edit)return;
  const password=form.get('password');
  if(password!==form.get('confirm')){setProblem('两次输入的密码不一致');return;}
  setBusy(true);setProblem('');
  try{
   if(edit.action==='self'){
    await api('/auth/password','POST',{current:form.get('current'),password});
    notify('密码已更改，请重新登录');logout();return;
   }
   if(edit.action==='create')await api('/accounts','POST',{username:form.get('username'),password});
   else await api('/accounts/'+encodeURIComponent(edit.name),'PATCH',{password});
   notify(edit.action==='create'?'读者已创建':'密码已重置，读者需要重新登录');setEdit(undefined);await refresh();
  }catch(e){setProblem((e as Error).message);}finally{setBusy(false);}
 };
 return <>
  <button className="settings-action" onClick={()=>open('self',username)}>修改我的密码</button>
  {role==='admin'&&<section className="settings-block reader-accounts">
   <div className="settings-block-heading"><h3><UsersRound size={19}/>读者管理 {list?.length||''}</h3>
    <button className="primary" onClick={()=>open('create')}><Plus size={16}/>添加读者</button></div>
   <p>读者可以查看和下载全部在库图书。笔记、进度、收藏、统计和书单按账号独立保存。</p>
   {error&&<p role="alert">{error} <button onClick={refresh}>重试</button></p>}
   {list?.map(row=><div className="account-line" key={row.username}>
    <strong>{row.username}</strong><span data-on={row.enabled}>{row.enabled?'正常':'已停用'}</span>
    <button className="settings-action" disabled={busy} onClick={()=>open('reset',row.username)}>重置密码</button>
    <button className="settings-action" disabled={busy} onClick={()=>void toggle(row)}>{row.enabled?'停用':'启用'}</button>
   </div>)}
   {list?.length===0&&<p>添加第一位读者后，对方可使用书库账号和密码登录。</p>}
  </section>}
  {edit&&<Dialog className="account-dialog" title={edit.action==='create'?'添加读者':edit.action==='self'?'修改我的密码':'重置密码 · '+edit.name} onClose={()=>{if(!busy)setEdit(undefined);}}>
   <form onSubmit={e=>{e.preventDefault();void submit(new FormData(e.currentTarget));}}>
    {edit.action==='create'&&<label>读者账号<input name="username" required autoComplete="off" maxLength={40} placeholder="中文、英文或数字"/></label>}
    {edit.action==='self'&&<label>当前密码<input name="current" type="password" autoComplete="current-password" required/></label>}
    <label>新密码<input name="password" type="password" required autoComplete="new-password" minLength={12} maxLength={4096} placeholder="至少 12 个字符"/></label>
    <label>确认密码<input name="confirm" type="password" required autoComplete="new-password"/></label>
    {problem&&<p className="error" role="alert">{problem}</p>}
    <button className="primary" disabled={busy}>{busy?'正在保存…':edit.action==='create'?'创建读者':'保存新密码'}</button>
   </form>
  </Dialog>}
 </>;
}
