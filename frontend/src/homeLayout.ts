export const modules={
 resume:'继续阅读',stats:'阅读数据与目标',topics:'主题快捷区',pinned:'固定智能书单',
 picks:'阅读推荐与最近加入',daily:'每日一摘',notes:'精华笔记',list:'图书列表'
};
export type Module=keyof typeof modules;
export type Layout={order:Module[];hidden:Module[];limit:number};
export const presets={
 reading:'阅读优先',review:'知识回顾',minimal:'极简模式',catalog:'藏书管理'
};
export type Preset=keyof typeof presets;
const ids=Object.keys(modules) as Module[];
export function layoutFor(name:Preset,sidebar=false):Layout{
 if(name==='catalog')return {order:['topics','pinned','list','resume','stats','picks','daily','notes'],hidden:['resume','stats','picks','daily','notes'],limit:10};
 const order:Module[]=name==='review'?['daily','notes','resume','stats','topics','pinned','picks','list']:
  name==='minimal'?['resume','list','topics','stats','pinned','picks','daily','notes']:ids.slice();
 return {order,hidden:name==='minimal'?order.slice(2):sidebar?['topics','list']:['list'],limit:10};
}
export function normalizeLayout(value:unknown):Layout{
 const v=value as Partial<Layout>;
 if(!Array.isArray(v?.order)||!Array.isArray(v.hidden))return layoutFor('reading');
 const keep=(s:Module)=>ids.includes(s);
 const order=Array.from(new Set([...v.order.filter(keep),...ids]));
 const hidden=Array.from(new Set(v.hidden.filter(keep)));
 if(!order.some(id=>!hidden.includes(id)&&['resume','picks','list'].includes(id)))return layoutFor('reading');
 const limit=[4,6,8,10].includes(v.limit??0)?v.limit!:10;
 // Only upgrade the complete previous presets. Keep hand-edited module orders intact.
 if(order.join()==='resume,daily,notes,stats,topics,pinned,picks,list'&&hidden.join()==='list')
  return {...layoutFor('review'),limit};
 if(order.join()==='resume,topics,list,stats,pinned,picks,daily,notes'&&hidden.join()==='stats,pinned,picks,daily,notes')
  return {...layoutFor('minimal'),limit};
 return {order,hidden,limit};
}
export function reorder<T extends string>(order:T[],id:T,to:number){
 const result=order.slice(),from=order.indexOf(id);
 if(from!==-1&&to>=0&&to<result.length)result.splice(to,0,...result.splice(from,1));
 return result;
}
export function homeKey(scope:string,user:string){
 return 'reader:home:v1:'+JSON.stringify([scope,user]);
}
export function readLayout(key:string,sidebar=false){
 try{const source=localStorage.getItem(key);if(source)return normalizeLayout(JSON.parse(source));}catch{}
 return layoutFor('reading',sidebar);
}
export function dayString(local=false){
 return new Intl.DateTimeFormat('sv-SE',local?{}:{timeZone:'Asia/Shanghai'}).format(new Date());
}
