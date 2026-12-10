import assert from 'node:assert/strict';
import test from 'node:test';
import {coverTarget,coverRemoteKey,decodeCover,displayCover} from '../src/cover-policy.mjs';

const origin='https://nas.example',library='a'.repeat(32),book='b'.repeat(32),other='c'.repeat(32);
test('a linked original follows its NAS identity; disconnected credentials do not collide',()=>{
 const phone={local:true,key:'phone|digest',book:{id:other},state:{syncTarget:{origin,library,book}}};
 const online=coverTarget({id:other},phone);
 assert.deepEqual(online,{origin,library,book});
 assert.notEqual(coverRemoteKey(online),coverRemoteKey({...online,library:other}));
 assert.equal(coverTarget({id:other},{...phone,state:null}),null);
});
test('only a matching NAS response with a bounded JPEG becomes an image',()=>{
 const valid={library,state:'ready',revision:'a1',source:'epub',image:'/9j/2Q=='};
 assert.equal(decodeCover(valid,library).blob.type,'image/jpeg');
 assert.equal(decodeCover(valid,other),null);
 assert.equal(decodeCover({...valid,image:'A'.repeat(150_000)},library),null);
 assert.equal(decodeCover({...valid,image:'PHN2Zz4='},library),null);
});
test('a manual offline cover stays selected when a NAS copy becomes available',()=>{
 const local={kind:'manual',blob:new Blob(['local'])},remote={blob:new Blob(['remote'])};
 assert.equal(displayCover(local,remote),local);
 assert.equal(displayCover({...local,kind:'automatic'},remote),remote);
 assert.equal(displayCover(local,null),local);
});
