import assert from 'node:assert/strict';
import {test} from 'node:test';
import {epubStyleSheets} from '../src/epubAppearance.ts';
import {layoutPreferences,pageFlow,textIndexStyles,textIndexSignature,textIndexSource} from '../src/textIndexProfile.ts';

test('saved pagination is reused only for the same source revision, viewport, and typography',()=>{
 const book=textIndexSource('edition','pdf','Book',0,20,7);
 const make=(source=book,height=700,fontSize=20)=>textIndexSignature(source,380,height,{fontSize});
 assert.equal(make(),textIndexSignature(book,380,700,{}));
 assert.notEqual(make(),make(textIndexSource('edition','pdf','Book',1,20,8)));
 assert.notEqual(make(),make(book,450));
 assert.notEqual(make(),make(book,700,22));
});

test('字体切换更新分页缓存和 EPUB 正文，原书样式保持不变',()=>{
 const keys=new Set<string>();
 for(const font of ['serif','sans','system','mono']){
  const prefs={font,fontWeight:700};
  keys.add(textIndexSignature('book',390,744,prefs));
  const style=textIndexStyles(prefs);
  const css=epubStyleSheets({...prefs,epubTypography:'custom'})[1];
  assert.ok(css.includes('font-family:'+style['--reading-font']+'!important'));
  assert.ok(css.includes('font-weight:700!important'));
  assert.doesNotMatch(epubStyleSheets({...prefs,epubTypography:'publisher'})[1],/font-family/);
 }
 assert.equal(keys.size,4);
 assert.equal(textIndexStyles({font:'round'})['--reading-font'],'sans-serif');
 for(const font of ['kai','fang','book'])assert.equal(textIndexStyles({font})['--reading-font'],'serif');
 for(const font of ['local-'+'f'.repeat(32),'unknown','url(external)']){
  assert.equal(textIndexStyles({font})['--reading-font'],textIndexStyles({})['--reading-font']);
 }
});

test('phone default margins, size limits and column profiles agree between live and background layout',()=>{
 const p=layoutPreferences({},true);
 assert.equal(textIndexStyles(p)['--reading-margin'],'22px');
 assert.equal(layoutPreferences({margin:32},true).margin,32);
 assert.equal(layoutPreferences({},false).margin,28);
 assert.equal(layoutPreferences({fontSize:102},true).fontSize,48);
 const key=(columns:1|2)=>textIndexSignature('book',1080,700,p,columns);
 assert.notEqual(key(1),key(2));
 assert.equal(key(1),textIndexSignature('book',1080,700,{margin:22,fontSize:20,lineHeight:1.75}));
});

test('larger type allows a chapter opening to split instead of leaving half a phone page empty',()=>{
 const normal=layoutPreferences({},true),large={...normal,fontSize:30};
 const paragraph='当第一声钟声响起，最后一盏街灯也熄灭了。风带着潮湿的海水气息，从码头尽头吹过来。';
 const wide=pageFlow(390,844,normal,1),phone=pageFlow(375,690,large,1);
 assert.ok(Number(wide.openingLimit)>=paragraph.length);
 assert.ok(Number(phone.openingLimit)<paragraph.length);
 assert.ok(Number(phone.openingLimit)>'码头恢复了往日的喧闹。'.length);
 assert.ok(Number(pageFlow(375,410,large,1).openingLimit)<Number(phone.openingLimit));
 assert.deepEqual(pageFlow(750,690,large,2),phone);
});

test('tablet spreads and desktop split windows use the physical leaf for text spacing and heading budgets',()=>{
 const settings=layoutPreferences({fontSize:26},false);
 const spread=pageFlow(1280,840,settings,2);
 assert.deepEqual(spread,pageFlow(640,840,settings,1));
 assert.equal(spread.leafFit,'narrow');
 assert.equal(pageFlow(1280,840,settings,1).leafFit,'wide');
 const shallow=pageFlow(1200,480,{...settings,fontSize:32},2);
 assert.equal(shallow.headingFit,'compact');
 assert.ok(Number(shallow.openingLimit)<Number(spread.openingLimit));
});
