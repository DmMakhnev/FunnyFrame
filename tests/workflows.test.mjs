import {parseCreativeBrief,creativeOptions,activeCreativeLibrary,CREATIVE_LIBRARY} from '../lib/creative-fantasy.mjs';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {parsePlan,normalizePlanSource} from '../lib/workflows.mjs';

let app,base,dir,cookie,source,plan,calls=[],mode='normal',releaseImage,releaseDirector,directorBrief;
const briefDefault={schema_version:1,title:'Кресло становится кораблём',intent:'Покой становится путешествием',anchors:['Силуэт кресла'],transformation:'Кресло складывается в бумажный корабль',development:['Обычное кресло','Бумага складывается','Корабль плывёт'],ending:'Корабль в море',constraints:['Узнаваемый первый кадр'],technique_ids:['t_fold','m_freedom'],baseline_motion:'Ветер шевелит ткань, вода движется после превращения'};
const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url));
const planDefault={normalized_request:'Восстановить фотографию и оживить воду',summary:'Подготовка картинки и анимация',steps:[{operation:'image_edit',title:'Восстановление фотографии',instruction:'Восстанови фотографию, сохрани внешность и детали.'},{operation:'video',title:'Оживление воды',instruction:'Мягкое движение воды, неподвижная камера.',duration:5}]};
async function transport(url,options){
  const b=options.body?JSON.parse(options.body):null;calls.push({url,method:options.method,body:b});
  if(b?.model==='qa-director'){if(mode==='director-timeout')throw new Error('Network timeout');if(mode==='delayed-director')await new Promise(resolve=>{releaseDirector=resolve;});return Response.json({choices:[{message:{content:JSON.stringify(directorBrief)}}],usage:{cost:0.2}});}
  if(b?.model==='qa-plan')return Response.json({choices:[{message:{content:JSON.stringify(plan)}}],usage:{cost:0.1}});
  if(mode==='delayed-image'&&url.endsWith('/chat/completions'))await new Promise(resolve=>{releaseImage=resolve;});
  if(mode==='echo-image'&&url.endsWith('/chat/completions'))return Response.json({choices:[{message:{images:[{image_url:{url:b.messages.at(-1).content.find(c=>c.type==='image_url').image_url.url}}]}}],usage:{cost:1.25}});
  if(url.endsWith('/chat/completions'))return Response.json({choices:[{message:{images:[{image_url:{url:'data:image/png;base64,'+image.toString('base64')}}]}}],usage:{cost:1.25}});
  if(options.method==='POST'&&url.endsWith('/videos')){if(mode==='timeout')throw new Error('Network timeout');if(mode==='reject')return Response.json({error:{message:'Rejected'}},{status:400});return Response.json({id:'workflow-video'});}
  if(url.includes('/content?'))return new Response(Buffer.from([0,0,0,20,...Buffer.from('ftypisom'),0,0,0,0]));
  return Response.json({status:'completed',usage:{cost:2.5}});
}
async function req(path,body,extra={}){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Cookie:cookie||'',...(body?{'Content-Type':'application/json'}:{}),...extra},body:body?JSON.stringify(body):undefined});const value=await r.json();return {status:r.status,value,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
const admin=(p,b)=>req('/api/admin/'+p,b);
const raw=id=>app.store.one('SELECT * FROM workflows WHERE id=?',id);
const publicFlow=id=>app.workflows.public(raw(id));
async function advance(id){app.workflows.stopped=false;try{await app.workflows.tick();}finally{app.workflows.stopped=true;}}
async function executeQueued(){for(const j of app.store.all("SELECT * FROM jobs WHERE state IN ('queued','processing')"))await app.jobs.execute(j);}
async function create(settings={},request='Восстанови фотографию и оживи воду'){return req('/api/workflows',{source_id:source,request,settings},{'Idempotency-Key':crypto.randomUUID()});}
async function finish(id){for(let i=0;i<20&&!['completed','failed','unknown'].includes(raw(id).state);i++){await executeQueued();await advance(id);}}
before(async()=>{
  dir=mkdtempSync(join(process.cwd(),'work','flows-test-'));app=createApp({directory:dir,transport});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;
  const setup=await req('/api/setup',{login:'flowadmin',password:'flow-test-password'});cookie=setup.cookie;
  for(const [operation,model,capabilities,estimate] of [['image_restore_color','qa-combined',['image_edit'],10],['plan','qa-plan',['vision'],1],['image','qa-image-generator',['image'],10],['image_edit','qa-image',['image_edit'],10],['image_restore','qa-image',['image_edit'],10],['image_color','qa-colorizer',['image_edit'],10],['video','tbc/mischief-1',['video'],100]]){
    const c=await admin('connection',{name:model,model,provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'qa-no-real-key',capabilities});assert.equal(c.status,200);assert.equal((await admin('assignment',{operation,connection_id:c.value.id,estimate,parameters:['image_restore','image_color','image_restore_color'].includes(operation)?{allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'}}:{}})).status,200);
  }
  await admin('settings',{pilot_budget:5000,paid_enabled:true});
  source=(await req('/api/upload',{data:image.toString('base64'),title:'Исходная фотография'})).value.id;
});
after(async()=>{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','flows-test-')));rmSync(dir,{recursive:true,force:true});});

test('planner accepts only executable image operations and a last video, without trying to repair by paid retries',()=>{
  assert.throws(()=>parsePlan('not json'),/нечитаемый/);assert.throws(()=>parsePlan(JSON.stringify({steps:[{operation:'shell',title:'x',instruction:'x'}]})),/неподдерживаемую/);
  assert.throws(()=>parsePlan(JSON.stringify({steps:[{operation:'video',title:'x',instruction:'x'},{operation:'image_edit',title:'x',instruction:'x'}]})),/последним/);
});

test('plan and intermediate approvals pause the chain; planned budget is reserved once and cancellation releases it',async()=>{
  plan=structuredClone(planDefault);calls=[];const created=await create();assert.equal(created.status,202);const id=created.value.id;
  const repeated=await req('/api/workflows',{source_id:source,request:'ignored'},{'Idempotency-Key':raw(id).idempotency});assert.equal(repeated.value.id,id);
  await executeQueued();await advance(id);let w=publicFlow(id);assert.equal(w.state,'plan_review');assert.equal(calls.length,1);
  assert.equal((await req('/api/workflows/'+id+'/approve-plan',{revision:w.revision-1})).status,409);
  assert.equal((await req('/api/workflows/'+id+'/approve-plan',{revision:w.revision})).status,200);w=publicFlow(id);assert.equal(w.reserved,110000);
  assert.equal((await req('/api/workflows/'+id+'/approve-plan',{revision:w.revision})).status,409);
  await advance(id);await executeQueued();await advance(id);w=publicFlow(id);assert.equal(w.state,'step_review');assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,0);assert.equal(w.steps[0].state,'review');
  const cancelled=await req('/api/workflows/'+id+'/cancel',{revision:w.revision});assert.equal(cancelled.status,200);assert.equal(raw(id).reserved,0);assert.equal(raw(id).state,'cancelled');
});

test('automatic chain preserves source, adds a free frame conversion only when required, retains every result and actual cost',async()=>{
  plan=structuredClone(planDefault);calls=[];const created=await create({approve_plan:false,approve_steps:false,show_intermediates:false});const id=created.value.id;await finish(id);const w=publicFlow(id);
  assert.equal(w.state,'completed');assert.equal(w.steps.length,3);assert.equal(w.steps[1].operation,'prepare_frame');assert.equal(w.steps[1].cost,0);
  assert.equal(w.steps[0].input_id,source);assert.equal(w.steps[1].input_id,w.steps[0].output_id);assert.equal(w.steps[2].input_id,w.steps[1].output_id);
  assert.equal(w.stats.confirmed,3850);assert.equal(w.reserved,0);assert.equal(w.stats.reserved,0);
  assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,1);assert.equal(calls.find(c=>c.url.endsWith('/videos')&&c.method==='POST').body.generate_audio,undefined);
  assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',source));assert.equal(app.store.all('SELECT * FROM story_assets WHERE story_id=?',w.story_id).length,4);
  globalThis.finishedFlow=id;
});

test('another final variant reuses its input frame, does not repeat restoration or planner and prevents duplicate branches',async()=>{
  const old=publicFlow(globalThis.finishedFlow),step=old.steps.at(-1);calls=[];const idem=crypto.randomUUID();
  const response=await req('/api/workflows/'+old.id+'/revise',{revision:old.revision,step_id:step.id},{'Idempotency-Key':idem});assert.equal(response.status,202);const id=response.value.id;assert.equal(response.value.source_id,step.input_id);
  const repeated=await req('/api/workflows/'+old.id+'/revise',{revision:old.revision,step_id:step.id},{'Idempotency-Key':idem});assert.equal(repeated.value.id,id);
  await finish(id);assert.equal(raw(id).state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,0);assert.equal(calls.filter(c=>c.url.endsWith('/chat/completions')).length,0);assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

test('a planner failure cannot start downstream paid requests; missing source and cross-owner calls fail before billing',async()=>{
  calls=[];plan={steps:[{operation:'unknown',title:'x',instruction:'x'}]};const r=await create({approve_plan:false,approve_steps:false});await finish(r.value.id);assert.equal(raw(r.value.id).state,'failed');assert.equal(calls.length,1);
  assert.equal((await req('/api/workflows',{source_id:'missing',request:'test'},{'Idempotency-Key':crypto.randomUUID()})).status,404);
  const user={id:'someone-else'};assert.throws(()=>app.workflows.own(user.id,r.value.id),/не найдена/);
});

test('uncertain video POST stops dependent work, retains reservation and cannot be paid again before reconciliation',async()=>{
  plan={steps:[{operation:'video',title:'Оживление',instruction:'Небольшое естественное движение.',duration:5}]};mode='timeout';calls=[];const r=await create({approve_plan:false,approve_steps:false});await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'unknown');assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,1);
  const retry=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retry.status,409);assert.equal(w.reserved,0);assert.ok(w.stats.reserved>0);mode='normal';
});

test('plan can be refined before execution and a comment only replans the remaining work',async()=>{
  plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);let w=publicFlow(r.value.id);assert.equal(w.state,'plan_review');
  const child=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,comment:'Сохрани исходные цвета, оживи только воду.'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(child.status,202);assert.equal(child.value.source_id,source);assert.equal(raw(w.id).state,'superseded');
  await executeQueued();await advance(child.value.id);w=publicFlow(child.value.id);assert.equal(w.state,'plan_review');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,2);assert.equal(calls.filter(c=>c.body?.model==='qa-image').length,0);assert.equal((await req('/api/workflows/'+w.id+'/cancel',{revision:w.revision})).status,200);
});

test('a static-only wish ends with an image and does not start video when previews are hidden',async()=>{
  plan={steps:[{operation:'image_edit',title:'Восстановление',instruction:'Восстанови исходную фотографию.'}]};calls=[];const r=await create({approve_plan:false,approve_steps:false,show_intermediates:false},'Восстанови фотографию');await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'completed');assert.equal(w.steps.length,1);assert.ok(w.steps[0].output_id);assert.equal(calls.filter(c=>c.url.endsWith('/videos')).length,0);assert.equal(w.settings.show_intermediates,false);
});

test('an intermediate repeat starts at the reviewed image and keeps its video suffix',async()=>{
  plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);let w=publicFlow(r.value.id);await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});await advance(w.id);await executeQueued();await advance(w.id);w=publicFlow(w.id);assert.equal(w.state,'step_review');const child=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(child.status,202);assert.equal(child.value.source_id,source);assert.deepEqual(child.value.steps.map(s=>s.operation),['image_edit','video']);assert.equal(raw(w.id).reserved,0);assert.equal(raw(w.id).state,'superseded');await req('/api/workflows/'+child.value.id+'/cancel',{revision:child.value.revision});
});

