import ReleaseInformation from './ReleaseInformation';
import BackupSettings from './BackupSettings';
import Directories from './Directories';
import {useEffect,useState} from 'react';
import {api,notify,run} from './api';
import {readLibraryView,saveLibraryView} from './libraryView';
function CoverRecovery(){
 const [starting,setStarting]=useState(false);
 const [queued,setQueued]=useState(false);
 const recover=async()=>{
  if(starting)return;
  setStarting(true);
  try{
   const task=await api<{reused:boolean}>('/jobs','POST',{type:'covers'});
   setQueued(true);
   notify(task.reused?'缺失封面提取任务正在队列中':'已排队提取缺失封面');
  }finally{setStarting(false);}
 };
 return <section><h2>图书封面</h2><p className="muted">仅从原书补提取缺失的 PDF 和 EPUB 封面。已有真实封面和手工设置的封面会保留。</p>
  <div className="row wrap"><button disabled={starting} onClick={()=>run(recover())}>{starting?'正在提交…':'重新获取缺失封面'}</button>
   <a className="text-button" href="#/settings/tasks">{queued?'已提交 · 查看提取进度':'查看提取进度'}</a></div>
 </section>;
}
export default function Settings({onRefresh,onLogout}:{onRefresh:()=>void;onLogout:()=>void}){const [config,setConfig]=useState<{library_roots:string[];library_display_roots?:string[];data_dir:string}>();useEffect(()=>{run(api('/config').then(setConfig));},[]);
 const [libraryView,setLibraryView]=useState(()=>readLibraryView('grid'));
 return <section className="page settings-page"><h1>设置</h1><section><h2>书库显示</h2><label className="library-default-view">全部图书默认视图<select value={libraryView} onChange={e=>{const value=e.target.value==='list'?'list':'grid';setLibraryView(value);saveLibraryView(value);}}><option value="grid">封面缩略图</option><option value="list">图书列表</option></select></label></section><Directories onScan={onRefresh}/><section><h2>书库与导入</h2><p className="muted">原书目录以只读方式挂载。应用仅将资料、上传文件和识别结果保存在数据目录。</p><dl><dt>NAS 书库目录</dt><dd>{config?.library_roots.length?(config.library_display_roots||config.library_roots).join('、'):'尚未授权；请在飞牛应用设置中配置文档根目录，或先上传图书'}</dd><dt>数据目录</dt><dd className="file-path">{config?.data_dir||'载入中'}</dd></dl><a className="text-button" href="#/settings/tasks">打开书籍导入</a><button onClick={()=>{onRefresh();notify('书库状态已刷新');}}>刷新书库</button></section><CoverRecovery/><BackupSettings onRefresh={onRefresh}/><section><h2>账户与使用</h2><ReleaseInformation/><p className="muted">当前版本为个人管理员账户。阅读排版偏好可在阅读器内设置，自动同步到 NAS。</p><p className="muted">添加到桌面：使用浏览器菜单中的安装或添加到主屏幕。完整 PWA 能力需要 HTTPS；首版不缓存整本图书供离线阅读。</p><button onClick={()=>run(api('/auth/logout','POST').then(onLogout))}>退出登录</button></section></section>;
}
