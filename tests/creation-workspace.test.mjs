import {test} from 'node:test';
import assert from 'node:assert/strict';
import {creationDefaults,creationParameters,creationWorkspace} from '../public/creation-workspace.js';
import {processView} from '../public/process-view.js';
const E=v=>String(v??''),I=()=>'',q={ready:true,estimate:10,policy:{allowed:{aspect_ratios:['1:1','4:3','16:9','9:16','3:4'],image_sizes:['1K','2K'],durations:[5,10],resolutions:['720p','1080p']},defaults:{aspect_ratios:'1:1',image_sizes:'2K',durations:10,resolutions:'1080p'}}};
const state={quotes:{image:q,image_edit:q,video:q,plan:q},jobs:[],assets:[],links:[],workflows:[],paid_enabled:true};

test('video template generation keeps the start frame and voice composer, then accepts the completed video into the template',()=>{
 const image={id:'cats',user_id:'admin',mime:'image/jpeg',url:'/media/cats',ratio:'4:3',title:'Три кота'};
 const render=(s,draft)=>creationWorkspace({state:s,draft,mode:'video',step:1,storyId:'video-story',E,I,money:String,jobsHTML:()=>'',creatingTemplate:true});
 const initial=render({...state,assets:[image]},{description:'',references:['cats']});
 assert.match(initial,/Стартовая картинка/);assert.match(initial,/data-voice-target="description"/);assert.match(initial,/data-action="review" disabled/);assert.doesNotMatch(initial,/id="template-form"/);
 const result={id:'clip',user_id:'admin',mime:'video/mp4',url:'/media/clip',title:'Коты разговаривают'};
 const ready=render({...state,assets:[image,result],links:[{story_id:'video-story',asset_id:'clip'}],jobs:[{id:'job',story_id:'video-story',asset_id:'clip',state:'completed'}]},{description:'Коты разговаривают',references:['cats'],creation_phase:'running',creation_job_id:'job'});
 assert.match(ready,/data-template-from-result="clip"/);assert.match(ready,/Принять в шаблон/);
});
test('creation defaults and selects use supported values and keep explicit choices',()=>{
 assert.deepEqual(creationDefaults(q),{ratio:'4:3',duration:5,image_size:'2K',resolution:'1080p'});assert.equal(creationDefaults(q,true).ratio,'4:3');
 const html=creationParameters({state,draft:{ratio:'9:16',duration:10,resolution:'1080p'},video:true,E});assert.match(html,/<option value="9:16" selected>/);assert.match(html,/<option value="10" selected>/);assert.ok(html.indexOf('value="4:3"')<html.indexOf('value="1:1"'));assert.match(html,/optgroup label="Другие форматы"/);assert.doesNotMatch(html,/generate_audio/);
 const limited={...q,policy:{allowed:{aspect_ratios:['1:1'],image_sizes:['2K']},defaults:{}}};assert.equal(creationDefaults(limited).ratio,'1:1');assert.equal(creationDefaults(limited).image_size,'2K');
 const large={...q,policy:{...q.policy,allowed:{...q.policy.allowed,image_sizes:['1K','2K','4K']}}};const largeState={...state,quotes:{image:large}};assert.match(creationParameters({state:largeState,draft:{image_size:'4K'},E}),/<option value="4K" selected>/);assert.equal(creationDefaults(large).image_size,'2K');
});
test('image workspace has a shared composer, compact controls, disabled empty launch and bottom progress',()=>{
 const html=creationWorkspace({state,draft:{description:'',references:[]},mode:'image',step:1,storyId:null,E,I,money:String,jobsHTML:()=>''});assert.match(html,/data-voice-target="description"/);assert.doesNotMatch(html,/SpeechKit|Аудио не сохраняется|Из библиотеки|Загрузить картинку/);assert.match(html,/data-action="review" disabled/);assert.ok(html.indexOf('id="description"')<html.indexOf('Параметры генерации'));assert.ok(html.indexOf('Этапы работы')<html.indexOf('Параметры генерации'));
});
test('video and composition show input before the composer with the same supported controls',()=>{
 const render=draft=>processView({state,draft,E,I,money:String});let html=render({video_intent:true,description:'',references:[],materials:[]});assert.ok(html.indexOf('Добавьте стартовую картинку')<html.indexOf('id="description"'));assert.match(html,/id="duration"/);assert.match(html,/id="resolution"/);assert.match(html,/Фантазия/);
 html=render({assembly:true,description:'',references:[],materials:[]});assert.match(html,/Куда вставить/);assert.match(html,/Кого добавить/);assert.ok(html.indexOf('scene-assembly')<html.indexOf('id="description"'));assert.doesNotMatch(html,/Это набор исходных материалов/);
});

test('completed generation offers acceptance or template use, and only explicit variant editing reopens paid launch',()=>{
 const a={id:'result',user_id:'u',title:'Поляна',mime:'image/jpeg',url:'/media/result'},completed={id:'job',story_id:'story',state:'completed',operation:'image',asset_id:'result'};
 const ready={...state,user:{role:'admin'},assets:[a],links:[{story_id:'story',asset_id:a.id}],jobs:[completed]};
 const render=(draft={},extra={})=>creationWorkspace({state:ready,draft:{description:'Поляна',references:[],...draft},mode:'image',step:3,storyId:'story',E,I,money:String,jobsHTML:()=>'',...extra});
 const html=render();assert.match(html,/Принять и завершить/);assert.match(html,/data-creation-action="variant"[^>]*>Переделать/);assert.match(html,/Создать видео/);assert.doesNotMatch(html,/data-creation-action="edit"|Сделать шаблоном|Фантазия|Ещё вариант/);assert.match(html,/data-creation-action="animate"/);assert.doesNotMatch(html,/data-action="generate"|data-action="review"/);
 const accepted=render({creation_phase:'accepted',creation_accepted_asset:a.id});assert.doesNotMatch(accepted,/Принять и завершить|data-action="generate"/);assert.match(accepted,/Результат принят/);
 const template=render({}, {creatingTemplate:true});assert.match(template,/Принять в шаблон/);assert.doesNotMatch(template,/Принять и завершить|data-action="generate"/);
 assert.match(render({creation_phase:'compose'}),/data-action="generate"/);
 const failed={...ready,jobs:[{id:'failed',story_id:'story',state:'failed',operation:'image'},completed]};
 const failure=render({creation_phase:'running',creation_job_id:'failed'},{state:failed});assert.doesNotMatch(failure,/Принять и завершить/);assert.match(failure,/data-action="generate"/);
});
