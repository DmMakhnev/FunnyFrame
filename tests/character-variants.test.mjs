import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {characterCardView,characterChangeReview} from '../public/character-card.js';
import {libraryAssets} from '../public/character-library.js';

test('character image changes preserve the base until approval and save independent variants or update explicitly',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'character-variants-')),image=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),calls=[];
 const app=createApp({directory:dir,transport:async(url,options)=>{const body=JSON.parse(options.body);calls.push(body);return Response.json(body.model==='test-text'?{choices:[{message:{content:'Добавь естественные цвета, сохрани внешность и возраст.'}}],usage:{cost:0.01}}:{choices:[{message:{images:[{image_url:{url:'data:image/png;base64,'+image.toString('base64')}}]}}],usage:{cost:0.1}});}});app.jobs.stopped=true;app.workflows.stopped=true;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let cookie='';
 const req=async(path,body,method='POST',key)=>{const r=await fetch(base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const value=await r.json();return {status:r.status,value};};
 try{
 await req('/api/setup',{login:'variantadmin',password:'variant-password-123'});
 for(const [model,op]of[['test-image','character'],['test-text','normalize']]){const con=(await req('/api/admin/connection',{name:model,model,provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'test-key',capabilities:['image','image_edit','text']})).value;assert.equal((await req('/api/admin/assignment',{operation:op,connection_id:con.id,estimate:1,parameters:{}})).status,200);}
 app.store.set('paid_enabled','true');let c=(await req('/api/characters',{title:'Герой'})).value;
 c=(await req('/api/characters/'+c.id,{revision:c.revision,note:'Мужчина',style:'photographic'},'PATCH')).value;
 c=(await req('/api/characters/'+c.id+'/generate',{revision:c.revision,view:'main'},'POST','original-main')).value;await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',c.renders[0].job_id));
 c=(await req('/api/characters/'+c.id+'/accept',{revision:c.revision,render_id:c.renders[0].id})).value;const original=c.approved_id,originalCard=c.id;
 const get=()=>app.characters.public(app.characters.own({id:c.user_id},originalCard));
 const change=async(key,style)=>{c=get();let result=await req('/api/characters/'+c.id+'/normalize-description',{revision:c.revision,mode:'change',request:'Добавь цвет и измени стиль',style,show_request:true},'POST',key);assert.equal(result.status,202);c=result.value;await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',c.concept.job_id));app.characters.tick();c=get();assert.equal(c.concept.state,'review');result=await req('/api/characters/'+c.id+'/generate-description',{revision:c.revision,prompt:c.concept.prompt,style},'POST',key+'-image');assert.equal(result.status,202,JSON.stringify(result.value));c=result.value;const job=app.store.one('SELECT * FROM jobs WHERE id=?',c.concept.job_id),payload=JSON.parse(job.payload);assert.equal(payload.references[0].id,c.approved_id);assert.match(job.prompt,/ИЗМЕНЕНИЕ ОБРАЗА/);assert.equal(c.style,'photographic');await app.jobs.execute(job);app.characters.tick();c=get();assert.equal(c.approved_id,original);return c;};
 await change('change-first','stylized_3d');const changedJob=c.concept.job_id,render=c.renders.find(r=>r.job_id===changedJob);assert.equal((await req('/api/characters/'+c.id+'/accept',{revision:c.revision,render_id:render.id})).status,409);
 assert.throws(()=>app.characters.applyChange({id:'foreign'},c.id,{revision:c.revision,target:'variant'}));
 assert.equal((await req('/api/characters/'+c.id+'/apply-change',{revision:c.revision-1,target:'variant'})).status,409);
 const before=calls.length;let result=await req('/api/characters/'+c.id+'/apply-change',{revision:c.revision,target:'variant',title:'Герой · мультяшный'});assert.equal(result.status,200,JSON.stringify(result.value));const variant=result.value;
 assert.notEqual(variant.id,c.id);assert.equal(variant.variant_of,originalCard);assert.equal(variant.approved_id,render.asset_id);assert.equal(variant.sources.length,0);assert.equal(variant.style,'stylized_3d');assert.equal(variant.reference_count,1);assert.ok(variant.records.some(r=>r.id===changedJob));assert.equal(get().approved_id,original);assert.equal(calls.length,before);
 result=await req('/api/characters/'+originalCard+'/apply-change',{revision:c.revision,target:'variant',title:'Дубликат'});assert.equal(result.value.id,variant.id);assert.equal(app.store.one('SELECT COUNT(*) n FROM character_cards').n,2);
 await change('change-second','photographic');const newId=c.renders.find(r=>r.job_id===c.concept.job_id).asset_id;
 result=await req('/api/characters/'+c.id+'/apply-change',{revision:c.revision,target:'update'});assert.equal(result.status,200);assert.equal(result.value.id,originalCard);assert.equal(result.value.approved_id,newId);assert.ok(result.value.renders.some(r=>r.asset_id===original));assert.equal(app.characters.own({id:c.user_id},variant.id).approved_id,variant.approved_id);
 // An old uncertain request protects a file, but does not prevent removing its card link.
 c=get();const oldRender=c.renders.find(r=>r.asset_id===original),user=app.store.one('SELECT * FROM users WHERE id=?',c.user_id);
 const held=app.jobs.create(user,{operation:'character',story_id:c.story_id,description:'Тест удержания исходника',references:[original]},'held-reference-test');app.store.run("UPDATE jobs SET state='unknown' WHERE id=?",held.id);
 c=get();assert.match(c.renders.find(r=>r.id===oldRender.id).removal_reason,/не сверен/);
 assert.equal((await req('/api/characters/'+c.id+'/remove',{revision:c.revision,kind:'render',render_id:oldRender.id,confirm:true})).status,409);
 assert.throws(()=>app.characters.remove({id:'foreign'},c.id,{revision:c.revision,kind:'render_link',render_id:oldRender.id}));
 const reserve=app.store.one('SELECT reserved FROM users WHERE id=?',c.user_id).reserved,oldPath=app.store.one('SELECT path FROM assets WHERE id=?',original).path;
 const detached=await req('/api/characters/'+c.id+'/remove',{revision:c.revision,kind:'render_link',render_id:oldRender.id,confirm:true});assert.equal(detached.status,200,JSON.stringify(detached.value));assert.equal(detached.value.deletion.detached,true);assert.equal(detached.value.approved_id,newId);assert.ok(!detached.value.renders.some(r=>r.id===oldRender.id));assert.ok(existsSync(join(dir,'media',oldPath)));assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',held.id).state,'unknown');assert.equal(app.store.one('SELECT reserved FROM users WHERE id=?',c.user_id).reserved,reserve);
 c=get();const renamed=await req('/api/characters/'+c.id,{revision:c.revision,title:'НаукаЭн'},'PATCH');assert.equal(renamed.status,200);
 const state=(await req('/api/state',null,'GET')).value;assert.equal(state.assets.find(a=>a.id===newId).title,'НаукаЭн');assert.ok(!state.assets.filter(a=>a.character_card_id===originalCard).some(a=>a.title.includes('Герой')));assert.ok(JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',changedJob).payload).description.includes('Герой')); assert.ok(!Object.hasOwn(state.character_styles,'animal'));assert.ok(!Object.hasOwn(state.character_styles,'fantastic'));assert.match(state.character_styles.stylized_3d,/P-X-R/);assert.ok(state.character_styles.detailed_comic);
 const html=characterCardView({card:result.value,state,E:String,I:()=>'',money:String,editing:false});assert.match(html,/Изменить образ/);assert.match(html,/<details class="panel character-sources" >/);assert.doesNotMatch(html,/Сгенерировать персонажа по описанию/);assert.match(characterChangeReview({card:c,state,E:String}),/Как отдельный вариант/);
 assert.equal((await req('/api/assets/seed-fox/hide',{})).status,200);const after=(await req('/api/state',null,'GET')).value;assert.ok(after.assets.find(a=>a.id==='seed-fox').hidden_example);assert.ok(!libraryAssets(after.assets,after.characters).some(a=>a.id==='seed-fox'));assert.ok(app.store.one("SELECT id FROM assets WHERE id='seed-fox'"));assert.equal((await req('/api/assets/'+original+'/hide',{})).status,404);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
