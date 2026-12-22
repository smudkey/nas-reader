import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyTopic,topicAfterText} from '../src/auto-topic.mjs';
const choices=['投资理财','AI 与编程','思维与心理','医学健康','天台园艺'];
const infer=(title,text='',meta={})=>classifyTopic(choices,{title,...meta},[{text}]);

test('new phone books use explicit metadata, existing topics and bounded text evidence',()=>{
 assert.equal(infer('Python 编程实践'),'AI 与编程');
 assert.equal(infer('未知文件','债券证券股票投资策略'),'投资理财');
 assert.equal(infer('文件','',{subject:'临床医学'}),'医学健康');
 assert.equal(infer('文件','',{stem:'天台园艺手册'}),'天台园艺');
 assert.equal(infer('投资与心理'),'');
 assert.equal(infer('一本书','偶然提及投资。'),'');
 assert.equal(infer('daily mail'),'');
 assert.equal(infer('音乐教室'),'');
});
test('late native and OCR text can classify a pending scan but cannot replace a manual choice',()=>{
 const entry={topicProbe:{choices},book:{topic:''}},sections=[{text:'证券基金股票投资'}];
 assert.equal(topicAfterText(entry,sections).book.topic,'投资理财');
 assert.equal(topicAfterText({...entry,metadataOverrides:{topic:''}},sections),undefined);
 assert.equal(topicAfterText({...entry,book:{topic:'医学健康'}},sections),undefined);
 assert.equal(topicAfterText({book:entry.book},sections),undefined);
});
