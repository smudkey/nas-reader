import {Atom,BookOpen,Brain,BriefcaseBusiness,Camera,CodeXml,Globe,GraduationCap,HeartPulse,Inbox,Landmark,Leaf,Music,Palette,Plane,Tag,TrendingUp} from 'lucide-react';

const choices=[
 ['finance','投资理财',TrendingUp,/投资|理财|金融|经济|股票|财务/],
 ['code','计算机与编程',CodeXml,/编程|计算机|技术|人工智能|软件|AI/i],
 ['business','商业管理',BriefcaseBusiness,/商业|管理|创业|职业|营销/],
 ['mind','思维与心理',Brain,/心理|思维|哲学|认知/],
 ['health','医学健康',HeartPulse,/医学|健康|养生|运动/],
 ['science','科学通识',Atom,/科学|数学|物理|化学|科普/],
 ['history','历史人文',Landmark,/历史|人文|考古|建筑|文化/],
 ['literature','文学阅读',BookOpen,/文学|小说|传记|散文|诗歌|阅读/],
 ['design','艺术设计',Palette,/艺术|设计|绘画|美术/],
 ['study','教育学习',GraduationCap,/教育|学习|考试|教材|育儿/],
 ['nature','自然生态',Leaf,/自然|生态|动物|植物|园艺/],
 ['world','语言与地理',Globe,/语言|外语|英语|地理|世界/],
 ['travel','旅行',Plane,/旅行|旅游|游记/],
 ['photo','摄影',Camera,/摄影|影像|电影/],
 ['music','音乐',Music,/音乐|乐器/],
 ['tag','标签',Tag,/.*/]
] as const;

export function TopicIcon({name,icon}:{name:string;icon?:string}){
 const choice=choices.find(([id])=>id===icon)??choices.find(item=>item[3].test(name));
 const Glyph=name==='待分类'?Inbox:choice?.[2]??Tag;
 return <Glyph size={18} aria-hidden="true"/>;
}

export function TopicIconPicker({name,value,onChange}:{name:string;value:string;onChange:(icon:string)=>void}){
 const selected=choices.find(([id])=>id===value);
 return <fieldset className="topic-icon-picker">
  <legend>主题图标 <small>{selected?.[1]??'自动匹配'}</small></legend>
  <div>
   <label title="根据主题名称自动匹配">
    <input type="radio" name="topicIcon" value="" checked={!selected} onChange={()=>onChange('')}/>
    <TopicIcon name={name}/>自动
   </label>
   {choices.map(([id,label,Icon])=><label key={id} title={label}>
    <input type="radio" name="topicIcon" value={id} aria-label={label} checked={value===id} onChange={()=>onChange(id)}/>
    <Icon size={18} aria-hidden="true"/>
   </label>)}
  </div>
 </fieldset>;
}
