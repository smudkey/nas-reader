import type {Preferences} from './api';


export function epubStyleSheets(prefs:Preferences):[string,string]{
 const custom=prefs.epubTypography==='custom';
 // Publisher CSS may explicitly use dark ink. Keep a light fallback on night
 // mode so only darkening the shell cannot make the book text unreadable.
 const dark=custom&&prefs.theme==='dark',warm=prefs.theme==='warm';
 const paper=dark?'#20242c':warm?'#fff8e9':'#fff';
 const ink=dark?'#e5e8ee':warm?'#352d21':'#172033';
 const before='html{color:'+ink+';background-color:'+paper+'}';
 const selection='::selection{background:#e5cc8070}';
 if(!custom)return [before,selection];
 const font=prefs.font==='sans'?'sans-serif':'serif';
 const fontSize=Number.isFinite(prefs.fontSize)?Math.max(12,Math.min(48,prefs.fontSize!)):20;
 const line=Number.isFinite(prefs.lineHeight)?Math.max(1.3,Math.min(2.4,prefs.lineHeight!)):1.9;
 return [before,'html{color:'+ink+'!important;background-color:'+paper+'!important}body{font-size:'+fontSize+'px!important;line-height:'+line+'!important;font-family:'+font+'!important}'+selection];
}
