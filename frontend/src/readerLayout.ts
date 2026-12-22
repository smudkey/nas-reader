import {readingPaperWidth,TEXT_SIZE_DEFAULT,type TextWidthMode} from './readerZoom.ts';
import type {Preferences} from './api';

export type ReaderColumns='auto'|1|2;
export type EpubLayout='reflow'|'vertical'|'fixed';
export type EpubTypography='publisher'|'custom';

export function adaptiveColumns({width,layout='reflow',preference='auto',fontSize=20,margin=36,compact=false,fixedLeafWidth}:{
 width:number;layout?:EpubLayout;preference?:ReaderColumns;fontSize?:number;margin?:number;compact?:boolean;fixedLeafWidth?:number;
}):1|2{
 if(layout!=='reflow'||preference===1)return 1;
 const manual=preference===2;
 const minLeaf=(manual?16:compact?20:22)*fontSize+2*margin;
 return width>=Math.max(manual?880:compact?920:1200,2*minLeaf+64)
  &&(fixedLeafWidth===undefined||fixedLeafWidth>=minLeaf)?2:1;
}

export function adaptivePaperWidth({width,columns,fontSize=20,mobile=false,margin=36,mode='auto',leafWidth=800}:{
 width:number;columns:1|2;fontSize?:number;mobile?:boolean;margin?:number;mode?:TextWidthMode;leafWidth?:number|null;
}):number|null{
 if(mobile||width<=0)return null;
 const available=Math.max(1,Math.floor(width-2*Math.min(48,Math.max(16,width*.03))));
 if(mode==='fill'||columns===1&&leafWidth===null)return available;
 // In automatic mode cap each leaf at about 38 full-width characters.
 // Fixed paper, fill and explicit single-column widths remain user choices.
 const ceiling=Math.round(2*(38*fontSize+2*margin));
 const target=columns===1?leafWidth??800:mode==='fixed'?2*(leafWidth??800):Math.min(ceiling,Math.max(1240,Math.round(width*.86)));
 return Math.min(available,target);
}

// Resolve the same paper and column count before opening a local book and in the live reader.
export function readerPaper(width:number,prefs:Preferences,{
 layout='reflow',publisher=false,desktop=false,maximized=false,height=0,
}:{layout?:EpubLayout;publisher?:boolean;desktop?:boolean;maximized?:boolean;height?:number}={}){
 const layoutFont=publisher?TEXT_SIZE_DEFAULT:prefs.fontSize??TEXT_SIZE_DEFAULT;
 const fullPaper=maximized||prefs.textWidthMode==='fill';
 const leafWidth=readingPaperWidth({...prefs,fontSize:layoutFont},{viewportFit:fullPaper});
 const portrait=height>width*1.1;
 const preference=prefs.readingColumns??'auto';
 // Don't switch back to a single leaf just because the canvas crosses
 // 1200px. A tall reading area should only split on explicit request.
 const columns=adaptiveColumns({width,preference:portrait&&preference==='auto'?1:preference,layout,fontSize:layoutFont,margin:prefs.margin,
  compact:desktop||width>=920,
  fixedLeafWidth:prefs.textWidthMode==='fixed'&&!fullPaper?leafWidth??undefined:undefined});
 const paperWidth=layout==='fixed'?null:adaptivePaperWidth({width,columns,fontSize:layoutFont,mobile:width<=760,margin:prefs.margin,
  mode:fullPaper?'fill':prefs.textWidthMode,leafWidth});
 return {columns,paperWidth,layoutFont};
}
