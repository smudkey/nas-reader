import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canEraseRecords,canReleaseFile,downloadedFor,newReadingState} from '../src/offline-state.mjs';

test('local imports and NAS downloads protect pending notes, drafts, conflicts and shelf changes',()=>{
 const empty=newReadingState({status:'reading'});
 for(const pending of [{notes:[{id:'note'}]},{draft:{}},{sending:{}},{conflict:{}},{shelfAdds:[{}]}]){
  assert.equal(canEraseRecords({...empty,...pending}),false);
  assert.equal(canEraseRecords({...empty,importTarget:{origin:''},...pending}),false);
 }
 assert.equal(canEraseRecords({...empty,importTarget:{origin:''}}),true);
 assert.equal(canReleaseFile({local:true},{...empty,importTarget:{origin:'nas'}}),false);
 assert.equal(canReleaseFile({local:true},{...empty,importTarget:{origin:''},draft:{}}),true);
 assert.equal(canReleaseFile({local:false},{...empty,conflict:{}}),true);
});
test('retained reading metadata is not an available offline copy',()=>{
 const source={origin:'nas',library:'lib'};
 const item={...source,book:{id:'b'},released:true};
 assert.deepEqual(downloadedFor([item],source,'b'),[]);
});
