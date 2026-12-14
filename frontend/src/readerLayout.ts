import type {TextWidthMode} from './readerZoom';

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

export function adaptivePaperWidth({width,columns,fontSize=20,mobile=false,mode='auto',leafWidth=800}:{
 width:number;columns:1|2;fontSize?:number;mobile?:boolean;mode?:TextWidthMode;leafWidth?:number|null;
}):number|null{
 if(mobile||width<=0)return null;
 const available=Math.max(1,Math.floor(width-2*Math.min(48,Math.max(16,width*.03))));
 if(mode==='fill'||columns===1&&leafWidth===null)return available;
 const ceiling=Math.min(2600,Math.max(1760,1920+(fontSize-20)*48));
 const target=columns===1?leafWidth??800:mode==='fixed'?2*(leafWidth??800):Math.min(ceiling,Math.max(1240,Math.round(width*.86)));
 return Math.min(available,target);
}
