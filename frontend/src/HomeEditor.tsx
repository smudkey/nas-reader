import {createPortal} from 'react-dom';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {PanelLeft,SquareMousePointer,Columns2,ArrowDown,ArrowUp,BookOpen,Check,ChevronRight,GripVertical,LayoutGrid,PanelsTopLeft,RotateCcw,Settings2,LibraryBig,NotebookPen,List} from 'lucide-react';
import {Dialog} from './components';
import {modules,presets,reorder,type Module,type Preset} from './homeLayout';
import {applyHomePreset,homePreset,initialAll,visibleProfile,defaults,detailActions,groups,links,metrics,navItems,shortcuts,tools,type Group,type Profile} from './interfaceProfile';
import {InterfaceContext,useInterface} from './interfaceState';
import {desktop} from './desktop';
import {go} from './api';
import {useAccount} from './account';
import {useBoard} from './ReadingHome';
import './interfaceLayout.css';
import './libraryPreview.css';

export const LibraryPreviewContext=createContext<((all:boolean,draft:ReturnType<typeof useInterface>)=>ReactNode)|null>(null);
const tabs={home:'首页内容',nav:'导航菜单',quick:'快捷操作',reader:'阅读工具栏'};
type Tab=keyof typeof tabs;
const layouts:Record<Preset,{icon:typeof BookOpen;hint:string}>={
 reading:{icon:BookOpen,hint:'继续读当前书，追踪每日与年度目标'},
 review:{icon:NotebookPen,hint:'先看每日一摘与精华笔记，再续读'},
 minimal:{icon:List,hint:'保留续读和封面书架，收起分类与工具'},
 catalog:{icon:LibraryBig,hint:'优先打开全部图书，按分类筛选与整理'}
};
type EditorProps={openLibrary?:()=>void;settings?:boolean;tab?:Tab;onLanding?:(all:boolean)=>void};
const asLabel=(labels:Record<string,string>,k:string)=>labels[k]||k;
export function InterfaceSettings({localOnly=false,openLibrary}:{localOnly?:boolean;openLibrary?:()=>void}={}){
 const {profile,preset,shelfView,setShelfView,save,enabled,enable,canSync,message,conflict,synchronize,phone,scope}=useInterface();
 const [error,setError]=useState('');
 const [previous,restore]=useState<Profile>();
 useEffect(()=>restore(undefined),[scope,profile.mode]);
 const update=(patch:Partial<Profile>)=>{try{save(patch);setError('');}catch{setError('无法保存，请检查本机存储。');}};
 const advanced=profile.mode==='advanced';
 return <section className="settings-block ui-settings">
 <h3>书库模式</h3>
 <div className="ui-mode" role="group" aria-label="书库模式">
 {(['classic','advanced'] as const).map(mode=>{
  const active=mode===profile.mode,classic=mode==='classic',Icon=classic?LayoutGrid:PanelsTopLeft;
  return <button key={mode} aria-pressed={active} onClick={()=>{if(!active){restore(undefined);update({mode});}}}>
   <Icon size={20}/><b>{classic?'原系统模式':'高级模式'}</b>{active&&<Check size={18}/>}
   <small>{classic?'最近阅读和全部图书同屏':'按阅读习惯选择首页布局'}</small>
  </button>;
 })}
 </div>
 {advanced&&<EditorButton settings openLibrary={openLibrary}/>}
 <div className="ui-view-choice" role="group" aria-label="全部图书默认视图">
  <span>{preset==='catalog'?'藏书管理视图（本机）':'书架视图'}</span>
  <div>{(['grid','list'] as const).map(view=>{
   const Icon=view==='grid'?LayoutGrid:List;
   return <button key={view} aria-pressed={shelfView===view} onClick={()=>{try{if(view!==shelfView)setShelfView(view);setError('');}catch{setError('无法保存视图，请检查本机存储。');}}}>
    <Icon size={16}/>{view==='grid'?'封面':'列表'}
   </button>;
  })}</div>
 </div>
 <details className="ui-options" key={scope}>
 <summary>更多显示设置</summary>
 {advanced&&<Option name="默认打开" value={profile.landing} options={{last:'上次打开',home:'阅读首页',all:'全部图书'}} change={landing=>update({landing})}/>}
 <Option name="界面密度" value={profile.density} options={{compact:'紧凑',standard:'标准',relaxed:'宽松'}} change={density=>update({density})}/>
 <button className="ui-reset" onClick={()=>{
   if(previous){update(previous);restore(undefined);return;}
   restore(profile);
   const d=defaults(phone);
   update(advanced?{...d,mode:'advanced',landing:localOnly?'home':d.landing}:{density:d.density,view:d.view});
 }}>{previous?'撤销恢复':'恢复当前模式默认设置'}</button>
 </details>
 {localOnly?<small>布局和显示偏好仅保存在这台电脑上。</small>:canSync||enabled?<div className="ui-sync">
   <label><input type="checkbox" checked={enabled} onChange={e=>{try{enable(e.target.checked);}catch{setError('无法保存同步设置');}}}/>跨设备同步布局</label>
   {enabled&&canSync&&<button onClick={()=>void synchronize()}>立即同步</button>}
   <small role="status">{!canSync?'连接支持布局同步的 NAS 后重试。':message||'通过同一 NAS 账号同步界面偏好。不同设备可单独开启。'}</small>
   {conflict&&enabled&&<div className="ui-conflict"><p>本机与 NAS 都有修改，请选择保留的布局。</p>
    <small>本机：{advanced?'高级模式':'原系统模式'} · {profile.view==='list'?'列表':'封面'}　NAS：{conflict.profile?.mode==='advanced'?'高级模式':'原系统模式'} · {conflict.profile?.view==='list'?'列表':'封面'}</small>
    <button onClick={()=>void synchronize('mine',conflict.revision)}>保留本机</button>
    <button onClick={()=>void synchronize('nas',conflict.revision)}>使用 NAS</button></div>}
 </div>:<small>{phone?'当前布局保存在本机。连接新版 NAS 后可设置跨设备同步。':'布局仅保存到当前浏览器。'}</small>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}

const fineSections:Record<Tab,{icon:typeof BookOpen;summary:string}>={
 home:{icon:PanelsTopLeft,summary:'模块顺序、阅读数据与推荐数量'},
 nav:{icon:PanelLeft,summary:'侧栏分组与阅读分类'},
 quick:{icon:SquareMousePointer,summary:'首页按钮与图书详情操作'},
 reader:{icon:Columns2,summary:'常用阅读工具及排列顺序'}
};
export function FineSettings(){
 const {profile,scope,phone}=useInterface();
 const [section,open]=useState<Tab>();
 if(profile.mode!=='advanced')return null;
 return <section className="settings-block desk-fine" aria-labelledby="desk-fine-title">
  <h3 id="desk-fine-title">精细调整</h3>
  <div>{(Object.keys(tabs) as Tab[]).map(id=>{
   const {icon:Icon,summary}=fineSections[id];
   return <button key={id} onClick={()=>open(id)} aria-label={tabs[id]}>
    <Icon size={18}/><span><strong>{tabs[id]}</strong><small>{phone&&id==='nav'?'底部菜单与常用入口':summary}</small></span><ChevronRight size={16}/>
   </button>;
  })}</div>
  {section&&createPortal(<Editor key={scope} initial={section} fineOnly close={()=>open(undefined)}/>,document.body)}
 </section>;
}

export function EditorButton({settings=false,tab='home',onLanding,openLibrary}:EditorProps){
 const {scope,profile}=useInterface();
 const [open,setOpen]=useState(false);
 useEffect(()=>setOpen(false),[scope]);
 if(profile.mode!=='advanced')return null;
 const preset=homePreset(profile);
 const title=tab==='reader'?'自定义阅读工具栏':'自定义界面';
 return <><button className={settings?'ui-edit':'layout-open'} aria-label={title} title={title} onClick={openLibrary??(()=>setOpen(true))}>
  <Settings2 size={18}/><span>{title}</span>{settings&&tab==='home'&&<small>{preset?presets[preset]:'自定义布局'}</small>}{settings&&<ChevronRight size={16}/>}</button>
  {open&&createPortal(<Editor key={scope} close={()=>setOpen(false)} initial={tab} onLanding={onLanding}/>,document.fullscreenElement||document.body)}</>;
}

function Option<T extends string>({name,options,value,change}:{name:string;options:Record<T,string>;value:T;change:(v:T)=>void}){
 return <label className="ui-option"><span>{name}</span><select value={value} onChange={e=>change(e.target.value as T)}>
  {Object.entries(options).map(([v,n])=><option key={v} value={v}>{String(n)}</option>)}
 </select></label>;
}
function Count({name,values,value,change}:{name:string;values:number[];value:number;change:(value:number)=>void}){
 return <Option name={name} options={Object.fromEntries(values.map(n=>[n,String(n)]))} value={String(value)} change={v=>change(Number(v))}/>;
}
function Toggle({checked,onChange,children}:{checked:boolean;onChange:()=>void;children:ReactNode}){
 return <label className="ui-toggle"><input type="checkbox" checked={checked} onChange={onChange}/>{children}</label>;
}
function swap<T>(list:T[],id:T){return list.includes(id)?list.filter(x=>x!==id):[...list,id];}

function Order({labels,order,active,move,toggle,help}:{labels:Record<string,string>;order:string[];active:string[];move:(order:string[])=>void;toggle:(id:string)=>void;help?:string}){
 const [drag,setDrag]=useState(''),[msg,announce]=useState('');
 const list=useRef<HTMLOListElement>(null);
 function shift(id:string,to:number){
  move(reorder(order,id,to));announce(asLabel(labels,id)+'，第 '+(to+1)+' 位');
 }
 return <>{help&&<p>{help}</p>}<ol className="ui-order" ref={list} onLostPointerCapture={()=>setDrag('')} onPointerMove={e=>{
  const box=e.currentTarget;
  if(!drag||!box.hasPointerCapture(e.pointerId))return;
  const scroll=box.closest('.ui-fields');
  if(scroll){
   const bounds=scroll.getBoundingClientRect();
   if(e.clientY<bounds.top+28)scroll.scrollTop-=12;
   if(e.clientY>bounds.bottom-28)scroll.scrollTop+=12;
  }
  const i=Array.from(box.children).findIndex(row=>{const r=row.getBoundingClientRect();return e.clientY>=r.top&&e.clientY<r.bottom;});
  if(i>=0&&order[i]!==drag)shift(drag,i);
 }}>{order.map((id,i)=><li data-moving={drag===id} key={id}>
  <span className="ui-grip" title="拖动排序" aria-hidden="true" onPointerDown={e=>{
   if(e.isPrimary&&e.button===0){list.current?.setPointerCapture(e.pointerId);setDrag(id);}
  }}><GripVertical size={17}/></span>
  <Toggle checked={active.includes(id)} onChange={()=>toggle(id)}>{asLabel(labels,id)}</Toggle>
  <button aria-label={'上移'+asLabel(labels,id)} disabled={!i} onClick={()=>shift(id,i-1)}><ArrowUp size={16}/></button>
  <button aria-label={'下移'+asLabel(labels,id)} disabled={i===order.length-1} onClick={()=>shift(id,i+1)}><ArrowDown size={16}/></button>
 </li>)}</ol><span className="ui-announce" aria-live="polite">{msg}</span></>;
}
function Preview({p,tab}:{p:Profile;tab:Tab}){
 const {phone}=useInterface();
 const preset=homePreset(p),effective=visibleProfile(p,phone);
 const slots=phone||window.innerWidth<=760?2:3;
 const previewTools=p.tools.slice(0,slots);
 const remaining=Object.keys(tools).filter(id=>!previewTools.includes(id));
 const names=(choices:Record<string,string>,ids:string[])=>ids.map(id=>asLabel(choices,id)).join(' · ');
 return <aside className="ui-preview" aria-label="布局预览"><h3>布局预览</h3>
  {tab==='reader'?<><p>阅读工具栏</p><div>{names(tools,previewTools)||'仅保留基础操作'} · 更多 · 设置</div><p>更多操作</p><div>{names(tools,remaining)} · 查看书签</div></>:<>
  {tab==='nav'&&<>{!desktop&&<><p>手机底栏</p><div>书库 · {names(links,p.links)} · 设置</div></>}{!phone&&<><p>电脑侧栏</p><div>{names(groups,p.groups.filter(id=>!effective.hiddenGroups.includes(id)))||'仅保留主导航'}</div><div>书库 · {names(navItems,effective.navItems.filter(id=>!desktop||!['import','removed'].includes(id)))||'更多'} · {desktop?'用户菜单':'设置'}</div></>}</>}
  {tab==='quick'&&<><p>常用操作</p><div>{names(shortcuts,effective.shortcuts)||'更多'}</div><p>图书详情</p><div>阅读 · {names(detailActions,p.detailActions)||'更多'}</div></>}
  <p>{p.landing==='all'?'默认打开全部图书 · 阅读首页内容':'阅读首页'}</p>
  {p.layout.order.filter(id=>!p.layout.hidden.includes(id)).map(id=><div key={id}>
   {id==='resume'&&<BookOpen size={16}/>}{id==='list'&&preset==='minimal'?'封面书架':id==='picks'?(p.picks==='latest'?'最近加入':p.picks==='recommend'?'阅读推荐':modules.picks):modules[id]}
   {id==='resume'&&(preset==='minimal'||preset==='review')?' · 单本续读栏':id==='resume'?' · '+p.recent+' 本 · '+(p.style==='cards'?'并列':'主书优先'):id==='picks'?' · '+(p.picks==='latest'?p.latest:p.layout.limit)+' 本':id==='notes'?' · '+p.notes+' 条':id==='stats'?' · '+p.metrics.length+' 项':id==='topics'&&p.topics.length?' · '+p.topics.length+' 个':''}
  </div>)}
  {!desktop&&tab!=='nav'&&<><p>手机底栏</p><div>书库 · {names(links,p.links)} · 设置</div></>}</>}
 </aside>;
}
export function SettingsPreview({onLanding,close}:{onLanding:(all:boolean)=>void;close:()=>void}){
 return createPortal(<Editor initial="home" close={close} onLanding={onLanding} routed/>,document.body);
}

function Editor({initial,close,onLanding,fineOnly=false,routed=false}:{initial:Tab;routed?:boolean;close:()=>void;onLanding?:EditorProps['onLanding'];fineOnly?:boolean}){
 const settings=useInterface();
 const {profile,save,phone,admin}=settings;
 const libraryPreview=useContext(LibraryPreviewContext);
 const {username}=useAccount();
 const live=!!libraryPreview&&!fineOnly&&initial==='home';
 const [all,setAll]=useState(()=>live&&initialAll(profile,localStorage.getItem(phone?settings.scope+':landing':'reader:landing:'+username)));
 const {topics}=useBoard();
 const [applied,apply]=useState(false);
 const [start]=useState(profile),[p,set]=useState(profile),[preview,show]=useState(false),[tab,select]=useState(initial);
 const [error,warn]=useState(''),[undo,remember]=useState<Profile>(),[discard,ask]=useState(false);
 const patch=(x:Partial<Profile>)=>{set({...p,...x});warn('');ask(false);};
 const layout=p.layout,activePreset=homePreset(p);
 const visible=layout.order.filter(k=>!layout.hidden.includes(k));
 const changed=JSON.stringify(start)!==JSON.stringify(p);
 const changedOutside=JSON.stringify(start)!==JSON.stringify(profile);
 const cancel=()=>{if(!changed)close();else ask(!discard);};
 const invalid=!visible.some(id=>['resume','picks','list'].includes(id))?'至少保留继续阅读、阅读推荐或图书列表。':
  changedOutside?'布局已在其他页面更新，请重新打开编辑器。':'';
 const reset=()=>{
  const d=defaults(phone);
  remember(p);
  if(tab==='reader')orderTools(Object.keys(tools));
  if(tab==='nav')orderReading(readingLinks);
  const fields:Record<Tab,(keyof Profile)[]>={home:['layout','recent','style','picks','latest','notes','metrics','topics','landing'],
   nav:['links','groups','hiddenGroups','navItems','pinned'],quick:['shortcuts','detailActions','card','download'],reader:['tools']};
  patch(Object.fromEntries(fields[tab].map(k=>[k,d[k]])));
 };
 function choose(name:Preset){
  patch(applyHomePreset(p,name));
  apply(true);remember(undefined);
  if(libraryPreview)setAll(name==='catalog');
 }
 function checks(k:'navItems'|'metrics'|'shortcuts'|'detailActions'|'topics',labels:Record<string,string>,exclude:string[]=[]){
  return <div className="ui-checks">{Object.entries(labels).filter(([id])=>!exclude.includes(id)).map(([id,title])=>
   <Toggle key={id} checked={p[k].includes(id)} onChange={()=>patch({[k]:k==='topics'?swap(p[k],id).slice(0,12):swap(p[k],id)})}>{title}</Toggle>)}</div>;
 }
 const [toolOrder,orderTools]=useState(()=>[...new Set([...p.tools,...Object.keys(tools)])]);
 const readingLinks=['to_read','reading','finished','favorite','wishlist'];
 const [readingOrder,orderReading]=useState(()=>[...new Set([...p.navItems.filter(k=>readingLinks.includes(k)),...readingLinks])]);
 const applyReading=(active:string[],order=readingOrder)=>patch({navItems:[...p.navItems.filter(k=>!readingLinks.includes(k)),...order.filter(k=>active.includes(k))]});
 const fields=useRef<HTMLDivElement>(null);
 useEffect(()=>{fields.current?.scrollTo(0,0);},[tab,preview]);
 function commit(){
  if(invalid)return;
  try{
   if(changed)save(p);
  }catch{warn('无法保存，请检查设备存储。');return;}
  if(live){
   const landing=applied?p.landing==='all':all;
   if(onLanding)onLanding(landing);
   else go('/library?view='+(landing?'all':'home'));
  }
  if(!routed)close();
 }
 if(live&&libraryPreview){
  const draft={...settings,profile:p,ui:visibleProfile(p,phone),preset:activePreset,
   shelfView:activePreset==='catalog'?(localStorage.getItem(settings.scope+':catalog-view')==='list'?'list':'grid') as Profile['view']:p.view};
  return <Dialog key="live" title="书库预览" className="desk-preview" onClose={close} dismissOnBackdrop>
   <div role="group" aria-label="预览方案" className="desk-preview-choices">
    {(Object.keys(presets) as Preset[]).map(name=>{
     const Icon=layouts[name].icon;
     return <button key={name} title={layouts[name].hint} aria-pressed={name===activePreset} onClick={()=>choose(name)}>
      {!desktop&&<Icon size={17} aria-hidden="true"/>}{presets[name]}
     </button>;
    })}
   </div>
   {!desktop&&<p className="preview-hint">{activePreset?layouts[activePreset].hint:'正在预览已保存的自定义布局'}</p>}
   <div className="desk-preview-scroll" key={(activePreset||'custom')+String(all)} tabIndex={0} role="region" aria-label="书库预览内容">
    <InterfaceContext.Provider value={draft}>
     <div className={(phone?'offline-shelf':'app-shell')+' desk-preview-shell'} data-mode="advanced" data-density={p.density}>
      <div className="main-content">
       <div className="home-switch"><div role="group" aria-label="预览书库视图">
        {(activePreset==='catalog'?[true,false]:[false,true]).map(value=><button key={String(value)} aria-pressed={all===value} onClick={()=>setAll(value)}>{value?'全部图书':'阅读首页'}</button>)}
       </div></div>
       <div inert>{libraryPreview(all,draft)}</div>
      </div>
     </div>
    </InterfaceContext.Provider>
   </div>
   {(error||invalid)&&<p role="alert">{error||invalid}</p>}
   <footer>
    <small>仅预览，退出后恢复原布局</small>
    <button onClick={close}>退出预览</button>
    <button className="primary" disabled={!!invalid} onClick={commit}>保存并应用</button>
   </footer>
  </Dialog>;
 }
 return <Dialog title="精细调整" className="ui-editor" onClose={cancel}>
  <div className="ui-tabbar" role="group" aria-label="自定义分类">{(Object.keys(tabs) as Tab[]).map(k=>
   <button key={k} aria-pressed={tab===k} onClick={()=>{select(k);show(false);remember(undefined);}}>{tabs[k]}</button>)}</div>
  <div className="ui-split" data-preview={preview}>
   <div ref={fields} className="ui-fields">
   {tab==='home'&&<>
    <Order labels={modules} active={visible} order={layout.order} help="勾选首页内容，拖动手柄或用箭头排序。无内容时自动收起。"
     move={order=>patch({layout:{...layout,order:order as Module[]}})} toggle={id=>patch({layout:{...layout,hidden:swap(layout.hidden,id as Module)}})}/>
    {activePreset!=='minimal'&&<details className="ui-options"><summary>数量和显示细节</summary>
    {visible.includes('resume')&&activePreset!=='review'&&<>
     <Option name="续读样式" options={{hero:'突出上次阅读',cards:'并列书卡'}} value={p.style} change={style=>patch({style})}/>
     <Count name="续读数量（本）" values={[1,2,3,4]} value={p.recent} change={recent=>patch({recent})}/></>}
    {visible.includes('picks')&&<>
     <Option name="选书区域" options={{both:'推荐与最近加入',recommend:'仅推荐',latest:'仅最近加入'}} value={p.picks} change={picks=>patch({picks})}/>
     {p.picks!=='latest'&&<Count name="每批推荐（本）" values={[4,6,8,10]} value={layout.limit} change={limit=>patch({layout:{...layout,limit}})}/>}
     {p.picks!=='recommend'&&<Count name="最近加入（本）" values={[4,6,8,10]} value={p.latest} change={latest=>patch({latest})}/>}</>}
    {visible.includes('notes')&&<Count name="精华笔记（条）" values={[1,2,3]} value={p.notes} change={notes=>patch({notes})}/>}
    {visible.includes('stats')&&<><h3>显示的阅读数据</h3>{checks('metrics',metrics)}</>}
    {visible.includes('topics')&&<><h3>主题快捷区</h3><p>按勾选顺序展示，最多 12 个。未指定时电脑使用侧栏，手机自动选择。</p>
     {checks('topics',Object.fromEntries(topics.map(t=>[t.name,t.name])))}
     <button onClick={()=>patch({topics:[]})}>使用自动选择</button></>}
    {visible.includes('pinned')&&<p>在「我的书单 → 智能书单」中可固定最多 3 个书单。</p>}
    </details>}
   </>}
   {activePreset==='minimal'&&(tab==='nav'||tab==='quick')&&<p>极简模式会收起侧栏分组、添加、刷新与全文检索。你的偏好将在切换方案后恢复。</p>}
   {tab==='nav'&&<>
    {!desktop&&<><h3>手机底部导航</h3><p>书库和设置固定在两端。选择重复项时将互换位置。</p>
    {p.links.map((id,i)=><Option key={i} name={'第 '+(i+2)+' 项'} value={id} options={links} change={next=>{
     const items=p.links.slice(),at=items.indexOf(next);
     if(at>=0)items[at]=id;items[i]=next;patch({links:items});
    }}/>)}
    </>}
    {!phone&&<details className="ui-options" open><summary>侧栏分组与菜单</summary>
    <Order labels={groups} order={p.groups} active={p.groups.filter(g=>!p.hiddenGroups.includes(g))}
     move={groups=>patch({groups:groups as Group[]})} toggle={id=>patch({hiddenGroups:swap(p.hiddenGroups,id as Group)})}/>
    <h3>{desktop?'阅读记录':'常用与管理'}</h3>{checks('navItems',navItems,[...readingLinks,...(desktop?['import','removed']:[]),...(admin?[]:['removed','import'])])}
    <h3>阅读分类</h3>
    <Order labels={navItems} order={readingOrder} active={p.navItems} move={order=>{orderReading(order);applyReading(p.navItems,order);}}
     toggle={id=>applyReading(swap(p.navItems,id))}/>
    <p>{desktop?'未显示的入口可在此重新勾选。':'未固定的入口可从「更多」找回。'}书单右侧的图钉可固定常用书单。</p></details>}
   </>}
   {tab==='quick'&&<>
    <h3>书库快捷按钮</h3><p>{desktop?'不在首页显示的自定义界面仍可从设置打开。':'取消勾选的操作收进「更多」，各端仅显示支持的功能。'}</p>
    {checks('shortcuts',shortcuts,desktop?['view','filter','sort','fulltext','add','refresh']:[...(!phone&&!admin?['add']:[]),...(phone?['sort']:[])])}
    {!desktop&&!phone&&<Option name="书架卡片" value={p.card} options={{favorite:'收藏',shelf:'加入书单',none:'仅显示阅读'}} change={card=>patch({card})}/>}
    {phone&&<Toggle checked={p.download} onChange={()=>patch({download:!p.download})}>书架显示离线下载按钮</Toggle>}
    <h3>图书详情</h3>{checks('detailActions',detailActions,phone?['shelf','status']:['download',...(!admin?['edit']:[])])}
   </>}
   {tab==='reader'&&<>
    <h3>阅读工具栏</h3>
    <Order labels={tools} order={toolOrder} active={p.tools} help="按使用频率排序。窄屏仅固定前两项，其他操作可在「更多」中找到。"
      move={order=>{orderTools(order);patch({tools:order.filter(id=>p.tools.includes(id))});}}
      toggle={id=>patch({tools:toolOrder.filter(k=>swap(p.tools,id).includes(k))})}/>
    <p>返回、排版设置与退出沉浸始终可用。</p>
   </>}
   </div>
   <Preview p={p} tab={tab}/>
  </div>
  {(error||invalid)&&<p role="alert">{error||invalid}</p>}
  {discard?<footer className="ui-discard"><span role="alert">放弃未保存的修改？</span>
   <button onClick={()=>ask(false)}>继续编辑</button><button onClick={close}>放弃修改</button></footer>:<footer>
   <button onClick={()=>{if(undo){
    set(undo);orderTools([...new Set([...undo.tools,...Object.keys(tools)])]);
    orderReading([...new Set([...undo.navItems.filter(k=>readingLinks.includes(k)),...readingLinks])]);remember(undefined);
   }else reset();}}><RotateCcw size={15}/>{undo?'撤销':'恢复默认'}</button>
   <button className="ui-preview-open" aria-pressed={preview} onClick={()=>show(!preview)}>{preview?'编辑':'预览'}</button>
   <button onClick={cancel}>取消</button>
   <button className="primary" disabled={!!invalid} onClick={commit}>保存布局</button>
  </footer>}
 </Dialog>;
}
