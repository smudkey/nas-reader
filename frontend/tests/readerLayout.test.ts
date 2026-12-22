import assert from 'node:assert/strict';
import test from 'node:test';
import {adaptiveColumns,adaptivePaperWidth,readerPaper} from '../src/readerLayout.ts';
import {epubStyleSheets} from '../src/epubAppearance.ts';

test('auto uses the actual stage width and leaves room for larger text and margins',()=>{
 assert.equal(adaptiveColumns({width:1199}),1);
 assert.equal(adaptiveColumns({width:1200}),2);
 assert.equal(adaptiveColumns({width:1440,fontSize:32,margin:60}),1);
 assert.equal(adaptiveColumns({width:1800,fontSize:32,margin:60}),2);
});

test('manual double prefers smaller leaves, falls back temporarily, and recovers',()=>{
 const chosen={preference:2 as const};
 assert.equal(adaptiveColumns({...chosen,width:950}),2);
 assert.equal(adaptiveColumns({...chosen,width:850}),1);
 assert.equal(adaptiveColumns({...chosen,width:1400}),2);
 assert.equal(adaptiveColumns({width:1800,preference:1}),1);
 assert.equal(adaptiveColumns({width:390,preference:2}),1);
 assert.equal(adaptiveColumns({width:1600,preference:2,fontSize:32,fixedLeafWidth:580}),1);
 for(const layout of ['vertical','fixed'] as const)assert.equal(adaptiveColumns({width:1800,layout}),1);
});

test('paper width fits the measured stage and fixed widths apply to each leaf',()=>{
 assert.equal(adaptivePaperWidth({width:1440,columns:2}),1240);
 assert.equal(adaptivePaperWidth({width:1440,columns:2,mode:'fixed',leafWidth:640}),1280);
 assert.equal(adaptivePaperWidth({width:900,columns:2,mode:'fixed',leafWidth:800}),846);
 assert.equal(adaptivePaperWidth({width:1800,columns:1,mode:'fill'}),1704);
 assert.equal(adaptivePaperWidth({width:400,columns:1,mobile:true}),null);
});

test('EPUB preserves authored typography unless readers choose to override it',()=>{
 const [fallback,publisher]=epubStyleSheets({theme:'dark',epubColors:'publisher',fontSize:32});
 assert.match(fallback,/#fff/);
 assert.doesNotMatch(publisher,/font-size|!important/);
 const [,custom]=epubStyleSheets({theme:'dark',epubTypography:'custom',fontSize:32});
 assert.match(custom,/font-size:32px!important/);
 assert.match(custom,/#20242c/);
});

test('first reading window adapts to phone, tablet, book preferences and fixed EPUB',()=>{
 const prefs={margin:28,fontSize:20};
 assert.deepEqual(readerPaper(390,{...prefs,margin:22}),{columns:1,paperWidth:null,layoutFont:20});
 assert.deepEqual(readerPaper(1280,prefs),{columns:2,paperWidth:1203,layoutFont:20});
 assert.equal(readerPaper(1280,{...prefs,readingColumns:1}).paperWidth,800);
 assert.equal(readerPaper(1280,{...prefs,fontSize:36}).columns,1);
 assert.deepEqual(readerPaper(1280,{...prefs,fontSize:36},{layout:'fixed',publisher:true}),
  {columns:1,paperWidth:null,layoutFont:20});
});

test('tablet rotation, manual spreads and widening the desktop respect the usable page',()=>{
 const prefs={fontSize:20,margin:28};
 assert.equal(readerPaper(1024,prefs,{height:1290}).columns,1);
 assert.equal(readerPaper(1290,prefs,{height:1024}).columns,2);
 assert.equal(readerPaper(1024,{...prefs,readingColumns:2},{height:1290}).columns,2);
 for(const width of [1199,1200,1201,1440]){
  assert.equal(readerPaper(width,{fontSize:24,margin:36},{height:800}).columns,2);
 }
 const wide=readerPaper(2560,prefs);
 assert.equal(wide.columns,2);
 assert.ok((wide.paperWidth!/2-2*prefs.margin)/prefs.fontSize<=38);
 assert.ok(readerPaper(2560,{...prefs,textWidthMode:'fill'}).paperWidth!>wide.paperWidth!);
});
