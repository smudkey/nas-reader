import {desktop} from './desktop';
import {useEffect,useRef,useState} from 'react';
import {BookOpen,Download,Files,FileUp,Info,LibraryBig,UserRound} from 'lucide-react';
import {api,run} from './api';
import NavGlyph from './NavGlyph';
import {useBackupTask} from './BackupTask';

type VersionProof={id:string;book_id:string|null;hash:string};
type Proof={schema:1;versions:VersionProof[]};
type Preview={plan:string;count:number;needs_review:number;examples:{duplicate:string;keep:string}[]};
type RestoreState={available?:Record<string,string>;items?:string;skipped?:number;state:'choosing'|'checking'|'ready'|'applying'|'done'|'failed';detail?:string;books:number;reused:number;repaired_books:number;notes:number;shelves:number;progress:number};
const groups=[
 {label:'书库资料',icon:LibraryBig,keys:['catalog','covers','directories']},
 {label:'阅读记录',icon:BookOpen,keys:['notes','progress','stats']},
 {label:'书单与偏好',icon:UserRound,keys:['shelves','wishlist','preferences']}
];
function Items({title,options,selected,change,disabled,coverBytes}:{title:string;options:Record<string,string>;selected:string[];change:(keys:string[])=>void;disabled:boolean;coverBytes?:number}){
 const keys=Object.keys(options);
 const personal=keys.filter(k=>!groups[0].keys.includes(k));
 const visible=groups.filter(g=>g.keys.some(k=>k in options));
 const exporting=coverBytes!==undefined;
 return <fieldset className="backup-items" aria-label={title} disabled={disabled}>
  <div className="backup-pick">
   <strong>{title} <span>已选 {selected.length} / {keys.length}</span></strong>
   <div>
    {personal.length>0&&personal.length<keys.length&&<button type="button" onClick={()=>change(personal)}>仅个人记录</button>}
    <button type="button" className="backup-toggle" onClick={()=>change(selected.length===keys.length?[]:keys)}>
     {selected.length===keys.length?'取消全选':'全选'}
    </button>
   </div>
  </div>
  <div className="backup-columns">
   {visible.map(({label,keys,icon:Icon})=><div key={label} className="backup-group">
    <h4><Icon size={16} aria-hidden="true"/>{label}</h4>
    {keys.filter(key=>key in options).map(key=><label key={key}>
     <input type="checkbox" checked={selected.includes(key)}
      onChange={e=>change(e.target.checked?[...selected,key]:selected.filter(item=>item!==key))}/>
     <span>{options[key]}</span>
    </label>)}
   </div>)}
  </div>
  {exporting&&coverBytes>0&&<p className="backup-tip">{selected.includes('covers')?'已包含图书封面，约占':'已排除封面，预计减少'} {coverBytes<104858?Math.ceil(coverBytes/1024)+' KB':(coverBytes/1048576).toFixed(1)+' MB'}。</p>}
  {!selected.includes('catalog')&&selected.some(key=>key!=='directories')&&<p className="backup-tip">
   {exporting?'仅附带匹配所需的图书标识，不含书目资料。':'只关联现有图书，未匹配的关联记录会跳过。'+(options.catalog?'如需新增图书，请同时恢复图书资料。':'')}</p>}
 </fieldset>;
}

function proofFrom(value:unknown):Proof {
 const data=value as {schema?:unknown;tables?:{versions?:unknown}};
 if(data?.schema!==1||!Array.isArray(data.tables?.versions))throw new Error('请选择造成重复的那份原始书库 JSON 备份。');
 return {schema:1,versions:data.tables.versions.map(row=>{
  if(!row||typeof row.id!=='string'||(typeof row.book_id!=='string'&&row.book_id!==null)||typeof row.hash!=='string')
   throw new Error('这份备份缺少原文件标识，无法核对重复书目。');
  return {id:row.id,book_id:row.book_id,hash:row.hash};
 })};
}

