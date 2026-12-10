import {useEffect,useRef,useState} from 'react';
import {Cover} from '@reader/components.tsx';
import {coverTarget,coverRemoteKey,displayCover} from './cover-policy.mjs';
import {cachedMobileCover,changeMobileCover,prepareMobileCover} from './mobile-covers.mjs';

export function MobileCover({book,copy,source,small=true}){
 const host=useRef(null),[visible,setVisible]=useState(false),[revision,setRevision]=useState(0),[shown,setShown]=useState(null);
 const remote=coverRemoteKey(coverTarget(book,copy,source)),id=remote??copy?.key??book.id;
 useEffect(()=>{
  if(!host.current)return;
  if(!('IntersectionObserver' in window)){setVisible(true);return;}
  const observer=new IntersectionObserver(([record])=>setVisible(record.isIntersecting),{rootMargin:'100px'});
  observer.observe(host.current);return ()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  const changed=event=>{if(copy?.key&&event.detail.key===copy.key||remote&&event.detail.remoteKey===remote)setRevision(v=>v+1);};
  const connection=()=>{if(!document.hidden)setRevision(v=>v+1);};
  window.addEventListener('offline-cover-changed',changed);window.addEventListener('online',connection);
  return ()=>{window.removeEventListener('offline-cover-changed',changed);window.removeEventListener('online',connection);};
 },[copy?.key,remote]);
 useEffect(()=>{
  if(!visible){setShown(null);return;}
  let live=true,timer,url,activeBlob;
  const show=blob=>{
   if(!live||activeBlob===blob)return;
   activeBlob=blob;if(url)URL.revokeObjectURL(url);
   url=blob?URL.createObjectURL(blob):null;setShown({id,url});
  };
  let checks=0;
  const refresh=async()=>{
   if(!live)return;
   if(document.hidden){timer=setTimeout(refresh,10000);return;}
   const result=await prepareMobileCover(book,copy,source);
   if(!live)return;
   show(result.cover?.blob??null);
   if(result.waiting&&++checks<7)timer=setTimeout(()=>void refresh().catch(()=>{}),5000+checks*2200);
  };
  void (async()=>{
   const values=await cachedMobileCover(book,copy,source);
   show(displayCover(values.local,values.remote)?.blob??null);
   await refresh();
  })().catch(()=>{});
  return ()=>{live=false;clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
 },[id,visible,revision,copy?.key,book.cover?.state,book.cover?.revision]);
 return <span className="offline-cover-slot" ref={host}><Cover book={book} small={small} src={shown?.id===id?shown.url:null}/></span>;
}

export function MobileCoverEditor({book,copy,source,version,scope,saving,setSaving,onSaved,onCancel}){
 const [error,setError]=useState(''),[page,setPage]=useState(''),[file,setFile]=useState(null);
 const candidate=scope==='nas'?(book.versions??[]).find(v=>v.id===(copy?.state?.syncTarget?.version??version?.id)&&v.format==='pdf'&&v.available)||
  (book.versions??[]).find(v=>v.format==='pdf'&&v.available):copy?.version;
 const pdf=candidate?.format==='pdf'?candidate:null;
 const commit=async action=>{
  if(saving)return;
  const n=Number(page);
  if(action==='page'&&(!/^\d+$/u.test(page)||n<1||pdf?.pages>0&&n>pdf.pages)){setError('请输入原 PDF 中的有效页码。');return;}
  setError('');setSaving(true);
  try{
   await changeMobileCover({book,entry:copy,source,version:pdf,scope,action,file,page:n});onSaved();
  }catch(error){setError(error?.message||'暂时无法更换封面，请重试。');}
  finally{setSaving(false);}
 };
 return <div className="offline-book-editor offline-cover-editor">
  <p className="offline-editor-scope">{scope==='nas'?'更改会保存到 NAS。':'更改保存在这台手机上。'}</p>
  <label>上传图片<input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={event=>setFile(event.target.files[0]??null)}/></label>
  <button className="primary" disabled={saving||!file} onClick={()=>void commit('upload')}>{saving?'正在保存…':'使用这张图片'}</button>
  {pdf&&<div className="offline-cover-page">
   <label>PDF 原页页码<input type="text" inputMode="numeric" value={page} disabled={saving} placeholder={pdf.pages?`1–${pdf.pages}`:'例如 2'} onChange={event=>setPage(event.target.value)} /></label>
   <button disabled={saving||!page.trim()} onClick={()=>void commit('page')}>使用此页</button>
  </div>}
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="offline-editor-actions"><button disabled={saving} onClick={onCancel}>返回详情</button>
   <button disabled={saving} onClick={()=>void commit('reset')}>恢复自动封面</button></div>
 </div>;
}
