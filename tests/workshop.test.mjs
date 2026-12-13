import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';
import { imageInfo } from '../lib/media.mjs';
import {createHash} from 'node:crypto';

let app,base,dir,adminCookie,userCookie,otherCookie,userId,otherId,storyId,assetId,connectionId;
let providerMode='image',calls=[];
const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url));
const fakeTransport=async(url,options)=>{
  calls.push({url,method:options.method,body:options.body?(Buffer.isBuffer(options.body)?{audioBytes:options.body.length}:JSON.parse(options.body)):null,headers:options.headers});
  if(providerMode==='stt')return Response.json({result:'Тестовая диктовка без сохранения исходного текста.'});
  if(providerMode==='timeout')throw new Error('Network timeout');
  if(providerMode==='request-timeout')throw new DOMException('Timeout','TimeoutError');
  if(providerMode==='detailed-reject')return Response.json({error:{message:'Audio required; secret test-diagnostic-key must stay private'}},{status:400});
  if(providerMode==='trace-503')return Response.json({error:{message:'Upstream unavailable '+options.headers.Authorization.slice(7)}},{status:503,headers:{'X-Generation-Id':'gen-safe-trace'}});
  if(providerMode==='missing-video-id')return Response.json({status:'pending'},{status:202,headers:{'X-Request-Id':'req-video-trace'}});
  if(providerMode==='unsupported-audio-parameter')return Response.json({error:{message:'generate_audio is not supported for this model.'}},{status:400});
  if(providerMode==='reject')return new Response('{}',{status:429});
  if(providerMode==='video'&&options.method==='POST')return Response.json({id:'external-video-1',status:'queued'});
  if(providerMode==='poll-error')return new Response('{}',{status:503});
  if(providerMode==='text')return Response.json({choices:[{message:{content:'Лисёнок идёт по солнечному лесу.'}}],usage:{cost:1.25}});
  if(providerMode==='yandex-text')return Response.json({output:[{content:[{type:'output_text',text:'Подготовленный текст через Yandex.'}]}]});
  return Response.json({choices:[{message:{images:[{image_url:{url:'data:image/png;base64,'+image.toString('base64')}}]}}],usage:providerMode==='unknown-cost'?{}:{cost:2.5}});
};
async function request(path,{cookie,method='GET',body,headers={}}={}){
  const res=await fetch(base+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},body:body?JSON.stringify(body):undefined});
  const raw=await res.text();let value;try{value=JSON.parse(raw);}catch{value=raw;}
  return {status:res.status,value,cookie:res.headers.get('set-cookie')?.split(';')[0],headers:res.headers};
}
const adminPost=(p,b)=>request('/api/admin/'+p,{cookie:adminCookie,method:'POST',body:b});
const userPost=(p,b,headers={})=>request('/api/'+p,{cookie:userCookie,method:'POST',body:b,headers});
const launch=(key,extra={})=>userPost('jobs',{story_id:storyId,operation:'image',description:'Лисёнок идёт по лесу',references:[assetId],ratio:'1:1',...extra},{'Idempotency-Key':key});
async function settleAll(){for(const j of app.store.all("SELECT * FROM jobs WHERE cost_state='reserved'")){app.jobs.settle(j,0);app.store.run("UPDATE jobs SET state='failed' WHERE id=?",j.id);}}

