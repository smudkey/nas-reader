import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseInfo} from '../src/updates.mjs';

test('only newer stable releases with uploaded APKs offer an Android update',()=>{
 const release={tag_name:'v1.3.0-r3',assets:[{name:'reader.apk',state:'uploaded',size:1024}]};
 const info=props=>releaseInfo('1.3.1',{...release,...props});
 assert.equal(info({}).newer,false);
 assert.equal(info({tag_name:'v1.3.1'}).newer,false);
 assert.equal(info({tag_name:'v1.3.10'}).newer,true);
 assert.equal(info({tag_name:'v1.4.0',assets:[]}).apk,false);
 assert.throws(()=>info({prerelease:true}));
 assert.throws(()=>info({tag_name:'invalid'}));
});
