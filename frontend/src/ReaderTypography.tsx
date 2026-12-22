import type {Preferences} from './api';
import {TEXT_SIZE_MAX,TEXT_SIZE_MIN} from './readerZoom';

import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown,Upload} from 'lucide-react';
import {useInterface} from './interfaceState';
import {faces,readingFont,readingFontId,readingWeight,weights,deviceFont,importFont,removeFont,isDeviceFont} from './readerFonts';

function ReadingFonts({prefs,update,publisher,expanded}:{prefs:Preferences;update:(p:Preferences)=>void;publisher:boolean;expanded:boolean}){
 const {scope}=useInterface();
 const file=useRef<HTMLInputElement>(null);
 const [local,setLocal]=useState<{name:string;id:string}>();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,ask]=useState(false);
 const [opened,toggle]=useState(expanded);
 useEffect(()=>{
  if(!opened&&!isDeviceFont(prefs.font))return;
  let live=true;
  deviceFont(scope).then(value=>{if(live)setLocal(value);}).catch(()=>{if(live)setError('无法读取本机字体，可使用系统字体。');});
  return()=>{live=false;};
 },[scope,opened,prefs.font]);
 const current=readingFontId(prefs.font);
 const missing=isDeviceFont(current)&&local?.id!==current;
 const name=publisher?'原书字体':missing?'衬线（回退）':current===local?.id?'本机字体':faces.find(f=>f.id===current)?.name??'衬线';
 async function change(source?:File){
  setBusy(true);setError('');ask(false);
  try{
   if(source){
    const value=await importFont(scope,source);
    setLocal(value);update({font:value.id});
   }else{
    await removeFont(scope);setLocal(undefined);
    if(local?.id===current)update({font:'serif',...(publisher?{epubTypography:'publisher' as const}:{})});
   }
  }catch(e){setError(e instanceof Error&&!(e instanceof DOMException)?e.message:'本机字体保存失败，请检查存储空间。');}
  finally{setBusy(false);}
 }
 return <div className="reading-fonts">
  <button className="font-summary" aria-expanded={opened} onClick={()=>toggle(!opened)}>
   <span>正文字体</span><strong style={{fontFamily:publisher?undefined:readingFont(current)}}>{name}</strong><ChevronDown size={16}/>
  </button>
  {opened&&<>
   <div className="font-options" role="group" aria-label="正文字体">
    {faces.map(f=><button key={f.id} disabled={busy} style={{fontFamily:f.family}} aria-pressed={!publisher&&current===f.id} onClick={()=>update({font:f.id})}>
     {f.name}{!publisher&&current===f.id&&<Check size={14}/>}
    </button>)}
   </div>
   {local&&<div className="device-font">
    <button title={local.name} aria-pressed={!publisher&&current===local.id} disabled={busy} onClick={()=>update({font:local.id})}>本机 · {local.name}</button>
    <button disabled={busy} onClick={()=>ask(!confirm)}>{confirm?'取消':'移除'}</button>
   </div>}
   {confirm&&<button className="font-import" onClick={()=>void change()}>确认移除本机字体</button>}
   {!publisher&&<div className="font-sample" style={{fontFamily:readingFont(current),fontWeight:readingWeight(prefs.fontWeight),letterSpacing:(prefs.letterSpacing??.012)+'em'}}>山静似太古，日长如小年。<br/>Reading · 0123456789</div>}
   {!publisher&&<div className="font-options weight-options" role="group" aria-label="字重">
    {weights.map((w,i)=><button key={w} style={{fontWeight:w}} aria-pressed={readingWeight(prefs.fontWeight)===w} onClick={()=>update({fontWeight:w})}>{['细','常规','中等','较粗','粗'][i]}</button>)}
   </div>}
   {!local&&<button className="font-import" disabled={busy} onClick={()=>file.current?.click()}><Upload size={15}/>{busy?'正在导入…':'导入本机字体'}</button>}
   <input ref={file} type="file" hidden accept=".ttf,.otf,.woff,.woff2" onChange={event=>{
    const f=event.target.files?.[0];event.target.value='';if(f)void change(f);
   }}/>
   {error&&<p role="alert">{error}</p>}
   <small>{publisher?'选择字体将启用 EPUB 自定义排版。':missing?'未找到导入字体，暂用通用衬线字体。':'通用字体由设备提供。'}
    {!local&&'可导入 1 个 TTF、OTF、WOFF 或 WOFF2 文件（≤32 MB），字体仅保存在本机。'}</small>
  </>}
 </div>;
}

