import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now,hash} from '../lib/store.mjs';
test('material information is owned, factual and read-only; active drafts cannot be deleted',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','metadata-test-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid calls');}});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const users={};for(const role of ['admin','user']){const uid=id(),token=id()+id();app.store.run('INSERT INTO users(id,login,password,role,created) VALUES(?,?,?,?,?)',uid,role,'unused',role,now());app.store.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),uid,'2099-01-01');users[role]={id:uid,cookie:'workshop_session='+token};}
 const req=async(role,path,body,method=body?'POST':'GET')=>{const r=await fetch(base+path,{method,headers:{Cookie:users[role].cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,value:await r.json()};};
 try{
 const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),a=(await req('admin','/api/upload',{title:'Original',data:image.toString('base64')})).value;
 const info=await req('admin','/api/assets/'+a.id+'/info');assert.equal(info.status,200);assert.equal(info.value.width,image.readUInt32BE(16));assert.equal(info.value.file_size,image.length);assert.equal(info.value.generation,null);assert.equal(info.value.path,undefined);
 assert.equal((await req('user','/api/assets/'+a.id+'/info')).status,404);
 await req('admin','/api/assets/'+a.id,{title:'New name'},'PATCH');assert.equal((await req('admin','/api/assets/'+a.id+'/info')).value.title,'New name');
 const sid=id();app.store.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',sid,users.admin.id,'Draft',now(),now());const jid=id();app.store.run("INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost_state,created,updated,idempotency) VALUES(?,?,?,'image','unknown','','{}','{}',0,'reserved',?,?,?)",jid,users.admin.id,sid,now(),now(),id());
 assert.equal((await req('admin','/api/stories/'+sid,null,'DELETE')).status,409);assert.ok(app.store.one('SELECT id FROM stories WHERE id=?',sid));app.store.run("UPDATE jobs SET state='failed' WHERE id=?",jid);assert.equal((await req('admin','/api/stories/'+sid,null,'DELETE')).status,200);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',a.id));
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
