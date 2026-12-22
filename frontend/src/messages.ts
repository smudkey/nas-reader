export const endpoint='https://raw.githubusercontent.com/smudkey/nas-reader/main/frontend/src/announcements.json';
export const platforms={windows:'Windows',macos:'macOS',web:'网页 / 飞牛',android:'Android',ios:'iOS'};
export type Platform=keyof typeof platforms;
export const levels={normal:'普通',important:'重要',urgent:'紧急'};
export type Announcement={
 id:string;revision:number;title:string;body:string;image?:string;published:number;
 priority:keyof typeof levels;pinned?:boolean;start?:number;end?:number;
 platforms?:Platform[];minimum?:string;maximum?:string;recipients?:string[];withdrawn?:boolean;
};
export type Message=Announcement&{official:boolean};
export const keyFor=(m:Message)=>(m.official?'official:':'local:')+m.id+':'+m.revision;
const semver=/^\d{1,5}\.\d{1,5}\.\d{1,5}(-r\d{1,6})?$/;
function compare(a:string,b:string){
 const parts=(v:string)=>v.split(/\.|-r/).map(Number);
 const left=parts(a),right=parts(b);
 for(let i=0;i<4;i++){const diff=(left[i]||0)-(right[i]||0);if(diff)return diff;}
 return 0;
}
export function parseFeed(value:unknown):Announcement[]{
 const feed=value as {schema:number;items:Announcement[]};
 if(feed?.schema!==1||!Array.isArray(feed.items)||feed.items.length>80)throw Error('不支持的公告格式');
 const unique=new Set<string>();
 for(const item of feed.items){
  if(!item||typeof item.id!=='string'||!/^[a-zA-Z0-9_.-]{1,64}$/.test(item.id)||unique.has(item.id)
    ||!Number.isInteger(item.revision)||item.revision<1||item.revision>999999999
    ||typeof item.title!=='string'||!item.title.trim()||item.title.length>80
    ||typeof item.body!=='string'||!item.body.trim()||item.body.length>8000
    ||typeof item.priority!=='string'||!Object.hasOwn(levels,item.priority)
    ||!Number.isSafeInteger(item.published)||item.published<1
    ||[item.start,item.end].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<0))
    ||(item.end&&item.end<=(item.start||item.published))
    ||[item.minimum,item.maximum].some(v=>v!==undefined&&v!==''&&(typeof v!=='string'||!semver.test(v)))
    ||(item.minimum&&item.maximum&&compare(item.minimum,item.maximum)>0)
    ||(item.platforms!==undefined&&(!Array.isArray(item.platforms)||item.platforms.some(p=>typeof p!=='string'||!Object.hasOwn(platforms,p))))
    ||(item.image!==undefined&&(typeof item.image!=='string'||item.image.length>90000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(item.image)))
    ||(item.pinned!==undefined&&typeof item.pinned!=='boolean')||item.recipients!==undefined)
   throw Error('公告内容格式有误');
  unique.add(item.id);
 }
 return feed.items;
}
export function visibleMessages(official:Announcement[],local:Announcement[],platform:Platform,version:string,now:number){
 const messages=[...official.map(m=>({...m,official:true})),...local.map(m=>({...m,official:false}))];
 return messages.filter(m=>!m.withdrawn&&(m.start||m.published)<=now&&(!m.end||m.end>now)
  &&(!m.platforms?.length||m.platforms.includes(platform))
  &&(!m.minimum||compare(version,m.minimum)>=0)&&(!m.maximum||compare(version,m.maximum)<=0))
  .sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(b.start||b.published)-(a.start||a.published));
}

export function cached<T>(key:string,fallback:T):T{
 try{return JSON.parse(localStorage.getItem(key)??'null')??fallback;}catch{return fallback;}
}
export function remember(key:string,data:unknown){
 try{localStorage.setItem(key,JSON.stringify(data));return true;}catch{return false;}
}
const cacheKey='notices:official:1';
export function cachedFeed(bundled:unknown){
 try{return parseFeed(cached(cacheKey,null));}catch{return parseFeed(bundled);}
}
let checking:Promise<Announcement[]>|undefined;
let lastCheck=0;
export function checkOfficial(force=false){
 if(checking)return checking;
 if(!force&&Date.now()-lastCheck<30*60_000)return;
 lastCheck=Date.now();
 checking=(async()=>{
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
   const res=await fetch(endpoint,{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
   if(!res.ok||Number(res.headers.get('content-length'))>768000)throw Error('公告服务暂不可用');
   const body=await res.text();
   if(body.length>768000)throw Error('公告内容过长');
   const feed=JSON.parse(body);
   const items=parseFeed(feed);
   remember(cacheKey,feed);
   return items;
  }finally{clearTimeout(timeout);checking=undefined;}
 })();
 return checking;
}