before(async()=>{dir=mkdtempSync(join(process.cwd(),'work','test-'));app=createApp({directory:dir,transport:fakeTransport});app.jobs.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;});
after(async()=>{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','test-')));rmSync(dir,{recursive:true,force:true});});

test('first-run setup creates one admin, hashes password and protects private API',async()=>{
  assert.equal((await request('/api/state')).status,401);
  const r=await request('/api/setup',{method:'POST',body:{login:'owner',password:'local-test-password-2026'}});
  assert.equal(r.status,200);adminCookie=r.cookie;
  assert.notEqual(app.store.one('SELECT password FROM users').password,'local-test-password-2026');
  assert.equal((await request('/api/setup',{method:'POST',body:{login:'second',password:'local-test-password-2026'}})).status,409);
});
test('one-use invitation is hashed, activates an account and cannot be reused',async()=>{
  const invite=await adminPost('invites',{budget:500,days:7});assert.equal(invite.status,200);
  const listed=await request('/api/admin',{cookie:adminCookie});assert.equal(JSON.stringify(listed.value).includes(invite.value.token),false);
  const joinResult=await request('/api/join',{method:'POST',body:{token:invite.value.token,login:'writer',password:'writer-test-password'}});assert.equal(joinResult.status,200);userCookie=joinResult.cookie;
  assert.equal((await request('/api/join',{method:'POST',body:{token:invite.value.token,login:'writer2',password:'writer-test-password'}})).status,403);
  userId=(await request('/api/state',{cookie:userCookie})).value.user.id;
  const second=await adminPost('invites',{budget:500,days:7});const other=await request('/api/join',{method:'POST',body:{token:second.value.token,login:'other',password:'other-test-password'}});otherCookie=other.cookie;otherId=(await request('/api/state',{cookie:otherCookie})).value.user.id;
});
test('revoked invitations cannot create accounts and ordinary users cannot administer',async()=>{
  const inv=await adminPost('invites',{budget:null,days:1});await adminPost('revoke',{id:inv.value.id});
  assert.equal((await request('/api/join',{method:'POST',body:{token:inv.value.token,login:'third',password:'third-test-password'}})).status,403);
  assert.equal((await request('/api/admin',{cookie:userCookie})).status,403);
});
test('cross-origin writes are rejected',async()=>{
  assert.equal((await userPost('stories',{title:'Blocked'},{Origin:'https://another.example'})).status,403);
});

test('work tab dismissal is shared across sessions of one account and isolated from other accounts',async()=>{
 const sid=(await userPost('stories',{title:'Shared work'})).value.id;
 const jid='ab'.repeat(16),time=new Date().toISOString();
 app.store.run("INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,created,updated,idempotency) VALUES(?,?,?,'image','failed','','{}','{}',0,?,?,?)",jid,userId,sid,time,time,'dismiss-test');
 assert.equal((await userPost('work-tabs/dismiss',{id:'job:'+jid,token:'failed'})).status,200);
 const login=await request('/api/login',{method:'POST',body:{login:'writer',password:'writer-test-password'}});
 assert.equal((await request('/api/state',{cookie:login.cookie})).value.work_dismissals['job:'+jid],'failed');
 assert.equal((await request('/api/state',{cookie:otherCookie})).value.work_dismissals['job:'+jid],undefined);
 assert.equal((await request('/api/work-tabs/dismiss',{cookie:otherCookie,method:'POST',body:{id:'job:'+jid,token:'failed'}})).status,404);
 app.store.run('DELETE FROM jobs WHERE id=?',jid);app.store.run('DELETE FROM stories WHERE id=?',sid);
});
test('stories persist approved fields without raw transcript or audio',async()=>{
  const r=await userPost('stories',{title:'Лесная история'});storyId=r.value.id;
  await request('/api/stories/'+storyId,{cookie:userCookie,method:'PATCH',body:{note:'Моя заметка',draft:{description:'Исправленный замысел',raw_transcript:'DO NOT STORE',audio:'DO NOT STORE',movement:'Лисёнок идёт',style:'Книжная графика',mode:'image'}}});
  const state=(await request('/api/state',{cookie:userCookie})).value;
  assert.equal(state.stories[0].note,'Моя заметка');assert.equal(state.stories[0].draft.movement,'Лисёнок идёт');
  assert.equal(JSON.stringify(state).includes('DO NOT STORE'),false);
  assert.equal((await request('/api/stories/'+storyId,{cookie:otherCookie,method:'PATCH',body:{title:'Wrong'}})).status,404);
});
test('starter library includes three reusable characters and three settings',async()=>{
  const state=(await request('/api/state',{cookie:userCookie})).value;
  assert.equal(state.assets.filter(a=>a.user_id===null&&a.kind==='character').length,3);
  assert.equal(state.assets.filter(a=>a.user_id===null&&a.kind==='setting').length,3);
  assert.equal(imageInfo(image).ratio,'1:1');
});
test('upload persists image, inherits reduced ratio, restricts ownership and downloads',async()=>{
  const source_sha256=createHash('sha256').update(image).digest('hex');
  const before=app.store.one('SELECT COUNT(*) AS n FROM assets').n;
  assert.equal((await userPost('upload',{data:image.toString('base64'),source_size:image.length+1,source_sha256})).status,400);
  assert.equal((await userPost('upload',{data:image.toString('base64'),source_size:image.length,source_sha256:'0'.repeat(64)})).status,400);
  assert.equal(app.store.one('SELECT COUNT(*) AS n FROM assets').n,before);
  const r=await userPost('upload',{title:'Мой Рыжик',story_id:storyId,data:image.toString('base64'),source_size:image.length,source_sha256});assert.equal(r.status,200);assetId=r.value.id;
  assert.equal(r.value.file_size,image.length);assert.equal(r.value.source_preserved,true);assert.ok(r.value.width>0&&r.value.height>0);
  assert.equal(r.value.ratio,'1:1');
  assert.equal((await request('/api/state',{cookie:userCookie})).value.assets.find(a=>a.id===assetId).file_size,image.length);
  assert.equal((await request('/media/'+assetId,{cookie:otherCookie})).status,404);
  assert.equal((await request('/media/'+assetId,{cookie:adminCookie})).status,404);
  const download=await fetch(base+'/media/'+assetId+'?download=1',{headers:{Cookie:userCookie}});assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/attachment/);assert.deepEqual(Buffer.from(await download.arrayBuffer()),image);
  assert.equal((await userPost('upload',{data:Buffer.from('<svg/>').toString('base64')})).status,400);
});
test('material can belong to two stories without copying, deleting story keeps file',async()=>{
  const st=await userPost('stories',{title:'Другая история'});
  await request('/api/assets/'+assetId,{cookie:userCookie,method:'PATCH',body:{story_id:st.value.id}});
  const state=(await request('/api/state',{cookie:userCookie})).value;assert.equal(state.links.filter(l=>l.asset_id===assetId).length,2);
  await request('/api/stories/'+st.value.id,{cookie:userCookie,method:'DELETE'});
  assert.equal((await fetch(base+'/media/'+assetId,{headers:{Cookie:userCookie}})).status,200);
  const r=await request('/api/assets/'+assetId,{cookie:userCookie,method:'DELETE'});assert.equal(r.status,409);assert.equal(r.value.dependencies[0].id,storyId);
});
test('ratings are optional, reversible and not tied to saving',async()=>{
  for(const rating of [-1,1,0]){const r=await request('/api/assets/'+assetId,{cookie:userCookie,method:'PATCH',body:{rating}});assert.equal(r.status,200);}
  assert.equal(app.store.one('SELECT rating FROM assets WHERE id=?',assetId).rating,0);
});
test('feedback shares content only by explicit choice',async()=>{
  await userPost('feedback',{asset_id:assetId,comment:'Не нравится цвет',shared:false});
  let adminState=(await request('/api/admin',{cookie:adminCookie})).value;
  assert.equal(adminState.feedback[0].snapshot,null);
  assert.equal((await request('/api/admin/shared/'+adminState.feedback[0].id,{cookie:adminCookie})).status,404);
  await userPost('feedback',{asset_id:assetId,comment:'Посмотрите картинку',shared:true});
  adminState=(await request('/api/admin',{cookie:adminCookie})).value;const f=adminState.feedback.find(f=>f.shared);
  assert.equal((await fetch(base+'/api/admin/shared/'+f.id,{headers:{Cookie:adminCookie}})).status,200);
});
test('generation is blocked until configured and explicitly enabled',async()=>{
  assert.equal((await launch('disabled-request-1234')).status,409);assert.equal(calls.length,0);
});
test('connection keys are encrypted, never returned, and endpoint allowlist prevents secret exfiltration',async()=>{
  assert.equal((await adminPost('connection',{name:'Unsafe',model:'x',base_url:'http://127.0.0.1:1',key:'not-a-real-key'})).status,400);
  const result=await adminPost('connection',{name:'Изображения',capabilities:['image','image_edit'],model:'test-image',base_url:'https://routerai.ru/api/v1',key:'not-a-real-key'});assert.equal(result.status,200);connectionId=result.value.id;
  assert.notEqual(app.store.one('SELECT secret FROM connections WHERE id=?',connectionId).secret,'not-a-real-key');
  assert.equal(JSON.stringify((await request('/api/admin',{cookie:adminCookie})).value).includes('not-a-real-key'),false);
  await adminPost('assignment',{operation:'image',connection_id:connectionId,estimate:30});await adminPost('settings',{pilot_budget:10000,paid_enabled:true});
});
test('idempotency reserves once, image execution stores one result and actual cost',async()=>{
  providerMode='image';calls=[];
  const r=await launch('single-image-request-1234');assert.equal(r.status,202);
  const repeated=await launch('single-image-request-1234');assert.equal(repeated.value.id,r.value.id);
  assert.equal(app.store.one('SELECT reserved FROM users WHERE id=?',userId).reserved,30000);
  const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);await app.jobs.execute(job);
  const done=app.store.one('SELECT * FROM jobs WHERE id=?',job.id);assert.equal(done.state,'completed');assert.equal(done.cost,2500);assert.equal(calls.length,1);
  assert.equal(calls[0].body.messages.find(m=>m.role==='user').content[1].image_url.url.startsWith('data:image/png'),true);
  const user=app.store.one('SELECT * FROM users WHERE id=?',userId);assert.equal(user.spent,2500);assert.equal(user.reserved,0);
  const result=app.store.one('SELECT * FROM assets WHERE id=?',done.asset_id);assert.equal(result.user_id,userId);assert.equal(result.ratio,'1:1');
  const adminData=JSON.stringify((await request('/api/admin',{cookie:adminCookie})).value);assert.equal(adminData.includes('Лисёнок идёт по лесу'),false);
  assert.equal((await request('/api/job-detail/'+job.id,{cookie:otherCookie})).status,404);
});
test('personal budget accounts for reservations and unlimited users still obey pilot budget',async()=>{
  await adminPost('user',{id:userId,budget:40});
  const first=await launch('reserve-budget-first-1234');assert.equal(first.status,202);
  assert.equal((await launch('reserve-budget-second-1234')).status,409);
  await settleAll();await adminPost('user',{id:userId,budget:null});
  const spent=app.store.one('SELECT SUM(spent) AS n FROM users').n;
  await adminPost('settings',{pilot_budget:(spent+10000)/1000,paid_enabled:true});
  assert.equal((await launch('pilot-budget-block-1234')).status,409);
  await adminPost('settings',{pilot_budget:10000,paid_enabled:true});await adminPost('user',{id:userId,budget:500});
});
test('unknown POST outcome is held for reconciliation and never auto-resubmitted',async()=>{
  providerMode='timeout';calls=[];const r=await launch('unknown-outcome-12345');const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);await app.jobs.execute(job);
  const uncertain=app.store.one('SELECT * FROM jobs WHERE id=?',job.id);assert.equal(uncertain.state,'unknown');assert.equal(uncertain.cost_state,'reserved');assert.equal(calls.length,1);
  app.jobs.stopped=false;await app.jobs.tick();app.jobs.stopped=true;assert.equal(calls.length,1);
  assert.equal((await request('/api/assets/'+assetId+'?confirm=1',{cookie:userCookie,method:'DELETE'})).status,409);
  assert.equal((await adminPost('reconcile',{id:job.id,cost:1,note:'Подтверждено в тестовом журнале'})).status,200);
  assert.equal(app.store.one('SELECT cost FROM jobs WHERE id=?',job.id).cost,1000);
});
test('provider response timeout explains the stopped wait and retains uncertain cost',async()=>{
  providerMode='request-timeout';calls=[];const r=await launch('response-timeout-12345');await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.state,'unknown');assert.equal(j.cost_state,'reserved');assert.match(j.error,/не ответила за 5 мин/);assert.equal(calls.length,1);
});

