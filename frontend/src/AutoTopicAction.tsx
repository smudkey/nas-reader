import {useState} from 'react';
import {Sparkles} from 'lucide-react';
import './bookTopics.css';

type Result={processed:number;changed:number;remaining:number};
type Report=(result:Result)=>void;
type Props={total:number;local?:boolean;run:(report:Report)=>Promise<Result>;refresh:()=>unknown};

export async function classifyLibrary(request:(after:string)=>Promise<Result&{after:string|null}>,report:Report){
 let after='',processed=0,changed=0;
 for(;;){
  const batch=await request(after);
  processed+=batch.processed;changed+=batch.changed;
  const result={processed,changed,remaining:batch.remaining};
  report(result);
  if(!batch.after)return result;
  if(batch.after===after)throw new Error('分类进度没有更新，请重新尝试。');
  after=batch.after;
 }
}

export default function AutoTopicAction({total,local,run,refresh}:Props){
 const [running,setRunning]=useState(false),[result,setResult]=useState<Result>(),[error,setError]=useState('');
 async function start(){
  if(running||!total)return;
  setRunning(true);setError('');setResult(undefined);
  try{setResult(await run(setResult));}
  catch(e){setError(e instanceof Error?e.message:'自动分类未完成，请重试。');}
  finally{
   try{await refresh();}catch{setError('请刷新书库查看最新分类。');}
   setRunning(false);
  }
 }
 return <div className="auto-topic-action">
  <button type="button" className="primary" onClick={()=>void start()} disabled={running||!total}>
   <Sparkles size={16} aria-hidden="true"/>{running?'正在分类…':'一键自动分类'}
  </button>
  <span role="status">{running?'已检查 '+(result?.processed??0)+' / '+total+' 本':
   result?'已归类 '+result.changed+' 本，剩余待分类 '+result.remaining+' 本':
   (local?'本机':'书库')+'全部待分类 '+total+' 本，无法判断的保留原状'}</span>
  {error&&<span className="error" role="alert">{error}</span>}
 </div>;
}
