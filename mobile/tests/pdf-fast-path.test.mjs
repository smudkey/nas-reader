import assert from 'node:assert/strict';
import test from 'node:test';
import {choosePdfPath,pagePriority,hasReliableText,pdfPaintEvidence} from '../src/pdf-page-policy.mjs';

test('native text, sparse titles, scans with a page number, and blank pages take different paths',()=>{
 assert.equal(hasReliableText('中文正文'.repeat(12)),true);
 assert.equal(choosePdfPath('第 4 页',{ink:true,largeImage:true}), 'scan');
 assert.equal(choosePdfPath('第一章',{ink:true,largeImage:false}), 'native');
 assert.equal(choosePdfPath('',{ink:false,largeImage:false}), 'blank');
 assert.equal(choosePdfPath('',{ink:true,largeImage:false}), 'scan');
 assert.equal(choosePdfPath('\uFFFD\uFFFD\uFFFD\uFFFD abc',{ink:true,largeImage:false}), 'scan');
});

test('the requested page and neighbors take precedence without losing earlier pending pages',()=>{
 assert.deepEqual(pagePriority([1,2,3,7,9,10,11,12,16],10),[10,11,12,9,1,2,3,7,16]);
 assert.deepEqual(pagePriority([1,2,3],0),[1,2,3]);
});

test('a full-page image triggers OCR with a sparse page number, a small logo does not',()=>{
 const ops={save:1,transform:2,paintImageXObject:3,restore:4};
 const view=[0,0,500,700];
 const image=(width,height)=>pdfPaintEvidence({fnArray:[1,2,3,4],argsArray:[null,[width,0,0,height,0,0],null,null]},view,ops);
 assert.deepEqual(image(490,680),{ink:true,largeImage:true});
 assert.deepEqual(image(30,40),{ink:true,largeImage:false});
 assert.equal(choosePdfPath('第 4 页',image(490,680)),'scan');
 assert.equal(choosePdfPath('第一章',image(30,40)),'native');
});
