import type {Content} from './api';
import {buildTextStructure} from './textStructure';
import {searchSections} from './searchSections';
import {type TextMatch} from './readerSearch';

export type AnalysisInput={sections:Content['sections'];title:string;format:string;query?:string};
type Model=ReturnType<typeof buildTextStructure>;
export function analyseText(input:AnalysisInput&{query:string},signal:AbortSignal):Promise<TextMatch[]>;
export function analyseText(input:AnalysisInput,signal?:AbortSignal):Promise<Model>;
export async function analyseText(input:AnalysisInput,signal?:AbortSignal):Promise<TextMatch[]|Model>{
 let worker:Worker|undefined;
 const abortError=()=>new DOMException('已停止处理','AbortError');
 if(signal?.aborted)throw abortError();
 try{
  worker=new Worker(new URL('./readerAnalysis.worker.ts',import.meta.url),{type:'module'});
  const task=worker;
  return await new Promise<Model|TextMatch[]>((resolve,reject)=>{
   const stop=()=>reject(abortError());
   signal?.addEventListener('abort',stop,{once:true});
   task.onmessage=({data})=>{signal?.removeEventListener('abort',stop);resolve(data);};
   task.onerror=event=>{event.preventDefault();signal?.removeEventListener('abort',stop);reject(Error('无法启动文字处理线程'));};
   task.postMessage(input);
  });
 }catch{
  if(signal?.aborted)throw abortError();
  return input.query===undefined?buildTextStructure(input.sections,input.title,input.format):searchSections(input,input.query);
 }finally{worker?.terminate();}
}

// Foreground local reading receives the entire book in one response. Decode
// long books off the UI thread and reuse that model until the sections change.
const prepared=new WeakMap<AnalysisInput['sections'],Model>();
export async function prepareLocalText(input:AnalysisInput,signal:AbortSignal){
 if(prepared.has(input.sections)||input.sections.reduce((n,s)=>n+s.text.length,0)<96000)return;
 const model=await analyseText(input,signal);
 if(!signal.aborted)prepared.set(input.sections,model);
}
export function textModel(sections:AnalysisInput['sections'],title:string,format:string,stats?:Content['typography']){
 return prepared.get(sections)??buildTextStructure(sections,title,format,stats);
}
