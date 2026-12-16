import test from 'node:test';
import assert from 'node:assert/strict';
import {createCatalogRecovery} from '../src/catalog-recovery.mjs';

const routeError=code=>Object.assign(new Error(code),{code});

test('a lost Tailscale route triggers fresh selection and a single LAN catalog retry',async()=>{
 const attempts=[];
 let route='tailscale';
 const loader=createCatalogRecovery({
  enabled:()=>true,
  select:async force=>{if(force)route='lan';},
  wait:async()=>{},
  read:async limit=>{
   attempts.push([route,limit]);
   if(route==='tailscale')throw routeError('route');
   return {books:['example']};
  }
 });
 assert.deepEqual(await loader.load(48),{books:['example']});
 assert.deepEqual(attempts,[['tailscale',48],['lan',48]]);
 assert.equal(loader.pending,false);
});

test('a slow previous request cannot replace a refreshed catalog or force offline fallback',async()=>{
 for(const fail of [true,false]){
  let settle,first=true;
  const loader=createCatalogRecovery({
   enabled:()=>true,select:async()=>{},
   read:async()=>{
    if(!first)return 'lan';
    first=false;
    return new Promise((resolve,reject)=>{settle=()=>fail?reject(routeError('network')):resolve('tailscale');});
   }
  });
  const old=loader.load(24);
  await Promise.resolve();
  assert.equal(await loader.load(24,true),'lan');
  settle();
  assert.equal(await old,undefined);
  assert.equal(loader.pending,false);
 }
});

test('manual local preference or cancellation during network settlement stops the retry',async()=>{
 for(const cancel of [true,false]){
  let enabled=true,requests=0;
  const loader=createCatalogRecovery({
   enabled:()=>enabled,select:async()=>{},
   wait:async()=>{if(cancel)loader.cancel();else enabled=false;},
   read:async()=>{requests++;throw routeError('network');}
  });
  assert.equal(await loader.load(24),undefined);
  assert.equal(requests,1);
 }
});

test('actual outages are bounded and non-network failures never retry',async()=>{
 for(const [code,expected] of [['network',2],['401',1],['tls',1],['409',1]]){
  let attempts=0;
  const loader=createCatalogRecovery({enabled:()=>true,select:async()=>{},wait:async()=>{},
   read:async()=>{attempts++;throw routeError(code);}});
  await assert.rejects(loader.load(24,true),{code});
  assert.equal(attempts,expected);
  assert.equal(loader.pending,false);
 }
});
