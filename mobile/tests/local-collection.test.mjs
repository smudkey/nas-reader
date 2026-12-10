import assert from 'node:assert/strict';
import test from 'node:test';
import {accumulate} from '../src/local-collection.mjs';

test('local reading statistics count new words once and do not replay intervals',()=>{
 const exposure={anchor:'s1:p2',words:9};
 const first={id:'a',start:'2026-12-09T08:00:00Z',end:'2026-12-09T08:00:15Z',exposures:[exposure]};
 let result=accumulate(undefined,first);
 result=accumulate(result,first);
 result=accumulate(result,{...first,id:'b',start:'2026-12-09T08:00:15Z',end:'2026-12-09T08:00:30Z'});
 assert.equal(result.seconds,30);
 assert.equal(result.words,9);
 assert.equal(Object.keys(result.days).length,1);
});
