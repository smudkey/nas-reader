import {desktop} from './desktop';
import {useState} from 'react';
import {api,askConfirm,notify,run,type Note} from './api';
import {Dialog} from './components';
import {NotebookWorkspace} from './NotebookWorkspace';
import {noteBookHref} from './noteBooks';

export default function Notes(){
 const [editing,setEditing]=useState<Note|null>(null),[saving,setSaving]=useState(false);
 const [revision,setRevision]=useState(0);
 const refresh=()=>setRevision(n=>n+1);
 return <section className="page notes-page">
  <div className="page-heading"><h1>我的笔记</h1></div>
  <NotebookWorkspace hash={location.hash} revision={revision} actions={n=><>
   {n.readable&&<a className="notebook-source" href={'#/read/'+n.book_id+'/'+n.readable+'?note='+n.id}>回到原文</a>}
   <button onClick={()=>setEditing(n)}>编辑注释</button>
   <button onClick={()=>run(api('/notes/'+n.id,'PATCH',{revision:n.revision,important:!n.important}).then(refresh))}>{n.important?'取消重点':'标为重点'}</button>
   <button onClick={async()=>{if(await askConfirm('删除这条记录？'))run(api('/notes/'+n.id,'DELETE').then(()=>{
    refresh();location.hash=noteBookHref('#/notes',n.book_id);notify('已删除；如需恢复，请从备份合并恢复');
   }));}}>删除</button>
  </>}/>
  {editing&&<Dialog title="编辑注释" onClose={async()=>{if(!saving&&await askConfirm('放弃未保存的修改？'))setEditing(null);}}>
   <form onSubmit={event=>{
    event.preventDefault();if(saving)return;
    const form=new FormData(event.currentTarget),note=String(form.get('note')||''),color=String(form.get('color')||'yellow');setSaving(true);
    void run(api('/notes/'+editing.id,'PATCH',{revision:editing.revision,note,color}).then(async()=>{setEditing(null);await refresh();notify(desktop?'已保存到本机':'已保存到 NAS');}).finally(()=>setSaving(false)));
   }}>
    {editing.quote&&<blockquote>{editing.quote}</blockquote>}
    <label>注释<textarea name="note" rows={8} defaultValue={editing.note} autoFocus/></label>
    <small>在注释中写入 #标签，便可用它检索和导出。</small>
    <label>标记颜色<select name="color" defaultValue={editing.color||'yellow'}><option value="yellow">琥珀黄</option><option value="mint">薄荷绿</option><option value="sky">雾蓝</option><option value="rose">蔷薇粉</option></select></label>
    <button className="primary" disabled={saving}>{saving?'保存中…':'保存注释'}</button>
   </form>
  </Dialog>}
 </section>;
}
