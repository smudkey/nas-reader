import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultTopics,suggestTopic} from '../src/topicSuggestions.ts';
import {matchesCatalog,catalogOptions} from '../src/catalogFacets.ts';

test('同一标签跨主分类，弱线索、并列和已取消的主题不自动建议',()=>{
 const suggest=(title:string)=>suggestTopic({title},defaultTopics);
 assert.equal(suggest('智能体组织').topic,'商业管理');
 assert.equal(suggest('图解 Agent Skills').topic,'AI 与编程');
 assert.equal(suggest('投资与心理').topic,'');
 assert.equal(suggestTopic({title:'随笔',tags:['医学']},defaultTopics).topic,'');
 assert.equal(suggestTopic({title:'基金入门'},['商业管理']).topic,'');
 assert.equal(suggestTopic({title:'基金入门',tags:['A','B','C']},defaultTopics).tags.length,0);
});
test('标签别名按作品计数，独立概念不混入精确筛选',()=>{
 const books=[{title:'A',tags:['智能体','Agent']},{title:'B',tags:['AI Agent']},{title:'C',tags:['Agent Skills']}];
 assert.equal(catalogOptions(books,'tag').find(t=>t.value==='智能体')?.count,2);
 for(const value of ['智能体','AI Agent','Agent']){
  assert.deepEqual(books.filter(book=>matchesCatalog(book,'',{kind:'tag',value})).map(b=>b.title),['A','B']);
  assert.ok(matchesCatalog(books[0],value,null)&&matchesCatalog(books[1],value,null));
 }
});
