import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sameReadingLocation,mayCompareProgress} from '../src/reading-location.mjs';
import {applyProgress,clearMatchingProgressConflict,reconcileRemoteProgress} from '../src/offline-state.mjs';
import {progressComparison,progressConflicts,confirmedProgress,progressConflictRevision} from '../src/progress-conflicts.mjs';

const bookmark={section:18,paragraph:7,offset:35};
const local={mode:'text',section:18,fraction:.1098,textAnchor:bookmark};
const remote={mode:'text',section:18,fraction:.1143,textAnchor:{...bookmark}};
const newer={...remote,textAnchor:{...bookmark,offset:62}};
const state={base:'before',status:'reading',position:local,draft:{id:'local',value:local},sending:null,conflict:null,notes:[]};
const conflict={progress:{updated:'new',position:remote},status:'reading'};

test('equal anchors ignore percentage and layout differences; distinct anchors do not merge',()=>{
 assert.equal(sameReadingLocation(local,remote),true);
 assert.equal(sameReadingLocation(local,newer),false);
 assert.equal(sameReadingLocation({...local,mode:'epub'},remote),false);
 assert.equal(sameReadingLocation({mode:'original',section:14,scroll:800},{mode:'original',section:14,scroll:12}),true);
});
test('equivalence for CFI range starts, decimals without anchors and status',()=>{
 const first={mode:'epub',section:2,cfi:'epubcfi(/6/4[part,a],/4/2:5,/4/6:10)'};
 const second={...first,cfi:'epubcfi(/6/4[part,a],/4/2:5,/4/8:11)'};
 assert.equal(sameReadingLocation(first,second),true);
 assert.equal(sameReadingLocation(first,{...second,cfi:second.cfi.replace(':5',':7')}),false);
 assert.equal(sameReadingLocation({mode:'text',section:2,fraction:.11},{mode:'text',section:2,fraction:.11001}),true);
 assert.equal(sameReadingLocation({mode:'text',section:2,fraction:.106},{mode:'text',section:2,fraction:.113}),false);
 assert.equal(sameReadingLocation(local,remote,'finished','reading'),false);
});
test('a same-location server reply and an old false conflict are resolved without another upload',()=>{
 const pending={...state,draft:null,sending:{...state.draft,base:state.base}};
 const reply={outcome:'conflict',...conflict};
 const accepted=applyProgress(pending,'local',reply);
 assert.equal(accepted.base,'new');
 assert.equal(accepted.conflict,null);assert.equal(accepted.draft,null);assert.equal(accepted.sending,null);
 const saved={...state,conflict};
 assert.equal(clearMatchingProgressConflict(saved).base,'new');
 assert.equal(progressConflicts([{state:saved,book:{}}]).length,0);
 const updated=reconcileRemoteProgress({...state,conflict:{...conflict,progress:{...conflict.progress,position:newer}}},
  {progress:{updated:'fresh',position:remote},status:'reading'});
 assert.equal(updated.conflict,null);assert.equal(updated.base,'fresh');
});
test('a newer move and an explicit restart are not silently discarded',()=>{
 const pending={...state,position:newer,draft:{id:'fresh',value:newer},sending:{...state.draft,base:state.base}};
 assert.ok(applyProgress(pending,'local',{outcome:'conflict',...conflict}).conflict);
 const restart={...state,draft:{id:'restart',value:{...local,restart:true}},conflict:{...conflict,status:'finished'}};
 assert.equal(clearMatchingProgressConflict(restart),restart);
});
test('current book defers comparison until exit; two positions displayed as 11% get distinct details',()=>{
 let active='book-a';
 assert.equal(mayCompareProgress('book-a',()=>active),false);
 assert.equal(mayCompareProgress('book-b',()=>active),true);
 active='';assert.equal(mayCompareProgress('book-a',()=>active),true);
 const [left,right]=progressComparison(local,'reading',newer,'reading');
 assert.notEqual(left,right);
 assert.match(left,/35|36/);assert.match(right,/62|63/);
});
test('after closing, a fresh NAS position cannot silently replace a saved phone position',()=>{
 const pending={...state,draft:null};
 const server={progress:{updated:'new',position:newer},status:'reading'};
 const choice=reconcileRemoteProgress(pending,server,true);
 assert.deepEqual(choice.position,local);
 assert.deepEqual(choice.conflict?.progress,server.progress);
 const keep=confirmedProgress(choice,progressConflictRevision(choice),true,'picked');
 assert.deepEqual(keep.draft,{id:'picked',value:local});
 assert.equal(keep.base,'new');
 assert.equal(keep.conflict,null);
 assert.equal(reconcileRemoteProgress(pending,conflict,true).conflict,null);
 assert.deepEqual(reconcileRemoteProgress({...pending,position:{}},server,true).position,newer);
});

test('PDF comparisons tolerate rounding but distinguish the top and bottom of one column',()=>{
 const first={mode:'original',section:4,pdfView:{columns:2,part:0,ratio:.12}};
 const other=ratio=>({...first,pdfView:{...first.pdfView,ratio}});
 assert.ok(sameReadingLocation(first,other(.14)));
 assert.ok(!sameReadingLocation(first,other(.9)));
 const details=progressComparison(first,'reading',other(.9),'reading');
 assert.match(details[0],/12%/);assert.match(details[1],/90%/);
});
