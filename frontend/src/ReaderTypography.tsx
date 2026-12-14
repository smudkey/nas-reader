import type {Preferences} from './api';
import {TEXT_SIZE_MAX,TEXT_SIZE_MIN} from './readerZoom';

const presets=[
 ['小说',{font:'serif',fontSize:21,lineHeight:1.9,margin:24,letterSpacing:.02,paragraphSpacing:.8,fontWeight:400}],
 ['经管',{font:'serif',fontSize:20,lineHeight:1.75,margin:28,letterSpacing:.012,paragraphSpacing:1,fontWeight:400}],
 ['技术',{font:'sans',fontSize:18,lineHeight:1.6,margin:20,letterSpacing:0,paragraphSpacing:.8,fontWeight:400}],
 ['大字',{font:'sans',fontSize:26,lineHeight:1.85,margin:18,letterSpacing:.03,paragraphSpacing:1,fontWeight:500}],
] as const;

type Props={prefs:Preferences;save:(patch:Preferences)=>void;epub:boolean;advanced:boolean;compact:boolean};
export function ReaderTypography({prefs,save,epub,advanced,compact}:Props){
 const publisher=epub&&prefs.epubTypography!=='custom';
 const update=(patch:Preferences)=>save(epub?{...patch,epubTypography:'custom'}:patch);
 if(!advanced)return <>
  <div className="type-presets genre-presets" role="group" aria-label="排版预设">
   {presets.map(([name,patch])=><button key={name} aria-pressed={!publisher&&Object.entries(patch).every(([k,v])=>prefs[k as keyof Preferences]===v)} onClick={()=>update(patch)}>{name}</button>)}
  </div>
  {!publisher&&<>
   {!compact&&<label>字号 <span>{prefs.fontSize}px</span><input aria-label="正文字号" type="range" min={TEXT_SIZE_MIN} max={TEXT_SIZE_MAX} value={prefs.fontSize} onChange={e=>update({fontSize:+e.target.value})}/></label>}
   <label>行距 <span>{prefs.lineHeight} 倍</span><input aria-label="正文行距" type="range" min="1.3" max="2.4" step=".05" value={prefs.lineHeight} onChange={e=>update({lineHeight:+e.target.value})}/></label>
  </>}
 </>;
 return <>
  {epub&&<label>EPUB 正文样式<select aria-label="EPUB 正文样式" value={prefs.epubTypography??'publisher'} onChange={e=>save({epubTypography:e.target.value==='custom'?'custom':'publisher'})}><option value="publisher">原书样式</option><option value="custom">自定义文字</option></select></label>}
  {epub&&<label>EPUB 配色<select aria-label="EPUB 配色" value={prefs.epubColors??'reader'} onChange={e=>save({epubColors:e.target.value==='publisher'?'publisher':'reader'})}><option value="reader">跟随阅读背景</option><option value="publisher">保留原书配色</option></select></label>}
  <label>页边距 <span>{prefs.margin}px</span><input aria-label="正文页边距" type="range" min="16" max="80" value={prefs.margin} onChange={e=>save({margin:+e.target.value})}/></label>
  {!publisher&&<div className="type-details">
   <label>字体<select value={prefs.font} onChange={e=>update({font:e.target.value})}><option value="serif">宋体</option><option value="sans">无衬线</option></select></label>
   <label>字重<select value={prefs.fontWeight} onChange={e=>update({fontWeight:+e.target.value})}><option value="400">常规</option><option value="500">中等</option><option value="600">加粗</option></select></label>
   <label>字距 <span>{Number(((prefs.letterSpacing??0)*100).toFixed(1))}%</span><input aria-label="正文字距" type="range" min="0" max=".15" step=".002" value={prefs.letterSpacing} onChange={e=>update({letterSpacing:+e.target.value})}/></label>
   <label>段距 <span>{prefs.paragraphSpacing} 倍</span><input aria-label="正文段距" type="range" min=".5" max="2" step=".1" value={prefs.paragraphSpacing} onChange={e=>update({paragraphSpacing:+e.target.value})}/></label>
  </div>}
 </>;
}
