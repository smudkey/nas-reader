import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {installReaderCompatibility} from '../src/web-compat.mjs';

test('HTTP reading activity receives a v4 ID backed by system randomness',()=>{
 let requested=0;
 const context=vm.createContext({crypto:{getRandomValues(bytes){requested=bytes.length;return bytes.fill(255);}}});
 vm.runInContext(`(${installReaderCompatibility.toString()})("")`,context);
 assert.equal(vm.runInContext('crypto.randomUUID()',context),'ffffffff-ffff-4fff-bfff-ffffffffffff');
 assert.equal(requested,16);
});

test('only the same-origin PDF module worker receives a prelude',async()=>{
 const entries=[];
 class LocalURL extends URL{
  static createObjectURL(blob){entries.push(blob);return 'blob:http://10.0.2.2:18782/fixture';}
  static revokeObjectURL(){}
 }
 class NativeWorker{
  constructor(value){this.value=value;}
  addEventListener(){}
  terminate(){}
 }
 const context=vm.createContext({URL:LocalURL,Blob,Worker:NativeWorker,
   location:new URL('http://10.0.2.2:18782/')});
 vm.runInContext(`(${installReaderCompatibility.toString()})("/* prelude */")`,context);
 for(const [path,type] of [
   ['/assets/other-worker.mjs','module'],
   ['/assets/pdf.worker.min-ABC123.mjs','classic'],
   ['https://outside.test/assets/pdf.worker.min-ABC123.mjs','module']]){
  assert.equal(vm.runInContext(`new Worker(${JSON.stringify(path)},{type:${JSON.stringify(type)}}).value`,context),path);
 }
 assert.equal(entries.length,0);
 const value=vm.runInContext('new Worker("/assets/pdf.worker.min-ABC123.mjs",{type:"module"}).value',context);
 assert.equal(value,'blob:http://10.0.2.2:18782/fixture');
 assert.match(await entries[0].text(),/prelude.*\nawait import\("http:\/\/10\.0\.2\.2:18782\/assets\/pdf\.worker\.min-ABC123\.mjs"\)/);
});