test('a reviewed plan can be accepted after removing the global cap without paying for planning again',async()=>{
  plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);const w=publicFlow(r.value.id),before=calls.length;
  await admin('settings',{pilot_budget:0,paid_enabled:true});const blocked=await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});assert.equal(blocked.status,409);assert.match(blocked.value.error,/Общий лимит мастерской/);assert.match(blocked.value.error,/всего плана/);assert.equal(raw(w.id).state,'plan_review');assert.equal(raw(w.id).reserved,0);
  await admin('settings',{pilot_budget:null,paid_enabled:true});const approved=await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});assert.equal(approved.status,200);assert.equal(approved.value.reserved,110000);assert.equal(calls.length,before);await req('/api/workflows/'+w.id+'/cancel',{revision:approved.value.revision});
});

test('regenerating a reviewed image with a comment retains animation exactly and does not call the planner again',async()=>{
  plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);let w=publicFlow(r.value.id);await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});await advance(w.id);await executeQueued();await advance(w.id);w=publicFlow(w.id);
  const originalVideo=app.workflows.steps(w.id).find(s=>s.operation==='video'),before=calls.length,idem=crypto.randomUUID();
  const child=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,comment:'Не меняй глаза. Сделай стол ниже.',revision_mode:'regenerate'},{'Idempotency-Key':idem});assert.equal(child.status,202);assert.equal(child.value.source_id,source);assert.equal(child.value.request,w.request);assert.equal(calls.length,before);assert.equal(child.value.planner_job_id,null);assert.deepEqual(child.value.steps.map(s=>s.operation),['image_edit','video']);
  assert.equal(app.workflows.steps(child.value.id)[1].instruction,originalVideo.instruction);assert.match(child.value.steps[0].instruction,/Восстанови фотографию/);assert.match(child.value.steps[0].instruction,/Сделай стол ниже/);
  const duplicate=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,comment:'Другое замечание',revision_mode:'regenerate'},{'Idempotency-Key':idem});assert.equal(duplicate.value.id,child.value.id);
  const refined=await req('/api/workflows/'+child.value.id+'/revise',{revision:child.value.revision,comment:'И сохрани размер лица.'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(refined.status,202);assert.equal(refined.value.planner_job_id,null);assert.equal(app.workflows.steps(refined.value.id)[1].instruction,originalVideo.instruction);assert.match(refined.value.steps[0].instruction,/Сделай стол ниже/);assert.match(refined.value.steps[0].instruction,/сохрани размер лица/);
  let current=refined.value;
  for(let i=0;i<30&&current.state!=='completed';i++){
    if(current.state==='plan_review')await req('/api/workflows/'+current.id+'/approve-plan',{revision:current.revision});
    if(current.state==='step_review')await req('/api/workflows/'+current.id+'/approve-step',{revision:current.revision,step_id:current.steps.find(s=>s.state==='review').id});
    await advance(current.id);await executeQueued();await advance(current.id);current=publicFlow(current.id);
  }
  assert.equal(current.state,'completed');assert.ok(current.steps.find(s=>s.operation==='video').output_id);assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,1);
});

test('editing a result uses the generated image and keeps later animation and its duration',async()=>{
  plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);let w=publicFlow(r.value.id);await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});await advance(w.id);await executeQueued();await advance(w.id);w=publicFlow(w.id);
  const originalVideo=app.workflows.steps(w.id)[1],output=w.steps[0].output_id,before=calls.length;
  const empty=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,revision_mode:'edit_result'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(empty.status,400);assert.equal(raw(w.id).state,'step_review');
  const child=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,revision_mode:'edit_result',comment:'Измени только цвет рубашки.'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(child.status,202);assert.equal(child.value.source_id,output);assert.equal(calls.length,before);assert.equal(app.workflows.steps(child.value.id)[1].instruction,originalVideo.instruction);assert.equal(child.value.steps[1].duration,5);
  const spec=JSON.parse(child.value.steps[0].instruction);assert.equal(spec.mode,'edit_result');assert.equal(spec.requested_changes,'Измени только цвет рубашки.');
  await req('/api/workflows/'+child.value.id+'/approve-plan',{revision:child.value.revision});await advance(child.value.id);await executeQueued();await advance(child.value.id);const current=publicFlow(child.value.id),job=app.store.one('SELECT payload FROM jobs WHERE id=?',current.steps[0].job_id);assert.equal(JSON.parse(job.payload).references[0].id,output);assert.equal(current.state,'step_review');assert.equal(current.steps[1].state,'waiting');const redo=await req('/api/workflows/'+current.id+'/revise',{revision:current.revision,revision_mode:'regenerate'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(redo.status,202);assert.equal(redo.value.source_id,source);assert.match(redo.value.steps[0].instruction,/Измени только цвет рубашки/);assert.ok(!redo.value.steps[0].instruction.startsWith('{'));assert.equal(app.workflows.steps(redo.value.id)[1].instruction,originalVideo.instruction);await req('/api/workflows/'+redo.value.id+'/cancel',{revision:redo.value.revision});
});

test('additional materials keep labels and roles, reach image edits, and never become extra video frames',async()=>{
  const material=(await req('/api/upload',{data:image.toString('base64'),title:'Гостиная'})).value.id;
  plan={summary:'Новый фон и анимация',material_roles:[{id:material,role:'setting'}],steps:[{operation:'image_edit',title:'Новый фон',instruction:'Основную картинку сохрани, фон возьми из Материала 1 — Гостиная.',material_ids:[material]},{operation:'video',title:'Движение',instruction:'Лёгкое движение',duration:5}]};calls=[];
  const created=await req('/api/workflows',{source_id:source,request:'Замени фон и оживи',materials:[{id:material,role:'auto'}],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);await finish(created.value.id);const w=publicFlow(created.value.id);assert.equal(w.state,'completed');assert.equal(w.materials[0].inferred_role,'setting');assert.equal(w.materials[0].label,'Материал 1 — Гостиная');
  const planner=calls.find(c=>c.body?.model==='qa-plan');assert.equal(planner.body.messages[1].content.filter(x=>x.type==='image_url').length,2);
  const edit=app.store.one('SELECT payload FROM jobs WHERE id=?',w.steps.find(s=>s.operation==='image_edit').job_id);const p=JSON.parse(edit.payload);assert.deepEqual(p.references.map(r=>r.id),[source,material]);assert.equal(p.references[1].role,'setting');assert.equal(p.references[1].label,'Материал 1 — Гостиная');
  const video=calls.find(c=>c.method==='POST'&&c.url.endsWith('/videos'));assert.equal(video.body.frame_images.length,1);
});

test('new scenes can start from text with references and produce an image before video',async()=>{
  plan={steps:[{operation:'image',title:'Сборка сцены',instruction:'Создай сцену с этим героем.'},{operation:'video',title:'Оживление',instruction:'Пусть герой моргнёт.',duration:5}]};calls=[];
  const created=await req('/api/workflows',{request:'Персонаж из материала на берегу, оживи',materials:[{id:source,role:'character'}],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);assert.equal(created.value.source_id,'');await finish(created.value.id);const w=publicFlow(created.value.id);assert.equal(w.state,'completed');assert.equal(w.steps[0].operation,'image');assert.ok(w.steps[0].output_id);const p=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.steps[0].job_id).payload);assert.equal(p.references[0].id,source);assert.equal(p.references[0].role,'character');
});

test('a finished scene is a new image boundary and does not inherit its completed animation',async()=>{
 const parent=publicFlow(globalThis.finishedFlow),accepted=parent.steps.find(s=>s.operation==='image_edit').output_id,oldVideo=app.workflows.steps(parent.id).find(s=>s.operation==='video');plan={steps:[{operation:'image_edit',title:'Заменить фон',instruction:'Поменяй только фон.'}]};calls=[];
 const child=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,request:'Поменяй фон на морской'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(child.status,202);assert.equal(child.value.source_id,accepted);await finish(child.value.id);const w=publicFlow(child.value.id);
 assert.equal(w.state,'completed');assert.equal(w.steps.length,1);assert.equal(w.steps[0].operation,'image_edit');assert.equal(raw(parent.id).state,'completed');assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',parent.steps.at(-1).output_id));
 const planner=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload);assert.match(planner.additional_prompt,/continuation/);assert.ok(!planner.additional_prompt.includes(JSON.parse(oldVideo.instruction).text));assert.equal(calls.filter(c=>c.url.endsWith('/videos')).length,0);
});

test('materials are validated before billing and planner cannot reference a missing attachment',async()=>{
  const before=calls.length;assert.equal((await req('/api/workflows',{source_id:source,request:'test',materials:[{id:'missing'}]},{'Idempotency-Key':crypto.randomUUID()})).status,404);assert.equal(calls.length,before);
  assert.equal((await req('/api/workflows',{source_id:source,request:'test',materials:Array.from({length:6},()=>({id:source}))},{'Idempotency-Key':crypto.randomUUID()})).status,400);
  plan={steps:[{operation:'image_edit',title:'Правка',instruction:'Измени фон',material_ids:['missing']}]};calls=[];const r=await create({approve_plan:false,approve_steps:false});await finish(r.value.id);assert.equal(raw(r.value.id).state,'failed');assert.equal(calls.length,1);
});

test('private materials are rejected before the planner and do not leak through labels',async()=>{
  const aid=(await req('/api/upload',{data:image.toString('base64'),title:'Закрытый материал'})).value.id;
  app.store.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)','private-material-owner','private-material-owner','unused-test-password',new Date().toISOString());app.store.run('UPDATE assets SET user_id=? WHERE id=?','private-material-owner',aid);
  const before=calls.length;const result=await req('/api/workflows',{source_id:source,request:'Используй материал',materials:[{id:aid,role:'character'}]},{'Idempotency-Key':crypto.randomUUID()});assert.equal(result.status,404);assert.equal(calls.length,before);
});

test('a text-only character request uses the character prompt and saves a character without an uploaded source',async()=>{
 const imageAssignment=app.jobs.quote('image');
 await admin('assignment',{operation:'character',connection_id:imageAssignment.connection_id,estimate:10,system_prompt:'Нейтральный референс персонажа. Сохрани описание пользователя.',parameters:{}});
 plan={summary:'Новый персонаж',steps:[{operation:'character',title:'Новый герой',instruction:'Рыжий лисёнок на нейтральном фоне.'}]};calls=[];
 const r=await req('/api/workflows',{request:'Создай нового персонажа: рыжего лисёнка',settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});
 assert.equal(r.status,202);await finish(r.value.id);const w=publicFlow(r.value.id);
 assert.equal(w.source_id,'');assert.equal(w.state,'completed');assert.equal(w.steps[0].operation,'character');assert.equal(w.steps[0].input_id,null);
 assert.equal(app.store.one('SELECT kind FROM assets WHERE id=?',w.steps[0].output_id).kind,'character');
 const planning=calls.find(c=>c.body?.model==='qa-plan');assert.ok(planning);assert.ok(JSON.stringify(planning.body).includes('has_source'));
 const generation=calls.find(c=>c.body?.model==='qa-image-generator');assert.match(JSON.stringify(generation.body),/Нейтральный референс персонажа/);
 const retry=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,step_id:w.steps[0].id,revision_mode:'regenerate',comment:'Более пушистый хвост'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retry.status,202);await finish(retry.value.id);assert.equal(publicFlow(retry.value.id).state,'completed');
});