test('definitive provider rejection releases reservation without automatic retry',async()=>{
  providerMode='reject';calls=[];const r=await launch('provider-reject-12345');await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.state,'failed');assert.equal(j.cost,0);assert.equal(calls.length,1);
});
test('successful result with unknown cost remains reserved until explicit reconciliation',async()=>{
  providerMode='unknown-cost';const r=await launch('missing-cost-123456');await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.state,'completed');assert.equal(j.cost,null);assert.equal(j.cost_state,'reserved');
  await adminPost('reconcile',{id:j.id,cost:3.2,note:'Стоимость подтверждена'});assert.equal(app.store.one('SELECT cost FROM jobs WHERE id=?',j.id).cost,3200);
});
test('video keeps external task id; failed polling never submits another paid request',async()=>{
  const c=await adminPost('connection',{name:'Видео',capabilities:['video'],model:'test-video',base_url:'https://routerai.ru/api/v1',key:'test-video-key'});
  await adminPost('assignment',{operation:'video',connection_id:c.value.id,estimate:50});
  providerMode='video';calls=[];const r=await launch('video-one-task-123456',{operation:'video',duration:5});assert.equal(r.status,202);
  await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.external_id,'external-video-1');assert.equal(j.state,'processing');
  providerMode='poll-error';await app.jobs.execute(j);await app.jobs.execute(j);
  assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(calls.filter(c=>c.url.endsWith('/videos/external-video-1')).length,2);
  app.jobs.settle(j,0);app.store.run("UPDATE jobs SET state='failed' WHERE id=?",j.id);
});
test('server restart marks uncertain submissions without creating paid requests',async()=>{
  providerMode='image';calls=[];const r=await launch('restart-case-1234567');app.store.run("UPDATE jobs SET state='submitting' WHERE id=?",r.value.id);app.jobs.recover();assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',r.value.id).state,'unknown');assert.equal(calls.length,0);await settleAll();
});
test('revoking user access invalidates their existing session',async()=>{
  await adminPost('user',{id:otherId,active:false});assert.equal((await request('/api/state',{cookie:otherCookie})).status,401);
});
test('approved draft survives reopening the database',async()=>{
  const reopened=new Store(dir);const value=reopened.owned('stories',storyId,userId);reopened.close();assert.equal(JSON.parse(value.draft).description,'Исправленный замысел');
  assert.equal(app.store.one('PRAGMA user_version').user_version,6);
});
test('unexpected Host is rejected before first-run or private operations',async()=>{
  const status=await new Promise((resolve,reject)=>{const req=http.get(base+'/api/session',{headers:{Host:'attacker.example'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});assert.equal(status,421);
});
test('custom prompt is frozen for one job and normalization has its own metered request',async()=>{
  providerMode='image';calls=[];
  const r=await launch('technical-prompt-12345',{custom_prompt:'Мой уточнённый технический промпт'});const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.ok(j.prompt.includes('Мой уточнённый технический промпт'));assert.ok(j.prompt.startsWith(JSON.parse(j.payload).system_prompt));await app.jobs.execute(j);assert.equal(calls[0].body.messages[0].content,JSON.parse(j.payload).system_prompt);assert.ok(calls[0].body.messages.find(m=>m.role==='user').content[0].text.includes('Мой уточнённый технический промпт'));
  const c=await adminPost('connection',{name:'Текст',capabilities:['text'],model:'test-text',base_url:'https://routerai.ru/api/v1',key:'text-only-test-key'});await adminPost('assignment',{operation:'normalize',connection_id:c.value.id,estimate:5});
  providerMode='text';const textJob=await launch('normalize-only-123456',{operation:'normalize',references:[]});assert.equal(textJob.status,202);await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',textJob.value.id));
  const completed=app.store.one('SELECT * FROM jobs WHERE id=?',textJob.value.id);assert.equal(completed.cost,1250);assert.equal(JSON.parse(completed.payload).result,'Лисёнок идёт по солнечному лесу.');assert.equal(completed.asset_id,null);
});
test('polling repeated failures pauses safely and manual check retains external id',async()=>{
  providerMode='video';calls=[];const r=await launch('video-manual-check-1234',{operation:'video',duration:5});await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  providerMode='poll-error';for(let i=0;i<12;i++)await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  let j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.state,'unknown');assert.equal(calls.filter(c=>c.method==='POST').length,1);
  assert.equal((await userPost('jobs/'+j.id+'/check',{})).status,200);j=app.store.one('SELECT * FROM jobs WHERE id=?',j.id);assert.equal(j.state,'processing');assert.equal(j.external_id,'external-video-1');
  app.jobs.settle(j,0);app.store.run("UPDATE jobs SET state='failed' WHERE id=?",j.id);
});
test('prepared image is a new variant of its source and source remains intact',async()=>{
  const r=await userPost('upload',{title:'Подготовленный кадр',parent_id:assetId,story_id:storyId,data:image.toString('base64')});assert.equal(r.status,200);
  const source=app.store.one('SELECT * FROM assets WHERE id=?',assetId),variant=app.store.one('SELECT * FROM assets WHERE id=?',r.value.id);assert.equal(variant.parent_id,assetId);assert.equal(variant.group_id,source.group_id);assert.notEqual(variant.path,source.path);
});
test('one registered model can be assigned to different operations; video settings belong to assignment snapshots',async()=>{
  const result=await adminPost('connection',{name:'Универсальная модель',capabilities:['text','image','video'],model:'test-multimodal',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'shared-model-test-key'});
  assert.equal(result.status,200);const cid=result.value.id;
  for(const operation of ['normalize','image','video'])assert.equal((await adminPost('assignment',{operation,connection_id:cid,estimate:10,...(operation==='video'?{parameters:{durations:[7,14],resolution:'1080p'}}:{})})).status,200);
  const state=(await request('/api/state',{cookie:userCookie})).value;
  assert.deepEqual(state.quotes.video.durations,[7,14]);
  assert.equal((await launch('duration-now-on-operation-123',{operation:'video',duration:5})).status,400);
  const r=await launch('shared-model-video-snapshot-123',{operation:'video',duration:7});assert.equal(r.status,202);
  const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id),snapshot=JSON.parse(job.connection),payload=JSON.parse(job.payload);
  assert.equal(snapshot.id,cid);assert.equal('durations' in snapshot,false);assert.equal('resolution' in snapshot,false);
  assert.equal(payload.operation_settings.resolution,'1080p');assert.deepEqual(payload.operation_settings.durations,[7,14]);assert.ok(payload.operation_settings.photo_tasks.animate);
  await adminPost('assignment',{operation:'video',connection_id:cid,estimate:20,parameters:{durations:[5],resolution:'720p'}});
  assert.equal(JSON.parse(app.store.one('SELECT payload FROM jobs WHERE id=?',job.id).payload).operation_settings.resolution,'1080p');
  const adminState=(await request('/api/admin',{cookie:adminCookie})).value;
  const model=adminState.connections.find(c=>c.id===cid);assert.equal('durations' in model,false);assert.equal('resolution' in model,false);
  assert.deepEqual(adminState.assignments.filter(a=>a.connection_id===cid).map(a=>a.operation).sort(),['image','normalize','video']);
  await settleAll();
});
test('migration moves existing video settings to assignment without losing model or key',()=>{
  const migrationDir=mkdtempSync(join(process.cwd(),'work','test-migration-'));
  let db=new Store(migrationDir);
  try{
    const encrypted=db.encrypt('migration-only-test-key');
    db.db.exec("ALTER TABLE connections ADD COLUMN durations TEXT NOT NULL DEFAULT '[7,14]'; ALTER TABLE connections ADD COLUMN resolution TEXT NOT NULL DEFAULT '1080p'; ALTER TABLE assignments DROP COLUMN parameters; ALTER TABLE assignments DROP COLUMN system_prompt; ALTER TABLE assignments DROP COLUMN revision; ALTER TABLE connections DROP COLUMN capabilities; ALTER TABLE connections DROP COLUMN project; PRAGMA user_version=1;");
    db.run('INSERT INTO connections(id,name,provider,model,base_url,protocol,secret) VALUES(?,?,?,?,?,?,?)','legacy-model','Модель','RouterAI','legacy-name','https://routerai.ru/api/v1','router-video',encrypted);
    db.run('UPDATE assignments SET connection_id=?,estimate=? WHERE operation=?','legacy-model',12345,'video');
    db.close();db=new Store(migrationDir);
    const c=db.one('SELECT * FROM connections WHERE id=?','legacy-model'),a=db.one("SELECT * FROM assignments WHERE operation='video'");
    assert.equal(c.protocol,'routerai');assert.equal(c.secret,encrypted);assert.equal(c.model,'legacy-name');assert.equal('durations' in c,false);assert.equal('resolution' in c,false);
    assert.equal(a.connection_id,c.id);assert.equal(a.estimate,12345);assert.deepEqual(JSON.parse(a.parameters),{durations:[7,14],resolution:'1080p'});
    db.close();db=new Store(migrationDir);assert.deepEqual(JSON.parse(db.one("SELECT parameters FROM assignments WHERE operation='video'").parameters),{durations:[7,14],resolution:'1080p'});
  }finally{db.close();assert.ok(migrationDir.startsWith(join(process.cwd(),'work','test-')));rmSync(migrationDir,{recursive:true,force:true});}
});
test('competencies filter assignments and vision is not mistaken for image generation',async()=>{
  const c=await adminPost('connection',{name:'Только анализ картинок',provider:'RouterAI',model:'test-vision',base_url:'https://routerai.ru/api/v1',key:'vision-test-key',capabilities:['text','vision']});assert.equal(c.status,200);
  assert.equal((await adminPost('assignment',{operation:'image',connection_id:c.value.id,estimate:1})).status,400);
  assert.equal((await adminPost('assignment',{operation:'describe_image',connection_id:c.value.id,estimate:1})).status,200);
  const metadata=(await request('/api/admin',{cookie:adminCookie})).value.connections.find(x=>x.id===c.value.id);
  assert.deepEqual(metadata.output,['text']);assert.ok(metadata.input.includes('image'));
});
test('editable operation prompts are sent separately, stay mandatory and are frozen for existing jobs',async()=>{
  const c=app.store.one("SELECT id FROM connections WHERE model='test-multimodal'");
  await adminPost('assignment',{operation:'image',connection_id:c.id,estimate:10,system_prompt:'Системная инструкция А.'});
  const r=await launch('editable-prompt-snapshot-123',{custom_prompt:'Дополнительное задание автора.'});assert.equal(r.status,202);
  const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);
  await adminPost('assignment',{operation:'image',connection_id:c.id,estimate:10,system_prompt:'Системная инструкция Б.'});
  providerMode='image';calls=[];await app.jobs.execute(job);
  assert.equal(calls[0].body.messages[0].role,'system');assert.equal(calls[0].body.messages[0].content,'Системная инструкция А.');
  assert.ok(calls[0].body.messages[1].content[0].text.includes('Дополнительное задание автора.'));
  assert.ok(!calls[0].body.messages[1].content[0].text.includes('Системная инструкция Б.'));
  const preview=await userPost('prompt-preview',{description:'Авторский замысел',operation:'image',references:[assetId]});assert.equal(preview.value.system_prompt,'Системная инструкция Б.');assert.equal(preview.value.additional_prompt,'Авторский замысел');
});
test('prompt preparation uses its own model assignment without requiring image input capability',async()=>{
  const c=app.store.one("SELECT id FROM connections WHERE model='test-text'");
  await adminPost('assignment',{operation:'prompt_image',connection_id:c.id,estimate:3,system_prompt:'Подготовь задание по описанию.'});
  providerMode='text';calls=[];const r=await launch('separate-prompt-operation-123',{operation:'prompt_image'});assert.equal(r.status,202);await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(j.state,'completed');assert.equal(j.asset_id,null);assert.equal(JSON.parse(j.payload).result,'Лисёнок идёт по солнечному лесу.');
  assert.equal(calls[0].body.messages.find(m=>m.role==='user').content.length,1);
});
test('direct DeepSeek and Yandex retain their own protocol and do not misreport dollar usage as rubles',async()=>{
  const direct=await adminPost('connection',{name:'Прямой DeepSeek',provider:'DeepSeek',model:'deepseek-flash',base_url:'https://api.deepseek.com',key:'direct-deepseek-test-key',capabilities:['text']});assert.equal(direct.status,200);
  await adminPost('assignment',{operation:'prompt_video',connection_id:direct.value.id,estimate:3,system_prompt:'Системный промпт движения.',parameters:{request_options:{thinking:{type:'disabled'}}}});
  providerMode='text';calls=[];const r=await launch('direct-deepseek-prompt-123',{operation:'prompt_video'});await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));
  assert.equal(calls[0].url,'https://api.deepseek.com/chat/completions');assert.deepEqual(calls[0].body.thinking,{type:'disabled'});
  const d=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(d.cost,null);assert.equal(d.cost_state,'reserved');await adminPost('reconcile',{id:d.id,cost:0.02,note:'Тестовое подтверждение расхода'});
  const yandex=await adminPost('connection',{name:'Прямой Yandex',provider:'Yandex AI Studio',model:'yandexgpt-5-lite',project:'test-folder',base_url:'https://ai.api.cloud.yandex.net/v1',key:'direct-yandex-test-key',capabilities:['text']});assert.equal(yandex.status,200);
  await adminPost('assignment',{operation:'prompt_video',connection_id:yandex.value.id,estimate:3,system_prompt:'Системная инструкция Yandex.'});providerMode='yandex-text';calls=[];
  const y=await launch('direct-yandex-prompt-123',{operation:'prompt_video'});await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',y.value.id));
  assert.equal(calls[0].url,'https://ai.api.cloud.yandex.net/v1/responses');assert.equal(calls[0].body.model,'gpt://test-folder/yandexgpt-5-lite');assert.equal(calls[0].body.instructions,'Системная инструкция Yandex.');assert.equal(calls[0].headers['x-folder-id'],'test-folder');
  assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',y.value.id).state,'completed');await settleAll();
});
test('SpeechKit is ready with its own audio endpoint and cannot run through the generic jobs endpoint',async()=>{
  const c=await adminPost('connection',{name:'SpeechKit',provider:'Yandex SpeechKit',model:'general',base_url:'https://stt.api.cloud.yandex.net',key:'test-speechkit-key',capabilities:['stt']});assert.equal(c.status,200);
  await adminPost('assignment',{operation:'stt',connection_id:c.value.id,estimate:1});const state=(await request('/api/state',{cookie:userCookie})).value;assert.equal(state.quotes.stt.ready,true);
  calls=[];assert.equal((await launch('planned-stt-must-not-run-123',{operation:'stt'})).status,400);assert.equal(calls.length,0);
});
test('free model checks use only metadata GETs and record catalog latency without claiming inference',async()=>{
  const c=app.store.one("SELECT * FROM connections WHERE model='test-multimodal'");const metadataCalls=[];
  const original=app.health.fetch;app.health.fetch=async(url,options)=>{metadataCalls.push({url,method:options.method});return Response.json({data:[{id:c.model,supported_aspect_ratios:['16:9','9:16'],supported_resolutions:['720p','1080p'],supported_durations:[5,10],supported_fps:[12,24],supported_image_sizes:['1K','2K'],input_modalities:['text','image'],output_modalities:['image','video']}]});};
  try{const r=await adminPost('check-connections',{ids:[c.id]});assert.equal(r.status,200);assert.equal(r.value.results[0].state,'available');assert.equal(r.value.results[0].generationVerified,false);assert.ok(r.value.results[0].latencyMs>=0);assert.ok(metadataCalls.every(c=>c.method==='GET'));const saved=app.store.one('SELECT health,catalog FROM connections WHERE id=?',c.id);assert.equal(JSON.parse(saved.health).modelListed,true);assert.deepEqual(JSON.parse(saved.catalog).options.fps,[12,24]);}finally{app.health.fetch=original;}
});
test('disabling a model blocks new jobs; deletion unassigns without removing prompts or history',async()=>{
  const c=await adminPost('connection',{name:'Удаляемая модель',model:'test-deletable',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'delete-fixture-key',capabilities:['image']});const cid=c.value.id;
  await adminPost('assignment',{operation:'image',connection_id:cid,estimate:10,system_prompt:'Сохрани этот промпт.'});
  assert.equal((await request('/api/admin/connections/'+cid,{cookie:userCookie,method:'PATCH',body:{enabled:false}})).status,403);
  await request('/api/admin/connections/'+cid,{cookie:adminCookie,method:'PATCH',body:{enabled:false}});
  assert.equal((await launch('disabled-model-never-send-123')).status,409);
  assert.equal((await request('/api/admin/connections/'+cid,{cookie:adminCookie,method:'DELETE'})).status,409);
  assert.equal((await request('/api/admin/connections/'+cid+'?confirm=1',{cookie:adminCookie,method:'DELETE'})).status,200);
  const a=app.store.one("SELECT * FROM assignments WHERE operation='image'");assert.equal(a.connection_id,null);assert.equal(a.system_prompt,'Сохрани этот промпт.');
  assert.equal(app.store.one('SELECT secret FROM connections WHERE id=?',cid).secret,'');assert.equal((await request('/api/admin',{cookie:adminCookie})).value.connections.some(c=>c.id===cid),false);
  assert.ok(app.store.one('SELECT count(*) AS n FROM jobs').n>0);
});
test('per-operation saves preserve other models and reject stale overwrites',async()=>{
  const c=app.store.one("SELECT id FROM connections WHERE model='test-text'");
  const first=await adminPost('assignment',{operation:'prompt_image',connection_id:c.id,estimate:3});assert.equal(first.status,200);const revision=first.value.assignment.revision;
  const second=await adminPost('assignment',{operation:'prompt_video',connection_id:c.id,estimate:4});assert.equal(second.status,200);
  assert.equal(app.store.one("SELECT connection_id FROM assignments WHERE operation='prompt_image'").connection_id,c.id);
  const changed=await adminPost('assignment',{operation:'prompt_image',connection_id:c.id,estimate:5,expected_revision:revision});assert.equal(changed.status,200);
  assert.equal((await adminPost('assignment',{operation:'prompt_image',connection_id:null,estimate:0,expected_revision:revision})).status,409);
  assert.equal(app.store.one("SELECT connection_id FROM assignments WHERE operation='prompt_image'").connection_id,c.id);
});
test('administrator selects supported subsets and user parameters reach the image request',async()=>{
  const c=await adminPost('connection',{name:'Изображения с вариантами',model:'google/gemini-nano-banana-2.1',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'options-fixture-key',capabilities:['image','image_edit']});const cid=c.value.id;
  const parameters={allowed:{aspect_ratios:['16:9','9:16'],image_sizes:['1K','2K']},defaults:{aspect_ratios:'9:16',image_sizes:'2K'},styles:['Книжная графика','Кинематографично']};
  assert.equal((await adminPost('assignment',{operation:'image',connection_id:cid,estimate:10,parameters})).status,200);
  const state=(await request('/api/state',{cookie:userCookie})).value;assert.deepEqual(state.quotes.image.policy.allowed.aspect_ratios,['16:9','9:16']);assert.equal(state.quotes.image.policy.defaults.image_sizes,'2K');
  assert.equal((await launch('blocked-image-size-123456',{ratio:'16:9',image_size:'4K'})).status,400);
  assert.equal((await launch('blocked-image-ratio-123456',{ratio:'4:3',image_size:'2K'})).status,400);
  const r=await launch('allowed-user-settings-123456',{ratio:'16:9',image_size:'2K'});assert.equal(r.status,202);providerMode='image';calls=[];await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));assert.equal(calls[0].body.image_config.image_size,'2K');assert.equal(calls[0].body.image_config.aspect_ratio,'16:9');
});
test('TBC restrictions are model-derived and unknown FPS is not offered',async()=>{
  const c=await adminPost('connection',{name:'TBC fixture',model:'tbc/mischief-1',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'tbc-fixture-key',capabilities:['video']});
  assert.equal((await adminPost('assignment',{operation:'video',connection_id:c.value.id,estimate:10,parameters:{allowed:{aspect_ratios:['9:16']}}})).status,400);
  assert.equal((await adminPost('assignment',{operation:'video',connection_id:c.value.id,estimate:10,parameters:{allowed:{fps:[12]}}})).status,400);
  assert.equal((await adminPost('assignment',{operation:'video',connection_id:c.value.id,estimate:10,parameters:{allowed:{aspect_ratios:['16:9'],resolutions:['480p'],durations:[3,5]},defaults:{durations:5,resolutions:'480p',aspect_ratios:'16:9'}}})).status,200);
  const state=(await request('/api/state',{cookie:userCookie})).value;assert.deepEqual(state.quotes.video.policy.allowed.fps,[]);assert.deepEqual(state.quotes.video.policy.allowed.aspect_ratios,['16:9']);
});
test('character references have their own assignment, prompt and result type',async()=>{
  const c=app.store.one("SELECT id FROM connections WHERE model='google/gemini-nano-banana-2.1' AND deleted_at IS NULL");
  const originalImage=app.store.one("SELECT system_prompt FROM assignments WHERE operation='image'").system_prompt;
  assert.equal((await adminPost('assignment',{operation:'character',connection_id:c.id,estimate:10})).status,200);
  const r=await launch('separate-character-reference-123',{operation:'character',kind:'illustration',ratio:'1:1'});assert.equal(r.status,202);const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);assert.equal(JSON.parse(job.payload).kind,'character');assert.notEqual(JSON.parse(job.payload).system_prompt,originalImage);providerMode='image';await app.jobs.execute(job);const done=app.store.one('SELECT asset_id FROM jobs WHERE id=?',job.id);assert.equal(app.store.one('SELECT kind FROM assets WHERE id=?',done.asset_id).kind,'character');
});
test('active jobs protect model deletion; disabling queued work prevents paid submission and deletion scrubs archived credentials',async()=>{
  const c=await adminPost('connection',{name:'Очередь удаления',model:'test-queue-disable',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'queue-test-key',capabilities:['image']});const cid=c.value.id;
  await adminPost('assignment',{operation:'image',connection_id:cid,estimate:10,parameters:{}});
  const r=await launch('queue-disable-before-send-123');assert.equal(r.status,202);const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);
  assert.equal((await request('/api/admin/connections/'+cid+'?confirm=1',{cookie:adminCookie,method:'DELETE'})).status,409);
  await request('/api/admin/connections/'+cid,{cookie:adminCookie,method:'PATCH',body:{enabled:false}});calls=[];await app.jobs.execute(j);assert.equal(calls.length,0);assert.equal(app.store.one('SELECT cost FROM jobs WHERE id=?',j.id).cost,0);
  assert.equal((await request('/api/admin/connections/'+cid+'?confirm=1',{cookie:adminCookie,method:'DELETE'})).status,200);assert.equal('secret' in JSON.parse(app.store.one('SELECT connection FROM jobs WHERE id=?',j.id).connection),false);
});

