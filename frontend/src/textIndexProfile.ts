import type {Preferences} from './api';
import {readingFont,readingWeight} from './readerFonts.ts';
import {textSize} from './readerZoom.ts';
import type {TextPage} from './textWindow';

export type IndexProfile={width:number;height:number;windowWidth:number;windowHeight:number;columns:1|2};
// The offline queue and live reader must measure the same text area.
export function layoutPreferences(value:Preferences,compact:boolean):Preferences{
 return {...value,margin:value.margin??(compact?22:28),fontSize:textSize(value.fontSize??20),
  lineHeight:value.lineHeight??1.75};
}
export type TextIndexStore={
 source:string;
 load:(signature:string)=>Promise<TextPage[]|undefined>;
 save:(signature:string,pages:TextPage[])=>Promise<unknown>;
 report?:(percent:number)=>void;
 profile?:(profile:IndexProfile)=>void;
};
export const textIndexSource=(bookId:string,format:string,title:string,version:number,sections:number,textPages:number)=>
 JSON.stringify([bookId,format,title,version,sections,textPages]);
export const textIndexSignature=(source:string,width:number,height:number,prefs:Preferences,columns:1|2=1)=>
 JSON.stringify([54,columns,prefs.chapterPage??false,prefs.letterSpacing??.012,prefs.paragraphSpacing??1,prefs.fontWeight??400,source,width,height,prefs.fontSize??20,prefs.lineHeight??1.75,prefs.margin??28,readingFont(prefs.font)]);
// Keep at most three lines (two on a shallow page) attached to a heading.
// This is only a keep-together budget: actual line breaks are still measured
// by the browser. Compute it once for the viewport, never per paragraph.
export function pageFlow(width:number,height:number,prefs:Preferences,columns:1|2){
 const leaf=width/columns,em=prefs.fontSize||20;
 const room=leaf-2*Math.min(leaf*.12,prefs.margin??28);
 const cells=Math.floor(room/(em*(1+(prefs.letterSpacing??.012))));
 const rows=Math.floor(height*.92/(em*(prefs.lineHeight||1.75)));
 // A two-column tablet and a single small window can have the same
 // line length. Use the actual leaf, not the application viewport.
 const narrow=leaf<=760||cells<=20;
 const compact=narrow&&(cells<=12||rows<=12);
 const openingLimit=Math.max(0,Math.min(48,cells*(rows<10?2:3)-2));
 return {openingLimit:String(openingLimit),headingFit:compact?'compact':'normal',
  leafFit:narrow?'narrow':'wide',leafHeight:String(height)};
}

export const textIndexStyles=(prefs:Preferences)=>({
 '--chapter-break':prefs.chapterPage?'column':'auto',
 '--chapter-leading':prefs.chapterPage?'0':'1',
 '--reading-weight':String(readingWeight(prefs.fontWeight)),'--reading-tracking':(prefs.letterSpacing??.012)+'em','--paragraph-scale':String(prefs.paragraphSpacing??1),
 '--reading-size':(prefs.fontSize||20)+'px','--reading-line':String(prefs.lineHeight||1.75),'--reading-margin':(prefs.margin||28)+'px',
 '--reading-font':readingFont(prefs.font),
});