test('dream experiment uses its editable planner and retains original image and independent results',async()=>{
 const assignment=app.jobs.quote('plan');await admin('assignment',{operation:'plan_dream',connection_id:assignment.connection_id,estimate:1,system_prompt:'Специальный промпт сна',parameters:{}});
 plan={summary:'Сон',steps:[{operation:'image_edit',title:'Невесомость',instruction:'Листья парят, дом неизменен.'}]};calls=[];
 const body={source_id:source,request:'Пусть листья парят',dream:{intensity:'gentle',theme:'floating',animate:false},settings:{approve_plan:false,approve_steps:false}};
 const idem=crypto.randomUUID(),r=await req('/api/workflows',body,{'Idempotency-Key':idem});assert.equal(r.status,202);await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'completed');assert.equal(w.context.experiment.origin_id,source);assert.equal(w.steps.length,1);
 const planner=app.store.one('SELECT operation,payload FROM jobs WHERE id=?',w.planner_job_id);assert.equal(planner.operation,'plan_dream');assert.match(planner.payload,/Специальный промпт сна/);assert.match(planner.payload,/floating/);assert.equal(calls.find(c=>c.body?.model==='qa-plan').body.messages[1].content.filter(c=>c.type==='image_url').length,1);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',source));
 assert.equal((await req('/api/workflows',body,{'Idempotency-Key':idem})).value.id,w.id);
 const before=calls.length;const chain=await req('/api/workflows',{...body,source_id:w.steps[0].output_id},{'Idempotency-Key':crypto.randomUUID()});assert.equal(chain.status,409);assert.equal(calls.length,before);
 const invalid=await req('/api/workflows',{...body,dream:{...body.dream,intensity:'maximum'}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(invalid.status,400);
 const missing=await req('/api/workflows',{...body,source_id:''},{'Idempotency-Key':crypto.randomUUID()});assert.equal(missing.status,400);
 const develop=await req('/api/workflows/'+w.id+'/develop',{revision:w.revision,request:'Добавь ещё сюра'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(develop.status,409);
});

test('dream rejects extra paid stages and transforms the original in a single video',async()=>{
 plan={steps:[{operation:'image_edit',title:'Сон',instruction:'Измени фон.'},{operation:'image_edit',title:'Лишний этап',instruction:'Снова измени фон.'}]};calls=[];
 const make=()=>req('/api/workflows',{source_id:source,request:'Сон',dream:{intensity:'vivid',theme:'auto',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});
 const rejected=await make();await finish(rejected.value.id);assert.equal(raw(rejected.value.id).state,'failed');assert.equal(calls.length,1);
 plan={steps:[{operation:'video',title:'Анимация сна',instruction:'Сначала обычный лес, затем листья сворачиваются и исчезают.',duration:5}]};calls=[];const r=await make();await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'completed');assert.equal(w.steps.filter(s=>s.operation==='video').length,1);assert.equal(calls.filter(c=>c.url.endsWith('/videos')&&c.method==='POST').length,1);assert.equal(w.steps.filter(s=>s.operation==='image_edit').length,0);assert.equal(calls.filter(c=>c.body?.model==='qa-image').length,0);assert.equal(w.context.experiment.animation_mode,'from_source');
});


test('planner ignores null duration on images and accepts 30 seconds for a video',()=>{
 const parsed=parsePlan(JSON.stringify({steps:[{operation:'image_edit',title:'Фото',instruction:'Исправь',duration:null},{operation:'video',title:'Видео',instruction:'Оживи',duration:'30'}]}));
 assert.equal(parsed.steps[0].duration,undefined);assert.equal(parsed.steps[1].duration,30);
 assert.throws(()=>parsePlan(JSON.stringify({steps:[{operation:'video',title:'Видео',instruction:'Оживи',duration:3.5}]})),/длительность/);
});

test('cancel before provider submission releases costs and prevents the planner from being sent',async()=>{
 calls=[];const r=await create();const cancelled=await req('/api/workflows/'+r.value.id+'/cancel',{revision:0});assert.equal(cancelled.status,200);
 await executeQueued();await advance(r.value.id);assert.equal(raw(r.value.id).state,'cancelled');assert.equal(calls.length,0);
 const j=app.store.one('SELECT state,cost FROM jobs WHERE id=?',raw(r.value.id).planner_job_id);assert.equal(j.state,'cancelled');assert.equal(j.cost,0);
});

test('cancel while a paid image is in flight saves its late result and never launches animation',async()=>{
 plan=structuredClone(planDefault);mode='normal';calls=[];const r=await create({approve_plan:false,approve_steps:false});await executeQueued();await advance(r.value.id);await advance(r.value.id);
 let w=publicFlow(r.value.id);assert.equal(w.state,'running');const job=app.store.one('SELECT * FROM jobs WHERE id=?',w.steps[0].job_id);
 mode='delayed-image';releaseImage=undefined;const pending=app.jobs.execute(job);while(!releaseImage)await new Promise(resolve=>setImmediate(resolve));
 const stop=await req('/api/workflows/'+w.id+'/cancel',{revision:0});assert.equal(stop.status,200);assert.equal(stop.value.state,'cancelled');assert.equal(raw(w.id).reserved,0);
 releaseImage();await pending;mode='normal';await advance(w.id);w=publicFlow(w.id);
 assert.equal(w.state,'cancelled');assert.ok(w.steps[0].output_id);assert.equal(w.steps[0].state,'completed');assert.equal(w.steps[1].state,'cancelled');assert.equal(calls.filter(c=>c.url.endsWith('/videos')).length,0);
 assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',w.steps[0].output_id));
});

test('strong deformation and morphing are available as one dream experiment',async()=>{
 plan={steps:[{operation:'image_edit',title:'Текучие формы',instruction:'Края предметов плавятся, лицо остаётся узнаваемым.'}]};calls=[];
 const r=await req('/api/workflows',{source_id:source,request:'Сильная деформация',dream:{intensity:'strong',theme:'morphing',animate:false},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'completed');assert.equal(w.context.experiment.intensity,'strong');assert.equal(w.context.experiment.theme,'morphing');assert.equal(w.steps.length,1);
 const job=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload);assert.equal(JSON.parse(job.additional_prompt).dream.intensity,'strong');
});


test('continuation uses a selected stage and keeps old instructions separate from the new request',async()=>{
 const parent=publicFlow(globalThis.finishedFlow),selected=parent.steps.find(s=>s.operation==='image_edit').output_id;
 plan={result_kind:'image',steps:[{operation:'image_edit',title:'Новая правка',instruction:'Измени только небо.'}]};calls=[];
 const r=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,source_id:selected,request:'Измени только небо'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);await finish(r.value.id);
 const w=publicFlow(r.value.id);assert.equal(w.source_id,selected);assert.equal(w.request,'Измени только небо');assert.equal(w.parent_id,parent.id);
 const p=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload),ctx=JSON.parse(p.additional_prompt).revision_context.continuation;
 assert.equal(p.description,'Измени только небо');assert.equal(ctx.selected_source.id,selected);assert.equal(ctx.source_is_current,true);assert.equal(ctx.completed_operations,undefined);assert.equal(ctx.original_request,undefined);
 plan={result_kind:'image',steps:[{operation:'image_edit',title:'Правка исходника',instruction:'Измени только небо.'}]};
 const earlier=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,source_id:parent.source_id,request:'Измени небо'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(earlier.status,202);
 const context=publicFlow(earlier.value.id).context.continuation;assert.equal(context.completed_operations.length,0);assert.equal(earlier.value.source_id,parent.source_id);await finish(earlier.value.id);
 const before=calls.length;const invalid=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,source_id:parent.steps.at(-1).output_id,request:'test'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(invalid.status,400);assert.equal(calls.length,before);
});

test('dream from a finished scene starts from its selected illustration and sends only a video request',async()=>{
 const parent=publicFlow(globalThis.finishedFlow),selected=parent.steps.find(s=>s.operation==='image_edit').output_id;
 plan={steps:[{operation:'video',title:'Исчезновение',instruction:'Предмет сворачивается и исчезает.',duration:5}]};calls=[];
 const r=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,source_id:selected,request:'Пусть предмет свернётся и исчезнет',dream:{intensity:'vivid',theme:'disappearing',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);await finish(r.value.id);const w=publicFlow(r.value.id);
 assert.equal(w.state,'completed');assert.equal(w.source_id,selected);assert.equal(w.request,'Пусть предмет свернётся и исчезнет');assert.equal(w.context.experiment.animation_mode,'from_source');assert.equal(w.context.continuation.animation,undefined);
 assert.equal(w.steps.filter(s=>s.operation==='video').length,1);assert.equal(w.steps.filter(s=>s.operation==='image_edit').length,0);assert.equal(calls.filter(c=>c.body?.model==='qa-image').length,0);
 const planner=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload);assert.equal(planner.references[0].id,selected);assert.equal(JSON.parse(planner.additional_prompt).user_request,'Пусть предмет свернётся и исчезнет');
});

test('already created legacy dream plans retain their two-stage contract',async()=>{
 plan={steps:[{operation:'image_edit',title:'Старая подготовка',instruction:'Измени форму дерева.'},{operation:'video',title:'Старая анимация',instruction:'Оживи изменённый кадр.',duration:5}]};calls=[];
 const r=await req('/api/workflows',{source_id:source,request:'Старый эксперимент',dream:{intensity:'gentle',theme:'auto',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});
 const context=JSON.parse(raw(r.value.id).context);delete context.experiment.animation_mode;app.store.run('UPDATE workflows SET context=? WHERE id=?',JSON.stringify(context),r.value.id);
 await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'completed');assert.equal(w.steps.filter(s=>s.operation==='image_edit').length,1);assert.equal(w.steps.filter(s=>s.operation==='video').length,1);
});

test('format preparation is automatic even when real intermediate results require approval',async()=>{
 plan=structuredClone(planDefault);calls=[];const r=await create({approve_plan:false,approve_steps:true});await executeQueued();await advance(r.value.id);await advance(r.value.id);await executeQueued();await advance(r.value.id);
 let w=publicFlow(r.value.id);assert.equal(w.state,'step_review');assert.equal(w.steps[0].operation,'image_edit');
 await req('/api/workflows/'+w.id+'/approve-step',{revision:w.revision,step_id:w.steps[0].id});
 await advance(w.id);await advance(w.id);w=publicFlow(w.id);
 const frame=w.steps.find(s=>s.operation==='prepare_frame');assert.ok(frame);assert.equal(frame.state,'completed');assert.equal(frame.cost,0);assert.equal(w.state,'ready');
 await advance(w.id);await executeQueued();await executeQueued();await advance(w.id);w=publicFlow(w.id);assert.equal(w.state,'step_review');assert.equal(w.steps.find(s=>s.state==='review').operation,'video');
 await req('/api/workflows/'+w.id+'/approve-step',{revision:w.revision,step_id:w.steps.find(s=>s.operation==='video').id});await advance(w.id);assert.equal(raw(w.id).state,'completed');
 // Emulate a paused technical review created by the previous release.
 app.store.run("UPDATE workflow_steps SET state='review' WHERE id=?",frame.id);app.store.run("UPDATE workflows SET state='step_review',review_started=? WHERE id=?",new Date().toISOString(),w.id);
 app.workflows.resumeTechnicalReviews();assert.equal(raw(w.id).state,'ready');assert.equal(app.workflows.steps(w.id).find(s=>s.id===frame.id).state,'completed');await advance(w.id);assert.equal(raw(w.id).state,'completed');
});