const presets=[
 ['小说',{font:'serif',fontSize:21,lineHeight:1.9,margin:24,letterSpacing:.02,paragraphSpacing:.8,fontWeight:400}],
 ['经管',{font:'serif',fontSize:20,lineHeight:1.75,margin:28,letterSpacing:.012,paragraphSpacing:1,fontWeight:400}],
 ['技术',{font:'sans',fontSize:18,lineHeight:1.6,margin:20,letterSpacing:0,paragraphSpacing:.8,fontWeight:400}],
 ['大字',{font:'sans',fontSize:26,lineHeight:1.85,margin:18,letterSpacing:.03,paragraphSpacing:1,fontWeight:500}],
] as const;

type Props={prefs:Preferences;save:(patch:Preferences)=>void;epub:boolean;advanced:boolean;compact:boolean};
export function ReaderTypography({prefs,save,epub,advanced,compact}:Props){
 const publisher=epub&&prefs.epubTypography!=='custom';
 const update=(patch:Preferences)=>save(epub?{epubTypography:'custom',...patch}:patch);
 if(!advanced)return <>
  <div className="type-presets genre-presets" role="group" aria-label="排版预设">
   {presets.map(([name,patch])=><button key={name} aria-pressed={!publisher&&Object.entries(patch).every(([k,v])=>prefs[k as keyof Preferences]===v)} onClick={()=>update(patch)}>{name}</button>)}
  </div>
  <ReadingFonts prefs={prefs} update={update} publisher={publisher} expanded={false}/>
  {!publisher&&<>
   {!compact&&<label>字号 <span>{prefs.fontSize}px</span><input aria-label="正文字号" type="range" min={TEXT_SIZE_MIN} max={TEXT_SIZE_MAX} value={prefs.fontSize} onChange={e=>update({fontSize:+e.target.value})}/></label>}
   <label>行距 <span>{prefs.lineHeight} 倍</span><input aria-label="正文行距" type="range" min="1.3" max="2.4" step=".05" value={prefs.lineHeight} onChange={e=>update({lineHeight:+e.target.value})}/></label>
  </>}
 </>;
 return <>
  {epub&&<label>EPUB 正文样式<select aria-label="EPUB 正文样式" value={prefs.epubTypography??'publisher'} onChange={e=>save({epubTypography:e.target.value==='custom'?'custom':'publisher'})}><option value="publisher">原书样式</option><option value="custom">自定义文字</option></select></label>}
  {epub&&<label>EPUB 配色<select aria-label="EPUB 配色" value={prefs.epubColors??'reader'} onChange={e=>save({epubColors:e.target.value==='publisher'?'publisher':'reader'})}><option value="reader">跟随阅读背景</option><option value="publisher">保留原书配色</option></select></label>}
  <ReadingFonts prefs={prefs} update={update} publisher={publisher} expanded/>
  <label>页边距 <span>{prefs.margin}px</span><input aria-label="正文页边距" type="range" min="16" max="80" value={prefs.margin} onChange={e=>save({margin:+e.target.value})}/></label>
  {!publisher&&<div className="type-details">
   <label>字距 <span>{Number(((prefs.letterSpacing??0)*100).toFixed(1))}%</span><input aria-label="正文字距" type="range" min="0" max=".15" step=".002" value={prefs.letterSpacing} onChange={e=>update({letterSpacing:+e.target.value})}/></label>
   <label>段距 <span>{prefs.paragraphSpacing} 倍</span><input aria-label="正文段距" type="range" min=".5" max="2" step=".1" value={prefs.paragraphSpacing} onChange={e=>update({paragraphSpacing:+e.target.value})}/></label>
  </div>}
 </>;
}