test('real dictation transport keeps only accounting, prevents duplicate billing and never stores audio or raw transcript',async()=>{
  await settleAll();await adminPost('settings',{pilot_budget:50000,paid_enabled:true});
  providerMode='stt';calls=[];
  const audio=Buffer.alloc(16000*2).toString('base64');
  const input={story_id:storyId,sample_rate:16000,audio_base64:audio};
  const r=await userPost('dictation',input,{'Idempotency-Key':'dictation-transient-001'});
  assert.equal(r.status,200);assert.match(r.value.text,/Тестовая диктовка/);
  assert.equal(calls.length,1);assert.match(calls[0].url,/format=lpcm/);assert.match(calls[0].url,/sampleRateHertz=16000/);
  assert.equal(calls[0].headers.Authorization,'Api-Key test-speechkit-key');assert.equal(calls[0].body.audioBytes,32000);
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);
  assert.equal(j.state,'completed');assert.equal(j.cost_state,'reserved');
  assert.equal(j.payload.includes('Тестовая диктовка'),false);assert.equal(j.payload.includes(audio),false);
  assert.equal(app.jobs.audioInputs.size,0);assert.equal(app.jobs.dictationResults.size,0);
  assert.equal((await userPost('dictation',input,{'Idempotency-Key':'dictation-transient-001'})).status,409);assert.equal(calls.length,1);
});

