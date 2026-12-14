import {readingId} from './readingActivity.ts';
import {sameReadingLocation} from './reading-location.mjs';

type Position={section:number;fraction:number;mode:string;scroll:number;cfi:string;textAnchor?:unknown};
type Value=Position&{completed?:boolean;restart?:boolean};
type Remote={progress:{position:Position;updated:string}|null;status:string};
type Result=Remote&{outcome:'applied'|'conflict'};
export type Snapshot=Remote&{library:string};
type Operation={kind:'progress';id:string;version:string;library:string;base:string|null;value:Value};
export type ProgressConflict={
 title:string;local:Value;status:string;remote:Remote;
 keepLocal:()=>Promise<ProgressConflict|null>;
};

// A single writer per open reader. Only an acknowledged write or an explicit
// choice may advance the base revision; a late autosave cannot force a retry.
export function webProgress(title:string,version:string,initial:Snapshot,send:(op:Operation)=>Promise<Result>){
 let base=initial.progress?.updated??null;
 let status=initial.status,conflict:ProgressConflict|null=null;
 let queue=Promise.resolve();
 let lastSaved='';
 async function write(value:Value,choice?:Remote):Promise<ProgressConflict|null>{
  status=value.completed?'finished':value.restart||status==='to_read'?'reading':status;
  if(!choice&&!conflict&&lastSaved===JSON.stringify(value))return null;
  const op:Operation={kind:'progress',id:readingId(),library:initial.library,version,
   base:choice?choice.progress?.updated??null:base,value};
  const result=await send(op).catch(error=>{
   // The server may already have committed the request. Replay its exact receipt.
   if(error.kind==='network'||error.kind==='timeout')return send(op);
   throw error;
  });
  if(result.outcome==='conflict'&&!sameReadingLocation(value,result.progress?.position,status,result.status)){
   const localStatus=status;
   conflict={title,local:value,status:localStatus,remote:result,keepLocal:()=>{
    const {restart,completed,...position}=value;
    return write({...position,...(localStatus==='finished'?{completed:true}:result.status==='finished'?{restart:true}:{})},result);
   }};
   return conflict;
  }
  status=result.status;
  base=result.progress?.updated??null;
  lastSaved=JSON.stringify(value);
  conflict=null;
  return null;
 }
 return {
  save(value:Value){
   const result=queue.then(()=>write(value));
   queue=result.then(()=>{},()=>{});
   return result;
  },
  async finish(){await queue;return conflict;}
 };
}
