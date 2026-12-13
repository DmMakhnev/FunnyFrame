import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {Characters} from '../lib/characters.mjs';
import {sceneCharacterReferences} from '../lib/character-references.mjs';
import {characterCardView} from '../public/character-card.js';

test('character sources, approval, frozen reference jobs and version boundaries work without real model requests',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'character-cards-')),image=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),calls=[];
 const app=createApp({directory:dir,transport:async(url,options)=>{calls.push(JSON.parse(options.body));if(JSON.parse(options.body).model==='qa-normalize')return Response.json({choices:[{message:{content:'Подготовленный персонаж: молодой путешественник в реалистичном стиле.'}}],usage:{cost:0.01}});return Response.json({choices:[{message:{images:[{image_url:{url:'data:image/png;base64,'+image.toString('base64')}}]}}],usage:{cost:0.1}});}});app.jobs.stopped=true;app.workflows.stopped=true;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let cookie='';
 const req=async(path,body,method='POST',headers={})=>{const r=await fetch(base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,value:await r.json()};};
 try{
 await req('/api/setup',{login:'charadmin',password:'character-test-password'});const con=await req('/api/admin/connection',{name:'Character test',model:'qa-image',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'test-only-key',capabilities:['image','image_edit']});assert.equal(con.status,200);
 assert.equal((await req('/api/admin/assignment',{operation:'character',connection_id:con.value.id,estimate:1,parameters:{}})).status,200);app.store.set('paid_enabled','true');const nc=await req('/api/admin/connection',{name:'Normalize test',model:'qa-normalize',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'test-normal-key',capabilities:['text']});await req('/api/admin/assignment',{operation:'normalize',connection_id:nc.value.id,estimate:0.1,parameters:{}});
 const a=(await req('/api/upload',{data:image.toString('base64'),title:'Source'})).value;
 let c=(await req('/api/characters',{title:'Персонаж'})).value;const patch=async(extra)=>{const r=await req('/api/characters/'+c.id,{revision:c.revision,...extra},'PATCH');assert.equal(r.status,200,JSON.stringify(r.value));c=r.value;};
 await patch({sources:[a.id],primary_id:a.id,note:'Реалистичный герой'});assert.equal(c.reference_count,0);assert.equal(calls.length,0);
 assert.equal((await req('/api/characters/'+c.id+'/generate',{view:'profile',revision:c.revision},'POST',{'Idempotency-Key':'profile-early'})).status,409);
 assert.equal((await req('/api/characters/'+c.id,{revision:c.revision-1,note:'stale'},'PATCH')).status,409);
 const generate=async(view,key)=>{const r=await req('/api/characters/'+c.id+'/generate',{view,revision:c.revision},'POST',{'Idempotency-Key':key});assert.equal(r.status,202,JSON.stringify(r.value));c=r.value;const render=c.renders[0];await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',render.job_id));return render;};
 let main=await generate('main','main-first');const count=app.store.one('SELECT COUNT(*) n FROM jobs').n;
 assert.equal((await req('/api/characters/'+c.id+'/generate',{view:'main',revision:c.revision},'POST',{'Idempotency-Key':'main-first'})).status,202);assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,count);
 const accept=async(r)=>{const response=await req('/api/characters/'+c.id+'/accept',{revision:c.revision,render_id:r.id});assert.equal(response.status,200,JSON.stringify(response.value));c=response.value;};
 await accept(main);assert.equal(c.reference_count,1);const approved=c.approved_id;assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,count);
 const profile=await generate('profile','profile-first');const payload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',profile.job_id).payload);assert.equal(payload.references[0].id,approved);assert.match(payload.additional_prompt,/УТВЕРЖДЁННЫЙ/);assert.match(payload.additional_prompt,/ПОРТРЕТ В СТРОГИЙ ПРОФИЛЬ, угол 90°/);assert.match(payload.system_prompt,/РЕФЕРЕНС ПЕРСОНАЖА V2/);assert.doesNotMatch(payload.system_prompt,/Покажи персонажа целиком/);await accept(profile);assert.equal(c.reference_count,2);
 for(const view of ['three_quarter','full_body'])await accept(await generate(view,view+'-first'));assert.equal(c.reference_count,4);assert.equal(c.status,'Референсы частично подготовлены');
 await patch({sources:[],primary_id:null});assert.equal(c.primary_id,null);assert.equal(c.approved_id,approved);assert.equal(payload.references[1].id,a.id);
 main=await generate('main','main-second');assert.equal(c.approved_id,approved);await accept(main);assert.notEqual(c.approved_id,approved);assert.equal(c.reference_count,1);assert.equal((await req('/api/characters/'+c.id+'/accept',{revision:c.revision,render_id:profile.id})).status,409);
 assert.throws(()=>new Characters(app.store,app.jobs).own({id:'another-user'},c.id));assert.deepEqual(new Characters(app.store,app.jobs).list({id:'another-user'}),[]);
 const bad=await req('/api/characters/'+c.id,{revision:c.revision,sources:['foreign']},'PATCH');assert.equal(bad.status,404);
 const state=(await req('/api/state',null,'GET')).value;assert.equal(state.characters[0].id,c.id);assert.equal(state.characters[0].renders.length,5);assert.equal(calls.length,5);
 assert.equal((await req('/api/assets/'+c.approved_id,null,'DELETE')).status,409);
 // The durable batch pauses after each result and does not pay for the next view before approval.
 let response=await req('/api/characters/'+c.id+'/prepare',{revision:c.revision,approve_each:true},'POST',{'Idempotency-Key':'batch-manual'});assert.equal(response.status,202);c=response.value;
 assert.equal((await req('/api/characters/'+c.id+'/prepare',{revision:c.revision-1,approve_each:true},'POST',{'Idempotency-Key':'batch-manual'})).status,202);
 for(let n=0;n<5;n++){
  app.characters.tick();c=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===c.id);let b=c.batch;assert.equal(b.state,'active');
  await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',b.job_id));app.characters.tick();c=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===c.id);assert.equal(c.batch.state,'waiting');
  const jobCount=app.store.one('SELECT COUNT(*) n FROM jobs').n;app.characters.tick();assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,jobCount);
  await accept(c.renders.find(r=>r.job_id===c.batch.job_id));
 }
 app.characters.tick();c=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===c.id);assert.equal(c.batch.state,'completed');assert.equal(c.reference_count,6);
 // All six standard views are counted, and explicit remakes keep completeness at six.
 for(const view of ['full_body_front','full_body_side'])await accept(await generate(view,view+'-optional'));assert.equal(c.reference_count,6);assert.equal(c.optional_reference_count,0);assert.equal(c.status,'Референсы подготовлены');
 // One selected character expands into its current accepted six views at scene execution.
 const labels={[a.id]:{role:'source',label:'Сцена'},[c.approved_id]:{role:'character',label:c.title}};
 const expanded=sceneCharacterReferences(app.store,c.user_id,[a.id,c.approved_id],labels);
 assert.equal(expanded.references.length,7);assert.equal(expanded.references[0],a.id);
 assert.ok(!expanded.references.includes(approved));assert.ok(!expanded.references.includes(profile.asset_id));
 assert.equal(sceneCharacterReferences(app.store,'foreign',[c.approved_id],labels).references.length,1);
 assert.equal(sceneCharacterReferences(app.store,c.user_id,[c.approved_id],{[c.approved_id]:{role:'style'}}).references.length,1);
 await req('/api/admin/assignment',{operation:'image_edit',connection_id:con.value.id,estimate:1,parameters:{}});
 const sceneJob=app.jobs.create(app.store.one('SELECT * FROM users WHERE id=?',c.user_id),{operation:'image_edit',story_id:c.story_id,description:'Персонаж в сцене',references:[a.id,c.approved_id],reference_labels:labels},'scene-card-bundle');
 const scenePayload=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',sceneJob.id).payload);
 assert.equal(scenePayload.references.length,7);assert.equal(scenePayload.references[0].role,'source');assert.ok(scenePayload.references.slice(1).every(r=>r.role==='character'));
 assert.ok(scenePayload.references.slice(1).every(r=>r.character_id===c.id&&r.title===c.title));
 const renamedMaterials=app.workflows.readMaterials(c.user_id,[{id:c.approved_id,role:'character'}],a.id);
 assert.equal(renamedMaterials[0].title,c.title);assert.equal(renamedMaterials[0].character_id,c.id);
 assert.match(sceneJob.prompt,/Не объединяй их в одного персонажа/);
 assert.match(sceneJob.prompt,/ростовые виды/);assert.match(sceneJob.prompt,/соотношения головы, плеч/);
 app.jobs.settle(sceneJob,0);app.store.run("UPDATE jobs SET state='cancelled' WHERE id=?",sceneJob.id);
 const vision=await req('/api/admin/connection',{name:'Planner body test',model:'qa-vision',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'test-only-key',capabilities:['vision']});
 await req('/api/admin/assignment',{operation:'plan',connection_id:vision.value.id,estimate:1,parameters:{}});
 const planner=app.jobs.create(app.store.one('SELECT * FROM users WHERE id=?',c.user_id),{operation:'plan',story_id:c.story_id,description:'Спланируй персонажа в сцене',references:[a.id,c.approved_id],reference_labels:labels},'planner-body-reference');
 const plannerPayload=JSON.parse(planner.payload);assert.equal(plannerPayload.references.length,3);assert.equal(plannerPayload.references[0].role,'source');assert.equal(plannerPayload.references[1].character_view,'main');assert.equal(plannerPayload.references[2].character_view,'full_body');
 assert.match(planner.prompt,/proportions_reference_ids/);assert.equal(calls.some(x=>x.model==='qa-vision'),false);
 app.jobs.settle(planner,0);app.store.run("UPDATE jobs SET state='cancelled' WHERE id=?",planner.id);
 app.store.run('UPDATE connections SET catalog=? WHERE id=?',JSON.stringify({max_image_references:3}),con.value.id);
 const limitedJob=app.jobs.create(app.store.one('SELECT * FROM users WHERE id=?',c.user_id),{operation:'image_edit',story_id:c.story_id,description:'Персонаж в сцене',references:[a.id,c.approved_id],reference_labels:labels},'scene-limited-card-bundle');
 const limitedPayload=JSON.parse(limitedJob.payload);assert.equal(limitedPayload.references.length,3);assert.equal(limitedPayload.references[0].id,a.id);assert.equal(limitedPayload.references[1].id,c.approved_id);assert.equal(limitedPayload.references[2].character_view,'full_body');assert.equal(limitedPayload.reference_selection.available,7);assert.equal(limitedPayload.reference_selection.used,3);
 app.jobs.settle(limitedJob,0);app.store.run("UPDATE jobs SET state='cancelled' WHERE id=?",limitedJob.id);app.store.run("UPDATE connections SET catalog='{}' WHERE id=?",con.value.id);
 assert.equal((await req('/api/characters/'+c.id+'/prepare',{revision:c.revision},'POST',{'Idempotency-Key':'no-extra-batch'})).status,409);
 // Removing originals preserves the approved identity and the four accepted images.
 await patch({sources:[a.id],primary_id:a.id});const original=app.store.one('SELECT path FROM assets WHERE id=?',a.id);const baseId=c.approved_id;
 assert.equal((await req('/api/characters/'+c.id+'/remove',{revision:c.revision,kind:'sources'})).status,409);
 response=await req('/api/characters/'+c.id+'/remove',{revision:c.revision,kind:'sources',confirm:true});assert.equal(response.status,200,JSON.stringify(response.value));c=response.value;assert.deepEqual(c.sources,[]);assert.equal(c.approved_id,baseId);assert.equal(c.reference_count,6);assert.equal(existsSync(join(dir,'media',original.path)),false);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',baseId));
 // Automatic mode builds only the missing views and accepts them without user clicks.
 const auto=(await req('/api/characters',{title:'Auto'})).value;let ac=(await req('/api/characters/'+auto.id,{revision:auto.revision,note:'Придуманный реалистичный персонаж'},'PATCH')).value;
 response=await req('/api/characters/'+ac.id+'/prepare',{revision:ac.revision,approve_each:false},'POST',{'Idempotency-Key':'batch-automatic'});assert.equal(response.status,202);
 for(let n=0;n<8;n++){app.characters.tick();for(const j of app.store.all("SELECT * FROM jobs WHERE state='queued'"))await app.jobs.execute(j);}
 ac=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===ac.id);assert.equal(ac.reference_count,6);assert.equal(ac.batch.state,'completed');assert.equal(ac.renders.length,6);assert.equal(ac.optional_reference_count,0);
 const removeView=ac.renders.find(r=>r.view==='profile');response=await req('/api/characters/'+ac.id+'/remove',{revision:ac.revision,kind:'render',render_id:removeView.id,confirm:true});assert.equal(response.status,200,JSON.stringify(response.value));ac=response.value;assert.equal(ac.reference_count,5);assert.equal(app.store.one('SELECT id FROM assets WHERE id=?',removeView.asset_id),undefined);
 // Deleting the main removes only that file; all other angles remain visible and downloadable.
 let deletionCard=c;const beforeDeletion=deletionCard.renders.length,preservedViews=deletionCard.renders.filter(r=>r.view!=='main'),deletedMain=deletionCard.renders.find(r=>r.view==='main'&&r.accepted),mainPath=app.store.one('SELECT path FROM assets WHERE id=?',deletionCard.approved_id).path;
 response=await req('/api/characters/'+deletionCard.id+'/remove',{revision:deletionCard.revision,kind:'render',render_id:deletedMain.id,confirm:true});assert.equal(response.status,200,JSON.stringify(response.value));deletionCard=response.value;
 assert.equal(deletionCard.approved_id,null);assert.equal(existsSync(join(dir,'media',mainPath)),false);assert.equal(deletionCard.renders.length,beforeDeletion-1);
 const uiState={assets:app.store.all('SELECT * FROM assets').map(x=>({...x,url:'/media/'+x.id})),quotes:{character:{ready:true}},paid_enabled:true};
 const cardHtml=card=>characterCardView({card,state:uiState,E:x=>String(x),I:()=>'',money:x=>String(x),editing:false});
 let html=cardHtml(deletionCard);assert.match(html,/Основной образ не выбран/);
 for(const r of preservedViews){const a=app.store.one('SELECT * FROM assets WHERE id=?',r.asset_id);assert.ok(existsSync(join(dir,'media',a.path)));assert.ok(html.includes('data-asset="'+r.asset_id+'"'));assert.ok(html.includes('/media/'+r.asset_id+'?download=1'));assert.ok(html.includes('data-character-delete-render="'+r.id+'"'));assert.ok(!html.includes('data-character-accept="'+r.id+'"'));}
 html=cardHtml({...deletionCard,approved_id:'replacement-main'});assert.match(html,/Ракурсы прежнего основного образа сохранены/);for(const r of preservedViews)assert.ok(html.includes('data-asset="'+r.asset_id+'"'));
 // Stop prevents future submissions, while an already queued request remains accounted for.
 response=await req('/api/characters/'+ac.id+'/prepare',{revision:ac.revision,approve_each:false},'POST',{'Idempotency-Key':'batch-to-stop'});assert.equal(response.status,202);app.characters.tick();await req('/api/characters/'+ac.id+'/stop',{});const stoppedCount=app.store.one('SELECT COUNT(*) n FROM jobs').n;app.characters.tick();assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,stoppedCount);
 for(const j of app.store.all("SELECT * FROM jobs WHERE state='queued'"))await app.jobs.execute(j);
 ac=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===ac.id);const kept=ac.approved_id;response=await req('/api/characters/'+ac.id+'/remove',{revision:ac.revision,kind:'card',confirm:true});assert.equal(response.status,200);assert.equal(response.value.deleted_card,true);assert.equal(app.store.one('SELECT kind FROM assets WHERE id=?',kept).kind,'illustration');
 const failureCard=(await req('/api/characters',{title:'Failure'})).value;let fc=(await req('/api/characters/'+failureCard.id,{revision:failureCard.revision,note:'Тестовый персонаж'},'PATCH')).value;
 app.store.run('UPDATE users SET budget=spent+reserved');const beforeBudget=app.store.one('SELECT COUNT(*) n FROM jobs').n;assert.equal((await req('/api/characters/'+fc.id+'/prepare',{revision:fc.revision},'POST',{'Idempotency-Key':'budget-reject'})).status,409);assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,beforeBudget);app.store.run('UPDATE users SET budget=NULL');
 response=await req('/api/characters/'+fc.id+'/prepare',{revision:fc.revision,approve_each:false},'POST',{'Idempotency-Key':'unknown-stop'});assert.equal(response.status,202);app.characters.tick();fc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===fc.id);app.store.run("UPDATE jobs SET state='unknown',error='Тест неизвестного исхода' WHERE id=?",fc.batch.job_id);const unknownCount=app.store.one('SELECT COUNT(*) n FROM jobs').n;app.characters.tick();app.characters.tick();fc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===fc.id);assert.equal(fc.batch.state,'failed');assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,unknownCount);
 // Text creation has a paid preparation boundary; reviewing/redrafting never creates an image.
 let tc=(await req('/api/characters',{title:'Из описания'})).value;assert.equal(tc.style,'auto');
 const normalize=async(key,show_request=true)=>{const r=await req('/api/characters/'+tc.id+'/normalize-description',{revision:tc.revision,request:'Молодой путешественник. Реалистичный.',style:'comic',show_request},'POST',{'Idempotency-Key':key});assert.equal(r.status,202,JSON.stringify(r.value));tc=r.value;await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',tc.concept.job_id));app.characters.tick();tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);};
 await normalize('concept-normal');assert.equal((await req('/api/characters/'+tc.id+'/generate',{revision:tc.revision,view:'main',from_description:true},'POST',{'Idempotency-Key':'no-review-bypass'})).status,409);assert.equal(tc.concept.state,'review');assert.equal(tc.renders.length,0);const afterNorm=app.store.one('SELECT COUNT(*) n FROM jobs').n;app.characters.tick();assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,afterNorm);
 await normalize('concept-redo');assert.equal(tc.concept.state,'review');assert.equal(tc.renders.length,0);
 const edited='Путешественник в синем плаще, комикс, без рюкзака.';response=await req('/api/characters/'+tc.id+'/generate-description',{revision:tc.revision,prompt:edited,style:'comic'},'POST',{'Idempotency-Key':'concept-image'});assert.equal(response.status,202,JSON.stringify(response.value));tc=response.value;
 const cp=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',tc.concept.job_id).payload);assert.deepEqual(cp.references,[]);assert.ok(cp.additional_prompt.includes(edited));assert.match(cp.additional_prompt,/ОБЯЗАТЕЛЬНЫЙ СТИЛЬ.*Комикс/);assert.equal(tc.style,'comic');
 const submittedCount=app.store.one('SELECT COUNT(*) n FROM jobs').n;assert.equal((await req('/api/characters/'+tc.id+'/generate-description',{revision:tc.revision,prompt:edited,style:'comic'},'POST',{'Idempotency-Key':'concept-image'})).status,202);assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,submittedCount);
 await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',tc.concept.job_id));app.characters.tick();tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);assert.equal(tc.concept.state,'completed');assert.equal(tc.approved_id,null);assert.equal(tc.records.filter(r=>r.operation==='normalize').length,2);
 await normalize('concept-auto',false);assert.equal(tc.concept.state,'launch');app.characters.tick();tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);assert.equal(tc.concept.state,'generating');assert.equal(tc.renders.length,2);
 await req('/api/characters/'+tc.id+'/stop-description',{});const stoppedConcept=app.store.one('SELECT COUNT(*) n FROM jobs').n;app.characters.tick();assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,stoppedConcept);

 // A completed text-created main is reused by the ordinary base flow, not paid for twice.
 tc=(await req('/api/characters',{title:'Передача в базовый набор'})).value;
 await normalize('handoff-normal');response=await req('/api/characters/'+tc.id+'/generate-description',{revision:tc.revision,prompt:'Тестовый персонаж',style:'comic'},'POST',{'Idempotency-Key':'handoff-image'});assert.equal(response.status,202);tc=response.value;
 await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',tc.concept.job_id));app.characters.tick();tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);
 const mainJob=tc.concept.job_id,mainRender=tc.renders.find(r=>r.job_id===mainJob),beforeHandoff=app.store.one('SELECT COUNT(*) n FROM jobs').n;
 response=await req('/api/characters/'+tc.id+'/prepare',{revision:tc.revision,approve_each:true},'POST',{'Idempotency-Key':'handoff-batch'});assert.equal(response.status,202);tc=response.value;assert.equal(tc.batch.job_id,mainJob);assert.equal(tc.batch.state,'waiting');app.characters.tick();assert.equal(app.store.one('SELECT COUNT(*) n FROM jobs').n,beforeHandoff);
 response=await req('/api/characters/'+tc.id+'/accept',{revision:tc.revision,render_id:mainRender.id});assert.equal(response.status,200);tc=response.value;await req('/api/characters/'+tc.id+'/stop',{});tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);
 // A fresh unsubmitted draft cannot disable the already accepted character's ordinary routes.
 await normalize('handoff-new-draft');assert.equal(tc.concept.state,'review');const stableMain=tc.approved_id;
 response=await req('/api/characters/'+tc.id+'/generate',{revision:tc.revision,view:'profile'},'POST',{'Idempotency-Key':'handoff-profile'});assert.equal(response.status,202,JSON.stringify(response.value));tc=response.value;const pr=tc.renders.find(r=>r.view==='profile');const pp=JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',pr.job_id).payload);assert.equal(pp.references[0].id,stableMain);assert.equal(pp.additional_prompt.includes(tc.concept.prompt),false);
 await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',pr.job_id));response=await req('/api/characters/'+tc.id+'/accept',{revision:tc.revision,render_id:pr.id});assert.equal(response.status,200);tc=response.value;
 response=await req('/api/characters/'+tc.id+'/prepare',{revision:tc.revision,approve_each:false},'POST',{'Idempotency-Key':'handoff-rest'});assert.equal(response.status,202,JSON.stringify(response.value));tc=response.value;assert.deepEqual(tc.batch.views,['three_quarter','full_body','full_body_front','full_body_side']);
 for(let n=0;n<6;n++){app.characters.tick();for(const j of app.store.all("SELECT * FROM jobs WHERE state='queued'"))await app.jobs.execute(j);}
 tc=(await req('/api/state',null,'GET')).value.characters.find(x=>x.id===tc.id);assert.equal(tc.reference_count,6);assert.equal(tc.approved_id,stableMain);assert.equal(tc.concept.state,'review');assert.equal(tc.batch.state,'completed');

 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
