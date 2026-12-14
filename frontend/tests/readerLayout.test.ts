import assert from 'node:assert/strict';
import test from 'node:test';
import {adaptiveColumns,adaptivePaperWidth} from '../src/readerLayout.ts';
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
