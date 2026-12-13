import {test} from 'node:test';
import assert from 'node:assert/strict';
import {continuationSource} from '../public/continuation-source.js';
const w={source_id:'original',steps:[{operation:'image_edit',output_id:'restored'},{operation:'prepare_frame',output_id:'padded'},{operation:'video',output_id:'movie'}]};
test('continuation defaults to accepted illustration before video and permits selecting an earlier image',()=>{
 assert.equal(continuationSource(w),'restored');assert.equal(continuationSource(w,{continuation_source:'original'}),'original');assert.equal(continuationSource(w,{continuation_source:'padded'}),'restored');assert.equal(continuationSource(w,{continuation_source:'movie'}),'restored');assert.equal(continuationSource(w,{continuation_source:'missing'}),'restored');
});
