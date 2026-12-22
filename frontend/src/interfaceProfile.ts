import {layoutFor,normalizeLayout,presets,type Layout,type Preset} from './homeLayout.ts';
import type {LibraryView} from './libraryView.ts';

export const groups={reading:'阅读分类',topics:'主题分类',shelves:'我的书单'};
export const links={shelves:'书单',notes:'笔记',stats:'统计',reading:'在读',favorite:'收藏',wishlist:'心愿单'};
export const shortcuts={add:'添加图书',refresh:'刷新 / 同步',layout:'自定义界面',view:'切换视图',filter:'筛选',fulltext:'全文检索',sort:'排序'};
export const tools={toc:'目录',bookmark:'书签',listen:'朗读',search:'搜索',notes:'笔记',focus:'沉浸阅读'};
export const metrics={today:'今日时长',streak:'连续阅读',month:'本月读完',year:'年度进度'};
export const detailActions={favorite:'收藏',shelf:'加入书单',edit:'编辑资料',share:'分享书名',status:'阅读状态',download:'下载到本地'};
export const navItems={notes:'笔记',stats:'统计',to_read:'待读',reading:'在读',finished:'已读',favorite:'收藏',wishlist:'心愿单',removed:'已移出',import:'目录与导入'};
export type Group=keyof typeof groups;
export type Profile={
 mode:'classic'|'advanced';landing:'home'|'all'|'last';density:'compact'|'standard'|'relaxed';view:LibraryView;
 layout:Layout;groups:Group[];hiddenGroups:Group[];navItems:string[];links:string[];shortcuts:string[];tools:string[];
 metrics:string[];detailActions:string[];card:'favorite'|'shelf'|'none';download:boolean;
 recent:number;style:'hero'|'cards';picks:'both'|'recommend'|'latest';latest:number;notes:number;topics:string[];pinned:string[];
};
export function defaults(phone=false):Profile{
 return {mode:'classic',landing:'last',density:'standard',view:phone?'list':'grid',layout:layoutFor('reading'),
  groups:['reading','topics','shelves'],hiddenGroups:[],navItems:Object.keys(navItems).filter(k=>k!=='import'),
  links:['shelves','notes','stats'],shortcuts:['add','layout','view','filter','fulltext','sort',...(phone?['refresh']:[])],
  tools:['toc','bookmark','listen','focus'],metrics:Object.keys(metrics),detailActions:['favorite','shelf','download'],
  card:'favorite',download:true,recent:4,style:'hero',picks:'both',latest:10,notes:3,topics:[],pinned:[]};
}
export function normalizeProfile(raw:unknown,phone=false):Profile{
 const d=defaults(phone);
 if(!raw||typeof raw!=='object')return d;
 const x=raw as Record<string,unknown>;
 const pick=<T extends string>(key:keyof Profile,allowed:T[],fallback:T)=>allowed.includes(x[key] as T)?x[key] as T:fallback;
 const num=(key:keyof Profile,allowed:number[],fallback:number)=>allowed.includes(x[key] as number)?x[key] as number:fallback;
 function items(k:keyof Profile,allowed:object|null,limit=24){
  const values=Array.isArray(x[k])?x[k] as unknown[]:d[k] as string[];
  return [...new Set(values.filter((v):v is string=>typeof v==='string'&&v.length>0&&v.length<=120&&(!allowed||Object.hasOwn(allowed,v))))].slice(0,limit);
 }
 const tabs=items('links',links,3);
 return {
  mode:pick('mode',['classic','advanced'],d.mode),landing:pick('landing',['home','all','last'],d.landing),
  density:pick('density',['standard','compact','relaxed'],d.density),view:pick('view',['grid','list'],d.view),
  layout:normalizeLayout(x.layout),groups:[...new Set([...items('groups',groups),...d.groups])] as Group[],
  hiddenGroups:items('hiddenGroups',groups) as Group[],links:[...new Set([...tabs,...d.links])].slice(0,3),
  navItems:items('navItems',navItems),shortcuts:items('shortcuts',shortcuts),tools:items('tools',tools),
  metrics:items('metrics',metrics),detailActions:items('detailActions',detailActions),
  card:pick('card',['favorite','shelf','none'],d.card),download:typeof x.download==='boolean'?x.download:true,
  recent:num('recent',[1,2,3,4],4),style:pick('style',['hero','cards'],d.style),
  picks:pick('picks',['both','recommend','latest'],d.picks),latest:num('latest',[4,6,8,10],10),notes:num('notes',[1,2,3],3),
  topics:items('topics',null,12),pinned:items('pinned',null,12)
 };
}
export function loadProfile(scope:string,phone:boolean,storage:Pick<Storage,'getItem'>,wide:boolean){
 const fallback=defaults(phone);
 try{
  const old=phone?storage.getItem(scope):storage.getItem(scope+(wide?':desktop':':compact'))??storage.getItem(scope+(wide?':compact':':desktop'));
  const view=storage.getItem('nas-reader:library-view:v1');
  if(view==='list'||view==='grid')fallback.view=view;
  if(old){fallback.layout=normalizeLayout(JSON.parse(old));fallback.mode='advanced';}
 }catch{/* Corrupt preferences must not block opening the library. */}
 return fallback;
}
export function initialAll(p:Profile,stored:string|null){
 return p.mode==='classic'||p.landing==='all'||p.landing==='last'&&stored==='all';
}
// The catalog preset controls the All Books tab, not the contents of Reading Home.
// Older profiles could store the catalog module order without the corresponding landing flag.
export function readingHomeProfile(profile:Profile):Profile{
 const layout=profile.layout;
 const showsReading=layout.order.some(id=>!layout.hidden.includes(id)&&['resume','stats','picks','daily','notes'].includes(id));
 if(showsReading)return profile;
 return {...applyHomePreset(profile,'reading'),picks:'both',metrics:Object.keys(metrics)};
}
export function visibleProfile(p:Profile,phone:boolean):Profile{
 if(p.mode==='advanced'){
  if(homePreset(p)!=='minimal')return p;
  return {...p,hiddenGroups:['reading','topics','shelves'],navItems:p.navItems.filter(id=>id==='notes'||id==='stats'),
   shortcuts:p.shortcuts.filter(id=>!['add','refresh','fulltext'].includes(id))};
 }
 return {...defaults(phone),view:p.view,density:p.density,hiddenGroups:['topics'],recent:3,style:'cards'};
}
export function syncDecision(local:number,remote:number,dirty:boolean,same:boolean){
 if(same)return 'equal';
 if(dirty&&remote!==local)return 'conflict';
 return dirty||!remote?'push':'pull';
}

// A preset changes the home structure and entry page, not the user's other choices.
export function applyHomePreset(profile:Profile,name:Preset):Profile{
 const layout={...layoutFor(name),limit:profile.layout.limit};
 return {...profile,layout,landing:name==='catalog'?'all':'home'};
}

export function homePreset(profile:Profile):Preset|undefined{
 const {order,hidden}=profile.layout;
 return (Object.keys(presets) as Preset[]).find(name=>{
  const pattern=layoutFor(name);
  if(name==='catalog'&&profile.landing!=='all'||name!=='catalog'&&profile.landing==='all')return false;
  return order.join()===pattern.order.join()&&hidden.length===pattern.hidden.length&&hidden.every(id=>pattern.hidden.includes(id));
 });
}
