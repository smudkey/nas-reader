import {Heart} from 'lucide-react';
import {DetailButtons,ShareTitle} from '@reader/InterfaceActions.tsx';
import {useInterface} from '@reader/interfaceState.tsx';
import {useEffect,useRef,useState} from 'react';
import {BookOpen,Check,Download,Image as ImageIcon,Pencil,Trash2} from 'lucide-react';
import BookTopicPicker from '@reader/BookTopicPicker.tsx';
import {useBoard} from '@reader/ReadingHome.tsx';
import {Dialog} from '@reader/components.tsx';
import {FacetLinks} from '@reader/CatalogFacetControl.tsx';
import {normalizeIsbn} from '@reader/catalogFacets.ts';
import {MobileCover,MobileCoverEditor} from './MobileCover.jsx';
import {bookInfoChanges,readingSummary} from './book-info.mjs';
import {getOcrState} from './offline-db.mjs';
import {canEraseRecords,canReleaseFile,visibleNotes} from './offline-state.mjs';
import {summarizeOcr} from './ocr-pages.mjs';
import {reflowProgress} from './background-reflow.mjs';

export function readingLabel(book,state,initial='打开本书'){
 const status=state?.status??book.status;
 if(status==='finished')return '重新阅读';
 return state?.openedAt||status==='reading'||book.progress?
  '继续阅读':initial;
}

export function BookTitle({book,subtitle,onDetail,onHold,copy,source,showCover=true}){
 const touch=useRef(null),suppress=useRef(0);
 function cancel(){clearTimeout(touch.current?.timer);touch.current=null;}
 useEffect(()=>()=>clearTimeout(touch.current?.timer),[]);
 const context=()=>{cancel();suppress.current=Date.now()+700;onHold?.();};
 return <button type="button" className="offline-item-info offline-book-title" aria-label={'查看图书详情：'+book.title}
  onPointerDown={event=>{
   if(!onHold||event.button!==0||!event.isPrimary)return;
   suppress.current=0;
   touch.current={x:event.clientX,y:event.clientY,timer:setTimeout(context,520)};
  }} onPointerMove={event=>{
   const p=touch.current;if(p&&Math.hypot(event.clientX-p.x,event.clientY-p.y)>12)cancel();
  }} onPointerCancel={cancel} onPointerUp={cancel} onPointerLeave={cancel}
  onContextMenu={event=>{if(onHold){event.preventDefault();if(Date.now()>suppress.current)context();}}}
  onKeyDown={event=>{if(onHold&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();context();}}}
  onClick={()=>{if(Date.now()>suppress.current)onDetail();}}>
  {showCover&&<MobileCover book={book} copy={copy} source={source}/>}<div><strong className="book-title-preview">{book.title}</strong>{subtitle&&<p>{subtitle}</p>}</div>
 </button>;
}

