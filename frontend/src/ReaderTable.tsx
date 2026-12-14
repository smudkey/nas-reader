import {useEffect,useRef,useState} from 'react';
import {Dialog} from './components';
import type {SheetTarget} from './markdownBook';

export function ReaderTable({target,close}:{target:SheetTarget;close:()=>void}){
 const {matrix,row,column}=target;
 const scroll=useRef<HTMLDivElement>(null);
 const size=Math.max(10,Math.min(100,Math.floor(1500/matrix[0].length)));
 const initial=Math.floor(Math.max(0,row-1)/size);
 const [batch,setBatch]=useState(initial);
 const offset=batch*size;
 const last=Math.min(matrix.length-1,offset+size);
 const label=column===undefined?'共 '+(matrix.length-1)+' 行 · '+matrix[0].length+' 列，可横向滑动查看':
  [row>0?matrix[row][0]:'表头',matrix[0][column],matrix[row][column]].join(' · ');
 useEffect(()=>{
  // The native dialog acquires its initial focus when mounted. Position the
  // matching cell after that, without moving the reader underneath.
  const frame=requestAnimationFrame(()=>{
   const view=scroll.current,table=view?.querySelector('table');
   if(!view||!table)return;
   if(batch!==initial){view.scrollTop=0;return;}
   const tr=table.rows[row-offset],cell=tr?.cells[column??0];
   if(!cell)return;
   const header=table.rows[0].offsetHeight,left=tr.cells[0].offsetWidth;
   view.scrollTop=Math.max(0,tr.offsetTop-header-Math.max(0,(view.clientHeight-header-tr.offsetHeight)/2));
   if(column)view.scrollLeft=Math.max(0,cell.offsetLeft-left-Math.max(0,(view.clientWidth-left-cell.offsetWidth)/2));
   if(column!==undefined)cell.focus({preventScroll:true});
   else view.focus({preventScroll:true});
  });
  return()=>cancelAnimationFrame(frame);
 },[target,batch,initial,offset]);
 const cell=(value:string,r:number,c:number)=>{
  const Cell=r===0?'th':'td',matched=r===row&&c===column;
  return <Cell key={c} scope={r===0?'col':undefined} tabIndex={matched?-1:undefined}
   aria-label={matched?label:undefined} data-table-hit={matched||undefined}>{matched?<mark>{value}</mark>:value}</Cell>;
 };
 return <Dialog className="reader-table-dialog" title="表格放大" onClose={close}>
  <p className="table-info" role="status">{label}</p>
  <div className="table-sheet" ref={scroll} tabIndex={0} role="region" aria-label="完整表格">
   <table className="md-table">
    <thead><tr>{matrix[0].map((value,i)=>cell(value,0,i))}</tr></thead>
    <tbody>{matrix.slice(1+offset,last+1).map((values,n)=><tr key={n+offset}>{values.map((value,i)=>cell(value,n+1+offset,i))}</tr>)}</tbody>
   </table>
  </div>
  {matrix.length-1>size&&<div className="sheet-pages">
   <button disabled={!batch} onClick={()=>setBatch(n=>n-1)}>上一组</button>
   <span aria-live="polite">{offset+1}–{last} / {matrix.length-1} 行</span>
   <button disabled={last===matrix.length-1} onClick={()=>setBatch(n=>n+1)}>下一组</button>
  </div>}
 </Dialog>;
}
