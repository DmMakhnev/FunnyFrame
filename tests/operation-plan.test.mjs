import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planItems,operationPlan} from '../public/operation-plan.js';
import {sourceRatio,requestedParameters} from '../public/creation-policy.js';
import {workItems} from '../public/work-in-progress.js';
test('source proportions use actual pixels and spoken changes override earlier dimensions',()=>{
 assert.equal(sourceRatio({ratio:'16:9',width:2048,height:1536}),'4:3');assert.equal(sourceRatio(null),'4:3');
 assert.deepEqual(requestedParameters('Не 5 секунд, а 10 секунд. Формат 4 на 3, нет, 9:16.'),{duration:10,ratio:'9:16'});
});
test('the same numbered operations drive both views; source and target are not operations',()=>{
 const w={id:'w',story_id:'s',state:'running',planner_job_id:'p',steps:[{id:'v',operation:'video',title:'Анимация',state:'running',duration:10}],context:{generation_parameters:{ratio:'4:3',duration:10,resolution:'1080p'}}};
 const state={jobs:[{id:'a',story_id:'s',operation:'stt',state:'completed'},{id:'p',story_id:'s',operation:'plan',state:'completed'}]};const items=planItems({state,draft:{},w});assert.equal(items.length,3);assert.equal(items[2].state,'running');
 const html=operationPlan({state,draft:{},w,source:{id:'src',ratio:'4:3',width:2048,height:1536},video:true,E:String});assert.equal((html.match(/data-plan-node=/g)||[]).length,3);assert.equal((html.match(/data-plan-row=/g)||[]).length,3);assert.match(html,/Исходник/);assert.match(html,/2048 × 1536/);assert.match(html,/Получим/);assert.doesNotMatch(html,/Создание иллюстрации/);
});
test('direct completed media stays discoverable until accepted, without counting archived legacy work',()=>{
 const state={stories:[{id:'s',title:'Фото',draft:{creation_phase:'running'}},{id:'old',draft:{}}],jobs:[{id:'j',story_id:'s',operation:'image',state:'completed',asset_id:'a'},{id:'old-j',story_id:'old',operation:'video',state:'completed',asset_id:'old-a'}]};
 assert.equal(workItems(state).length,1);assert.match(workItems(state)[0].label,/примите/);state.stories[0].draft.creation_accepted_asset='a';assert.equal(workItems(state).length,0);
});

test('queued preparation is shown once while the plan is being built',()=>{
 const w={story_id:'s',state:'planning',planner_job_id:'p',context:{director:{job_id:'p'}},steps:[]};
 const items=planItems({state:{jobs:[{id:'p',story_id:'s',operation:'plan',state:'queued'}]},draft:{},w});assert.equal(items.length,1);assert.equal(items[0].state,'queued');
});

test('a new request never inherits speech records without a story',()=>{
 const items=planItems({state:{jobs:[{id:'old',operation:'stt',state:'completed',story_id:null}]},draft:{},storyId:null});assert.equal(items.length,2);assert.ok(items.every(i=>i.id!=='speech'));
});

test('changing a prepared description returns its plan node to pending',()=>{
 const items=planItems({state:{jobs:[{id:'p',operation:'normalize',state:'completed',story_id:'s'}]},draft:{creation_description_job:'p',creation_description_edited:true},storyId:'s'});assert.equal(items[0].state,'waiting');
});
