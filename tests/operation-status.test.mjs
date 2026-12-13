import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visibleOperationJobs,operationStatusHTML,operationRecords} from '../public/operation-status.js';
import {creationWorkspace} from '../public/creation-workspace.js';
const E=v=>String(v??''),I=()=>'',money=String;
const dictations=Array.from({length:5},(_,i)=>({id:'stt'+i,story_id:'s',operation:'stt',state:'completed',cost_state:'reserved',cost:null,estimate:326,created:'2026-12-08T03:40:00Z'}));
test('completed dictations awaiting accounting stay in records, never in the progress area',()=>{
 assert.deepEqual(visibleOperationJobs(dictations),[]);assert.equal(operationStatusHTML(dictations,{E,I,money}),'');const records=operationRecords(dictations,{E,money});assert.equal((records.match(/Диктовка/g)||[]).length,5);assert.equal((records.match(/Расход уточняется/g)||[]).length,5);assert.doesNotMatch(records,/Результат сохранён|В резерве|0\.326/);
 const running={...dictations[0],id:'image1',operation:'image',state:'submitting'};const html=operationStatusHTML([...dictations,running],{E,I,money});assert.equal((html.match(/role="status"/g)||[]).length,1);assert.match(html,/Создаём изображение/);
});
test('creation workspace retains all operation records in collapsed processing details',()=>{
 const html=creationWorkspace({state:{quotes:{image:{ready:true}},jobs:dictations,assets:[],links:[],paid_enabled:true},draft:{description:'Картинка'},mode:'image',step:2,storyId:'s',E,I,money,jobsHTML:jobs=>operationStatusHTML(jobs,{E,I,money})});assert.doesNotMatch(html,/class="job /);assert.match(html,/<details class="creation-details"><summary>Подробности обработки<\/summary><details class="operation-records">/);assert.match(html,/Записи операций · 5/);
});
test('uncertain jobs retain same-request verification without starting another request',()=>{
 const html=operationStatusHTML([{id:'j',operation:'image',state:'unknown',external_id:'provider-existing',created:'2026-12-08'}],{E,I,money});assert.match(html,/data-check-job="j"/);assert.match(html,/Проверить тот же номер/);assert.doesNotMatch(html,/data-action="generate"/);
});