test('dictation validates duration and ownership before billing, obeys disabled paid operations',async()=>{
  await settleAll();calls=[];
  const audio=Buffer.alloc(32000).toString('base64');
  assert.equal((await userPost('dictation',{story_id:storyId,sample_rate:48000,audio_base64:audio},{'Idempotency-Key':'invalid-rate-001-test'})).status,400);
  assert.equal((await userPost('dictation',{story_id:storyId,sample_rate:16000,audio_base64:Buffer.alloc(1920002).toString('base64')},{'Idempotency-Key':'invalid-duration-test'})).status,400);
  const other=await request('/api/dictation',{cookie:adminCookie,method:'POST',body:{story_id:storyId,sample_rate:16000,audio_base64:audio},headers:{'Idempotency-Key':'other-user-audio-test'}});assert.equal(other.status,404);
  await adminPost('settings',{pilot_budget:50000,paid_enabled:false});
  assert.equal((await userPost('dictation',{story_id:storyId,sample_rate:16000,audio_base64:audio},{'Idempotency-Key':'disabled-dictation-test'})).status,409);assert.equal(calls.length,0);
});

test('uncertain dictation submission is journalled once, discarded from memory and never automatically retried',async()=>{
  await settleAll();await adminPost('settings',{pilot_budget:50000,paid_enabled:true});providerMode='timeout';calls=[];
  const r=await userPost('dictation',{story_id:storyId,sample_rate:16000,audio_base64:Buffer.alloc(32000).toString('base64')},{'Idempotency-Key':'dictation-unknown-test'});
  assert.equal(r.status,502);assert.equal(calls.length,1);
  const j=app.store.one('SELECT * FROM jobs WHERE idempotency=?','dictation-unknown-test');assert.equal(j.state,'unknown');assert.equal(j.cost_state,'reserved');assert.equal(app.jobs.audioInputs.size,0);
  await app.jobs.tick();assert.equal(calls.length,1);
});