test('fantasy accepts an empty wish, uses its own prompt, and new fantasies start from the same original with prior ideas',async()=>{
 const assigned=app.jobs.quote('plan');await admin('assignment',{operation:'plan_fantasy',connection_id:assigned.connection_id,estimate:1,system_prompt:'Фантазия: разрешены радикальные превращения героя.',parameters:{}});
 plan={summary:'Кресло превращается в бумажный корабль',steps:[{operation:'video',title:'Фантазия',instruction:'Фантазия: кресло складывается в корабль.',duration:5}]};calls=[];
 const r=await req('/api/workflows',{source_id:source,request:'',dream:{mode:'fantasy',intensity:'strong',theme:'auto',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);await finish(r.value.id);const first=publicFlow(r.value.id);assert.equal(first.state,'completed');assert.equal(first.request,'Фантазия');assert.equal(first.context.experiment.mode,'fantasy');
 const job=app.store.one('SELECT operation,payload FROM jobs WHERE id=?',first.planner_job_id);assert.equal(job.operation,'plan_fantasy');const payload=JSON.parse(job.payload);assert.match(payload.system_prompt,/радикальные превращения/);assert.equal(payload.references[0].id,source);
 assert.equal(calls.find(c=>c.body?.model==='qa-plan').body.messages[1].content.filter(c=>c.type==='image_url').length,1);
 plan={summary:'Герой становится облаком над лугом',steps:[{operation:'video',title:'Новая фантазия',instruction:'Фантазия: герой плавно превращается в облако.',duration:5}]};calls=[];
 const repeated=await req('/api/workflows/'+first.id+'/develop',{revision:first.revision,dream:{mode:'fantasy',intensity:'strong',theme:'auto',animate:true}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(repeated.status,202);await finish(repeated.value.id);const second=publicFlow(repeated.value.id);assert.equal(second.state,'completed');assert.equal(second.source_id,source);assert.equal(second.parent_id,first.id);
 const ctx=JSON.parse(JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',second.planner_job_id).payload).additional_prompt);assert.ok(ctx.previous_ideas.some(p=>p.id===first.id&&p.idea.includes('корабль')));assert.equal(ctx.fantasy.mode,'fantasy');
 assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',first.steps.at(-1).output_id));assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',second.steps.at(-1).output_id));assert.deepEqual(app.workflows.fantasyIdeas('another-owner',source),[]);
 const before=calls.length;assert.equal((await req('/api/workflows/'+first.id+'/develop',{revision:first.revision,source_id:first.steps.at(-1).output_id,dream:{mode:'fantasy',intensity:'strong',theme:'auto',animate:true}},{'Idempotency-Key':crypto.randomUUID()})).status,400);assert.equal(calls.length,before);
 plan={summary:'Сон по пожеланию',steps:[{operation:'video',title:'Пожелание',instruction:'Фантазия: герой становится бабочкой.',duration:5}]};const hinted=await req('/api/workflows',{source_id:source,request:'Пусть герой станет бабочкой',dream:{mode:'fantasy',intensity:'strong',theme:'auto',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(hinted.status,202);assert.equal(hinted.value.request,'Пусть герой станет бабочкой');await finish(hinted.value.id);
});

test('library source inherits completed work and an overbroad first-frame plan is recoverable without paying for prep',async()=>{
 const parent=publicFlow(globalThis.finishedFlow),selected=parent.steps.find(s=>s.operation==='image_edit').output_id;
 plan={summary:'Повторная реставрация и оживление',steps:[{operation:'image_edit',title:'Реставрация и цвет',instruction:'Снова исправь фото.'},{operation:'video',title:'Исчезновение окружающих',instruction:'Все, кроме центрального, по одному поворачиваются и исчезают. Центральный удивляется, улыбается, камера приближается.',duration:5}]};calls=[];
 const r=await req('/api/workflows',{source_id:selected,request:'Реставрация и цвет. Затем исчезновение окружающих',dream:{intensity:'vivid',theme:'auto',animate:true},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);
 await executeQueued();await advance(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'plan_review');assert.equal(w.steps.length,1);assert.equal(w.steps[0].operation,'video');assert.equal(w.steps[0].duration,5);assert.equal(calls.length,1);assert.equal(w.context.plan_adjustment.skipped_steps[0].title,'Реставрация и цвет');
 const payload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload),ctx=JSON.parse(payload.additional_prompt);
 assert.equal(ctx.revision_context.continuation.inferred_from_material,true);assert.equal(ctx.revision_context.continuation.source_is_current,true);assert.equal(ctx.revision_context.continuation.completed_operations,undefined);assert.deepEqual(ctx.available_operations.map(op=>op.operation),['video']);
 await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision});await finish(w.id);const done=publicFlow(w.id);assert.equal(done.state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-image').length,0);assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,1);assert.match(done.steps.find(s=>s.operation==='video').instruction,/камера приближается/);
 assert.equal(app.workflows.sourceHistory('another-user',selected),null);
});


test('new edits never transmit archived requests, reference descriptions or completed movement prompts',async()=>{
 const parent=publicFlow(globalThis.finishedFlow),selected=parent.steps.find(s=>s.operation==='image_edit').output_id;
 const oldAsset=app.store.one('SELECT title,description FROM assets WHERE id=?',selected),oldJob=app.store.one('SELECT * FROM jobs WHERE id=?',parent.steps[0].job_id),marker='АРХИВНЫЙ_ПРОМПТ_УДАЛИ_СТАРЫЕ_ДЕТАЛИ';
 app.store.run('UPDATE assets SET title=?,description=? WHERE id=?',marker,marker,selected);calls=[];plan={result_kind:'image',steps:[{operation:'image_edit',title:'Новая версия',instruction:'Добавь красный шар.'}]};
 try{
 const r=await req('/api/workflows/'+parent.id+'/develop',{revision:parent.revision,source_id:selected,request:'Добавь красный шар'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(r.status,202);await finish(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.steps.length,1);
 assert.ok(!JSON.stringify(calls).includes(marker));assert.ok(!JSON.stringify(calls).includes(parent.request));
 const planner=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload);assert.equal(planner.references[0].description,undefined);assert.equal(planner.references[0].title,'Выбранная стартовая иллюстрация');assert.equal(JSON.parse(planner.additional_prompt).revision_context.continuation.original_request,undefined);
 assert.deepEqual(app.store.one('SELECT * FROM jobs WHERE id=?',oldJob.id),oldJob);
 const second=await req('/api/workflows',{source_id:w.steps[0].output_id,request:'Сделай шар синим',settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(second.status,202);await finish(second.value.id);
 const secondPayload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',second.value.planner_job_id).payload);assert.ok(!secondPayload.additional_prompt.includes('Добавь красный шар'));assert.equal(secondPayload.references[0].description,undefined);
 }finally{app.store.run('UPDATE assets SET title=?,description=? WHERE id=?',oldAsset.title,oldAsset.description,selected);}
});

const creative={mode:'controlled_fantasy_v1',controls:{freedom:80,connection:70,humor:15,grotesque:20},animate:true,duration_request:5};
async function setupDirector(){mode='normal';directorBrief=structuredClone(briefDefault);const c=await admin('connection',{name:'qa-director',model:'qa-director',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'fake-director-key',capabilities:['vision']});assert.equal(c.status,200);await admin('assignment',{operation:'direct_fantasy',connection_id:c.value.id,estimate:1,parameters:{feature_enabled:true}});plan={summary:'Кресло в корабль',steps:[{operation:'video',title:'Превращение',instruction:'Фантазия: кресло складывается в корабль',duration:5}]};calls=[];}
const newFantasy=(extra={},idem=crypto.randomUUID())=>req('/api/workflows',{source_id:source,request:'',creative,settings:{approve_plan:true,approve_steps:false},...extra},{'Idempotency-Key':idem});

test('creative brief contract rejects executable fields, unknown techniques and unsupported duration',()=>{
 assert.equal(parseCreativeBrief(JSON.stringify(briefDefault)).intent,briefDefault.intent);
 for(const v of [{...briefDefault,steps:[]},{...briefDefault,technique_ids:['not-known']},{...briefDefault,duration_request:31},{...briefDefault,material_roles:[{id:'foreign',role:'character'}]}])assert.throws(()=>parseCreativeBrief(JSON.stringify(v),{durations:[5]}));
 assert.throws(()=>creativeOptions({...creative,controls:{freedom:101}},[5]));assert.throws(()=>creativeOptions({...creative,duration_request:6},[5]));
});
test('new fantasy sends an image to the director then a structured brief to the existing planner with separate accounting',async()=>{
 await setupDirector();const idem=crypto.randomUUID(),r=await newFantasy({},idem),id=r.value.id;assert.equal(r.status,202);assert.equal(raw(id).state,'directing');assert.equal(publicFlow(id).stats.reserved,2000);
 assert.equal((await newFantasy({},idem)).value.id,id);assert.equal(app.store.all("SELECT * FROM jobs WHERE id=?",r.value.context.director.job_id).length,1);
 await executeQueued();await advance(id);assert.equal(raw(id).state,'brief_review');assert.equal(raw(id).planner_job_id,null);assert.equal(publicFlow(id).stats.reserved,0);assert.equal(calls.some(c=>c.body?.model==='qa-plan'),false);
 const accepted=await req('/api/workflows/'+id+'/approve-brief',{revision:raw(id).revision});assert.equal(accepted.status,200);assert.equal(raw(id).state,'planning');assert.equal(publicFlow(id).stats.reserved,1000);
 await executeQueued();await advance(id);const w=publicFlow(id);assert.equal(w.state,'plan_review');assert.deepEqual(w.context.director.brief,briefDefault);assert.equal(w.stats.confirmed,300);assert.equal(w.stats.reserved,0);
 const dc=calls.find(c=>c.body?.model==='qa-director');assert.ok(dc.body.messages.at(-1).content.some(c=>c.type==='image_url'));assert.doesNotMatch(JSON.stringify(dc.body.messages.at(-1)),/m_home/);assert.equal(publicFlow(id).context.experiment.metaphors_enabled,false);
 const pc=calls.find(c=>c.body?.model==='qa-plan'),prompt=JSON.parse(pc.body.messages.at(-1).content[0].text.split('\n\n')[0]);assert.deepEqual(prompt.creative_brief,briefDefault);assert.deepEqual(prompt.available_operations.map(o=>o.operation),['video']);assert.equal(calls.some(c=>c.url.endsWith('/videos')),false);
 await req('/api/workflows/'+id+'/approve-plan',{revision:w.revision});await finish(id);assert.equal(raw(id).state,'completed');assert.equal(publicFlow(id).stats.confirmed,2800);assert.equal(publicFlow(id).stats.reserved,0);
 const videoJob=app.store.one("SELECT payload FROM jobs WHERE story_id=? AND operation='video' ORDER BY created DESC LIMIT 1",w.story_id),packet=JSON.parse(JSON.parse(videoJob.payload).additional_prompt);
 assert.equal(packet.creative_scene_contract,'2026-11-24.v2');assert.deepEqual(packet.accepted_brief,briefDefault);assert.equal(packet.duration_seconds,5);assert.match(packet.accepted_brief.baseline_motion,/Ветер/);assert.equal(w.steps.filter(s=>s.operation==='image_edit').length,0);
 const before=calls.filter(c=>c.body?.model==='qa-director').length;const repeat=await req('/api/workflows/'+id+'/revise',{revision:raw(id).revision,revision_mode:'regenerate'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(repeat.status,202);assert.deepEqual(repeat.value.context.director.brief,briefDefault);assert.equal(repeat.value.context.director.job_id,undefined);assert.equal(calls.filter(c=>c.body?.model==='qa-director').length,before);await req('/api/workflows/'+repeat.value.id+'/cancel',{});
 const next=await req('/api/workflows/'+id+'/develop',{revision:raw(id).revision,creative,request:''},{'Idempotency-Key':crypto.randomUUID()});assert.equal(next.status,202);assert.equal(next.value.source_id,source);assert.notEqual(next.value.context.director.job_id,w.context.director.job_id);await req('/api/workflows/'+next.value.id+'/cancel',{});
});
test('disabled new fantasy makes no director call and leaves ordinary planning available',async()=>{
 await setupDirector();const a=app.store.one("SELECT * FROM assignments WHERE operation='direct_fantasy'");await admin('assignment',{operation:'direct_fantasy',connection_id:a.connection_id,estimate:1,parameters:{feature_enabled:false}});const r=await newFantasy();assert.equal(r.status,409);assert.equal(calls.length,0);assert.equal((await req('/api/state')).value.quotes.direct_fantasy.ready,false);
 const ordinary=await create();assert.equal(ordinary.status,202);await req('/api/workflows/'+ordinary.value.id+'/cancel',{});
});
test('stopping before director submission refunds both reservations and never schedules planning',async()=>{
 await setupDirector();const r=await newFantasy(),id=r.value.id,job=r.value.context.director.job_id;await req('/api/workflows/'+id+'/cancel',{});await executeQueued();await advance(id);assert.equal(raw(id).state,'cancelled');assert.equal(raw(id).planner_job_id,null);assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',job).state,'cancelled');assert.equal(publicFlow(id).stats.reserved,0);assert.equal(calls.length,0);
});
test('stopping a sent director preserves its paid result without launching a planner',async()=>{
 await setupDirector();mode='delayed-director';const r=await newFantasy(),id=r.value.id,job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.context.director.job_id),pending=app.jobs.execute(job);await new Promise(resolve=>setImmediate(resolve));assert.ok(releaseDirector);await req('/api/workflows/'+id+'/cancel',{});releaseDirector();await pending;await advance(id);assert.equal(raw(id).state,'cancelled');assert.equal(raw(id).planner_job_id,null);assert.equal(publicFlow(id).stats.confirmed,200);assert.equal(publicFlow(id).stats.reserved,0);mode='normal';
});
test('malformed or unknown director outcome stops before planning and does not retry automatically',async()=>{
 await setupDirector();directorBrief={...briefDefault,steps:[{operation:'video'}]};let r=await newFantasy();await executeQueued();await advance(r.value.id);assert.equal(raw(r.value.id).state,'failed');assert.equal(raw(r.value.id).planner_job_id,null);assert.equal(publicFlow(r.value.id).stats.reserved,0);
 directorBrief=briefDefault;mode='director-timeout';r=await newFantasy();await executeQueued();await advance(r.value.id);assert.equal(raw(r.value.id).state,'unknown');assert.equal(raw(r.value.id).planner_job_id,null);assert.equal(publicFlow(r.value.id).stats.reserved,1000);const n=calls.length;await advance(r.value.id);assert.equal(calls.length,n);await admin('reconcile',{id:r.value.context.director.job_id,cost:0,note:'Test provider confirmed no charge'});mode='normal';
});
test('new fantasy preflights director plus planner budget before either paid call',async()=>{
 await setupDirector();const user=app.store.one("SELECT * FROM users WHERE role='admin'");app.store.run('UPDATE users SET budget=spent+reserved+1500 WHERE id=?',user.id);try{const r=await newFantasy();assert.equal(r.status,202);assert.equal(r.value.state,'failed');assert.equal(r.value.context.director.job_id,undefined);assert.equal(r.value.stats.reserved,0);assert.equal(calls.length,0);}finally{app.store.run('UPDATE users SET budget=NULL WHERE id=?',user.id);}
});

test('new fantasy can make a still image and keeps its brief when refining an agreed plan',async()=>{
 await setupDirector();plan={summary:'Статичная фантазия',steps:[{operation:'image_edit',title:'Корабль',instruction:'Фантазия: кресло стало кораблём'}]};
 const r=await newFantasy({creative:{...creative,animate:false,duration_request:null}});await executeQueued();await advance(r.value.id);assert.equal(raw(r.value.id).state,'brief_review');await req('/api/workflows/'+r.value.id+'/approve-brief',{revision:raw(r.value.id).revision});await executeQueued();await advance(r.value.id);assert.equal(raw(r.value.id).state,'plan_review',raw(r.value.id).error);
 const callsBefore=calls.filter(c=>c.body?.model==='qa-director').length;
 const revised=await req('/api/workflows/'+r.value.id+'/revise',{revision:raw(r.value.id).revision,comment:'Сохрани фактуру бумаги'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(revised.status,202);await executeQueued();await advance(revised.value.id);assert.equal(calls.filter(c=>c.body?.model==='qa-director').length,callsBefore);assert.deepEqual(publicFlow(revised.value.id).context.director.brief,briefDefault);
 await req('/api/workflows/'+revised.value.id+'/approve-plan',{revision:raw(revised.value.id).revision});await finish(revised.value.id);assert.equal(raw(revised.value.id).state,'completed');assert.equal(app.workflows.steps(revised.value.id).filter(s=>s.operation==='video').length,0);
});
test('new fantasy rejects a foreign source before issuing a director request',async()=>{
 await setupDirector();const r=await newFantasy({source_id:'0'.repeat(32)});assert.equal(r.status,404);assert.equal(calls.length,0);
});

test('pilot brief approval is mandatory even when plan approval is off, and cannot be bypassed',async()=>{
 await setupDirector();const r=await newFantasy({settings:{approve_plan:false,approve_steps:false}}),id=r.value.id;
 await executeQueued();await advance(id);const revision=raw(id).revision;
 for(let n=0;n<3;n++)await advance(id);
 assert.equal(raw(id).state,'brief_review');assert.equal(raw(id).planner_job_id,null);
 assert.equal((await req('/api/workflows/'+id+'/approve-plan',{revision})).status,409);
 assert.equal((await req('/api/workflows/'+id+'/revise',{revision,comment:'Меняем'},{'Idempotency-Key':crypto.randomUUID()})).status,409);
 assert.equal((await req('/api/workflows/'+id+'/redo-brief',{revision,request:'Обойти'})).status,409);
 assert.equal((await req('/api/workflows/'+id+'/approve-brief',{revision:revision-1})).status,409);
 assert.equal((await req('/api/workflows/'+id+'/approve-brief',{revision})).status,200);
 assert.equal((await req('/api/workflows/'+id+'/approve-brief',{revision})).status,409);
 await finish(id);assert.equal(raw(id).state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,1);
});

test('reworking the brief starts a fresh director with changed settings and retains the old proposal',async()=>{
 await setupDirector();const r=await newFantasy(),id=r.value.id;
 await executeQueued();await advance(id);const original=publicFlow(id),key=crypto.randomUUID();
 const body={revision:original.revision,request:'Пусть будет смешнее',creative:{...creative,controls:{...creative.controls,humor:100}}};
 const redo=await req('/api/workflows/'+id+'/redo-brief',body,{'Idempotency-Key':key});assert.equal(redo.status,202);
 assert.equal((await req('/api/workflows/'+id+'/redo-brief',body,{'Idempotency-Key':key})).value.id,redo.value.id);
 assert.equal(raw(id).state,'superseded');assert.deepEqual(publicFlow(id).context.director.brief,original.context.director.brief);
 assert.equal(redo.value.source_id,source);assert.equal(redo.value.context.experiment.controls.humor,100);assert.equal(redo.value.request,body.request);
 await executeQueued();await advance(redo.value.id);assert.equal(raw(redo.value.id).state,'brief_review');assert.equal(calls.some(c=>c.body?.model==='qa-plan'),false);
 await req('/api/workflows/'+redo.value.id+'/cancel',{});assert.equal(publicFlow(redo.value.id).stats.reserved,0);assert.equal(raw(redo.value.id).planner_job_id,null);
});

test('director receives structured recent scenarios across own photos without including another user',async()=>{
 await setupDirector();const uid=app.store.one("SELECT id FROM users WHERE role='admin'").id;
 const added=[];
 const insert=(owner,origin,title,created)=>{const id=crypto.randomUUID().replaceAll('-','');added.push(id);app.store.run("INSERT INTO workflows(id,user_id,source_id,request,summary,state,settings,context,created,updated,idempotency) VALUES(?,?,?,?,?,'completed','{}',?,?,?,?)",id,owner,origin,'Фантазия',title,JSON.stringify({experiment:{mode:'controlled_fantasy_v1'},director:{brief:{...briefDefault,title,transformation:'Уникальное событие '+title,ending:'Итог '+title}}}),created,created,id);return id;};
 const outsider=app.store.one('SELECT id FROM users WHERE id<>?',uid);
 try{
 insert(uid,source,'На этом фото','2090-01-01');insert(uid,'another-photo','На другом фото','2090-01-02');if(outsider)insert(outsider.id,source,'Чужая идея','2090-01-03');
 const r=await newFantasy();const payload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',r.value.context.director.job_id).payload);const input=JSON.parse(payload.additional_prompt);
 assert.equal(input.history_enabled,false);assert.deepEqual(input.previous_ideas,[]);const history=app.workflows.recentCreativeIdeas(uid,source);assert.equal(history[0].title,'На другом фото');assert.ok(history.some(x=>x.title==='На этом фото'&&x.same_source));assert.ok(history.some(x=>x.transformation==='Уникальное событие На другом фото'&&x.ending==='Итог На другом фото'));assert.equal(history.some(x=>x.title==='Чужая идея'),false);
 assert.ok(input.techniques.categories.idioms_comparisons.length>=10);assert.ok(input.techniques.categories.transformations.some(x=>x.id==='t_small_oddity'));assert.match(payload.system_prompt,/ФОТОГРАФИЧЕСКАЯ ФАНТАЗИЯ/);assert.match(payload.system_prompt,/ПОРЯДОК ПОСТАНОВКИ/);
 await req('/api/workflows/'+r.value.id+'/cancel',{});
 }finally{for(const id of added)app.store.run('DELETE FROM workflows WHERE id=?',id);}
});

test('explicit plan rework without a comment only replans, waits for approval and keeps source plus animation goal',async()=>{
 mode='normal';plan=structuredClone(planDefault);calls=[];const r=await create();await executeQueued();await advance(r.value.id);const original=publicFlow(r.value.id),key=crypto.randomUUID();
 const body={revision:original.revision,revision_mode:'replan'};
 const redo=await req('/api/workflows/'+original.id+'/revise',body,{'Idempotency-Key':key});assert.equal(redo.status,202);assert.equal(redo.value.state,'planning');assert.equal(redo.value.source_id,source);assert.equal(redo.value.request,original.request);
 assert.equal((await req('/api/workflows/'+original.id+'/revise',body,{'Idempotency-Key':key})).value.id,redo.value.id);
 assert.equal(raw(original.id).state,'superseded');await executeQueued();await advance(redo.value.id);const current=publicFlow(redo.value.id);assert.equal(current.state,'plan_review');assert.equal(current.steps.at(-1).operation,'video');assert.equal(current.steps.some(s=>s.output_id),false);
 const pc=calls.filter(c=>c.body?.model==='qa-plan').at(-1),input=JSON.parse(pc.body.messages.at(-1).content[0].text.split('\n\n')[0]);assert.equal(input.revision_context.remaining_plan,undefined);assert.equal(input.revision_context.rejected_plan.length,2);
 assert.equal(calls.every(c=>c.body?.model==='qa-plan'),true);await req('/api/workflows/'+current.id+'/cancel',{});assert.equal(raw(current.id).state,'cancelled');assert.equal(publicFlow(current.id).stats.reserved,0);
});

test('plan rework with a comment also works on a retained stage plan without regenerating assets',async()=>{
 mode='normal';plan=structuredClone(planDefault);const r=await create();await executeQueued();await advance(r.value.id);
 const retained=await req('/api/workflows/'+r.value.id+'/revise',{revision:raw(r.value.id).revision,revision_mode:'regenerate'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retained.value.planner_job_id,null);calls=[];
 const redo=await req('/api/workflows/'+retained.value.id+'/revise',{revision:retained.value.revision,revision_mode:'replan',comment:'Заверши превращение раньше, сохрани анимацию'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(redo.status,202);assert.match(redo.value.request,/Заверши превращение раньше/);await executeQueued();await advance(redo.value.id);assert.equal(raw(redo.value.id).state,'plan_review');assert.equal(calls.length,1);assert.equal(calls[0].body.model,'qa-plan');await req('/api/workflows/'+redo.value.id+'/cancel',{});
});

test('scope is structural artistic data, preserved for the planner without executing extra stages',()=>{
 const scope={target:'Дальний самолётик',location:'На заднем плане',preserved:['Парашютисты','Небо']};assert.deepEqual(parseCreativeBrief(JSON.stringify({...briefDefault,scope})).scope,scope);assert.throws(()=>parseCreativeBrief(JSON.stringify({...briefDefault,scope:{...scope,preserved:[]}})));
});

test('selected scope rule follows freedom rather than connection and reaches director and planner',async()=>{
 await setupDirector();const scope={target:'Дальний объект',location:'В глубине кадра',preserved:['Главный герой','Обстановка']};directorBrief={...briefDefault,scope};
 const r=await newFantasy({creative:{...creative,controls:{freedom:33,connection:100,humor:0,grotesque:0}}});const id=r.value.id;
 let job=app.store.one('SELECT payload FROM jobs WHERE id=?',r.value.context.director.job_id);const input=JSON.parse(JSON.parse(job.payload).additional_prompt);assert.match(input.selected_scope_rule,/один небольшой аспект/);assert.match(input.selected_scope_rule,/на фоне/);
 await executeQueued();await advance(id);assert.deepEqual(publicFlow(id).context.director.brief.scope,scope);
 await req('/api/workflows/'+id+'/approve-brief',{revision:raw(id).revision});job=app.store.one('SELECT payload FROM jobs WHERE id=?',raw(id).planner_job_id);const planned=JSON.parse(JSON.parse(job.payload).additional_prompt);assert.deepEqual(planned.creative_brief.scope,scope);assert.equal(planned.selected_scope_rule,input.selected_scope_rule);assert.match(app.workflows.scopeRule({freedom:0,connection:100}),/никаких невозможных/);await req('/api/workflows/'+id+'/cancel',{});
});

test('planner can annotate the selected source role without turning it into an extra material',async()=>{
 plan={summary:'Локальная анимация',material_roles:[{id:source,role:'setting'}],steps:[{operation:'video',title:'Анимация',instruction:'Одна маленькая странность',duration:5}]};const r=await create();await executeQueued();await advance(r.value.id);const w=publicFlow(r.value.id);assert.equal(w.state,'plan_review',w.error);assert.deepEqual(w.materials,[]);assert.equal(w.source_id,source);await req('/api/workflows/'+w.id+'/cancel',{});
 for(const role of [{id:source,role:'unknown'},{id:'foreign',role:'setting'}]){plan={...plan,material_roles:[role]};const bad=await create();await executeQueued();await advance(bad.value.id);assert.equal(raw(bad.value.id).state,'failed');assert.equal(app.workflows.steps(bad.value.id).length,0);}
});


test('metaphors are paused by filtering the runtime library, without deleting its content',()=>{
 assert.ok(CREATIVE_LIBRARY.categories.metaphors.length);assert.equal(activeCreativeLibrary().categories.metaphors,undefined);assert.deepEqual(activeCreativeLibrary(true).categories.metaphors,CREATIVE_LIBRARY.categories.metaphors);assert.ok(activeCreativeLibrary().categories.idioms_comparisons.length);assert.equal(creativeOptions(creative,[5]).metaphors_enabled,false);
});

test('director V2 contract records scene evidence and one mechanism while preserving old briefs',()=>{
 const v={...briefDefault,scene_facts:['Двое в небе','Движутся вместе','На фоне облака'],mechanism:'visitor',scope:{target:'Дальний объект',location:'Фон',preserved:['Герои']}};const parsed=parseCreativeBrief(JSON.stringify(v));assert.deepEqual(parsed.scene_facts,v.scene_facts);assert.equal(parsed.mechanism,'visitor');assert.throws(()=>parseCreativeBrief(JSON.stringify({...v,mechanism:'all'})));assert.throws(()=>parseCreativeBrief(JSON.stringify({...v,scene_facts:['один']})));assert.equal(parseCreativeBrief(JSON.stringify(briefDefault)).scene_facts,undefined);
});

test('unknown workflow can be continued manually with acknowledgement, leaving the original unsettled',async()=>{
 mode='timeout';plan={summary:'Анимация',steps:[{operation:'video',title:'Анимация',instruction:'Одна маленькая странность',duration:5}]};const r=await create({approve_plan:false,approve_steps:false});await finish(r.value.id);const old=publicFlow(r.value.id);assert.equal(old.state,'unknown');const before=old.stats.reserved;
 const no=await req('/api/workflows/'+old.id+'/revise',{revision:old.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(no.status,409);
 const retry=await req('/api/workflows/'+old.id+'/revise',{revision:old.revision,acknowledge_uncertain:true},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retry.status,202);assert.notEqual(retry.value.id,old.id);assert.equal(raw(old.id).state,'unknown');assert.equal(publicFlow(old.id).stats.reserved,before);assert.equal(app.workflows.steps(old.id)[0].job_id,old.steps[0].job_id);await req('/api/workflows/'+retry.value.id+'/cancel',{});mode='normal';
});

test('normalizing the implicit source preserves the original plan and unrelated references',()=>{
 const p={steps:[{operation:'image_edit',material_ids:['main','reference']}],material_roles:[{id:'main',role:'setting'},{id:'reference',role:'style'}]},original=structuredClone(p);
 const normalized=normalizePlanSource(p,'main');assert.deepEqual(p,original);assert.deepEqual(normalized.steps[0].material_ids,['reference']);assert.deepEqual(normalized.material_roles,[{id:'reference',role:'style'}]);
 assert.deepEqual(normalizePlanSource({...p,material_roles:[{id:'main',role:'unknown'}]},'main').material_roles,[{id:'main',role:'unknown'}]);
 assert.equal(normalizePlanSource(p,''),p);
});

test('a repeated source ID no longer blocks a real plan and does not drop valid extra materials',async()=>{
 mode='normal';const material=(await req('/api/upload',{data:image.toString('base64'),title:'Фон для проверки'})).value.id;
 plan={summary:'Источник и фон',material_roles:[{id:source,role:'setting'},{id:material,role:'setting'}],steps:[{operation:'image_edit',title:'Правка',instruction:'Сохрани лицо, примени фон из дополнительного материала.',material_ids:[source,material]}]};calls=[];
 const r=await req('/api/workflows',{source_id:source,request:'Измени фон',materials:[{id:material,role:'setting'}],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});await finish(r.value.id);
 const w=publicFlow(r.value.id);assert.equal(w.state,'completed',w.error);const payload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.steps[0].job_id).payload);assert.deepEqual(payload.references.map(x=>x.id),[source,material]);
 const saved=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',w.planner_job_id).payload).result;assert.deepEqual(JSON.parse(saved).steps[0].material_ids,[source,material]);
});

test('a duplicate main source never permits a foreign material to reach an executor',async()=>{
 plan={summary:'Чужой материал',steps:[{operation:'image_edit',title:'Правка',instruction:'Примени фон',material_ids:[source,'foreign']} ]};calls=[];
 const r=await create({approve_plan:false,approve_steps:false});await finish(r.value.id);assert.equal(raw(r.value.id).state,'failed');assert.equal(calls.length,1);assert.equal(app.workflows.steps(r.value.id).length,0);
});

test('a failure before submission resumes the saved plan once without paying a planner again',async()=>{
 mode='normal';plan=structuredClone(planDefault);calls=[];
 const r=await create({approve_plan:true,approve_steps:false});await executeQueued();await advance(r.value.id);
 assert.equal(raw(r.value.id).state,'plan_review');const original=app.workflows.steps(r.value.id);
 app.workflows.fail(raw(r.value.id),new Error('Предыдущий лимит референсов'));
 const key=crypto.randomUUID(),body={revision:raw(r.value.id).revision};
 const resumed=await req('/api/workflows/'+r.value.id+'/retry',body,{'Idempotency-Key':key});assert.equal(resumed.status,202);assert.equal(resumed.value.id,r.value.id);assert.equal(resumed.value.state,'ready');
 const reserved=app.store.one('SELECT reserved FROM users').reserved;
 const duplicate=await req('/api/workflows/'+r.value.id+'/retry',body,{'Idempotency-Key':key});assert.equal(duplicate.status,202);assert.equal(app.store.one('SELECT reserved FROM users').reserved,reserved);
 assert.deepEqual(app.workflows.steps(r.value.id).map(s=>s.id),original.map(s=>s.id));assert.equal(calls.length,1);
 await finish(r.value.id);assert.equal(raw(r.value.id).state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,1);
});

test('retry of a failed submitted stage creates a new stage and preserves the remaining animation',async()=>{
 mode='normal';plan=structuredClone(planDefault);calls=[];
 const r=await create({approve_plan:false,approve_steps:false});await executeQueued();await advance(r.value.id);await advance(r.value.id);
 const oldStep=app.workflows.steps(r.value.id)[0],job=app.store.one('SELECT * FROM jobs WHERE id=?',oldStep.job_id);assert.ok(job);
 app.jobs.settle(job,0);app.store.run("UPDATE jobs SET state='failed',error='Отклонено провайдером' WHERE id=?",job.id);await advance(r.value.id);
 const response=await req('/api/workflows/'+r.value.id+'/retry',{revision:raw(r.value.id).revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(response.status,202,JSON.stringify(response.value));assert.notEqual(response.value.id,r.value.id);assert.equal(response.value.state,'ready');
 assert.deepEqual(response.value.steps.filter(s=>s.operation!=='prepare_frame').map(s=>s.instruction),planDefault.steps.map(s=>s.instruction));assert.notEqual(response.value.steps[0].id,oldStep.id);
 await finish(response.value.id);assert.equal(raw(response.value.id).state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,1);
});

test('a cancelled planning request can be restarted explicitly but an unknown submitted request cannot use ordinary retry',async()=>{
 mode='normal';plan=structuredClone(planDefault);calls=[];
 const r=await create({approve_plan:true,approve_steps:false});const cancelled=await req('/api/workflows/'+r.value.id+'/cancel',{revision:raw(r.value.id).revision});assert.equal(cancelled.value.state,'cancelled');
 const again=await req('/api/workflows/'+r.value.id+'/retry',{revision:raw(r.value.id).revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(again.status,202,JSON.stringify(again.value));assert.notEqual(again.value.id,r.value.id);
 const plannerJob=app.store.one('SELECT * FROM jobs WHERE id=?',raw(again.value.id).planner_job_id);app.store.run("UPDATE jobs SET state='unknown' WHERE id=?",plannerJob.id);app.workflows.fail(raw(again.value.id),new Error('Исход неизвестен'),'unknown');
 const before=app.store.one('SELECT COUNT(*) n FROM jobs').n;
 const denied=await req('/api/workflows/'+again.value.id+'/retry',{revision:raw(again.value.id).revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(denied.status,409);assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,before);
 // Unknown history remains untouched; cleanup only the isolated test's accounting.
 app.jobs.settle(plannerJob,0);
});


test('removing a character invalidates both image and video instructions and creates only a new plan for review',async()=>{
 mode='normal';plan={summary:'Четверо за столом',steps:[{operation:'image_edit',title:'Посадить персонажей',instruction:'Добавь Анну и Бориса за стол'},{operation:'video',title:'Разговор',instruction:'Анна и Борис разговаривают',duration:5}]};
 const anna=(await req('/api/upload',{data:image.toString('base64'),title:'Анна'})).value.id,boris=(await req('/api/upload',{data:image.toString('base64'),title:'Борис'})).value.id;
 const made=await req('/api/workflows',{source_id:source,request:'Анна и Борис за столом, оживи',materials:[{id:anna,role:'character'},{id:boris,role:'character'}],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});await finish(made.value.id);const original=publicFlow(made.value.id);assert.equal(original.state,'completed');
 const before=calls.length,key=crypto.randomUUID();let result=await req('/api/workflows/'+original.id+'/revise',{revision:original.revision,materials:[{id:anna,role:'character'}],revision_mode:'regenerate'},{'Idempotency-Key':key});assert.equal(result.status,202,JSON.stringify(result.value));assert.equal(result.value.state,'planning');assert.deepEqual(result.value.steps,[]);assert.equal(result.value.settings.approve_plan,true);assert.equal(result.value.context.remaining_plan,undefined);assert.deepEqual(result.value.context.material_selection_change.removed.map(m=>m.id),[boris]);assert.match(result.value.request,/Старые имена и количество/);
 const childId=result.value.id,job=app.store.one('SELECT payload FROM jobs WHERE id=?',raw(childId).planner_job_id),payload=JSON.parse(job.payload);assert.deepEqual(payload.references.map(r=>r.id),[result.value.source_id,anna]);assert.ok(!payload.references.some(r=>r.id===boris));
 const replay=await req('/api/workflows/'+original.id+'/revise',{revision:original.revision,materials:[],revision_mode:'regenerate'},{'Idempotency-Key':key});assert.equal(replay.value.id,childId);
 plan={summary:'Анна за столом',steps:[{operation:'image_edit',title:'Добавить Анну',instruction:'Добавь только Анну',material_ids:[anna]},{operation:'video',title:'Оживить',instruction:'Анна разговаривает с главным героем',duration:5}]};await executeQueued();await advance(childId);result=publicFlow(childId);assert.equal(result.state,'plan_review');assert.ok(result.steps.every(s=>!s.instruction.includes('Борис')));assert.ok(calls.slice(before).every(c=>c.body?.model==='qa-plan'));await req('/api/workflows/'+childId+'/cancel',{});
 // Detect already saved legacy copies whose references changed while their text stayed old.
 app.store.run("UPDATE workflows SET settings=json_set(settings,'$.approve_plan',json('true')) WHERE id=?",original.id);
 const legacy=await req('/api/workflows/'+original.id+'/revise',{revision:raw(original.id).revision,revision_mode:'regenerate'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(legacy.value.state,'plan_review');app.store.run("UPDATE workflows SET materials=?,state='failed',revision=revision+1 WHERE id=?",JSON.stringify(original.materials.filter(m=>m.id===anna)),legacy.value.id);
 const repaired=await req('/api/workflows/'+legacy.value.id+'/retry',{revision:raw(legacy.value.id).revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(repaired.status,202);assert.equal(repaired.value.state,'planning');assert.equal(repaired.value.materials.length,1);assert.equal(repaired.value.steps.length,0);await req('/api/workflows/'+repaired.value.id+'/cancel',{});
 // Failed-stage retry also respects changed attachments rather than approving a copied suffix.
 app.store.run("UPDATE workflows SET state='failed',revision=revision+1 WHERE id=?",original.id);const retry=await req('/api/workflows/'+original.id+'/retry',{revision:raw(original.id).revision,materials:[]},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retry.status,202);assert.equal(retry.value.state,'planning');assert.deepEqual(retry.value.materials,[]);assert.equal(retry.value.steps.length,0);await req('/api/workflows/'+retry.value.id+'/cancel',{});
});


test('a video plan cannot silently ignore a new character reference without an image composition step',async()=>{
 mode='normal';const ref=(await req('/api/upload',{data:image.toString('base64'),title:'Новый герой'})).value.id;plan={summary:'Добавить героя и оживить',steps:[{operation:'video',title:'Анимация',instruction:'Добавь героя из материала, затем разговор',duration:5,material_ids:[ref]}]};const before=calls.length;
 const made=await req('/api/workflows',{source_id:source,request:'Добавь героя из референса и анимируй',materials:[{id:ref,role:'character'}],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});await executeQueued();await advance(made.value.id);const w=publicFlow(made.value.id);assert.equal(w.state,'failed');assert.match(w.error,/пропущено добавление персонажа/);assert.ok(calls.slice(before).every(c=>c.body?.model==='qa-plan'));const body=calls.slice(before).find(c=>c.body?.model==='qa-plan').body;assert.ok(JSON.stringify(body).includes('video_reference_contract'));await req('/api/workflows/'+w.id+'/cancel',{});
});


test('empty photo entry and legacy preset without a source cannot create jobs or spend; valid photo stops at plan review',async()=>{
 const {PHOTO_SCENE_REQUEST}=await import('../public/process-policy.js');
 const beforeJobs=app.store.one('SELECT count(*) n FROM jobs').n,beforeFlows=app.store.one('SELECT count(*) n FROM workflows').n;
 for(const body of [{entry:'photo',request:''},{entry:'photo',request:'Восстанови снимок'},{request:PHOTO_SCENE_REQUEST},{request:'   '}]){
   const response=await req('/api/workflows',body,{'Idempotency-Key':crypto.randomUUID()});assert.equal(response.status,400);
 }
 assert.equal(app.store.one('SELECT count(*) n FROM jobs').n,beforeJobs);assert.equal(app.store.one('SELECT count(*) n FROM workflows').n,beforeFlows);
 plan=structuredClone(planDefault);calls=[];
 const created=await req('/api/workflows',{entry:'photo',source_id:source,request:'',settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});
 assert.equal(created.status,202);assert.equal(created.value.context.entry,'photo');assert.equal(created.value.settings.approve_plan,true);
 // Even a later settings change must not make the photo plan start generating.
 app.store.run('UPDATE workflows SET settings=? WHERE id=?',JSON.stringify({approve_plan:false,approve_steps:false}),created.value.id);
 await executeQueued();await advance(created.value.id);
 assert.equal(raw(created.value.id).state,'plan_review');assert.equal(calls.length,1);assert.equal(calls[0].body.model,'qa-plan');
 await req('/api/workflows/'+created.value.id+'/cancel',{revision:publicFlow(created.value.id).revision});
});


test('photo shortcuts launch a deterministic plan immediately without a planner or duplicate confirmation',async()=>{
 calls=[];const before=app.store.one('SELECT count(*) n FROM jobs').n;
 const created=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:['animate','color','restore','restore'],settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});
 assert.equal(created.status,202);const w=created.value;assert.equal(w.state,'ready');assert.equal(w.planner_job_id,null);assert.equal(calls.length,0);assert.equal(app.store.one('SELECT count(*) n FROM jobs').n,before);assert.ok(w.stats.reserved>0);
 assert.deepEqual(w.steps.map(s=>s.operation),['image_edit','image_edit','video']);assert.match(w.steps[1].instruction,/колоризацию/);assert.match(w.steps[0].instruction,/царапины/);
 assert.equal((await req('/api/workflows/'+w.id+'/approve-plan',{revision:w.revision})).status,409);await finish(w.id);assert.equal(raw(w.id).state,'completed');assert.ok(!calls.some(c=>c.body?.model==='qa-plan'));
 const child=await req('/api/workflows',{entry:'photo',parent_workflow:w.id,source_id:publicFlow(w.id).steps.find(s=>s.operation==='image_edit').output_id,quick_actions:['color']},{'Idempotency-Key':crypto.randomUUID()});assert.equal(child.status,202);assert.equal(child.value.parent_id,w.id);assert.equal(child.value.story_id,w.story_id);assert.equal(child.value.steps.length,1);
 await req('/api/workflows/'+child.value.id+'/cancel',{revision:child.value.revision});
 const bad=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:['restore'],request:'И убери человека'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(bad.status,400);
});


test('video rejection releases the workflow; retry preserves the finished image and does not repeat planning',async()=>{
 plan=structuredClone(planDefault);mode='reject';calls=[];
 const created=await create({approve_plan:false,approve_steps:false});await finish(created.value.id);const failed=publicFlow(created.value.id);assert.equal(failed.state,'failed');assert.equal(failed.reserved,0);const imageStep=failed.steps.find(s=>s.operation==='image_edit');assert.equal(imageStep.state,'completed');assert.ok(imageStep.output_id);const plannerCalls=calls.filter(c=>c.body?.model==='qa-plan').length,imageCalls=calls.filter(c=>c.body?.model==='qa-image').length;
 mode='normal';const retried=await req('/api/workflows/'+failed.id+'/retry',{revision:failed.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retried.status,202);await finish(retried.value.id);assert.equal(raw(retried.value.id).state,'completed');assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,plannerCalls);assert.equal(calls.filter(c=>c.body?.model==='qa-image').length,imageCalls);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',imageStep.output_id));assert.equal(raw(failed.id).state,'failed');
});


test('stale failed workflow cannot submit duplicate paid retries after recovery, and photo identity survives the retry',async()=>{
 mode='reject';calls=[];
 const created=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:['restore','animate'],settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);
 assert.equal(created.value.state,'ready');await finish(created.value.id);const failed=publicFlow(created.value.id);assert.equal(failed.state,'failed');
 mode='normal';const retried=await req('/api/workflows/'+failed.id+'/retry',{revision:failed.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(retried.status,202);assert.equal(retried.value.context.entry,'photo');
 const count=app.store.one('SELECT count(*) n FROM workflows').n;
 const same=await req('/api/workflows/'+failed.id+'/retry',{revision:failed.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(same.value.id,retried.value.id);assert.equal(app.store.one('SELECT count(*) n FROM workflows').n,count);
 await finish(retried.value.id);assert.equal(raw(retried.value.id).state,'completed');const jobs=app.store.one('SELECT count(*) n FROM jobs').n;
 const done=await req('/api/workflows/'+failed.id+'/retry',{revision:failed.revision},{'Idempotency-Key':crypto.randomUUID()});assert.equal(done.value.id,retried.value.id);assert.equal(done.value.state,'completed');assert.equal(app.store.one('SELECT count(*) n FROM jobs').n,jobs);assert.equal(raw(failed.id).state,'failed');
 // Historical suffix retries omitted the photo marker; lineage still permits a new photo operation.
 const context=JSON.parse(raw(retried.value.id).context);delete context.entry;app.store.run('UPDATE workflows SET context=? WHERE id=?',JSON.stringify(context),retried.value.id);
 const next=await req('/api/workflows',{entry:'photo',parent_workflow:retried.value.id,source_id:source,quick_actions:['color']},{'Idempotency-Key':crypto.randomUUID()});assert.equal(next.status,202,JSON.stringify(next.value));assert.equal(next.value.story_id,failed.story_id);await req('/api/workflows/'+next.value.id+'/cancel',{});
});

test('photo restoration selects a separate model in 2K without changing general editing',async()=>{
 mode='normal';calls=[];const previous=app.store.one("SELECT * FROM assignments WHERE operation='image_restore'");
 const c=await admin('connection',{name:'qa-restoration',model:'qa-restoration',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'qa-no-real-key',capabilities:['image_edit']});assert.equal(c.status,200);
 try{
  assert.equal((await admin('assignment',{operation:'image_restore',connection_id:c.value.id,estimate:10,parameters:{allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'}}})).status,200);
  const created=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:['restore','color'],settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);
  assert.equal(created.value.state,'ready');await finish(created.value.id);assert.equal(raw(created.value.id).state,'completed');
  const sent=calls.filter(c=>c.body?.model==='qa-restoration');assert.equal(sent.length,1);assert.equal(sent[0].body.image_config.image_size,'2K');assert.match(JSON.stringify(sent[0].body),/личность/);
  assert.equal(app.jobs.quote('image_edit').model,'qa-image');
 }finally{app.store.run("UPDATE assignments SET connection_id=?,parameters=?,estimate=? WHERE operation='image_restore'",previous.connection_id,previous.parameters,previous.estimate);}
});

test('photo shortcuts route restoration and combined processing to restoration, color-only to a 2K colorizer',async()=>{
 mode='normal';
 for(const [actions,model,color] of [[['restore'],'qa-image',false],[['color'],'qa-colorizer',true],[['restore','color'],'qa-image',true]]){
  calls=[];const created=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:actions,settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);assert.equal(created.value.steps.length,actions.length);
  assert.match(created.value.steps[0].instruction,/усы/);assert.match(created.value.steps[0].instruction,/пуговицы/);if(actions.includes('restore')){assert.match(created.value.steps[0].instruction,/ВСЕЙ фотографии/);assert.match(created.value.steps[0].instruction,/пятна проявки/);assert.match(created.value.steps[0].instruction,/неравномерное затемнение/);assert.match(created.value.steps[0].instruction,/без рваных краёв, рамок, полей/);}
  if(!color)assert.match(created.value.steps[0].instruction,/чёрно-белую фотографию оставь чёрно-белой/);
  assert.equal(created.value.state,'ready');await finish(created.value.id);assert.equal(raw(created.value.id).state,'completed');
  const imageCalls=calls.filter(c=>c.body?.image_config);assert.equal(imageCalls.length,actions.length);if(actions.length>1)assert.equal(imageCalls[1].body.model,'qa-colorizer');assert.equal(imageCalls[0].body.model,model);assert.equal(imageCalls[0].body.image_config.image_size,'2K');const job=app.store.one('SELECT j.prompt,j.payload FROM jobs j JOIN workflow_steps ws ON ws.job_id=j.id WHERE ws.workflow_id=?',created.value.id),payload=JSON.parse(job.payload);assert.equal(job.prompt.split(payload.description).length-1,1);if(actions.includes('restore'))assert.ok(job.prompt.length<2600);
 }
});

test('scene generation controls survive planning and reach actual model requests',async()=>{
 mode='normal';calls=[];plan=structuredClone(planDefault);const qs=(await req('/api/state')).value.quotes.video;const duration=qs.policy.allowed.durations.at(-1),resolution=qs.policy.allowed.resolutions.at(-1),ratio=qs.policy.allowed.aspect_ratios[0];
 const created=await req('/api/workflows',{entry:'video',source_id:source,request:'Оживи эту сцену',generation:{ratio,duration,resolution,style:'Тестовый выбранный стиль'},settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202,JSON.stringify(created.value));await finish(created.value.id);const flow=publicFlow(created.value.id);assert.equal(flow.state,'completed');assert.equal(flow.context.generation_parameters.duration,duration);const step=flow.steps.find(s=>s.operation==='video'),job=app.store.one('SELECT payload FROM jobs WHERE id=?',step.job_id),payload=JSON.parse(job.payload);assert.equal(payload.duration,duration);assert.equal(payload.resolution,resolution);assert.equal(payload.ratio,ratio);assert.equal(payload.style,'Тестовый выбранный стиль');
 const before=app.store.one('SELECT COUNT(*) n FROM jobs').n;const bad=await req('/api/workflows',{entry:'video',source_id:source,request:'Видео',generation:{duration:299}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(bad.status,409);assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,before);plan=structuredClone(planDefault);
});


test('video redo repeats unchanged tasks, but prepares revised wording and duration before any new video request',async()=>{
 const c=await admin('connection',{name:'Video revision QA',model:'qa-video-rework',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'qa-no-real-key',capabilities:['video']});assert.equal(c.status,200);assert.equal((await admin('assignment',{operation:'video',connection_id:c.value.id,estimate:100,parameters:{allowed:{durations:[5,10],resolutions:['720p']}}})).status,200);
 mode='normal';plan={summary:'Коты',normalized_request:'Коты стоят рядом',steps:[{operation:'video',title:'Три кота',instruction:'Коты стоят рядом, неподвижная камера.',duration:5}]};calls=[];
 const initial=await req('/api/workflows',{entry:'video',generation:{duration:5,resolution:'720p'},source_id:source,request:'Три кота стоят рядом',settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(initial.status,202);await finish(initial.value.id);const w=publicFlow(initial.value.id);assert.equal(w.state,'completed');
 const videosBefore=calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,plannersBefore=calls.filter(c=>c.body?.model==='qa-plan').length;
 const repeat=await req('/api/workflows/'+w.id+'/revise',{revision:w.revision,revision_mode:'regenerate'},{'Idempotency-Key':crypto.randomUUID()});assert.equal(repeat.status,202);assert.equal(repeat.value.planner_job_id,null);assert.equal(repeat.value.steps[0].duration,5);assert.equal(repeat.value.steps[0].instruction,w.steps.at(-1).instruction);assert.equal(calls.filter(c=>c.body?.model==='qa-plan').length,plannersBefore);await req('/api/workflows/'+repeat.value.id+'/cancel',{});
 plan={summary:'Коты переглядываются',normalized_request:'STALE SUMMARY',steps:[{operation:'video',title:'Коты переглядываются',instruction:'Коты спокойно переглядываются, без взмахов лапами. Камера неподвижна. Длительность 10 секунд.',duration:10}]};
 const comment='Коты должны спокойно переглядываться, без взмахов лапами. Продли видео до 10 секунд.',key=crypto.randomUUID(),body={revision:w.revision,revision_mode:'regenerate',comment};
 const revised=await req('/api/workflows/'+w.id+'/revise',body,{'Idempotency-Key':key});assert.equal(revised.status,202);assert.equal(revised.value.state,'planning');assert.match(revised.value.request,/Продли видео до 10 секунд/);assert.equal(revised.value.source_id,w.steps.at(-1).input_id);assert.equal(revised.value.context.generation_parameters.duration,undefined);assert.equal(revised.value.context.generation_parameters.resolution,'720p');
 assert.equal((await req('/api/workflows/'+w.id+'/revise',body,{'Idempotency-Key':key})).value.id,revised.value.id);
 await executeQueued();await advance(revised.value.id);const ready=publicFlow(revised.value.id);assert.equal(ready.state,'plan_review',ready.error);assert.equal(ready.steps.length,1);assert.equal(ready.steps[0].duration,10);assert.equal(ready.normalized_request,ready.steps[0].instruction);assert.match(ready.normalized_request,/без взмахов лапами/);assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,videosBefore);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',w.steps.at(-1).output_id));
 await req('/api/workflows/'+ready.id+'/approve-plan',{revision:ready.revision});await finish(ready.id);const payload=calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).at(-1).body;assert.equal(Number(payload.duration),10);assert.match(JSON.stringify(payload),/без взмахов лапами/);
 const complete=publicFlow(ready.id);plan={steps:[{operation:'video',title:'Спокойнее',instruction:'Коты двигаются ещё спокойнее.'}]};const unchangedDuration=await req('/api/workflows/'+complete.id+'/revise',{revision:complete.revision,revision_mode:'regenerate',comment:'Сделай движения ещё спокойнее, остальное сохрани.'},{'Idempotency-Key':crypto.randomUUID()});await executeQueued();await advance(unchangedDuration.value.id);const durationReview=publicFlow(unchangedDuration.value.id);assert.equal(durationReview.state,'plan_review');assert.equal(durationReview.steps[0].duration,10);await req('/api/workflows/'+durationReview.id+'/cancel',{});
 const videoCount=calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length;plan={steps:[{operation:'video',title:'Слишком долго',instruction:'Медленно',duration:299}]};const invalid=await req('/api/workflows/'+complete.id+'/revise',{revision:complete.revision,revision_mode:'regenerate',comment:'Сделай 299 секунд.'},{'Idempotency-Key':crypto.randomUUID()});await executeQueued();await advance(invalid.value.id);assert.equal(raw(invalid.value.id).state,'failed');assert.match(raw(invalid.value.id).error,/недоступна/);assert.equal(calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).length,videoCount);
});


test('editable target parameters are validated, revision protected and applied before video submission',async()=>{
 mode='normal';plan={steps:[{operation:'video',title:'Видео',instruction:'Коты разговаривают',duration:5}]};calls=[];
 const made=await req('/api/workflows',{entry:'video',generation:{ratio:'4:3',duration:5,resolution:'720p'},source_id:source,request:'Оживи',settings:{approve_plan:true,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});await executeQueued();await advance(made.value.id);const w=publicFlow(made.value.id),before=calls.length;
 const changed=await req('/api/workflows/'+w.id+'/parameters',{revision:w.revision,generation:{duration:10,ratio:'4:3',resolution:'720p',style:'Фотореалистичный'}});assert.equal(changed.status,200);assert.equal(changed.value.steps[0].duration,10);assert.equal(changed.value.context.generation_parameters.duration,10);assert.equal(calls.length,before);
 assert.equal((await req('/api/workflows/'+w.id+'/parameters',{revision:w.revision,generation:{duration:5}})).status,409);
 assert.equal((await req('/api/workflows/'+w.id+'/parameters',{revision:changed.value.revision,generation:{duration:299}})).status,409);
 await req('/api/workflows/'+w.id+'/approve-plan',{revision:changed.value.revision});await finish(w.id);const payload=calls.filter(c=>c.method==='POST'&&c.url.endsWith('/videos')).at(-1).body;assert.equal(Number(payload.duration),10);assert.equal(publicFlow(w.id).state,'completed');
 assert.equal((await req('/api/workflows/'+w.id+'/parameters',{revision:raw(w.id).revision,generation:{duration:5}})).status,409);
});

test('video entry rejects an image-only plan before generating any image',async()=>{
 plan={summary:'Only image',steps:[{operation:'image',title:'Forest',instruction:'Forest photograph'}]};calls=[];
 const created=await req('/api/workflows',{entry:'video',generation:{},request:'Реалистичное видео с парашютистом',settings:{approve_plan:true}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);
 await executeQueued();await advance(created.value.id);
 const workflow=publicFlow(created.value.id);assert.equal(workflow.state,'failed');assert.match(raw(created.value.id).error,/Запрошено видео/);
 assert.equal(calls.filter(c=>c.body?.model==='qa-image-generator').length,0);
 const planner=app.store.one('SELECT payload FROM jobs WHERE id=?',raw(created.value.id).planner_job_id);assert.equal(JSON.parse(JSON.parse(planner.payload).additional_prompt).requested_result_kind,'video');
});

test('explicit restoration-color preset uses combined assignment once; separate operations pass each output forward',async()=>{
 mode='normal';calls=[];let created=await req('/api/workflows',{entry:'photo',photo_preset:'restore-color',source_id:source,quick_actions:['restore','color'],settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202,JSON.stringify(created.value));assert.equal(created.value.steps.length,1);await finish(created.value.id);assert.equal(raw(created.value.id).state,'completed');assert.deepEqual(calls.filter(c=>c.body?.image_config).map(c=>c.body.model),['qa-combined']);
 calls=[];created=await req('/api/workflows',{entry:'photo',source_id:source,quick_actions:['restore','enhance','color'],settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);await finish(created.value.id);const flow=publicFlow(created.value.id);assert.equal(flow.state,'completed');assert.equal(flow.steps.length,3);assert.equal(flow.steps[1].input_id,flow.steps[0].output_id);assert.equal(flow.steps[2].input_id,flow.steps[1].output_id);assert.deepEqual(calls.filter(c=>c.body?.image_config).map(c=>c.body.model),['qa-image','qa-image','qa-colorizer']);
});

test('photo provider receives a padded canvas and saved image keeps original proportions',async()=>{
 const {execFileSync}=await import('node:child_process'),{imageInfo}=await import('../lib/media.mjs');const sourcePath=join(dir,'nonstandard.png');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=114x82','-frames:v','1','-threads','1',sourcePath],{windowsHide:true});const bytes=readFileSync(sourcePath);const asset=(await req('/api/upload',{data:bytes.toString('base64'),title:'Nonstandard'})).value;
 mode='echo-image';calls=[];try{const created=await req('/api/workflows',{entry:'photo',source_id:asset.id,quick_actions:['restore'],settings:{approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);await finish(created.value.id);const flow=publicFlow(created.value.id);assert.equal(flow.state,'completed');const output=app.store.one('SELECT * FROM assets WHERE id=?',flow.steps[0].output_id);assert.equal(output.ratio,asset.ratio);const result=imageInfo(readFileSync(join(dir,'media',output.path)));assert.equal(result.width,114);assert.equal(result.height,82);const sent=calls.find(c=>c.body?.image_config).body,ref=sent.messages.at(-1).content.find(c=>c.type==='image_url');assert.equal(imageInfo(Buffer.from(ref.image_url.url.split(',')[1],'base64')).ratio,sent.image_config.aspect_ratio);const job=app.store.one('SELECT payload FROM jobs WHERE id=?',flow.steps[0].job_id);assert.ok(JSON.parse(job.payload).photo_geometry);assert.deepEqual(readFileSync(sourcePath),bytes);}finally{mode='normal';}
});

test('free-form photo planning cannot silently merge separately chosen stages',async()=>{
 mode='normal';plan=structuredClone(planDefault);calls=[];const created=await req('/api/workflows',{entry:'photo',source_id:source,photo_actions:['restore','enhance','color','animate'],request:'Восстанови, повысь детализацию, раскрась и оживи; фон не менять',settings:{approve_plan:false,approve_steps:false}},{'Idempotency-Key':crypto.randomUUID()});assert.equal(created.status,202);await executeQueued();await advance(created.value.id);assert.equal(raw(created.value.id).state,'failed');assert.match(raw(created.value.id).error,/последовательность отдельных операций/);assert.equal(calls.filter(c=>c.body?.image_config).length,0);plan=structuredClone(planDefault);
});
