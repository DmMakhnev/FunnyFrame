import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now,hash} from '../lib/store.mjs';
import {pilotBackup,restorePilotBackup} from '../lib/pilot-backup.mjs';

test('template publishing, ownership, frozen recipes and independent media survive source removal and backup',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','templates-test-')),app=createApp({directory:join(dir,'data')});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const sessions={};for(const role of ['admin','user']){const uid=id(),token=id()+id();app.store.run('INSERT INTO users(id,login,password,role,created) VALUES(?,?,?,?,?)',uid,role,'unused',role,now());app.store.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),uid,'2099-01-01');sessions[role]={uid,cookie:'workshop_session='+token};}
 const request=async(role,path,b)=>{const r=await fetch(base+path,{method:b?'POST':'GET',headers:{Cookie:sessions[role].cookie,'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined});return {status:r.status,value:await r.json()};};
 try{
 const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),source=await request('admin','/api/upload',{title:'Образец',data:image.toString('base64')});assert.equal(source.status,200);const aid=source.value.id;
 const historical={description:'Описание образца',additional_prompt:'Точное задание образца',ratio:'16:9',image_size:'2K',style:'Аниме'};const jid=id();app.store.run("INSERT INTO jobs(id,user_id,operation,state,prompt,payload,connection,estimate,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,'completed',?,?,?,0,'confirmed',?,?,?,?)",jid,sessions.admin.uid,'image','',JSON.stringify(historical),'{}',aid,now(),now(),id());
 const imported=(await request('admin','/api/admin/templates/from-asset',{asset_id:aid})).value;assert.equal(imported.ratio,'16:9');assert.equal(imported.image_size,'2K');assert.equal(imported.style,'Аниме');assert.equal(imported.prompt,'Точное задание образца');assert.equal(imported.sample_metadata.file_size,image.length);assert.equal(imported.sample_metadata.width,image.readUInt32BE(16));
 const save=b=>request('admin','/api/admin/templates/save',b),publish=b=>request('admin','/api/admin/templates/publish',b);
 const created=await save({title:'Открытка',type:'composition',sample_id:aid,background_id:aid,prompt:'Добавь персонажа в открытку',participants:2});assert.equal(created.status,200);let t=created.value;assert.equal(t.image_size,'2K');assert.equal(t.ratio,'16:9');assert.equal(t.style,'Аниме');assert.equal(t.sample.file_size,image.length);
 app.store.run('UPDATE jobs SET payload=? WHERE id=?',JSON.stringify({...historical,image_size:'1K'}),jid);
 const summaries=(await request('admin','/api/admin/templates')).value;assert.equal(summaries[0].prompt,undefined);assert.equal(summaries[0].background,undefined);assert.equal((await request('admin','/api/admin/templates/'+t.id)).value.prompt,'Добавь персонажа в открытку');assert.equal((await request('user','/api/admin/templates/'+t.id)).status,403);
 assert.equal((await request('user','/api/templates')).value.length,0);
 assert.equal((await request('user','/api/admin/templates/save',{title:'hack'})).status,403);
 assert.equal((await request('user','/api/templates/'+t.id+'/use',{preview:true})).status,404);
 assert.equal((await fetch(base+'/api/templates/'+t.id+'/sample?version=draft',{headers:{Cookie:sessions.user.cookie}})).status,404);
 assert.equal((await publish({id:t.id,revision:t.revision,publish:true})).status,400);
 assert.equal((await publish({id:t.id,revision:t.revision,publish:true,tested:true})).status,200);
 const detail=(await request('user','/api/templates/'+t.id)).value;assert.equal(detail.sample_metadata.file_size,image.length);assert.equal(detail.sample_metadata.generation.image_size,'2K');assert.equal(detail.sample_metadata.path,undefined);assert.equal(detail.sample_metadata.source_id,undefined);
 const list=(await request('user','/api/templates')).value;assert.equal(list.length,1);assert.equal(JSON.stringify(list).includes('path'),false);assert.equal(JSON.stringify(list).includes(aid),false);
 const recipe=(await request('user','/api/templates/'+t.id+'/use',{})).value;assert.equal(recipe.description,'Добавь персонажа в открытку');assert.equal(recipe.references.length,1);const copied=app.store.one('SELECT * FROM assets WHERE id=?',recipe.references[0]);assert.equal(copied.user_id,sessions.user.uid);assert.deepEqual(readFileSync(join(app.store.directory,'media',copied.path)),image);
 t=(await save({...t,sample_id:aid,background_id:aid,prompt:'Новая редакция'})).value;
 assert.equal((await request('user','/api/templates/'+t.id+'/use',{})).value.description,'Добавь персонажа в открытку');assert.equal(recipe.description,'Добавь персонажа в открытку');
 assert.equal((await publish({id:t.id,revision:t.revision-1,publish:true,tested:true})).status,409);
 assert.equal((await save({...t,sample_id:recipe.references[0]})).status,400);
 // One explicit save publishes atomically; an ordinary draft save never changes the live recipe.
 assert.equal((await request('user','/api/admin/templates/save-template',{...t,sample_id:aid,background_id:aid})).status,403);
 t=(await request('admin','/api/admin/templates/save-template',{...t,sample_id:aid,background_id:aid,prompt:'Готовый шаблон'})).value;
 assert.equal(t.published,true);assert.equal(t.has_draft,false);assert.equal(t.live.prompt,'Готовый шаблон');
 t=(await save({...t,sample_id:aid,background_id:aid,prompt:'Только черновик'})).value;
 let draftView=(await request('admin','/api/admin/templates/'+t.id)).value;assert.equal(draftView.has_draft,true);assert.equal(draftView.live.prompt,'Готовый шаблон');assert.equal(draftView.prompt,'Только черновик');
 const beforeInvalid=app.store.one('SELECT revision,draft,published FROM templates WHERE id=?',t.id);
 const invalid=await request('admin','/api/admin/templates/save-template',{...t,sample_id:aid,background_id:'',type:'composition',prompt:'Invalid'});assert.equal(invalid.status,400);assert.deepEqual(app.store.one('SELECT revision,draft,published FROM templates WHERE id=?',t.id),beforeInvalid);
 t=(await request('admin','/api/admin/templates/save-template',{...t,sample_id:aid,background_id:aid})).value;assert.equal(t.live.prompt,'Только черновик');assert.equal(t.has_draft,false);
 assert.equal(recipe.description,'Добавь персонажа в открытку');
 const original=app.store.one('SELECT path FROM assets WHERE id=?',aid);unlinkSync(join(app.store.directory,'media',original.path));app.store.run('DELETE FROM assets WHERE id=?',aid);
 const sample=await fetch(base+'/api/templates/'+t.id+'/sample',{headers:{Cookie:sessions.user.cookie}});assert.equal(sample.status,200);assert.deepEqual(Buffer.from(await sample.arrayBuffer()),image);
 writeFileSync(join(app.store.directory,'maintenance.flag'),'');await pilotBackup(app.store.directory,join(dir,'backup'));assert.equal(restorePilotBackup(join(dir,'backup'),join(dir,'restored')).ok,true);assert.ok(readFileSync(join(dir,'restored','template-media',t.sample.path)).length);unlinkSync(join(app.store.directory,'maintenance.flag'));
 assert.equal((await publish({id:t.id,revision:t.revision,publish:false})).status,200);assert.equal((await request('user','/api/templates')).value.length,0);assert.equal((await request('user','/api/templates/'+t.id+'/use',{})).status,404);assert.ok(readFileSync(join(app.store.directory,'media',copied.path)).length);
 assert.equal((await publish({id:t.id,revision:t.revision,publish:true,tested:true})).status,200);
 assert.equal((await request('user','/api/admin/templates/delete',{id:t.id,revision:t.revision,confirm:true})).status,403);
 assert.equal((await request('admin','/api/admin/templates/delete',{id:t.id,revision:t.revision})).status,409);
 assert.equal((await request('admin','/api/admin/templates/delete',{id:t.id,revision:t.revision-1,confirm:true})).status,409);
 assert.equal((await request('admin','/api/admin/templates/delete',{id:t.id,revision:t.revision,confirm:true})).status,200);
 assert.equal((await request('admin','/api/admin/templates')).value.length,0);
 assert.equal((await request('admin','/api/admin/templates/'+t.id)).status,404);
 assert.equal((await save({...t,title:'resurrection'})).status,404);
 assert.equal((await publish({id:t.id,revision:t.revision,publish:true,tested:true})).status,404);
 assert.equal((await request('admin','/api/templates/'+t.id+'/use',{preview:true})).status,404);
 // Published samples referenced by existing drafts survive catalogue deletion.
 // Draft-only media remains private and deleted templates cannot be used again.
 assert.equal((await fetch(base+'/api/templates/'+t.id+'/sample',{headers:{Cookie:sessions.user.cookie}})).status,200);
 assert.equal((await fetch(base+'/api/templates/'+t.id+'/sample?version=draft',{headers:{Cookie:sessions.admin.cookie}})).status,404);
 assert.ok(readFileSync(join(app.store.directory,'media',copied.path)).length);
 }finally{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','templates-test-')));rmSync(dir,{recursive:true,force:true});}
});