test('two workers given the same queued snapshot submit only one paid request',async()=>{
  await settleAll();await adminPost('settings',{pilot_budget:50000,paid_enabled:true});
  const c=await adminPost('connection',{name:'Атомарная отправка',model:'atomic-image',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'test-diagnostic-key',capabilities:['image']});
  await adminPost('assignment',{operation:'image',connection_id:c.value.id,estimate:1,parameters:{}});
  providerMode='image';calls=[];const r=await launch('atomic-submit-once-test');assert.equal(r.status,202);const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);
  await Promise.all([app.jobs.execute(j),app.jobs.execute(j)]);assert.equal(calls.length,1);assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',j.id).state,'completed');
});

test('provider diagnostics retain the actionable error while masking the key',async()=>{
  await settleAll();providerMode='detailed-reject';calls=[];const r=await launch('detailed-error-redaction-test');const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);await app.jobs.execute(j);
  const saved=app.store.one('SELECT error,state FROM jobs WHERE id=?',j.id);assert.equal(saved.state,'failed');assert.match(saved.error,/Audio required/);assert.equal(saved.error.includes('test-diagnostic-key'),false);
  const admin=(await request('/api/admin',{cookie:adminCookie})).value;const model=admin.connections.find(c=>c.model==='atomic-image');assert.equal(model.last_run.state,'failed');assert.equal(JSON.stringify(model.last_run).includes('test-diagnostic-key'),false);
});