function LocalLibraryLocation(){
 const [path,setPath]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{void api<{data_dir:string}>('/config').then(info=>setPath(info.data_dir)).catch(e=>setError(e.message));},[]);
 async function change(){
  setError('');setBusy(true);
  try{
   const result=await desktop?.changeData();
   if(result?.error)setError(result.error);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="settings-block local-library">
  <h3>本机书库数据</h3>
  <p>数据库、图书副本、封面和笔记保存在此处。扫描的原书仍留在原位置。</p>
  <div className="local-library-path"><span>{path||'正在读取位置…'}</span>
   <button onClick={()=>void desktop?.openData().then(error=>{if(error)setError(error);})}>打开目录</button>
   <button className="primary" disabled={!path||busy} onClick={()=>void change()}>更改位置…</button>
  </div>
  <p>选择空文件夹可复制当前书库，选择已有的完整书库可直接切换。确认后将重启，原目录保留。</p>
  {desktop?.platform==='darwin'&&<button className="settings-text-action" onClick={()=>void desktop?.uninstall()}>卸载书香纳馆…</button>}
  {error&&<p role="alert" className="error">{error}</p>}
 </section>;
}

export default function BackupSettings({onRefresh}:{onRefresh:()=>void}){
 const importInput=useRef<HTMLInputElement>(null),repairInput=useRef<HTMLInputElement>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[operationError,setOperationError]=useState('');
 const {task,start,expand}=useBackupTask();
 const [options,setOptions]=useState<Record<string,string>>({}),[outgoing,selectOut]=useState<string[]>([]),[incoming,selectIn]=useState<string[]>([]);
 const [coverBytes,setCoverBytes]=useState(0);
 const [starting,setStarting]=useState(false),[exportError,setExportError]=useState('');
 const [pending,setPending]=useState<{proof:Proof;preview:Preview}>();
 useEffect(()=>{void api<{options:Record<string,string>;coverBytes:number}>('/backup/items').then(value=>{
  setOptions(value.options);selectOut(Object.keys(value.options));setCoverBytes(value.coverBytes);
 }).catch(e=>setExportError(e.message));},[]);
 async function begin(){
  if(task.state!=='idle'){expand();return;}
  setStarting(true);setExportError('');
  try{await start(outgoing);}catch(e){setExportError((e as Error).message);}finally{setStarting(false);}
 }
 const [restoreId,setRestoreId]=useState(()=>sessionStorage.getItem('reader:restore')??'');
 const [preview,setPreview]=useState<RestoreState>(),[snapshot,setSnapshot]=useState(false);
 const [poll,setPoll]=useState(0);
 useEffect(()=>{void api('/restore/snapshot').then(value=>{if(value.available)setSnapshot(true);}).catch(()=>{});},[]);
 const remember=(id:string)=>{
  setRestoreId(id);
  if(id)sessionStorage.setItem('reader:restore',id);else sessionStorage.removeItem('reader:restore');
 };
 useEffect(()=>{
  if(!restoreId)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  const check=async()=>{
   try{
    const value=await api<RestoreState>('/restore/'+restoreId);
    if(!live)return;
    setPreview(value);
    if(value.state==='checking'||value.state==='applying'){timer=setTimeout(check,800);return;}
    setBusy(false);
    if(value.state==='choosing'||value.state==='ready'){
     selectIn(value.items?.split(',')??Object.keys(value.available??{}));return;
    }
    remember('');
    if(value.state==='failed'){setOperationError(value.detail||'恢复失败');return;}
    setMessage('所选项目已合并恢复。新增 '+value.books+' 本，复用 '+value.reused+' 本。'+(value.skipped?'未匹配，跳过 '+value.skipped+' 条。':''));
    setSnapshot(true);onRefresh();
   }catch(e){
    if(!live)return;
    if((e as {status?:number}).status===404)remember('');
    setOperationError((e as Error).message);setBusy(false);
   }
  };
  setBusy(true);void check();
  return()=>{live=false;clearTimeout(timer);};
 },[restoreId,poll]);
 const checked=preview?.state==='ready'&&preview.items===incoming.join(',');
 const decide=async(apply:boolean)=>{
  setBusy(true);setOperationError('');
  try{
   const action=checked?'/apply':'/select?items='+encodeURIComponent(incoming.join(','));
   await api('/restore/'+restoreId+(apply?action:''),apply?'POST':'DELETE');
   setPreview(undefined);
   if(apply)setPoll(n=>n+1);
   else{remember('');setBusy(false);}
  }catch(e){setOperationError((e as Error).message);setBusy(false);}
 };
 const read=async(file:File,repair:boolean)=>{
  if(busy)return;
  setBusy(true);setMessage('');setOperationError('');setPending(undefined);
  try{
   if(repair){
    const data:unknown=JSON.parse(await file.text());
    const proof=proofFrom(data),preview=await api<Preview>('/backup/duplicates/preview','POST',proof);
    if(preview.count)setPending({proof,preview});
    else setMessage(preview.needs_review?'没有能安全合并的条目。证据不足的条目保持原样。':'这份备份未匹配到可修复的重复书目。请确认选的是产生重复之前的原始备份。');
   }else{
    const body=new FormData();body.append('file',file);
    const value=await api<{attempt:string}>('/restore/preview?choose=true','POST',body);
    setPreview(undefined);remember(value.attempt);
   }
  }catch(error){setOperationError((error as Error).message);}
  finally{setBusy(false);}
 };
 const repair=async()=>{
  if(!pending||busy)return;
  setBusy(true);setOperationError('');
  try{
   const result=await api<{merged:number;needs_review:number}>('/backup/duplicates/repair','POST',{...pending.proof,plan:pending.preview.plan});
   setPending(undefined);onRefresh();
   setMessage(`已修复 ${result.merged} 条重复书目。${result.needs_review?`另有 ${result.needs_review} 条需核对，未修改。`:''}`);
  }catch(error){setOperationError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <>
  {desktop&&<LocalLibraryLocation/>}
  <section className="settings-block settings-backup-export"><h3>导出书库数据（JSON）</h3>
   <p>备份完成后，在进度卡片中保存 JSON。</p>
   <Items title="导出项目" options={options} coverBytes={coverBytes} selected={task.items??outgoing} change={selectOut} disabled={starting||task.state!=='idle'}/>
   <button className="primary backup-start" disabled={starting||(!outgoing.length&&task.state==='idle')} onClick={()=>void begin()}>
    <Download size={16} aria-hidden="true"/>{task.state==='idle'?'开始后台备份':task.state==='ready'?'查看并保存备份':'查看备份任务'}
   </button>
   {exportError&&<p role="alert" className="settings-error">{exportError}</p>}
   <p className="settings-scope-note"><Info size={15} aria-hidden="true"/>{desktop?'':'仅备份公共书库与管理员个人记录。'}不含原书、提取正文、OCR 识别结果、排版缓存或账号密码。请另外保存原书。</p>
  </section>
  <section className="settings-block"><h3>从备份恢复与修复</h3>
  <div className="settings-item"><NavGlyph icon={FileUp} tone="library"/><div className="settings-item-copy"><h4>从备份合并恢复</h4><p>先勾选导入项目，再预检变更。相同原文件会复用当前书目。</p></div>
   <button className="settings-action" disabled={busy||!!restoreId} onClick={()=>importInput.current?.click()}>选择备份文件</button></div>
  {[{input:importInput,repair:false},{input:repairInput,repair:true}].map(({input,repair})=>
   <input key={String(repair)} hidden ref={input} type="file" accept=".json,application/json" onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)run(read(file,repair));
   }}/>)}
  {busy&&<p role="status">{preview?.state==='applying'?'正在保存恢复前快照并合并书库…':restoreId?'正在核对备份和书库…':'正在处理，请稍候…'}</p>}
  {restoreId&&preview?.available&&<div aria-label="恢复预检" className="backup-review">
   <Items title="导入项目" options={preview.available} selected={incoming} change={selectIn} disabled={busy}/>
   {checked&&<div role="status">
    {incoming.includes('catalog')&&<p>预计新增 {preview.books} 本，复用 {preview.reused} 本，修复 {preview.repaired_books} 条重复书目。</p>}
    {incoming.includes('notes')&&<p>笔记、标注与书签净增 {preview.notes} 条。</p>}
    {incoming.includes('shelves')&&<p>书单净增 {preview.shelves} 个。</p>}
    {incoming.includes('progress')&&<p>阅读进度净增 {preview.progress} 条。</p>}
    {!!preview.skipped&&<p className="error">有 {preview.skipped} 条记录未匹配到图书，将跳过。</p>}
    <p>预检完成，尚未写入。确认后仅合并勾选项目，并保留恢复前快照。</p>
   </div>}
   <p className="muted fine">旧备份的正文与排版缓存会忽略。恢复书目后请确保原文件可访问，扫描版可能需要重新识别。预检 15 分钟内有效。</p>
   <div className="row wrap"><button disabled={busy||!incoming.length} className="primary" onClick={()=>decide(true)}>{checked?'确认合并恢复':'预检所选项目'}</button>
    <button disabled={busy} onClick={()=>decide(false)}>取消恢复</button></div>
  </div>}
  {restoreId&&operationError&&<button onClick={()=>{setOperationError('');setPoll(n=>n+1);}}>重新查询恢复状态</button>}
  {snapshot&&<a href="/api/restore/previous" download>{desktop?'导出恢复前快照':'下载恢复前快照'}</a>}
  {operationError&&<p className="settings-error" role="alert">{operationError}</p>}
  {message&&<p role="status">{message}</p>}
  <div className="settings-item"><NavGlyph icon={Files} tone="shelves"/><div className="settings-item-copy"><h4>修复旧版重复书目</h4><p>选择当时导入的原始备份，先预览可安全合并的条目。</p></div>
   <button className="settings-action" disabled={busy||!!restoreId} onClick={()=>repairInput.current?.click()}>选择原始备份</button></div>
  {pending&&<div aria-label="重复书目修复预览">
   <p role="status">找到 {pending.preview.count} 条可安全合并的重复书目。{pending.preview.needs_review?`另有 ${pending.preview.needs_review} 条需核对，将保持原样。`:''}</p>
   <ul aria-label="修复示例">{pending.preview.examples.map(({duplicate,keep},i)=><li key={i}>{duplicate} → {keep}</li>)}</ul>
   <div className="row wrap"><button className="primary" disabled={busy} onClick={()=>run(repair())}>合并 {pending.preview.count} 条重复书目</button>
    <button disabled={busy} onClick={()=>setPending(undefined)}>取消</button></div>
  </div>}
 </section></>;
}
