import {ArrowLeft} from 'lucide-react';
import Catalog from './Catalog';
import type {UploadState} from './TaskCenter';

type TaskWindow = Window & {
 NasTaskWindow?:{postMessage:(command:string)=>void};
 webkit?:{messageHandlers?:{NasTaskWindow?:{postMessage:(command:string)=>void}}};
};
export type UploadTools=UploadState&{pickedFolder?:string;consumeFolder?:()=>void;onUpload:()=>void;uploadRevision:number};
export type UploadBatch={started:string;total:number;processed:number;added:number;reused:number;archives:number;review:number;issues:{file:string;reason:string}[]};
export default function TaskPage(upload:UploadTools){
 const nativeWindow=window as TaskWindow;
 const host=nativeWindow.NasTaskWindow??nativeWindow.webkit?.messageHandlers?.NasTaskWindow;
 return <main className="page task-center-page">
  {host?<button className="text-button task-back" onClick={()=>host.postMessage('close')}><ArrowLeft size={17}/>返回手机客户端</button>:
   <a className="task-back" href="#/settings/catalog"><ArrowLeft size={17}/>返回目录与导入</a>}
  <Catalog upload={upload} standalone/>
 </main>;
}