test('saving a video model switch removes an inherited unsupported audio flag and transport remains compatible',async()=>{
  await settleAll();providerMode='video';calls=[];
  const heygen=await adminPost('connection',{name:'Аудио обязательно',model:'heygen/heygen-video-1',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'audio-profile-test-key',capabilities:['video']});
  const tbc=await adminPost('connection',{name:'Без аудио',model:'tbc/mischief-1',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'audio-profile-test-key',capabilities:['video']});
  const p={allowed:{aspect_ratios:['16:9'],durations:[5],resolutions:['720p']},defaults:{aspect_ratios:'16:9',durations:5,resolutions:'720p'},request_options:{generate_audio:true}};
  const h=await adminPost('assignment',{operation:'video',connection_id:heygen.value.id,parameters:{request_options:{}},estimate:5});assert.equal(h.status,200);assert.equal(Object.hasOwn(JSON.parse(h.value.assignment.parameters).request_options,'generate_audio'),false);
  const changed=await adminPost('assignment',{operation:'video',connection_id:tbc.value.id,parameters:p,estimate:5});assert.equal(changed.status,200);assert.equal(Object.hasOwn(JSON.parse(changed.value.assignment.parameters).request_options,'generate_audio'),false);
  const image=app.store.one('SELECT * FROM assets WHERE id=?',assetId);app.store.run('UPDATE assets SET ratio=? WHERE id=?','16:9',assetId);
  try{const launched=await launch('video-switch-audio-compatibility',{operation:'video',duration:5,resolution:'720p'});assert.equal(launched.status,202);const job=app.store.one('SELECT * FROM jobs WHERE id=?',launched.value.id);
    const payload=JSON.parse(job.payload);payload.operation_settings.request_options.generate_audio=true;job.payload=JSON.stringify(payload);await app.jobs.execute(job);
    assert.equal(calls.length,1);assert.equal(Object.hasOwn(calls[0].body,'generate_audio'),false);assert.equal(calls[0].body.model,'tbc/mischief-1');
    assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',job.id).state,'processing');
  }finally{app.store.run('UPDATE assets SET ratio=? WHERE id=?',image.ratio,assetId);await settleAll();}
});

test('setting reference has its own prompt and accepts an image without a description or invented title details',async()=>{
  await settleAll();await adminPost('settings',{pilot_budget:50000,paid_enabled:true});
  const c=await adminPost('connection',{name:'Референсы обстановки',model:'reference-image-test',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'reference-setting-key',capabilities:['image']});
  const existing=app.store.one("SELECT system_prompt FROM assignments WHERE operation='image'").system_prompt;
  await adminPost('assignment',{operation:'setting',connection_id:c.value.id,estimate:2,parameters:{},system_prompt:'Сохрани исходную обстановку. Не добавляй предметов и не меняй атмосферу.'});
  providerMode='image';calls=[];
  const r=await launch('setting-image-without-description',{operation:'setting',description:'',kind:'setting',title:'Название не является сюжетом'});assert.equal(r.status,202);
  const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);await app.jobs.execute(j);
  assert.equal(calls.length,1);assert.equal(calls[0].body.messages[0].content,'Сохрани исходную обстановку. Не добавляй предметов и не меняй атмосферу.');
  assert.equal(JSON.stringify(calls[0].body).includes('Название не является сюжетом'),false);assert.equal(calls[0].body.messages[1].content.filter(x=>x.type==='image_url').length,1);
  const done=app.store.one('SELECT * FROM jobs WHERE id=?',j.id);assert.equal(done.state,'completed');assert.equal(app.store.one('SELECT kind FROM assets WHERE id=?',done.asset_id).kind,'setting');
  assert.equal(app.store.one("SELECT system_prompt FROM assignments WHERE operation='image'").system_prompt,existing);
});

test('editing a setting keeps its reference operation and empty input cannot submit a paid request',async()=>{
  await settleAll();providerMode='image';calls=[];
  const empty=await launch('empty-setting-input-not-paid',{operation:'setting',kind:'setting',description:'',references:[]});assert.equal(empty.status,400);assert.equal(calls.length,0);
  const r=await launch('setting-edit-retains-reference-prompt',{operation:'image_edit',kind:'setting',description:'',mode:'edit'});assert.equal(r.status,202);const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);
  assert.equal(j.operation,'setting');assert.match(JSON.parse(j.payload).system_prompt,/Не добавляй предметов/);await app.jobs.execute(j);assert.equal(calls.length,1);
});

test('unlimited global budget round-trips as null, keeps accounting and does not disable paid operations after settlement',async()=>{
  await settleAll();await adminPost('user',{id:userId,budget:null});
  for(const value of [null,'']){
    assert.equal((await adminPost('settings',{pilot_budget:value,paid_enabled:true})).status,200);
    assert.equal((await request('/api/admin',{cookie:adminCookie})).value.pilot_budget,null);
    assert.equal(app.store.pilotBudget(),null);
  }
  providerMode='image';calls=[];const r=await launch('unlimited-global-budget-test');assert.equal(r.status,202);
  const job=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id);await app.jobs.execute(job);
  assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',job.id).state,'completed');assert.equal(app.store.setting('paid_enabled'),'true');
  assert.equal(app.store.one('SELECT cost FROM jobs WHERE id=?',job.id).cost,2500);
  const before=app.store.setting('pilot_budget');assert.equal((await adminPost('settings',{pilot_budget:-1,paid_enabled:true})).status,400);assert.equal(app.store.setting('pilot_budget'),before);
  await adminPost('settings',{pilot_budget:0,paid_enabled:true});const blocked=await launch('explicit-zero-global-budget');assert.equal(blocked.status,409);assert.match(blocked.value.error,/Общий лимит мастерской/);assert.match(blocked.value.error,/не баланс провайдера/);
  await adminPost('settings',{pilot_budget:null,paid_enabled:true});await adminPost('user',{id:userId,budget:0});const personal=await launch('explicit-zero-personal-budget');assert.equal(personal.status,409);assert.match(personal.value.error,/Личный лимит мастерской/);
});


test('unknown submission retains masked provider diagnostics and trace without retry or false settlement',async()=>{
 await settleAll();await adminPost('settings',{pilot_budget:null,paid_enabled:true});await adminPost('user',{id:userId,budget:null});providerMode='trace-503';calls=[];
 const r=await launch('unknown-diagnostic-trace-001');assert.equal(r.status,202);const j=app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id),secret=app.store.decrypt(JSON.parse(j.connection).secret);await app.jobs.execute(j);const saved=app.store.one('SELECT * FROM jobs WHERE id=?',j.id),diag=JSON.parse(saved.payload).diagnostic;
 assert.equal(saved.state,'unknown');assert.equal(saved.cost_state,'reserved');assert.equal(saved.cost,null);assert.equal(diag.http_status,503);assert.equal(diag.request_id,'gen-safe-trace');assert.match(saved.error,/Upstream unavailable/);assert.equal(JSON.stringify(diag).includes(secret),false);assert.equal(saved.error.includes(secret),false);assert.equal(calls.length,1);
 await settleAll();const c=await adminPost('connection',{name:'Trace video',model:'trace-video',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'trace-video-test-key',capabilities:['video']});await adminPost('assignment',{operation:'video',connection_id:c.value.id,estimate:5,parameters:{allowed:{aspect_ratios:[app.store.one('SELECT ratio FROM assets WHERE id=?',assetId).ratio],durations:[5],resolutions:['720p']},defaults:{durations:5,resolutions:'720p'}}});providerMode='missing-video-id';calls=[];
 const v=await launch('missing-video-number-trace-001',{operation:'video'});assert.equal(v.status,202,JSON.stringify(v.value));await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',v.value.id));const video=app.store.one('SELECT * FROM jobs WHERE id=?',v.value.id),info=JSON.parse(video.payload).diagnostic;assert.equal(video.state,'unknown');assert.equal(video.external_id,null);assert.equal(info.http_status,202);assert.equal(info.request_id,'req-video-trace');assert.match(video.error,/Сервис не вернул номер задания/);assert.equal(calls.length,1);await settleAll();
});

