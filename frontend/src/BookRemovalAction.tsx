import {useState} from 'react';
import {ArchiveRestore,Archive} from 'lucide-react';
import {api,askConfirm,notify} from './api';

export default function BookRemovalAction({ids,removed=false,onDone,titles,hiddenCount=0}:{titles?:string[];hiddenCount?:number;ids:string[];removed?:boolean;onDone:()=>void}){
 const [busy,setBusy]=useState(false);
 const label=removed?'恢复到书库':'移出书库';
 const change=async()=>{
  const message=removed?`将这 ${ids.length} 本图书恢复到书库？`:`将这 ${ids.length} 本图书移出书库？原文件、笔记和阅读记录保留，重新扫描也不会自动加回。可在“已移出”中恢复。`;
  const detail=titles?.length?' '+titles.slice(0,4).map(t=>'《'+t+'》').join('、')+(titles.length>4?' 等':''):'';
  if(!await askConfirm(message+detail+(hiddenCount?'（含 '+hiddenCount+' 本当前未显示的图书）':'')))return;
  setBusy(true);
  try{await api('/books/'+(removed?'restore':'remove'),'POST',{book_ids:ids});onDone();notify(removed?'已恢复到书库':'已移出书库，原文件与阅读记录保留');}
  catch(e){notify((e as Error).message);}
  finally{setBusy(false);}
 };
 return <button disabled={busy||ids.length===0} onClick={()=>void change()}>{removed?<ArchiveRestore size={16}/>:<Archive size={16}/>} {busy?'正在保存…':label}</button>;
}
