import {test} from 'node:test';
import assert from 'node:assert/strict';
import {imageNeedsExit,imageSignature,imageStage,imageIdeas} from '../public/image-creation.js';
import {creationWorkspace} from '../public/creation-workspace.js';
import {workItems} from '../public/work-gallery-data.js';
const E=v=>String(v??''),I=()=>'';
test('idea selection uses inline controls; untouched and reverted input exits silently, actual user edits require confirmation',()=>{
 const draft={description:'Template prompt',ratio:'4:3',style:'Photo',image_size:'4K'},baseline=imageSignature(draft);
 assert.equal(imageNeedsExit(draft,baseline,false),false);assert.equal(imageNeedsExit({...draft,description:'Prepared automatically'},baseline,false),false);assert.equal(imageNeedsExit({...draft,description:'User edit'},baseline,true),true);assert.equal(imageNeedsExit(draft,baseline,true),false);assert.equal(imageNeedsExit({...draft,image_size:'2K'},baseline,true),true);
 const html=imageIdeas([{id:'idea',type:'image',title:'Idea'},{id:'video',type:'video',title:'Video'}],{},E);assert.ok(html.indexOf('data-image-idea="new"')<html.indexOf('data-image-idea="idea"'));assert.doesNotMatch(html,/data-template=|video/);assert.match(html,/view=thumb/);
});
test('preparation and image execution have distinct working stages, changed description stays runnable, unknown output cannot be retried',()=>{
 const draft={creation_description_job:'p',creation_job_id:'i'};
 assert.deepEqual(imageStage({draft,jobs:[{id:'p',state:'processing'}],step:2}),{stage:2,label:'Готовим описание…',working:true});
 assert.equal(imageStage({draft:{...draft,creation_description_edited:true},jobs:[{id:'p',state:'completed'}],step:2}).label,'Описание изменено');
 assert.equal(imageStage({draft,jobs:[{id:'i',state:'processing'}],step:3}).stage,3);assert.equal(imageStage({draft,jobs:[{id:'i',state:'unknown'}],step:3}).blocked,true);
 assert.equal(imageStage({draft,jobs:[],step:3,review:true}).label,'Результат готов');
});
test('the same screen holds the sample, request and embedded steps; it never treats a template as a generated result',()=>{
 const q={ready:true,policy:{allowed:{aspect_ratios:['4:3'],image_sizes:['2K','4K']},defaults:{image_sizes:'2K'}}},state={user:{role:'user'},templates:[{id:'t',title:'Sample',type:'image'}],quotes:{image:q},assets:[],links:[],jobs:[],paid_enabled:true};
 const html=creationWorkspace({state,draft:{description:'Prompt',template_id:'t',creation_idea_title:'Sample',image_size:'4K'},mode:'image',step:1,storyId:null,E,I,money:String,jobsHTML:()=>''});
 assert.match(html,/Образец идеи · ваш результат может отличаться/);assert.match(html,/ничего не меняя в тексте/);assert.ok(html.indexOf('image-result-frame')<html.indexOf('class="image-ideas"'));assert.ok(html.indexOf('class="image-ideas"')<html.indexOf('id="description"'));assert.match(html,/image-request-footer/);assert.doesNotMatch(html,/data-template-use|Принять и завершить/);assert.match(html,/<option value="4K" selected>/);
});
test('explicitly abandoned text-only requests do not create work tiles, but a submitted image remains visible',()=>{
 const state={assets:[],stories:[{id:'s',title:'Discarded',draft:{creation_abandoned:true}}],jobs:[],workflows:[],links:[]};assert.equal(workItems(state).length,0);state.jobs.push({story_id:'s',operation:'image',state:'processing'});assert.equal(workItems(state).length,1);
});

test('compact preview information stays inside its toolbar and retains factual metadata',async()=>{
 const {templatePreview}=await import('../public/template-preview.js'),{photoPreview}=await import('../public/photo-workspace.js');
 const a={id:'a'.repeat(32),url:'/media/a',mime:'image/jpeg',title:'Sample',width:2400,height:1792,file_size:3000000};
 for(const html of [templatePreview(a,null,E,I,{overlay:true}),photoPreview({source:a,display:a,draft:{},E,I,overlay:true})]){
  assert.match(html,/preview-overlay/);assert.match(html,/material-info-popover/);assert.match(html,/<summary aria-label="Характеристики" title="Характеристики">ⓘ<\/summary>/);assert.match(html,/2400 × 1792 px/);
  assert.ok(html.indexOf('material-info-popover')>html.indexOf('role="toolbar"'));assert.equal((html.match(/material-info-popover/g)||[]).length,1);
 }
 assert.match(templatePreview(a,null,E,I),/material-info-popover/);
});
test('stable composition sizing keeps long template prompts compact until the user expands or dictates',async()=>{
 const {composer,growComposer}=await import('../public/composer.js');assert.match(composer({id:'description',label:'Idea',value:'long '.repeat(100),E,I,stable:true}),/data-stable-size="true"/);
 const previous=globalThis.getComputedStyle;globalThis.getComputedStyle=()=>({lineHeight:'21px',paddingTop:'12px',paddingBottom:'54px'});
 try{const field={matches:()=>true,dataset:{minRows:'3',stableSize:'true'},style:{},value:'long '.repeat(100),scrollHeight:900,clientHeight:131,scrollTop:0};growComposer(field);assert.equal(field.style.height,'131px');assert.equal(field.style.overflowY,'auto');growComposer(field,true);assert.equal(field.dataset.userSizing,'true');assert.equal(field.style.height,'236px');}finally{globalThis.getComputedStyle=previous;}
});


test('own idea appears both as a fixed reset and as a full carousel card',()=>{
 const html=imageIdeas([{id:'t',type:'image',title:'Idea'}],{},E);
 assert.equal((html.match(/data-image-idea="new"/g)||[]).length,2);assert.match(html,/image-own-card/);assert.match(html,/Готовые идеи →/);assert.doesNotMatch(html,/<b>\+<\/b>/);
});
test('editable image parameters belong to the request; plan mirrors targets beneath its nodes',()=>{
 const state={quotes:{image:{ready:true,policy:{allowed:{aspect_ratios:['4:3','1:1'],image_sizes:['2K','4K']},defaults:{}}}},jobs:[],assets:[],links:[],templates:[],paid_enabled:true};
 const html=creationWorkspace({state,draft:{description:'Лес',style:'Фотореализм',ratio:'4:3',image_size:'2K'},mode:'image',step:2,storyId:'s',E,I,money:String,jobsHTML:()=>''});
 const field=html.indexOf('id="description"'),params=html.indexOf('image-inline-parameters'),footer=html.indexOf('image-request-footer'),plan=html.indexOf('data-operation-plan=');
 assert.ok(field<params&&params<footer&&footer<plan);assert.equal((html.match(/id="ratio"/g)||[]).length,1);assert.ok(html.indexOf('operation-plan-nodes')<html.indexOf('Получим'));assert.match(html,/Фотореализм · 4:3 · 2K|Иллюстрация · 4:3 · 2K · Фотореализм/);
});
test('unusual reduced fractions never replace actual image dimensions in facts',async()=>{
 const {materialFacts}=await import('../public/material-info.js');
 const facts=materialFacts({ratio:'75:56',width:2400,height:1792,mime:'image/jpeg',file_size:2800000});
 assert.match(facts,/≈ 4:3/);assert.match(facts,/2400 × 1792 px/);assert.doesNotMatch(facts,/75:56/);
});
