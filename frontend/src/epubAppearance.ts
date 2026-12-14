import type {Preferences} from './api';


export function epubStyleSheets(prefs:Preferences):[string,string]{
 const custom=prefs.epubTypography==='custom';
 // Typography and colour are independent. Never recolour embedded artwork.
 const recolor=prefs.epubColors!=='publisher';
 const dark=recolor&&prefs.theme==='dark',warm=recolor&&prefs.theme==='warm';
 const paper=dark?'#20242c':warm?'#fff8e9':'#fff';
 const ink=dark?'#e5e8ee':warm?'#352d21':'#172033';
 const before='html{color:'+ink+';background-color:'+paper+'}';
 const selection='::selection{background:#e5cc8070}';
 const elements='body :is(main,article,section,header,footer,div,p,blockquote,ol,ul,li,dl,dd,dt,aside,figure,figcaption,table,tbody,thead,tr,td,th,h1,h2,h3,h4,h5,h6,span,small,em,i,b,strong,sub,sup,ruby,rt,code,pre,a,mark):not(svg *)';
 const palette=recolor?`
 html,body{color:${ink}!important;background-color:${paper}!important;color-scheme:${dark?'dark':'light'}}
 ${elements}{color:inherit!important;background-color:transparent!important}
 body a[href]:not(svg *){color:${dark?'#a9d6ff':'#145890'}!important;text-decoration:underline!important}
 `:'';
 if(!custom)return [before,palette+selection];
 const font=prefs.font==='sans'?'sans-serif':'serif';
 const fontSize=Number.isFinite(prefs.fontSize)?Math.max(12,Math.min(48,prefs.fontSize!)):20;
 const line=Number.isFinite(prefs.lineHeight)?Math.max(1.3,Math.min(2.4,prefs.lineHeight!)):1.9;
 const weight=prefs.fontWeight??400,tracking=prefs.letterSpacing??.012;
 const spacing=prefs.paragraphSpacing??1;
 const sheet=palette+`
 html,body{font-size:${fontSize}px!important;line-height:${line}!important;font-family:${font}!important}
 ${elements}{font-family:inherit!important;line-height:inherit!important;font-size:inherit!important;
 }
 body{font-weight:${weight}!important;letter-spacing:${tracking}em!important;line-break:strict;text-spacing-trim:trim-start}
 body :is(p,li,dd,blockquote){font-size:1rem!important;line-height:${line}!important;font-weight:${weight}!important}
 body p{widows:2;orphans:2;text-wrap:pretty;margin-block:0 ${.8*spacing}em!important}
 body :is(h1,h2,h3,h4,h5,h6){font-weight:700!important;line-height:1.4!important;break-after:avoid}
 body h1:not(svg *){font-size:1.55rem!important}
 body h2:not(svg *){font-size:1.35rem!important}
 body :is(h3,h4,h5,h6):not(svg *){font-size:1.15rem!important}
 body :is(small,sub,sup,figcaption):not(svg *){font-size:.8em!important}
 body rt:not(svg *){font-size:.55em!important}
 body :is(pre,code):not(svg *){font-family:monospace!important;overflow-wrap:anywhere}
 body :is(img,video){max-inline-size:100%;object-fit:contain}
 `;
 return [before,sheet+selection];
}