function BookInfoEditor({editor,saving,setSaving,onSaved,onCancel}){
 const [error,setError]=useState('');
 const {book,scope,save}=editor;
 const {topics}=useBoard();
 return <form className="offline-book-editor" onSubmit={async event=>{
  event.preventDefault();
  if(saving)return;
  const form=new FormData(event.currentTarget);
  setError('');
  try{
   const values=Object.fromEntries(form),isbn=normalizeIsbn(values.isbn);
   if(isbn===null)throw new Error('ISBN 校验失败，请检查号码和版次。');
   const patch=bookInfoChanges(book,{...values,isbn});
   if(Object.keys(patch).length){setSaving(true);await save(patch);}
   onSaved();
  }catch(error){setError(error?.message||'暂时无法保存，请重试。');}
  finally{setSaving(false);}
 }}>
  <p className="offline-editor-scope">{scope==='nas'?'保存后会更新 NAS 上的图书资料。':'此次修改保存在手机上，适用于本机副本。'}</p>
  <label>书名<input name="title" defaultValue={book.title??''} maxLength={240} required autoFocus/></label>
  <label>作者<input name="author" defaultValue={book.author??''} maxLength={240}/></label>
  <label>出版社<input name="publisher" defaultValue={book.publisher??''} maxLength={240}/></label>
  <div className="offline-editor-pair">
   <label>出版年份<input name="year" type="number" inputMode="numeric" min="1" max="9999" defaultValue={book.year??''}/></label>
   <label>页数<input name="print_pages" type="number" inputMode="numeric" min="1" max="100000" defaultValue={book.print_pages??''}/></label>
  </div>
  <div className="offline-editor-pair">
   <label>ISBN<input name="isbn" defaultValue={book.isbn??''} maxLength={30}/></label>
   <label>系列<input name="series" defaultValue={book.series??''} maxLength={240}/></label>
  </div>
  {topics.length>0&&<label>主分类<select name="topic" defaultValue={book.topic||''}><option value="">待分类</option>
    {topics.map(t=><option key={t.name}>{t.name}</option>)}</select></label>}
  <label>标签（逗号分隔）<input name="tags" defaultValue={(book.tags??[]).join('，')} maxLength={2000}/></label>
  <label>简介<textarea name="description" rows={4} maxLength={4000} defaultValue={book.description??''} className="metadata-textarea"/></label>
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="offline-editor-actions"><button type="button" disabled={saving} onClick={onCancel}>取消</button>
   <button className="primary" disabled={saving}>{saving?'保存中…':'保存修改'}</button></div>
 </form>;
}

function BookOcrStatus({entry,active}){
 const [progress,setProgress]=useState(null),[phase,setPhase]=useState('');
 const key=entry.key;
 useEffect(()=>{
  let live=true,last=0;
  const hydrate=()=>{const old=last;void getOcrState(key).then(state=>{
   if(live&&state&&old===last)setProgress(summarizeOcr(state.content,state.attempted));
  }).catch(()=>{});};
  const update=event=>{
   if(event.detail.key!==key)return;
   last++;
   if(event.detail.progress)setProgress(event.detail.progress);
   setPhase(event.detail.phase);
   if(event.detail.phase==='idle')hydrate();
  };
  window.addEventListener('offline-ocr-progress',update);hydrate();
  return()=>{live=false;window.removeEventListener('offline-ocr-progress',update);};
 },[key]);
 if(!progress?.total)return <BookTextProgress entry={entry} waiting/>;
 const done=progress.processed>=progress.total;
 return <><section className="offline-book-ocr" aria-label="文字识别进展">
  <div><strong>文字识别</strong><span>{done?'已处理完成':active||phase==='working'?'后台识别中':phase==='error'?'暂未完成':'等待后台识别'}</span></div>
  <progress max={progress.total} value={progress.processed} aria-label="已处理页数"/>
  <small>已处理 {progress.processed} / {progress.total} 页 · {progress.text} 页有文字</small>
 </section>
 <BookTextProgress entry={entry} waiting={!done} available={progress.text}/>
 </>;
}

function BookTextProgress({entry,waiting=false,available=0}){
 const [progress,setProgress]=useState(null);
 useEffect(()=>{
  let live=true,seen=false;
  const update=event=>{if(event.detail.key===entry.key){seen=true;setProgress(event.detail);}};
  window.addEventListener('offline-reflow',update);
  void reflowProgress(entry.key).then(value=>{if(live&&!seen)setProgress(value);}).catch(()=>{});
  return()=>{live=false;window.removeEventListener('offline-reflow',update);};
 },[entry.key]);
 if(waiting)return <section className="offline-book-ocr" aria-label="文字重排进度">
  <div><strong>文字重排</strong><span role="status">{available?'部分可读 · 等待剩余页面':'等待文字识别'}</span></div>
 </section>;
 if(!progress)return null;
 const {phase,percent}=progress;
 const status=({ready:'已完成',working:`重排中 · ${percent}%`,queued:`等待后台重排 · ${percent}%`,
  ocr:'等待文字识别',empty:'暂无可重排的正文',error:'后台重排未完成，阅读时可重试'})[phase];
 return <section className="offline-book-ocr" aria-label="文字重排进度">
  <div><strong>文字重排</strong><span role="status">{status}</span></div>
  <progress max={100} value={percent} aria-label="文字重排完成百分比"/>
 </section>;
}
// Measure only the open detail view. Library rows wrap in CSS without layout reads.
function DetailTitle({title}){
 const text=useRef(null);
 const [expanded,setExpanded]=useState(false),[clipped,setClipped]=useState(false);
 useEffect(()=>{
  if(expanded)return;
  const node=text.current;
  const measure=()=>setClipped(node.scrollHeight>node.clientHeight+1);
  measure();
  if(!window.ResizeObserver)return;
  const observer=new ResizeObserver(measure);
  observer.observe(node);
  return ()=>observer.disconnect();
 },[expanded,title]);
 return <div className="offline-detail-name">
  <strong ref={text} className={expanded?'':'book-title-preview'}>{title}</strong>
  {clipped&&<button type="button" className="text-button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   {expanded?'收起书名':'展开书名'}
  </button>}
 </div>;
}

