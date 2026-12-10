import {test} from 'node:test';
import assert from 'node:assert/strict';
import {progressChoiceHref,readProgressChoice,progressConflictRevision,confirmedProgress} from '../src/progress-conflicts.mjs';

const conflict={
 status:'reading',base:'old',position:{fraction:.3,section:2},
 draft:{id:'local-a',value:{fraction:.3,section:2}},sending:null,
 conflict:{progress:{updated:'remote-b',position:{fraction:.6,section:7}},status:'reading'}
};

test('a single notice links to the correct copy; multiple notices link to the conflict list',()=>{
 const key='nas:A/B?&中文';
 assert.deepEqual(readProgressChoice(progressChoiceHref([{key,state:conflict}])),{key});
 assert.deepEqual(readProgressChoice(progressChoiceHref([{key,state:conflict},{key:'second',state:conflict}])),{key:''});
 assert.equal(readProgressChoice('#book=123'),null);
});
test('confirmation applies only to the same compared versions and keeps the selected position',()=>{
 const revision=progressConflictRevision(conflict);
 assert.equal(confirmedProgress({...conflict,draft:{...conflict.draft,id:'local-new'}},revision,true,'candidate').conflict,conflict.conflict);
 const phone=confirmedProgress(conflict,revision,true,'candidate');
 assert.equal(phone.conflict,null);assert.equal(phone.base,'remote-b');assert.equal(phone.draft.id,'candidate');assert.equal(phone.position.fraction,.3);
 const nas=confirmedProgress(conflict,revision,false,'candidate');
 assert.equal(nas.conflict,null);assert.equal(nas.draft,null);assert.equal(nas.position.fraction,.6);
});
