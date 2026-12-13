import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now} from '../lib/store.mjs';
import {PhotoBatches} from '../lib/photo-batches.mjs';
import {photoQuickPlan} from '../public/photo-quick.js';

test('photo packets persist per-image tasks, reject cross-user access and launch presets once without a paid planner',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','batch-test-')),app=createApp({directory:dir,transport:async()=>{throw new Error('No provider calls');}});app.jobs.stopped=true;app.workflows.stopped=true;
 const s=app.store,b=new PhotoBatches(s,app.workflows),uid=id(),outsider=id();for(const u of [uid,outsider])s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',u,u,'unused',now());
 const user=s.one('SELECT * FROM users WHERE id=?',uid),other={id:outsider},bid=id();
 try{
  b.create(user,{id:bid});assert.throws(()=>b.get(other,bid),/не найден/);
  const c=id();s.run('INSERT INTO connections(id,name,provider,model,base_url,secret,capabilities) VALUES(?,?,?,?,?,?,?)',c,'qa-image','RouterAI','qa-image','https://routerai.ru/api/v1',s.encrypt('fake-test-key'),'["image_edit"]');s.run("UPDATE assignments SET connection_id=?,estimate=10 WHERE operation IN ('image_edit','image_restore','image_color')",c);s.run("UPDATE assignments SET parameters=json_patch(parameters,?) WHERE operation IN ('image_restore','image_color')",JSON.stringify({allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'}}));
  const assets=Array.from({length:50},()=>id());for(const aid of assets)s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,uid,'illustration','Photo',aid,'not-read.png','image/png','1:1',now());
  b.add(user,bid,{asset_ids:assets});b.add(user,bid,{asset_ids:[assets[0]]});assert.equal(b.get(user,bid).items.length,50);
  const items=b.get(user,bid).items;b.update(user,bid,{item_ids:[items[0].id],actions:['restore','restore','color'],request:''});b.update(user,bid,{item_ids:[items[1].id],actions:['stylize'],request:''});
  assert.deepEqual(b.get(user,bid).items[0].actions,['restore','color']);
  assert.throws(()=>b.update(other,bid,{item_ids:[items[0].id],actions:['restore']}),/не найден/);
  assert.throws(()=>b.update(user,bid,{item_ids:[items[0].id],revision:1,request:'stale'}),/другой вкладке/);
  const restoreConfig=JSON.parse(s.one("SELECT parameters FROM assignments WHERE operation='image_restore'").parameters);restoreConfig.photo_tasks.restore='Администратор: очистить весь фон без выдуманных деталей';s.run("UPDATE assignments SET parameters=? WHERE operation='image_restore'",JSON.stringify(restoreConfig));
  s.set('paid_enabled',true);
  const result=b.launch(user,bid,{item_ids:[items[1].id,items[0].id,items[2].id]});assert.ok(result.items[1].error);assert.ok(result.items[2].error);const started=result.items[0];assert.ok(started.workflow_id);
  const w=s.one('SELECT * FROM workflows WHERE id=?',started.workflow_id);assert.equal(w.state,'ready');assert.match(s.one('SELECT instruction FROM workflow_steps WHERE workflow_id=?',w.id).instruction,/Администратор: очистить весь фон/);assert.equal(w.planner_job_id,null);assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,0);
  b.launch(user,bid,{item_ids:[items[0].id]});assert.equal(s.one('SELECT COUNT(*) n FROM workflows').n,1);
  b.update(user,bid,{item_ids:items.slice(3,13).map(i=>i.id),actions:['enhance'],settings:{approve_steps:false}});
  b.launch(user,bid,{item_ids:items.slice(3,13).map(i=>i.id)});
  // More than two packet tasks wait as workflows, rather than failing at Jobs.create's admission limit.
  writeFileSync(join(dir,'media','not-read.png'),readFileSync(new URL('../public/samples/fox.png',import.meta.url)));
  app.workflows.stopped=false;await app.workflows.tick();app.workflows.stopped=true;
  assert.equal(s.one("SELECT COUNT(*) n FROM workflows WHERE state='failed'").n,0);
  const detaching=b.get(user,bid).items.find(i=>i.workflow_id&&i.id!==items[0].id),detachedFlow=detaching.workflow_id,before=s.one('SELECT state FROM workflows WHERE id=?',detachedFlow).state;
  b.remove(user,bid,{item_id:detaching.id});assert.ok(!b.get(user,bid).items.some(i=>i.id===detaching.id));assert.equal(s.one('SELECT state FROM workflows WHERE id=?',detachedFlow).state,before);assert.equal(JSON.parse(s.one('SELECT context FROM workflows WHERE id=?',detachedFlow).context).detached_from_batch,true);assert.ok(s.one('SELECT id FROM assets WHERE id=?',detaching.source_id));
  assert.equal(s.one("SELECT COUNT(*) n FROM jobs WHERE state='queued'").n,2);
  assert.equal(s.one("SELECT COUNT(*) n FROM workflows WHERE state='ready'").n,9);
  const firstJob=s.one("SELECT id FROM jobs WHERE state='queued' ORDER BY created LIMIT 1");
  s.run("UPDATE jobs SET state='completed',asset_id=?,cost=0,cost_state='confirmed' WHERE id=?",assets[0],firstJob.id);
  app.workflows.stopped=false;await app.workflows.tick();app.workflows.stopped=true;
  assert.equal(s.one("SELECT COUNT(*) n FROM jobs WHERE state='queued'").n,2);
  assert.equal(s.one("SELECT COUNT(*) n FROM workflows WHERE state='failed'").n,0);
  assert.throws(()=>b.update(user,bid,{item_ids:[items[0].id],actions:['color']}),/Запущенное/);
  const reopened=new PhotoBatches(s,app.workflows).get(user,bid);assert.equal(reopened.items[0].workflow_id,w.id);assert.equal(reopened.items[1].actions[0],'stylize');
  b.stop(user,bid);assert.equal(s.one('SELECT state FROM workflows WHERE id=?',w.id).state,'cancelled');
  b.remove(user,bid,{item_id:items[2].id});assert.equal(b.get(user,bid).items.length,48);assert.ok(s.one('SELECT id FROM assets WHERE id=?',assets[2]));
 }finally{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','batch-test-')));rmSync(dir,{recursive:true,force:true});}
});

test('packet API enforces authentication and owner access, and supports more than five invited users',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','batch-test-')),app=createApp({directory:dir});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(path,body,cookie)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,value:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};};
 try{
  assert.equal((await req('/api/photo-batches')).status,401);const owner=await req('/api/setup',{login:'packet-owner',password:'packet-test-password'});assert.equal(owner.status,200);
  const packet=await req('/api/photo-batches',{id:id()},owner.cookie);assert.equal(packet.status,201);let guest;
  for(let i=0;i<6;i++){const inv=await req('/api/admin/invites',{budget:null,days:1},owner.cookie);guest=await req('/api/join',{token:inv.value.token,login:'packet-user-'+i,password:'packet-test-password'});assert.equal(guest.status,200);}
  assert.equal((await req('/api/photo-batches/'+packet.value.id,null,guest.cookie)).status,404);assert.equal((await req('/api/photo-batches/'+packet.value.id+'/approve',{reviews:[]},guest.cookie)).status,404);assert.equal((await req('/api/photo-batches',null,guest.cookie)).value.batches.length,0);
 }finally{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','batch-test-')));rmSync(dir,{recursive:true,force:true});}
});

test('quality enhancement is a fixed identity-preserving preset while custom edits require an explanation',()=>{
 const plan=photoQuickPlan(['enhance','animate'],5,JSON.parse(readFileSync(new URL('../defaults/photo-tasks.json',import.meta.url),'utf8')));assert.deepEqual(plan.steps.map(s=>s.operation),['image_edit','video']);assert.match(plan.steps[0].instruction,/не выдумывая/);assert.throws(()=>photoQuickPlan(['stylize']),/Опишите|опишите/);
});

test('started packets stay closed to additions and grouped acceptance isolates stale and foreign work',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','batch-review-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid calls');}});app.jobs.stopped=true;app.workflows.stopped=true;const s=app.store,b=new PhotoBatches(s,app.workflows),uid=id(),bid=id();
 try{
  s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,uid,'unused',now());const user=s.one('SELECT * FROM users WHERE id=?',uid),connection=id();s.run('INSERT INTO connections(id,name,provider,model,base_url,secret,capabilities) VALUES(?,?,?,?,?,?,?)',connection,'qa','RouterAI','qa','https://routerai.ru/api/v1',s.encrypt('test-only'),'["image_edit"]');s.run("UPDATE assignments SET connection_id=?,parameters=json_patch(parameters,?),estimate=10 WHERE operation='image_restore'",connection,JSON.stringify({allowed:{image_sizes:['2K']},defaults:{image_sizes:'2K'}}));
  const assets=[id(),id()];for(const aid of assets)s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,uid,'illustration','Photo',aid,'not-read.png','image/png','1:1',now());b.create(user,{id:bid});b.add(user,bid,{asset_ids:assets});const items=b.get(user,bid).items;b.update(user,bid,{item_ids:items.map(i=>i.id),actions:['restore']});s.set('paid_enabled',true);b.launch(user,bid,{});assert.ok(b.get(user,bid).started);assert.throws(()=>b.add(user,bid,{asset_ids:[assets[0]]}),/новый пакет/);
  const launched=b.get(user,bid).items,reviews=launched.map(i=>{s.run("UPDATE workflow_steps SET state='review',output_id=? WHERE workflow_id=?",i.source_id,i.workflow_id);s.run("UPDATE workflows SET state='step_review',revision=revision+1 WHERE id=?",i.workflow_id);const w=s.one('SELECT * FROM workflows WHERE id=?',i.workflow_id),step=s.one('SELECT id FROM workflow_steps WHERE workflow_id=?',w.id);return {item_id:i.id,workflow_id:w.id,revision:w.revision,step_id:step.id,kind:'step'};});
  const foreign={...reviews[0],workflow_id:reviews[1].workflow_id};assert.equal(b.approveReady(user,bid,{reviews:[foreign]}).review_results[0].accepted,false);
  const result=b.approveReady(user,bid,{reviews:[reviews[0],{...reviews[1],revision:0}]}).review_results;assert.deepEqual(result.map(r=>r.accepted),[true,false]);assert.equal(s.one('SELECT state FROM workflows WHERE id=?',reviews[0].workflow_id).state,'ready');assert.equal(s.one('SELECT state FROM workflows WHERE id=?',reviews[1].workflow_id).state,'step_review');assert.equal(b.approveReady(user,bid,{reviews:[reviews[0]]}).review_results[0].accepted,false);assert.equal(s.one('SELECT count(*) n FROM jobs').n,0);
  b.stop(user,bid);for(const item of launched)b.remove(user,bid,{item_id:item.id});assert.equal(b.get(user,bid).items.length,0);assert.ok(new PhotoBatches(s,app.workflows).get(user,bid).started);assert.throws(()=>b.add(user,bid,{asset_ids:assets}),/новый пакет/);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});

test('preset identity survives packet settings and reload, changing operations explicitly clears it',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','batch-preset-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid calls');}});app.jobs.stopped=true;app.workflows.stopped=true;const s=app.store,b=new PhotoBatches(s,app.workflows),uid=id(),aid=id(),bid=id(),user={id:uid};
 try{s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,uid,'unused',now());s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,uid,'illustration','Photo',aid,'not-read.png','image/png','1:1',now());b.create(user,{id:bid});const item=b.add(user,bid,{asset_ids:[aid]}).items[0];
 b.update(user,bid,{item_ids:[item.id],actions:['restore','color'],preset_id:'restore-color'});assert.equal(b.get(user,bid).items[0].preset_id,'restore-color');b.update(user,bid,{item_ids:[item.id],settings:{approve_steps:false}});assert.equal(b.get(user,bid).items[0].preset_id,'restore-color');
 assert.throws(()=>b.update(user,bid,{item_ids:[item.id],actions:['restore'],preset_id:'restore-color'}),/Состав пресета/);b.update(user,bid,{item_ids:[item.id],actions:['restore','color','enhance'],preset_id:null});assert.equal(b.get(user,bid).items[0].preset_id,null);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
