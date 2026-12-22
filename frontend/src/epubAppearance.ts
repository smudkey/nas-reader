import {readingFont,readingWeight} from './readerFonts.ts';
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
 const hierarchy=`
 body [data-reader-heading]:not(svg *){
  font-weight:700!important;line-height:1.45!important;text-indent:0!important;
  margin-block:.95em .48em!important;text-wrap:balance;break-inside:avoid-column;break-after:avoid-column;
  font-size:1.1rem!important;text-align:start!important;letter-spacing:.015em!important
 }
 body [data-reader-heading="3"]:not(svg *){font-size:1.2rem!important}
 body :is([data-reader-heading="1"],[data-reader-heading="2"]):not(svg *){
  font-size:1.36rem!important;text-align:center!important
 }
 body [data-reader-heading]:first-child:not(svg *){margin-block-start:0!important}
 body [data-reader-heading] :is(span,b,strong,em,a):not(svg *){
  font-size:inherit!important;font-weight:inherit!important;line-height:inherit!important
 }
 `;
 const emphasis=`
 body [data-reader-illustration]{cursor:zoom-in}
 body [data-reader-plate],body [data-reader-caption]{break-inside:avoid-column}
 body [data-reader-caption-below],body [data-reader-figure-lead]{break-after:avoid-column}
 body [data-reader-caption],body [data-reader-figure-lead]+[data-reader-plate]{break-before:avoid-column}
 ::highlight(reader-term){text-shadow:.025em 0 currentColor,-.025em 0 currentColor}
 body :is([data-reader-heading],dfn,dt,strong,b,.keyword,.term):not(svg *){
  font-weight:700;font-synthesis:weight
 }
 body [data-reader-heading] :is(span,b,strong,em,a):not(svg *){font-weight:inherit}
 body :is(.contentTitle1,.contentTitle2,.contentTitle3,.contentTitle4)[data-reader-heading]{text-indent:0;break-after:avoid-column;break-inside:avoid-column;text-wrap:balance}
 body p.content[data-reader-heading]{text-indent:0;break-after:avoid-column;break-inside:avoid-column;text-wrap:balance;margin-block:.72em .32em}
 html[data-reader-narrow] body :is([data-reader-heading],dfn,dt,strong,b,.keyword,.term):not(svg *){-webkit-text-stroke:.022em currentColor}
 html[data-reader-narrow] body p.content[data-reader-heading]{
  text-indent:0;font-weight:700;text-align:start
 }
 html[data-reader-narrow] body [data-reader-heading]{
  line-break:strict;overflow-wrap:anywhere;break-inside:avoid-column;break-after:avoid-column;text-wrap:balance
 }
 html[data-reader-narrow] body [data-reader-heading]+:is(p,.picture,.quotation){break-before:avoid-column}
 html[data-reader-narrow] body .contentTitle1[data-reader-heading]{margin-block-end:.55em;line-height:1.36}
 html[data-reader-narrow] body p.content:not([data-reader-heading]){
  text-align:start;line-height:1.72;line-break:strict;overflow-wrap:anywhere;widows:2;orphans:2;
  margin-block-end:.42em
 }
 html[data-reader-narrow] body p.content[data-reader-table-label]{
  text-indent:0;text-wrap:balance;font-weight:600;break-inside:avoid-column;break-after:avoid-column
 }
 html[data-reader-narrow] body div[data-reader-conversation]{
  font-style:normal;text-align:start;line-height:1.75
 }
 html[data-reader-narrow] body div[data-reader-conversation]>p{
  margin-block:0 .36em;widows:2;orphans:2;line-break:strict;overflow-wrap:anywhere;text-wrap:pretty
 }
 `;
 // Narrow pages already have a synthetic stroke. Avoid doubling it.
 if(!custom)return [before,palette+selection+emphasis+`
 html:not([data-reader-narrow]) body p.content[data-reader-heading]{font-weight:700;text-shadow:.018em 0 currentColor,-.018em 0 currentColor}
 `];
 const font=readingFont(prefs.font);
 const fontSize=Number.isFinite(prefs.fontSize)?Math.max(12,Math.min(48,prefs.fontSize!)):20;
 const line=Number.isFinite(prefs.lineHeight)?Math.max(1.3,Math.min(2.4,prefs.lineHeight!)):1.9;
 const weight=readingWeight(prefs.fontWeight),tracking=prefs.letterSpacing??.012;
 const spacing=prefs.paragraphSpacing??1;
 const sheet=palette+emphasis+`
 html,body{font-size:${fontSize}px!important;line-height:${line}!important;font-family:${font}!important}
 ${elements}{font-family:inherit!important;line-height:inherit!important;font-size:inherit!important;
 }
 body{font-weight:${weight}!important;letter-spacing:${tracking}em!important;line-break:strict;text-spacing-trim:trim-start}
 body :is(p,li,dd,blockquote){overflow-wrap:anywhere;word-break:normal;line-break:strict;font-size:1rem!important;line-height:${line}!important;font-weight:${weight}!important}
 body p{widows:2;orphans:2;text-wrap:pretty;margin-block:0 ${.8*spacing}em!important}
 body :is(h1,h2,h3,h4,h5,h6){font-weight:700!important;line-height:1.4!important;break-after:avoid;break-inside:avoid;text-wrap:balance;overflow-wrap:anywhere}
 body :is(h1,h2,h3,h4,h5,h6):not(svg *){text-indent:0!important;margin-block:1.15em .55em!important;letter-spacing:.025em;break-after:avoid-column;break-inside:avoid-column}
 body :is(h1,h2,h3,h4,h5,h6):first-child:not(svg *){margin-block-start:0!important}
 body :is(h1,h2,h3,h4,h5,h6):lang(zh){line-break:strict;word-break:normal;overflow-wrap:break-word}
 body :is([role=doc-preface],[role=doc-foreword],[role=doc-afterword],[role=doc-appendix],[*|type~="preface"],[*|type~="foreword"],[*|type~="afterword"],[*|type~="appendix"])>:is(h1,h2):first-child:not(svg *){
  text-align:center;line-height:1.5!important;margin-block-end:.8em!important;letter-spacing:.045em
 }
 body :is(header,hgroup)>:is(h1,h2,h3,h4,h5,h6){text-wrap:balance;break-inside:avoid-column}
 body :is([role=doc-chapter],[*|type~="chapter"],[role=doc-part],[*|type~="part"])>:is(h1,h2,header,hgroup):first-child:not(svg *){
  break-after:avoid-column;text-indent:0!important
 }
 body :is([role=doc-chapter],[*|type~="chapter"],[role=doc-part],[*|type~="part"])>:is(h1,h2):first-child:lang(zh):not(svg *){
  text-align:center!important;line-height:1.48!important;letter-spacing:.045em
 }
 body :is(header,hgroup):has(> :is(h1,h2,h3))>:is([role=doc-subtitle],[*|type~="subtitle"],.byline,[rel=author]):last-child:not(svg *){
  break-after:avoid-column;break-before:avoid-column;margin-block:0 .6em!important
 }
 body :is(header,hgroup):has(> :is(h1,h2,h3))+p:not(svg *){break-before:avoid-column}
 body :is(h1,h2,h3,h4,h5,h6)+:is(.byline,[rel=author],[role=doc-subtitle])+p:not(svg *){break-before:avoid-column}
 body :is(h1,h2,h3,h4,h5,h6)+:is(h2,h3,h4,h5,h6):not(svg *){break-before:avoid-column;margin-block-start:.45em!important}
 body :is(h1,h2,h3,h4,h5,h6)+:is(.byline,[rel=author],.author,[role=doc-subtitle]){
  font-size:.92rem!important;text-indent:0!important;line-height:1.55!important;break-before:avoid-column;margin-block:0 .8em!important
 }
 body :is(h1,h2,h3,h4,h5,h6)+:is(p,blockquote){break-before:avoid-column}
 body :is(h1,h2,h3,h4,h5,h6)+:is(ol,ul,figure,pre,dl){break-before:avoid-column}
 body :is(p,li,dd,blockquote):lang(zh){text-autospace:ideograph-alpha ideograph-numeric;text-align-last:auto}
 body :is(p,li,dd,blockquote):not(svg *){orphans:2;widows:2}
 body :is(li,blockquote)>p:not(svg *){text-indent:0!important;margin-block:0 .35em!important}
 body :is(ul,ol){padding-inline-start:1.65em!important;margin-inline:0!important}
 body :is(ol,ul)>li:not(svg *){text-indent:0!important;margin-block:0 ${.25*spacing}em!important}
 body :is(ul,ol)>li:not(svg *){list-style-position:outside!important;overflow-wrap:anywhere}
 body li::marker{font-variant-numeric:tabular-nums}
 body ol:is([start],[reversed]){padding-inline-start:clamp(2em,12%,3.75em)!important}
 body ol:has(>li:nth-child(10)){padding-inline-start:clamp(2em,10%,3em)!important}
 body ol:has(>li:nth-child(100)){padding-inline-start:clamp(2.6em,14%,4em)!important}
 body li :is(ul,ol){padding-inline-start:clamp(.85em,6%,1.4em)!important;margin-block:.25em!important}
 body :is(li,dd,dt,figcaption,blockquote)>p:first-child{margin-block-start:0!important}
 body :is(h1,h2,h3,h4,h5,h6)+:is(p,li,blockquote,dd):not(svg *){orphans:2;widows:2}
 body :is(h1,h2,h3,h4,h5,h6) :is(em,span,strong){line-height:inherit!important}
 body :is(pre,blockquote):not(svg *){max-inline-size:100%;box-sizing:border-box}
 body :is(aside[role=doc-footnote],aside[role=doc-endnote]){overflow-wrap:anywhere;break-inside:avoid-column}
 body a[role=doc-noteref]{font-size:.76em!important;line-height:0!important;vertical-align:super}
 body :is([role=doc-bibliography],[*|type~="bibliography"]) :is(li,p,dd):not(svg *){
  font-size:.96rem!important;line-height:${line}!important;overflow-wrap:anywhere;break-inside:avoid-column
 }
 body :is([role=doc-bibliography],[*|type~="bibliography"])>p:not(svg *){
  padding-inline-start:1.5em!important;text-indent:-1.5em!important
 }
 body hr:not(svg *){
  width:min(7em,42%)!important;height:0!important;margin:1.15em auto!important;
  border:0!important;border-block-start:1px solid currentColor!important;
  opacity:.65;break-after:avoid-column;break-inside:avoid-column
 }
 body :is(figure,table){max-inline-size:100%;margin-inline:auto!important}
 body figure{break-inside:avoid-column}
 body figure img{display:block;max-width:100%;height:auto;margin-inline:auto;break-after:avoid-column}
 body :is(figcaption,caption):not(svg *){font-size:.9rem!important;text-align:center;text-indent:0!important;line-height:1.55!important}
 body figcaption{break-before:avoid-column;margin-block:.4em .75em!important}
 body :is(figcaption,caption):not(svg *){text-wrap:balance;break-inside:avoid-column}
 body figure>figcaption:first-child{break-before:auto;break-after:avoid-column}
 body table+small,body table+[role=note]{display:block;break-before:avoid-column;line-height:1.55!important}
 body :is(figcaption,caption,aside[role=doc-footnote]) p:not(svg *){font-size:inherit!important;text-indent:0!important;margin-block:0 .35em!important}
 body aside:is([role=doc-footnote],[role=doc-endnote]){font-size:.9rem!important;line-height:1.55!important}
 body aside:is([role=doc-footnote],[role=doc-endnote]) p:not(svg *){font-size:inherit!important;line-height:inherit!important;text-indent:0!important}
 body :is(table,th,td){font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
 body :is(tr,thead){break-inside:avoid-column}
 body thead{display:table-header-group;break-after:avoid-column}
 body caption{break-after:avoid-column}
 body :is(th,td) p:not(svg *){text-indent:0!important;margin-block:0!important;line-height:1.55!important}
 body :is(th,td) abbr{word-break:normal}
 body pre:not(svg *){
  white-space:pre-wrap!important;tab-size:4;line-break:auto;text-autospace:no-autospace;overflow:visible!important;
  text-indent:0!important;text-align:start!important;letter-spacing:normal!important;
  font-size:.92rem!important;line-height:1.55!important;orphans:2;widows:2;
  margin-inline:0!important;padding:.55em min(.8em,5%);border-inline-start:2px solid currentColor
 }
 body pre :is(code,span,samp,kbd):not(svg *){
  font-family:inherit!important;line-height:inherit!important;white-space:inherit!important;overflow-wrap:anywhere
 }
 body :is(code,samp,kbd):not(svg *){letter-spacing:normal;overflow-wrap:anywhere;line-break:auto}
 body dl:not(svg *){margin-inline:0!important}
 body aside:is([*|type~="tip"],[*|type~="notice"],[*|type~="example"],[role=doc-tip],[role=doc-notice]):not(svg *){
  margin:.65em 0!important;padding-inline:min(.8em,5%);border-inline-start:2px solid currentColor;
  overflow-wrap:anywhere;orphans:2;widows:2
 }
 body aside:is([*|type~="tip"],[*|type~="notice"],[*|type~="example"],[role=doc-tip],[role=doc-notice])>:is(p,h2,h3,h4,h5,h6):not(svg *){
  text-indent:0!important;margin-block:0 .32em!important
 }
 body aside:is([*|type~="tip"],[*|type~="notice"],[*|type~="example"],[role=doc-tip],[role=doc-notice])>:is(h2,h3,h4,h5,h6):not(svg *){
  font-size:1.04rem!important;text-align:start!important;break-after:avoid-column
 }
 /* Standard Ebooks plays often store speeches in table rows. */
 body :is([*|type~="z3998:drama"] table,table[*|type~="z3998:drama"]){
  width:100%!important;border-spacing:0 .4em
 }
 body :is([*|type~="z3998:drama"] table,table[*|type~="z3998:drama"]) tr>:is(th,td):first-child:not(:only-child){
  vertical-align:top;text-align:start!important;width:24%;padding-inline-end:.6em;
  font-weight:650!important;overflow-wrap:anywhere
 }
 body [*|type~="z3998:persona"]:not(svg *){font-weight:650!important;break-after:avoid-column}
 body [*|type~="z3998:stage-direction"]:not(svg *){font-style:italic;line-height:1.55!important}
 body :is(p,div)[*|type~="z3998:stage-direction"]:not(svg *){
  break-after:avoid-column;break-inside:avoid-column;text-indent:0!important;margin-block:.4em!important
 }
 /* Standard Ebooks: keep letter headers and closings distinct from
    quotations. Inline name spans must not become separate paragraphs. */
 body blockquote[*|type~="z3998:letter"]{border:0;padding:0}
 body [*|type~="z3998:letter"] :is(header,footer):not(svg *){break-inside:avoid-column}
 body [*|type~="z3998:letter"] :is(header,footer)>p:not(svg *){
  margin-block:0 .2em!important;text-indent:0!important
 }
 body [*|type~="z3998:letter"] :is(header,[*|type~="z3998:salutation"],[*|type~="z3998:valediction"]):not(svg *){
  break-after:avoid-column;text-indent:0!important
 }
 body [*|type~="z3998:letter"] :is(p,div):is([*|type~="z3998:sender"],[*|type~="z3998:signature"]):not(svg *){
  text-align:end!important;text-indent:0!important;break-inside:avoid-column
 }
 body [*|type~="z3998:letter"] footer p:has(>[*|type~="z3998:signature"]:only-child){text-align:end!important}
 body [*|type~="z3998:letter"] footer p:has(>time:only-child){text-align:end!important;break-before:avoid-column}
 body :is(dt,dd):not(svg *){
  margin-block:0 .35em!important;overflow-wrap:anywhere;orphans:2;widows:2;text-indent:0!important
 }
 body dt:not(svg *){font-weight:650!important;line-height:1.55!important;break-after:avoid-column;break-inside:avoid-column}
 body dd:not(svg *){margin-inline:min(6%,1.4em) 0!important}
 body dt+dd:not(svg *){break-before:avoid-column}
 body dd+dt:not(svg *){margin-block-start:.8em!important}
 body :is(dt,dd)>p:first-child:not(svg *){margin-top:0!important;text-indent:0!important}
 body dt>p:not(svg *){font-weight:inherit!important;line-height:inherit!important;margin-block:0!important}
 body blockquote{margin-inline:0!important;padding-inline-start:1em;border-inline-start:2px solid currentColor}
 /* Keep the author's stanza boundaries and alignment. Only lines in
    explicitly marked poems opt out of ordinary paragraph spacing. */
 body :is(.poem,.poetry,.stanza):not(svg *){
  orphans:2;widows:2;overflow-wrap:anywhere
 }
 body :is(.poem,.poetry,.stanza):is(blockquote){border:0;padding:0}
 body .stanza:not(svg *){break-inside:avoid-column;margin-block:.6em!important}
 body :is(.poem,.poetry,.stanza) :is(p,.line):not(svg *){
  margin-block:0!important;line-height:inherit!important;white-space:pre-line;break-inside:avoid-column
 }
 body :is(.poem,.poetry,.stanza) .line:not(svg *):not(:has(+br),br+.line){display:block}
 body :is([role=doc-subtitle],[*|type~="subtitle"]):not(svg *){
  break-before:avoid-column;break-inside:avoid-column;text-wrap:balance;text-indent:0!important;line-height:1.55!important
 }
 body :is([role=doc-epigraph],[*|type~="epigraph"]):not(svg *){
  margin-inline:min(6%,1.4em)!important;break-inside:avoid-column;border:0;padding:0;line-height:1.7!important
 }
 body :is([role=doc-epigraph],[*|type~="epigraph"]) p:not(svg *){
  text-indent:0!important;line-height:inherit!important;margin-block:0 .35em!important
 }
 body :is([role=doc-epigraph],[*|type~="epigraph"])>:is(footer,figcaption,cite):not(svg *){
  display:block;font-size:.92rem!important;text-align:end!important;break-before:avoid-column;text-indent:0!important
 }
 body blockquote blockquote:not(svg *){padding-inline-start:min(5%,.8em);border-inline-start-style:double;border-inline-start-width:4px}
 body :is(p,li,blockquote):lang(zh){text-justify:inter-character;line-break:strict}
 body :is(p,li,dd,blockquote):lang(en):not(svg *){
  hyphens:manual;word-break:normal;line-break:auto;text-justify:inter-word;font-kerning:normal
 }
 body :is(h1,h2,h3,h4,h5,h6,[role=doc-subtitle]):lang(en):not(svg *){
  hyphens:none;word-break:normal;text-wrap:balance;letter-spacing:normal
 }
 body :is(h1,h2,h3,h4,h5,h6)+[role=doc-subtitle]:not(svg *){break-after:avoid-column}
 body h1:not(svg *){font-size:1.55rem!important}
 body h2:not(svg *){font-size:1.35rem!important}
 body h3:not(svg *){font-size:1.15rem!important}
 body :is(h4,h5,h6):not(svg *){font-size:1.05rem!important}
 body :is(small,sub,sup):not(svg *){font-size:.8em!important}
 body rt:not(svg *){font-size:.55em!important}
 body :is(pre,code):not(svg *){font-family:monospace!important;overflow-wrap:anywhere}
 body :is(img,video){max-inline-size:100%;object-fit:contain}
 `;
 const narrow=`
 body [data-reader-caption]:not(svg *){
  font-size:.86rem!important;line-height:1.45!important;text-align:center!important;
  text-indent:0!important;margin-block:.25em .6em!important;text-wrap:balance
 }
 body p[data-reader-figure-lead]:not([data-reader-heading]){
  font-size:1rem!important;line-height:1.55!important;margin-block:.35em .4em!important
 }
 html[data-reader-narrow] body div[data-reader-conversation]>p:not(svg *){
  margin-block:0 ${.38*spacing}em!important;text-align:start!important
 }
 html[data-reader-narrow] body p.content[data-reader-table-label]:not(svg *){
  font-weight:600!important;text-indent:0!important;text-wrap:balance
 }
 `;
 return [before,sheet+hierarchy+narrow+selection];
}