export function BookDetails({book,version,copy,source,ocrActive,editScope,onSave,onRead,onClose,onFacet,onDownload,downloading,onFavorite,recoveryAction}){
 const {ui}=useInterface();
 const [editor,setEditor]=useState(null),[saving,setSaving]=useState(false);
 const [coverEditor,setCoverEditor]=useState(false);
 const reading=readingSummary(book,copy?.state);
 const facts=[['出版社',book.publisher&&<FacetLinks book={book} kind="publisher" onPick={onFacet}/>],['出版年份',book.year],
  ['ISBN',book.isbn],['系列',book.series],['纸书页数',book.print_pages],
  ['PDF 文件页数',version?.format==='pdf'&&version.pages]].filter(([,value])=>!!value);
 return <Dialog title={coverEditor?'更换封面':editor?'编辑图书信息':'图书详情'} className="offline-info-dialog"
  onClose={()=>{if(!saving){if(coverEditor)setCoverEditor(false);else if(editor)setEditor(null);else onClose();}}}>
  {coverEditor?<MobileCoverEditor book={book} copy={copy} source={source} version={version} scope={editScope} saving={saving} setSaving={setSaving} onSaved={()=>setCoverEditor(false)} onCancel={()=>setCoverEditor(false)}/>:
   editor?<BookInfoEditor editor={editor} saving={saving} setSaving={setSaving} onSaved={()=>setEditor(null)} onCancel={()=>setEditor(null)}/>:<>
  <div className="offline-detail-title"><MobileCover book={book} copy={copy} source={source}/><div><DetailTitle key={book.title} title={book.title}/>
   {book.author&&<FacetLinks book={book} kind="author" onPick={onFacet}/>}
   <small>{[version?.format?.toUpperCase(),copy?'可离线阅读':'NAS 图书',reading.label].filter(Boolean).join(' · ')}</small>
   {reading.percent!=null&&<div className="detail-meter"><progress aria-label="阅读进度" max={100} value={reading.percent}/>{reading.percent}%</div>}</div></div>
  {!onRead&&<p className="missing-source">{version?.available?'连接 NAS 后可阅读或下载此书。':'未找到原件，请在 NAS 端检查文档目录并重新扫描。'}</p>}
  <div className="offline-detail-actions">
   {onRead&&<button className="primary" onClick={onRead}><BookOpen size={17} aria-hidden="true"/>{readingLabel(book,copy?.state)}</button>}
   <DetailButtons actions={{
    favorite:<button aria-pressed={!!book.favorite} disabled={!onFavorite} onClick={onFavorite}>
     <Heart size={16} fill={book.favorite?'currentColor':'none'}/>{book.favorite?'已收藏':'收藏图书'}</button>,
    download:source&&<button className="offline-shelf-download" aria-label={copy?'已下载到本地':downloading?'正在下载':'下载到本地'}
     title={copy?'已下载到本地':downloading?'正在下载':'下载到本地'} type="button" disabled={!!copy||!onDownload||downloading} onClick={onDownload}>
    {copy?<Check size={18} aria-hidden="true"/>:<Download size={18} aria-hidden="true"/>}</button>,
    edit:editScope&&<button onClick={()=>setEditor({scope:editScope,book:editScope==='local'?copy.book:book,save:onSave})}>
    <Pencil size={16} aria-hidden="true"/>编辑信息</button>,share:<ShareTitle title={book.title} author={book.author}/>}}/>
  </div>
  {recoveryAction}
  {copy?.version.format==='pdf'&&<BookOcrStatus key={copy.key} entry={copy} active={ocrActive}/>}
  {copy&&copy.version.format!=='pdf'&&<BookTextProgress key={'layout:'+copy.key} entry={copy}/>}
  <div className="offline-detail-actions detail-maintenance">
   {editScope&&<button onClick={()=>setCoverEditor(true)}><ImageIcon size={16} aria-hidden="true"/>更换封面</button>}
   {ui.mode==='classic'&&editScope&&<button onClick={()=>setEditor({scope:editScope,book:editScope==='local'?copy.book:book,save:onSave})}>
    <Pencil size={16} aria-hidden="true"/>编辑信息</button>}
  </div>
  {editScope?<BookTopicPicker current={editScope==='local'?copy.book.topic:book.topic} local={editScope==='local'} disabled={saving}
    onAssign={async topic=>{setSaving(true);try{await onSave({topic});}finally{setSaving(false);}}}/>
   :<p>主题分类：{book.topic||'待分类'}</p>}
  <dl className="offline-info-fields">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>

  {!!book.tags?.length&&<p className="metadata-tags"><FacetLinks book={book} kind="tag" onPick={onFacet}/></p>}
  {!!book.description&&<section aria-label="简介"><h3>简介</h3><p className="metadata-description">{book.description}</p></section>}
  </>}
 </Dialog>;
}

