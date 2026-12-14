import {matchesCatalog} from '@reader/catalogFacets.ts';
import {useEffect,useState} from 'react';
import {FilePlus2,HardDrive,LibraryBig} from 'lucide-react';
import {Dialog} from '@reader/components.tsx';
import {catalogIndex} from './offline-client.mjs';

export function NewShelf({onSave,onClose}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 return <Dialog title="新建书单" className="offline-info-dialog" onClose={()=>{if(!busy)onClose();}}>
  <form className="offline-book-editor" onSubmit={async event=>{
   event.preventDefault();
   if(busy)return;
   const name=String(new FormData(event.currentTarget).get('name')??'');
   setBusy(true);setError('');
   try{await onSave(name);onClose();}
   catch(error){setError(error?.message||'暂时无法创建书单。');}
   finally{setBusy(false);}
  }}>
   <label>书单名称<input name="name" autoFocus maxLength={100} required placeholder="例如：投资入门"/></label>
   <small>新书单会保存在 NAS。</small>
   {error&&<p className="error" role="alert">{error}</p>}
   <button className="primary" disabled={busy}>{busy?'正在创建…':'创建书单'}</button>
  </form>
 </Dialog>;
}

function localShelfOptions(books,source,shelf){
 return books.filter(entry=>{
  const target=entry.state?.syncTarget??(entry.local?entry.state?.importTarget:entry);
  if(target?.origin&&target.origin!==source.origin||target?.library&&target.library!==source.library)return false;
  const remoteId=entry.state?.syncTarget?.book??(entry.local?undefined:entry.book.id);
  return !remoteId||!shelf.books.includes(remoteId);
 }).map(entry=>({id:entry.key,title:entry.book.title,author:entry.book.author,versions:entry.book.versions}));
}

export function AddShelfBooks({source,shelf,books,online,onSave,onFiles,onClose}){
 const [mode,setMode]=useState(online?'nas':'local'),[selected,setSelected]=useState([]),[query,setQuery]=useState('');
 const [server,setServer]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[limit,setLimit]=useState(30);
 useEffect(()=>{
  if(!online||mode!=='nas')return;
  let live=true;
  void catalogIndex().then(result=>{
   if(result.library!==source.library||result.origin!==source.origin)throw new Error('书库连接已切换，请重新打开书单。');
   if(live)setServer(result.books.filter(book=>!shelf.books.includes(book.id)));
  }).catch(error=>{if(live)setError(error.message||'暂时无法打开 NAS 书库。');});
  return()=>{live=false;};
 },[mode,online,source,shelf]);
 const switchTo=value=>{setSelected([]);setQuery('');setLimit(30);setError('');setMode(value);};
 const options=mode==='nas'?server:localShelfOptions(onFiles?books:books.filter(b=>!b.local||b.state.syncTarget),source,shelf);
 const matches=options?.filter(book=>matchesCatalog(book,query,null));
 return <Dialog title="添加图书" className="offline-info-dialog" onClose={()=>{if(!busy)onClose();}}>
  <p className="offline-add-caption">加入「{shelf.title}」</p>
  <div className="offline-add-sources" role="group" aria-label="图书来源">
   <button type="button" aria-pressed={mode==='nas'} disabled={busy||!online} onClick={()=>switchTo('nas')}><LibraryBig size={16}/>NAS 书库</button>
   <button type="button" aria-pressed={mode==='local'} disabled={busy} onClick={()=>switchTo('local')}><HardDrive size={16}/>本机书库</button>
   {onFiles&&<button type="button" disabled={busy} onClick={onFiles}><FilePlus2 size={16}/>手机文件</button>}
  </div>
  <label className="offline-add-search">搜索图书<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setLimit(30);}}/></label>
  {matches?.length?<div className="offline-add-list">{matches.slice(0,limit).map(book=>
   <label key={book.id}><input type="checkbox" checked={selected.includes(book.id)} disabled={busy}
    onChange={event=>{const checked=event.target.checked;setSelected(current=>checked?[...current,book.id]:current.filter(id=>id!==book.id));}}/>
    <span><strong>{book.title}</strong>{book.author&&<small>{book.author}</small>}</span>
   </label>)}{matches.length>limit&&<button onClick={()=>setLimit(value=>value+30)}>加载更多</button>}</div>:
   <p className="offline-add-empty">{matches?'没有可添加的图书。':error?'请检查 NAS 连接。':'正在载入图书…'}</p>}
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="primary offline-add-submit" disabled={busy||!selected.length} onClick={async()=>{
   setBusy(true);setError('');
   try{await onSave(mode,selected);onClose();}
   catch(error){setError(error?.message||'暂时无法添加图书。');}
   finally{setBusy(false);}
  }}>{busy?'正在添加…':selected.length?`添加 ${selected.length} 本`:'添加所选图书'}</button>
 </Dialog>;
}
