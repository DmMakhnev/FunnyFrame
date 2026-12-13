import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workflowStage,workflowControls} from '../public/scenario-controls.js';
import {photoOperationIssue} from '../public/photo-quick.js';
import {processView} from '../public/process-view.js';
const E=v=>String(v??''),I=()=>'',q={ready:true,policy:{allowed:{aspect_ratios:['4:3','16:9'],image_sizes:['2K'],durations:[5],resolutions:['720p']},defaults:{}}};
const state={user:{role:'user'},assets:[],templates:[],jobs:[],workflows:[],quotes:{plan:q,image:q,image_edit:q,video:q},paid_enabled:true};
const flow=(status,steps=[])=>({id:'w',state:status,request:'A scene',normalized_request:'Prepared scene',steps,context:{entry:'video'},revision:1,materials:[],stats:{confirmed:0,processing_ms:0}});
test('video distinguishes preparation, illustration approval and animation; loaded sources do not trigger image regeneration',()=>{
 const image={id:'i',position:10,operation:'image',state:'review',output_id:'picture'},video={id:'v',position:20,operation:'video',state:'waiting'};
 assert.equal(workflowStage(flow('planning'),{video:true}).stage,2);
 assert.equal(workflowStage(flow('step_review',[image,video]),{video:true}).stage,3);
 const html=workflowControls({w:flow('step_review',[image,video]),draft:{},video:true,E,I});assert.match(html,/Принять и создать видео/);assert.match(html,/data-step-id="i"/);assert.equal((html.match(/data-action="process-approve-step"/g)||[]).length,1);
 assert.equal(workflowStage(flow('running',[{...video,state:'running'}]),{video:true,source:true}).stage,4);
 assert.equal(workflowStage(flow('completed',[{...video,state:'completed'}]),{video:true}).complete,true);
 assert.doesNotMatch(workflowControls({w:flow('unknown',[{...video,state:'unknown'}]),draft:{},video:true,E,I}),/data-action="process-approve/);
});
test('photo editing needs a concrete change; a chosen style alone cannot satisfy that requirement',()=>{
 assert.match(photoOperationIssue(['edit'],''),/что убрать/);assert.match(photoOperationIssue(['stylize'],''),/Выберите стиль/);
 assert.equal(photoOperationIssue(['stylize'],'Стиль: Аниме'),'');assert.match(photoOperationIssue(['edit','stylize'],'Стиль: Аниме'),/что убрать/);
 assert.equal(photoOperationIssue(['edit','stylize'],'Убрать столб\nСтиль: Аниме'),'');assert.equal(photoOperationIssue(['restore','enhance','animate'],''),'');
});
test('main scenarios share an embedded action footer, retain assembly roles and hide duplicate plan approvals',()=>{
 for(const draft of [{video_intent:true},{assembly:true},{entry:'photo',photo_actions:['edit']}]){
  const html=processView({state,draft:{description:'',references:[],materials:[],...draft},E,I,money:String});
  assert.match(html,/scenario-workspace/);assert.match(html,/image-request-footer/);assert.equal((html.match(/id="description"/g)||[]).length,1);
  if(draft.video_intent)assert.match(html,/иллюстраци/i);
  if(draft.assembly){assert.match(html,/Куда вставить/);assert.match(html,/Кого добавить/);assert.doesNotMatch(html,/Добавить исходную фотографию/);}
  if(draft.entry==='photo'){assert.match(html,/Детализация \/ Upscale/);assert.match(html,/data-action="process-photo-start" disabled/);assert.match(html,/что убрать/);}
 }
 const w=flow('plan_review',[{id:'v',position:10,operation:'video',state:'waiting',title:'Animate',instruction:'Move'}]);
 const html=processView({state:{...state,workflows:[w]},draft:{workflow_id:'w',video_intent:true,references:[],materials:[]},E,I,money:String});
 assert.equal((html.match(/data-action="process-approve-plan"/g)||[]).length,1);assert.match(html,/Prepared scene/);assert.match(html,/Запустить обработку/);
});


test('video rework labels the action plainly and explains the revised-description checkpoint',()=>{
 const w=flow('step_review',[{id:'video',operation:'video',state:'review',input_id:'source',output_id:'clip',instruction:'Коты',duration:5}]);
 const html=processView({state:{...state,workflows:[w]},draft:{workflow_id:'w',feedback_open:true,workflow_comment:'Продли до 10 секунд'},E,I,money:String});
 assert.match(html,/data-action="process-redo">Переделать<\/button>/);assert.doesNotMatch(html,/рекомендуется/i);assert.match(html,/подготовим новое описание и длительность/);
});
