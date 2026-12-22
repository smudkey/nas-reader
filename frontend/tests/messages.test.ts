import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseFeed,visibleMessages,keyFor} from '../src/messages.ts';

const row={id:'note',title:'升级',body:'正文',priority:'important',revision:1,published:100} as const;
test('official messages respect scheduling, OS, release, revision and source',()=>{
 const items=parseFeed({schema:1,items:[{...row,platforms:['windows'],minimum:'1.3.1-r58',end:500}]});
 assert.equal(visibleMessages(items,[],'windows','1.3.1-r57',110).length,0);
 assert.equal(visibleMessages(items,[],'android','1.3.1-r59',110).length,0);
 assert.equal(visibleMessages(items,[],'windows','1.3.1-r59',500).length,0);
 const list=visibleMessages(items,[{...row,pinned:true,revision:2}],'windows','1.3.1-r59',160);
 assert.deepEqual(list.map(keyFor),['local:note:2','official:note:1']);
});
test('bad updates cannot replace the last usable feed',()=>{
 for(const bad of [{items:[row,row]},{items:[{...row,image:'https://example.org/a.png'}]},{items:[{...row,start:123,end:111}]},{items:[{...row,platforms:['unknown']}]}]){
  assert.throws(()=>parseFeed({schema:1,...bad}));
 }
});