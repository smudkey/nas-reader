import {useEffect,useState} from 'react';
import {Dialog} from '@reader/components.tsx';
import {cachedNasOverview,canTryNas,nasOverview} from './offline-client.mjs';
import {version} from '../package.json';

const productName='NAS 书库',author='Dong Kuifeng';
export default function ProductInfo({origin,onClose}){
 const [summary,setSummary]=useState(null),[state,setState]=useState(origin?'checking':'unconfigured');
 useEffect(()=>{
  if(!origin)return;
  let live=true;
  setState('checking');setSummary(null);
  void (async()=>{
   const cached=await Promise.resolve(cachedNasOverview(origin)).catch(()=>null);
   if(live&&cached)setSummary(cached);
   if(!canTryNas()){if(live)setState('offline');return;}
   try{const current=await nasOverview(origin);if(live){setSummary(current);setState('connected');}}
   catch(error){if(live)setState(String(error.code)==='401'?'login':'offline');}
  })();
  return()=>{live=false;};
 },[origin]);
 const status={unconfigured:'未配置 NAS',checking:'正在检查连接…',connected:'已登录 · '+(summary?.username||'admin')+(summary?.role==='reader'?'（读者）':'（管理员）'),login:'未登录或登录已失效',offline:'NAS 暂不可连接'}[state];
 return <Dialog title={productName} className="offline-info-dialog" onClose={onClose}>
  <dl className="offline-info-fields"><div><dt>手机版本</dt><dd>{version}</dd></div><div><dt>产品作者</dt><dd>{author}</dd></div></dl>
  <h3>NAS 信息</h3>
  <dl className="offline-info-fields"><div><dt>用户</dt><dd role="status">{status}</dd></div>
   <div><dt>书库地址</dt><dd>{summary?.origin||origin||'尚未设置'}</dd></div>
   {summary?.version&&<div><dt>NAS 书库版本</dt><dd>{summary.version}</dd></div>}</dl>
  <h3>NAS 藏书统计</h3>
  {summary?<><dl className="offline-info-counts">{[[summary.counts.books,'图书'],[summary.counts.files,'文件'],
   [summary.counts.reading,'在读'],[summary.counts.finished,'已读完']].map(([value,label])=><div key={label}><dt>{label}</dt><dd>{value.toLocaleString('zh-CN')}</dd></div>)}</dl>
   {state!=='connected'&&<p className="muted">上次更新：{new Date(summary.checkedAt).toLocaleString('zh-CN',{hour12:false})}</p>}</>
   :<p className="muted">{state==='checking'?'正在读取藏书统计…':'连接并登录 NAS 后可查看。'}</p>}
  {state!=='connected'&&<a className="offline-read" href="/settings.html#connection">前往 NAS 设置</a>}
 </Dialog>;
}
