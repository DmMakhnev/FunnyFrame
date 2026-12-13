import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now,hash} from '../lib/store.mjs';
import {repairTemplateTitles} from '../lib/material-title.mjs';
test('one material name reaches work and template; drafts, explicit separate names and foreign references stay independent',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','title-test-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid requests');}});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const users={};for(const role of ['admin','user']){const uid=id(),token=id()+id();app.store.run('INSERT INTO users(id,login,password,role,created) VALUES(?,?,?,?,?)',uid,role,'unused',role,now());app.store.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),uid,'2099-01-01');users[role]={id:uid,cookie:'workshop_session='+token};}
 const req=async(path,b,method=b?'POST':'GET',role='admin')=>{const r=await fetch(base+path,{method,headers:{Cookie:users[role].cookie,'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined});return {status:r.status,value:await r.json()};};
 try{
 const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),a=(await req('/api/upload',{title:'Original',data:image.toString('base64')})).value;
 const sid=id(),refSid=id(),jid=id(),date=now();for(const [story,title,user] of [[sid,'Новая работа',users.admin.id],[refSid,'Reference work',users.user.id]])app.store.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',story,user,title,date,date);
 app.store.run('INSERT INTO story_assets VALUES(?,?)',sid,a.id);app.store.run('INSERT INTO story_assets VALUES(?,?)',refSid,a.id);
 app.store.run("INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,'image','completed','Immutable prompt',?,'{}',0,'confirmed',?,?,?,?)",jid,users.admin.id,sid,JSON.stringify({description:'Original request'}),a.id,date,date,id());
 const originalCreated=app.store.one('SELECT created FROM assets WHERE id=?',a.id).created;
 const create={title:'Капля на листе',type:'image',sample_id:a.id,prompt:'Generate a drop',ratio:'4:3',image_size:'2K'};
 let t=(await req('/api/admin/templates/save-template',create)).value;assert.equal(t.published,true);
 const asset=()=>app.store.one('SELECT title FROM assets WHERE id=?',a.id).title,story=()=>app.store.one('SELECT title FROM stories WHERE id=?',sid).title;
 assert.equal(asset(),'Капля на листе');assert.equal(story(),'Капля на листе');
 t=(await req('/api/admin/templates/save',{...t,sample_id:a.id,title:'Pending draft'})).value;assert.equal(asset(),'Капля на листе');assert.equal(story(),'Капля на листе');
 assert.equal((await req('/api/assets/'+a.id,{title:'Новая капля'},'PATCH')).status,200);assert.equal(story(),'Новая капля');let editor=(await req('/api/admin/templates/'+t.id)).value;assert.equal(editor.title,'Pending draft');assert.equal(editor.live.title,'Новая капля');assert.ok(editor.revision>t.revision);
 assert.equal((await req('/api/admin/templates/save-template',{...t,sample_id:a.id})).status,409);
 t=(await req('/api/admin/templates/save-template',{...editor,sample_id:a.id})).value;assert.equal(asset(),'Pending draft');assert.equal(story(),'Pending draft');assert.equal(t.has_draft,false);
 t=(await req('/api/admin/templates/save-template',{...t,sample_id:a.id,separate_name:true,title:'Universal idea'})).value;assert.equal(asset(),'Pending draft');assert.equal(story(),'Pending draft');
 await req('/api/stories/'+sid,{title:'Work and material'},'PATCH');assert.equal(asset(),'Work and material');assert.equal((await req('/api/templates/'+t.id)).value.title,'Universal idea');
 assert.equal((await req('/api/assets/'+a.id,{title:'Hacked'},'PATCH','user')).status,404);assert.equal(app.store.one('SELECT title FROM stories WHERE id=?',refSid).title,'Reference work');assert.equal(app.store.one('SELECT prompt FROM jobs WHERE id=?',jid).prompt,'Immutable prompt');
 // Repair existing published templates using their accepted name, without changing unfinished drafts.
 let published=JSON.parse(app.store.one('SELECT published FROM templates WHERE id=?',t.id).published);published.separate_name=false;published.title='Repaired';app.store.run('UPDATE templates SET published=? WHERE id=?',JSON.stringify(published),t.id);app.store.set('template-title-link-v1','');repairTemplateTitles(app.store);assert.equal(asset(),'Repaired');assert.equal(story(),'Repaired');const revision=app.store.one('SELECT revision FROM templates WHERE id=?',t.id).revision;repairTemplateTitles(app.store);assert.equal(app.store.one('SELECT revision FROM templates WHERE id=?',t.id).revision,revision);
 assert.equal(app.store.one('SELECT created FROM assets WHERE id=?',a.id).created,originalCreated);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
