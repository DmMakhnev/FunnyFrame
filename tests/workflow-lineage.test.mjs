import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolvedWorkflow,acceptedAlternative} from '../public/workflow-lineage.js';
import {isPhotoProcess} from '../public/process-policy.js';
import {workItems} from '../public/work-in-progress.js';
import {photoSession} from '../public/photo-workspace.js';

const root={id:'failed',story_id:'story',state:'failed',request:'Восстановить и оживить',context:{entry:'photo'},updated:'2026-12-03T02:12:00Z',steps:[{operation:'image_edit',state:'completed',output_id:'image'},{operation:'video',state:'failed'}],source_id:'original'};
const accepted={id:'accepted',parent_id:root.id,story_id:'story',state:'completed',request:root.request,updated:'2026-12-03T03:31:00Z',context:{previous_request:root.request,already_done:['Изображение'],remaining_plan:[{operation:'video'}]},steps:[{operation:'video',state:'completed',output_id:'video'}],source_id:'image'};
const pending={...accepted,id:'new',state:'step_review',updated:'2026-12-03T04:09:00Z',steps:[{operation:'video',state:'review',output_id:'new-video'}]};

test('old failure resolves to an accepted repair even when a newer unaccepted sibling exists',()=>{
  const flows=[pending,root,accepted];assert.equal(resolvedWorkflow(root,flows).id,accepted.id);
  assert.equal(resolvedWorkflow(pending,flows).id,pending.id);assert.equal(acceptedAlternative(pending,flows).id,accepted.id);
  const items=workItems({workflows:flows},Date.parse('2026-12-03T05:00:00Z'));
  assert.deepEqual(items.map(i=>i.target),['new']);assert.match(items[0].label,/Новый вариант/);
});

test('only a repair covering the failed suffix replaces the old failure; unknown charges are never hidden',()=>{
  const unrelated={...accepted,id:'other',context:{},steps:[{operation:'image_edit',state:'completed'}]};
  assert.equal(resolvedWorkflow(root,[root,unrelated]).id,root.id);
  const unknown={...root,state:'unknown'};assert.equal(resolvedWorkflow(unknown,[unknown,accepted]).id,unknown.id);
  assert.equal(resolvedWorkflow(root,[root,pending]).id,pending.id);
});

test('legacy photo retries inherit the photo route and preserve original and accepted result history',()=>{
  const flows=[root,accepted],state={workflows:flows,assets:[{id:'original'},{id:'image'},{id:'video'}]};
  assert.equal(isPhotoProcess({},accepted,flows),true);
  const session=photoSession(accepted,state);assert.equal(session.source.id,'original');assert.deepEqual(session.steps.filter(s=>s.output_id).map(s=>s.output_id),['image','video']);
});
