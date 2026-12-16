import type {Preferences} from './api';
import type {TextPage} from './textWindow';

export type IndexProfile={width:number;height:number;windowWidth:number;windowHeight:number};
export type TextIndexStore={
 source:string;
 load:(signature:string)=>Promise<TextPage[]|undefined>;
 save:(signature:string,pages:TextPage[])=>Promise<unknown>;
 report?:(percent:number)=>void;
 profile?:(profile:IndexProfile)=>void;
};
export const textIndexSource=(bookId:string,format:string,title:string,version:number,sections:number,textPages:number)=>
 JSON.stringify([bookId,format,title,version,sections,textPages]);
export const textIndexSignature=(source:string,width:number,height:number,prefs:Preferences)=>
 JSON.stringify([9,prefs.chapterPage??false,prefs.letterSpacing??.012,prefs.paragraphSpacing??1,prefs.fontWeight??400,source,width,height,prefs.fontSize??20,prefs.lineHeight??1.75,prefs.margin??28,prefs.font??'serif']);
export const textIndexStyles=(prefs:Preferences)=>({
 '--chapter-break':prefs.chapterPage?'column':'auto',
 '--reading-weight':String(prefs.fontWeight??400),'--reading-tracking':(prefs.letterSpacing??.012)+'em','--paragraph-scale':String(prefs.paragraphSpacing??1),
 '--reading-size':(prefs.fontSize||20)+'px','--reading-line':String(prefs.lineHeight||1.75),'--reading-margin':(prefs.margin||28)+'px',
 '--reading-font':prefs.font==='sans'?'var(--ui-font)':'"Noto Serif SC",SimSun,serif',
});
