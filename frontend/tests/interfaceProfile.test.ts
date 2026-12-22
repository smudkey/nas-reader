import test from 'node:test';
import assert from 'node:assert/strict';
import {applyHomePreset,homePreset,defaults,loadProfile,normalizeProfile,visibleProfile,initialAll,syncDecision} from '../src/interfaceProfile.ts';
import {homeKey,layoutFor} from '../src/homeLayout.ts';

test('首次使用保留经典书架，已编辑的新版用户继承排序和旧视图',()=>{
 const scope=homeKey('web','person');
 const data=new Map([['nas-reader:library-view:v1','list']]);
 const storage={getItem:(key:string)=>data.get(key)??null};
 const classic=loadProfile(scope,false,storage,true);
 assert.equal(classic.mode,'classic');assert.equal(classic.view,'list');
 assert.equal(initialAll(classic,'home'),true);
 data.set(scope+':compact',JSON.stringify(layoutFor('review')));
 const migrated=loadProfile(scope,false,storage,false);
 assert.equal(migrated.mode,'advanced');
 assert.equal(migrated.layout.order[0],'daily');
 assert.equal(loadProfile(homeKey('web','other'),false,storage,true).mode,'classic');
 assert.equal(initialAll({...migrated,landing:'all'},'home'),true);
 assert.equal(initialAll({...migrated,landing:'home'},'all'),false);
});
test('切换模式不丢高级排序；不可用的导航会被替换且不出现重复项',()=>{
 const profile=normalizeProfile({...defaults(),tools:['notes','search'],links:['wishlist','wishlist','bogus'],groups:['shelves','shelves'],view:'list'});
 const classic=visibleProfile(profile,false);
 assert.equal(classic.view,'list');
 assert.deepEqual(classic.links,['shelves','notes','stats']);
 const again=visibleProfile({...profile,mode:'advanced'},false);
 assert.deepEqual(again.tools,['notes','search']);
 assert.deepEqual(again.links,['wishlist','shelves','notes']);
 assert.deepEqual(again.groups,['shelves','reading','topics']);
 assert.ok(!normalizeProfile({links:['__proto__']}).links.includes('__proto__'));
});
test('离线未提交时不得覆盖远端变更，重试成功后不反复上传',()=>{
 assert.equal(syncDecision(0,0,false,false),'push');
 assert.equal(syncDecision(0,7,false,false),'pull');
 assert.equal(syncDecision(7,7,true,false),'push');
 assert.equal(syncDecision(7,9,true,false),'conflict');
 assert.equal(syncDecision(7,9,true,true),'equal');
});

test('快速选方案只变更首页组合和起始页，保留用户已有的细项和快捷入口',()=>{
 const current=normalizeProfile({...defaults(true),mode:'advanced',view:'list',density:'compact',
  tools:['notes','bookmark'],links:['wishlist','reading','stats'],topics:['投资理财'],
  layout:{...layoutFor('reading'),limit:4},notes:1,recent:2});
 assert.equal(homePreset(current),'reading');
 const selected=applyHomePreset(current,'catalog');
 assert.equal(initialAll(selected,'home'),true);
 assert.equal(homePreset(selected),'catalog');
 const minimal=applyHomePreset(selected,'minimal');
 assert.equal(initialAll(minimal,'all'),false);
 assert.equal(homePreset(minimal),'minimal');
 assert.deepEqual(minimal,{...current,layout:{...layoutFor('minimal'),limit:4},landing:'home'});
 assert.equal(homePreset({...minimal,layout:{...minimal.layout,hidden:['stats']}}),undefined);
 assert.equal(homePreset(current),'reading');
});

test('旧预设升级时保留数量、独立模块排序和用户导航',()=>{
 const old={...layoutFor('reading'),order:['resume','daily','notes','stats','topics','pinned','picks','list'],limit:6};
 const upgraded=normalizeProfile({mode:'advanced',layout:old});
 assert.equal(homePreset(upgraded),'review');
 assert.equal(upgraded.layout.limit,6);
 assert.deepEqual(upgraded.layout.order.slice(0,3),['daily','notes','resume']);
 const custom=normalizeProfile({mode:'advanced',layout:{...old,hidden:['stats','list']}});
 assert.deepEqual(custom.layout.order,old.order);
 assert.equal(homePreset(custom),undefined);
 const simple=normalizeProfile({...upgraded,layout:{order:['resume','topics','list','stats','pinned','picks','daily','notes'],hidden:['stats','pinned','picks','daily','notes']}});
 assert.equal(homePreset(simple),'minimal');
 const quiet=visibleProfile(simple,false);
 assert.ok(quiet.hiddenGroups.includes('topics')&&!quiet.shortcuts.includes('add'));
 assert.ok(quiet.shortcuts.includes('layout'));
 const restored=visibleProfile(applyHomePreset(simple,'reading'),false);
 assert.deepEqual(restored.shortcuts,upgraded.shortcuts);
 assert.deepEqual(restored.hiddenGroups,upgraded.hiddenGroups);
 assert.deepEqual(quiet.links,upgraded.links);
});
