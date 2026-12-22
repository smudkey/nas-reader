export class RequestError extends Error {
 kind:'timeout'|'network'|'response'|'http';status?:number;
 constructor(message:string,kind:RequestError['kind'],status?:number){super(message);this.name='RequestError';this.kind=kind;this.status=status;}
}
type Options={timeoutMs?:number;fetcher?:typeof fetch};
export async function requestJson<T=unknown>(url:string,init:RequestInit={},options:Options={}):Promise<T>{
 const local=typeof window!=='undefined'&&!!window.readerDesktop;
 const controller=new AbortController(),method=(init.method||'GET').toUpperCase(),read=['GET','HEAD'].includes(method);
 const timeout=Math.max(1,options.timeoutMs??(read?30000:60000));let timer:ReturnType<typeof setTimeout>|undefined;
 const deadline=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{reject(new RequestError(local?(read?'本机书库响应超时，请稍后重试。':'本机书库响应超时，请刷新确认操作结果。'):read?'连接 NAS 超时，请检查网络后重试。':'连接 NAS 超时，操作可能已提交完成，请刷新确认后再操作。','timeout'));controller.abort();},timeout);});
 const execute=async()=>{
  let response:Response;
  try{response=await(options.fetcher||fetch)(url,{...init,signal:controller.signal});}
  catch{throw new RequestError(local?'无法连接本机书库，请重新打开书香纳馆。':'无法连接 NAS，请检查网络或应用运行状态后重试。','network');}
  if(!response.ok){
   let detail:unknown;try{detail=(await response.json()).detail;}catch{/* A gateway may return HTML. */}
   throw new RequestError(typeof detail==='string'?detail.slice(0,1000):`${local?'本机书库':'NAS 服务'}未完成请求（${response.status}），请稍后重试。`,'http',response.status);
  }
  if(response.status===204)return undefined as T;
  try{return await response.json() as T;}
  catch{throw new RequestError(local?'本机书库返回的数据异常，请重新打开书香纳馆。':'NAS 返回的内容格式异常，请重新打开应用或检查访问地址。','response');}
 };
 const abort=()=>controller.abort();
 if(init.signal?.aborted)abort();else init.signal?.addEventListener('abort',abort,{once:true});
 try{return await Promise.race([execute(),deadline]);}finally{clearTimeout(timer);init.signal?.removeEventListener('abort',abort);}
}
