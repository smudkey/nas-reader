import {desktop} from './desktop';
import {useEffect,useState} from 'react';
import {api} from './api';
type Release={name:string;app_id:string;version:string;author:string;channel:string;signature:string};
export default function ReleaseInformation(){
 const [info,setInfo]=useState<Release>(),[error,setError]=useState('');
 const load=()=>{setError('');void api<Release>('/about').then(setInfo).catch(e=>setError(e.message));};
 useEffect(load,[]);
 return <div className="release-information" aria-label="版本与数据说明">
  {info?<><dl><div><dt>应用版本</dt><dd>{info.version}</dd></div><div><dt>开发作者</dt><dd>{info.author}</dd></div>{desktop?<div><dt>运行方式</dt><dd>桌面本地版</dd></div>:<div><dt>签名状态</dt><dd>{info.channel==='release'?'发布构建':'发布候选版'} · {info.signature==='developer-signed'?'开发者签名':info.signature==='unsigned'?'本地测试包':'签名信息未确认'}</dd></div>}</dl><p className="settings-hint">{desktop?'数据仅保存在本机，可通过「左下角用户菜单 → 打开数据目录」查看。':info.signature==='developer-signed'?'包签名用于验证开发者身份；安装来源和商店审核状态以飞牛应用中心显示为准。':'当前构建尚未完成可信发布流程，手动安装仍可能显示来源风险提示。'}</p></>:error?<div role="alert"><p className="error">{error}</p><button onClick={load}>重新获取版本信息</button></div>:<p role="status">正在获取版本信息…</p>}
  <details className="settings-disclosure"><summary>数据保存与隐私</summary><p>图书、导入文件、笔记、书单、阅读进度和统计保存在{desktop?'本机':'你的 NAS'}。应用不主动向第三方服务上传图书或阅读记录，不含广告或行为分析 SDK。</p>{!desktop&&<p>官方公告由浏览器从 GitHub 获取，离线时使用缓存。书库公告与已读记录由当前书库保存，不上传到 GitHub。</p>}<p>目录授权用于只读扫描和读取原书；导入副本、文字识别结果和数据库保存在应用数据目录。移出书库或移出书单会保留原文件和阅读记录。</p><p>JSON 备份包含图书资料、来源位置、笔记及阅读记录，不包含原书或登录密码。请妥善保管备份，并在卸载前按需要导出。</p></details>
  <details className="settings-disclosure"><summary>阅读与统计说明</summary><p>扫描 PDF 需文字识别后才能重排。复杂表格、公式、多栏和低清扫描可能存在识别或顺序误差，可切回原页核对。阅读时长与字数为活动估算，不能代表实际理解程度。</p><p>左右滑动翻页、字号和背景可在阅读器的「排版与背景」中调整。PDF 原页放大后优先平移，文字模式每屏一页。</p></details>
 </div>;
}
