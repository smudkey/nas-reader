import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as policy from '../src/origin.mjs';

test('a NAS address is reduced to its HTTPS origin and inferred securely',()=>{
 const parse=policy.parseNasOrigin;assert.equal(typeof parse,'function');
 assert.equal(parse(' nas.example.com:8443 '),'https://nas.example.com:8443');
 assert.equal(parse('https://NAS.example.com/'),'https://nas.example.com');
 assert.equal(parse('https://[fd00::7]:9443'),'https://[fd00::7]:9443');
});

test('HTTP requires an explicit opt-in and accepts only canonical private IPv4 addresses',()=>{
 const parse=policy.parseNasOrigin;
 for(const address of ['http://10.2.3.4:8765','http://172.31.0.10','http://192.168.9.9']){
  assert.throws(()=>parse(address));assert.equal(parse(address,true),address);
 }
 for(const address of ['http://8.8.8.8','http://172.32.0.2','http://nas.local','http://127.0.0.1','http://0x0a000002','http://10.0.2','http://010.0.0.1','http://[::1]'])assert.throws(()=>parse(address,true),address);
});

test('credentials, private share links, URL ambiguities and other schemes are rejected',()=>{
 const parse=policy.parseNasOrigin;
 for(const address of ['https://u:p@nas.local','https://@nas.local','https://nas.local/library','https://nas.local/?token=key','https://nas.local/#/read','https://nas.local:99999','file:///etc/passwd','javascript:alert(1)','https://nas.local\\@example.net','//example.net','https://nas.local./','https://%6eas.local','https://nas.local:/'])assert.throws(()=>parse(address,true),address);
});
