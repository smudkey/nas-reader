import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutFor,normalizeLayout,reorder,homeKey} from '../src/homeLayout.ts';

test('自定义顺序在新增模块、重复 ID、失效设置后可恢复',()=>{
 const original=layoutFor('review');
 const first=reorder(original.order,'notes',0);
 assert.equal(first[0],'notes');
 assert.equal(original.order[0],'daily');
 const restored=normalizeLayout({order:['notes','notes','old','resume'],hidden:['obsolete','daily'],limit:6});
 assert.deepEqual(restored.order.slice(0,2),['notes','resume']);
 assert.deepEqual(new Set(restored.order),new Set(original.order));
 assert.deepEqual(restored.hidden,['daily']);
 assert.equal(restored.limit,6);
 assert.deepEqual(normalizeLayout({...original,hidden:original.order}),layoutFor('reading'));
 assert.doesNotThrow(()=>normalizeLayout(null));
});
test('预设在小屏与桌面保留不同的主题入口，本机和不同书库互不覆盖',()=>{
 const visible=(mode:'reading'|'minimal',sidebar:boolean)=>{
  const layout=layoutFor(mode,sidebar);
  return layout.order.filter(id=>!layout.hidden.includes(id));
 };
 assert.deepEqual(visible('minimal',true),['resume','list']);
 assert.ok(!visible('reading',true).includes('topics')&&visible('reading',false).includes('topics'));
 assert.equal(new Set([homeKey('web','alice'),homeKey('web','bob'),homeKey('phone','alice'),homeKey('nas:one','alice'),homeKey('nas:two','alice')]).size,5);
});