test('two unknown requests retain their reserves and journal but do not occupy active job slots',async()=>{
 await settleAll();await adminPost('settings',{pilot_budget:null,paid_enabled:true});await adminPost('user',{id:userId,budget:null});providerMode='timeout';calls=[];const ids=[];
 for(let n=0;n<2;n++){const r=await launch('unknown-independent-'+n+'-request');assert.equal(r.status,202);ids.push(r.value.id);await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',r.value.id));}
 for(const id of ids){const j=app.store.one('SELECT state,cost_state FROM jobs WHERE id=?',id);assert.equal(j.state,'unknown');assert.equal(j.cost_state,'reserved');}
 assert.equal((await launch('new-task-after-unknown-001')).status,202);assert.equal((await launch('new-task-after-unknown-002')).status,202);assert.equal((await launch('active-limit-still-two-001')).status,409);assert.equal(calls.length,2);
 const own=(await request('/api/state',{cookie:userCookie})).value.incidents;assert.ok(own.some(i=>i.source_id===ids[0]));assert.ok(own.every(i=>i.user_id===userId));
 app.store.run('UPDATE jobs SET error=NULL WHERE id=?',ids[0]);const journal=(await request('/api/admin',{cookie:adminCookie})).value.incidents;assert.ok(journal.find(i=>i.source_id===ids[0]).message);await settleAll();providerMode='image';
});


test('layout preview can embed only same-origin app HTML; normal pages and API keep frame denial',async()=>{
  for(const path of ['/','/api/health?embedded=1']){
    const response=await fetch(base+path);await response.arrayBuffer();
    assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  }
  const response=await fetch(base+'/?embedded=1');await response.arrayBuffer();
  assert.equal(response.headers.get('x-frame-options'),'SAMEORIGIN');
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'self'/);
});


test('a rejected optional video parameter is remembered without auto retry; later manual requests omit it and old jobs retain diagnostics',async()=>{
 await settleAll();await adminPost('settings',{pilot_budget:50000,paid_enabled:true});calls=[];
 const c=await adminPost('connection',{name:'Optional audio test',model:'future-audio-model',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',key:'audio-rejection-key',capabilities:['video']});
 const catalog={options:{aspect_ratios:['1:1'],resolutions:['720p'],durations:[5]},audio:'optional',parameters_declared:true,supported_parameters:['generate_audio']};
 app.store.run('UPDATE connections SET catalog=? WHERE id=?',JSON.stringify(catalog),c.value.id);
 await adminPost('assignment',{operation:'video',connection_id:c.value.id,parameters:{request_options:{generate_audio:true}},estimate:5});
 providerMode='unsupported-audio-parameter';const first=await launch('audio-optional-rejection-first',{operation:'video',duration:5,resolution:'720p'});assert.equal(first.status,202);
 await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',first.value.id));
 let row=app.store.one('SELECT * FROM jobs WHERE id=?',first.value.id);assert.equal(row.state,'failed');assert.equal(row.cost,0);assert.equal(row.cost_state,'confirmed');assert.equal(calls.length,1);assert.equal(calls[0].body.generate_audio,true);assert.equal(JSON.parse(row.payload).diagnostic.rejected_parameter,'generate_audio');
 providerMode='video';const second=await launch('audio-optional-rejection-manual',{operation:'video',duration:5,resolution:'720p'});assert.equal(second.status,202);await app.jobs.execute(app.store.one('SELECT * FROM jobs WHERE id=?',second.value.id));assert.equal(calls.length,2);assert.equal(Object.hasOwn(calls[1].body,'generate_audio'),false);assert.equal(app.store.one('SELECT state FROM jobs WHERE id=?',second.value.id).state,'processing');
 assert.match(app.store.one('SELECT error FROM jobs WHERE id=?',first.value.id).error,/generate_audio/);await settleAll();
});

test('material statuses are shared, user scoped and updated atomically without paid requests',async()=>{
 app.store.run('UPDATE users SET active=1,expires=NULL WHERE id=?',otherId);
 const otherSession=await request('/api/login',{method:'POST',body:{login:'other',password:'other-test-password'}});
 const beforeCalls=calls.length,beforeSpent=app.store.one('SELECT spent FROM users WHERE id=?',userId).spent;
 assert.equal((await userPost('assets/storage',{ids:[assetId],status:'favorite'})).status,200);
 const own=(await request('/api/state',{cookie:userCookie})).value;
 assert.equal(own.assets.find(a=>a.id===assetId).storage_status,'favorite');assert.equal(own.storage.automatic_cleanup,false);assert.ok(own.storage.total_bytes>0);
 assert.equal((await request('/api/assets/storage',{cookie:otherSession.cookie,method:'POST',body:{ids:[assetId],status:'trash'}})).status,404);
 assert.equal((await userPost('assets/storage',{ids:[assetId,'00'.repeat(16)],status:'trash'})).status,404);
 assert.equal((await request('/api/state',{cookie:userCookie})).value.assets.find(a=>a.id===assetId).storage_status,'favorite');
 assert.equal((await userPost('assets/storage',{ids:[assetId],status:'invalid'})).status,400);
 assert.equal(calls.length,beforeCalls);assert.equal(app.store.one('SELECT spent FROM users WHERE id=?',userId).spent,beforeSpent);
});

test('private media revalidates without transfer and cache never bypasses ownership',async()=>{
 const upload=await request('/api/upload',{cookie:adminCookie,method:'POST',body:{data:image.toString('base64'),title:'Проверка лёгкой миниатюры'}});assert.equal(upload.status,200);const url=base+'/media/'+upload.value.id;
 const original=await fetch(url,{headers:{Cookie:adminCookie}}),originalBytes=Buffer.from(await original.arrayBuffer());assert.deepEqual(originalBytes,image);
 const thumb=await fetch(url+'?view=thumb',{headers:{Cookie:adminCookie}}),bytes=Buffer.from(await thumb.arrayBuffer());assert.equal(thumb.headers.get('content-type'),'image/jpeg');assert.ok(imageInfo(bytes).width<=240);assert.match(thumb.headers.get('cache-control'),/^private/);
 const etag=thumb.headers.get('etag');assert.ok(etag);const cached=await fetch(url+'?view=thumb',{headers:{Cookie:adminCookie,'If-None-Match':etag}});assert.equal(cached.status,304);assert.equal((await cached.arrayBuffer()).byteLength,0);
 const rejected=await fetch(url+'?view=thumb',{headers:{Cookie:userCookie,'If-None-Match':etag}});assert.equal(rejected.status,404);
 const range=await fetch(url,{headers:{Cookie:adminCookie,Range:'bytes=0-31'}});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,32);
 const download=await fetch(url+'?view=thumb&download=1',{headers:{Cookie:adminCookie}});assert.deepEqual(Buffer.from(await download.arrayBuffer()),image);assert.match(download.headers.get('content-disposition'),/attachment/);
});