export function BookActions({entry,onClose,onRemove,recoveryAction}){
 const {state}=entry,erase=canEraseRecords(state),release=canReleaseFile(entry,state);
 const notes=visibleNotes(state);
 const bytes=entry.file?.bytes??entry.bytes;
 const [exporting,setExporting]=useState(false);
 return <Dialog title="本机图书操作" className="offline-info-dialog" onClose={onClose}>
  <p>《{entry.book.title}》 · {notes.length} 条笔记与书签</p>
  {recoveryAction}
  {!entry.released&&<button disabled={!release} onClick={()=>onRemove(false)}>
   释放离线文件{bytes?'（原件 '+(bytes/1048576).toFixed(1)+' MB）':''}
  </button>}
  <p className="muted">{entry.released?'离线文件已释放。':release?'释放文件会保留所有阅读记录。':'原件仍需上传，请先完成同步。'}
   {state.notes.length>0&&' 有 '+state.notes.length+' 条笔记操作待同步。'}
   {state.conflict&&' 有阅读进度冲突待处理。'}</p>
  <button className="text-button" onClick={()=>setExporting(!exporting)}>{exporting?'收起记录':'导出笔记和进度文本'}</button>
  {exporting&&<label>长按复制并保存到其他应用
   <textarea readOnly rows={7} style={{width:'100%',userSelect:'text'}} onFocus={event=>event.currentTarget.select()}
    value={[entry.book.title,'阅读位置：'+JSON.stringify(state.position),...notes.map(note=>
     [note.page?'第 '+note.page+' 页 / 节':'',note.quote,note.note].filter(Boolean).join('\n'))].join('\n\n')}/>
  </label>}
  {!erase&&<p className="muted">有未同步的数据，暂不能永久删除。可先保留记录，或联网完成同步。</p>}
  <button disabled={!erase} className="offline-danger-action" onClick={()=>onRemove(true)}><Trash2 size={17} aria-hidden="true"/>永久删除本机记录{entry.released?'':'及副本'}</button>
 </Dialog>;
}
