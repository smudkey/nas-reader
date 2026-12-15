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

test('Android separates LAN, tailnet, TLS and explicit public HTTP',()=>{
 const parse=policy.parseNasOrigin;
 assert.equal(parse('192.168.1.2:8765','lan'),'http://192.168.1.2:8765');
 for(const host of ['100.64.0.1','100.127.255.254','[fd7a:115c:a1e0::7]','my-nas','books.home.ts.net']){
  assert.equal(parse(host+':8765','tailscale'),'http://'+host+':8765');
  for(const mode of ['lan','public','https'])assert.throws(()=>parse('http://'+host,mode));
 }
 for(const host of ['100.63.255.255','100.128.0.1','[fd7a:115c:a1e1::1]','nas.example.org','localhost','10.0.0.1'])
  assert.throws(()=>parse(host,'tailscale'));
 assert.equal(parse('books.example.org:8765','public'),'http://books.example.org:8765');
 for(const host of ['127.0.0.1','10.0.0.1','nas.local','[::1]','example.ts.net','https://example.com','169.254.1.2'])
  assert.throws(()=>parse(host,'public'));
});
