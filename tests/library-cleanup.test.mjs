import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,now} from '../lib/store.mjs';
import {cleanupGrid,cleanupConfirmation} from '../public/library-cleanup.js';
const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url));
test('uploads exceed 500; bulk preview is read-only and confirmed deletion removes only eligible files',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','test-cleanup-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid requests allowed');}});app.jobs.stopped=true;app.workflows.stopped=true;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let cookie='';
 const req=async(path,body,method='POST')=>{const r=await fetch(base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,value:await r.json()};};
 try{
  await req('/api/setup',{login:'cleanup-owner',password:'cleanup-test-password'});const user=app.store.one('SELECT * FROM users LIMIT 1');
  app.store.transaction(()=>{for(let i=0;i<500;i++){const aid=id();app.store.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,created) VALUES(?,?,?,?,?,?,?,?)',aid,user.id,'illustration','Existing '+i,aid,aid+'.png','image/png',now());}});
  const upload=async title=>{const r=await req('/api/upload',{data:image.toString('base64'),title});assert.equal(r.status,200,JSON.stringify(r.value));return r.value;};
  const a=await upload('Удалить'),b=await upload('Сохранить'),variant=await upload('Другой вариант');app.store.run('UPDATE assets SET group_id=? WHERE id=?',a.id,variant.id);
  const file=aid=>join(dir,'media',app.store.one('SELECT path FROM assets WHERE id=?',aid).path),aPath=file(a.id),bPath=file(b.id),vPath=file(variant.id);
  const foreign=id(),foreignAsset=id();app.store.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',foreign,'other',user.password,now());app.store.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,created) VALUES(?,?,?,?,?,?,?,?)',foreignAsset,foreign,'illustration','PRIVATE TITLE',foreignAsset,foreignAsset+'.png','image/png',now());writeFileSync(file(foreignAsset),image);
  const ids=[a.id,b.id,'seed-fox',foreignAsset];let r=await req('/api/assets/delete-many',{ids});assert.equal(r.status,200);assert.equal(r.value.deletable,2);assert.equal(r.value.bytes,2*image.length);assert.ok(!JSON.stringify(r.value).includes('PRIVATE TITLE'));assert.ok(existsSync(aPath));assert.ok(existsSync(bPath));
  const c=(await req('/api/characters',{title:'Guard'})).value;assert.equal((await req('/api/characters/'+c.id,{revision:c.revision,sources:[b.id],primary_id:b.id},'PATCH')).status,200);
  // A completed journal entry stays after deletion of its result.
  const story=app.store.one('SELECT id FROM stories LIMIT 1'),jobId=id();app.store.run('INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',jobId,user.id,story.id,'image','completed','{}','{"references":[]}','{}',1,1,'confirmed',a.id,now(),now(),id());
  r=await req('/api/assets/delete-many',{ids,confirm:true});assert.equal(r.status,200);assert.deepEqual(r.value.deleted_ids,[a.id]);assert.equal(r.value.failed.length,3);assert.equal(r.value.freed_bytes,image.length);assert.ok(!existsSync(aPath));assert.ok(existsSync(bPath));assert.ok(existsSync(vPath));assert.ok(app.store.one('SELECT id FROM jobs WHERE id=?',jobId));assert.equal(app.store.one('SELECT id FROM assets WHERE id=?',a.id),undefined);
  // Unknown input usage protects a file, even in a confirmed bulk operation.
  app.store.run("UPDATE jobs SET state='unknown',payload=? WHERE id=?",JSON.stringify({references:[{id:variant.id}]}),jobId);
  r=await req('/api/assets/delete-many',{ids:[variant.id],confirm:true});assert.equal(r.value.deleted_ids.length,0);assert.match(r.value.failed[0].reason,/незавершённом задании/);assert.ok(existsSync(vPath));
  app.store.run("UPDATE jobs SET state='completed',payload='{}' WHERE id=?",jobId);
  const broken=await upload('Locked path'),brokenPath=file(broken.id);rmSync(brokenPath);mkdirSync(brokenPath);
  r=await req('/api/assets/delete-many',{ids:[broken.id],confirm:true});assert.equal(r.value.deleted_ids.length,0);assert.ok(app.store.one('SELECT id FROM assets WHERE id=?',broken.id));assert.ok(existsSync(brokenPath));
  const unsafe=await upload('Unsafe');app.store.run("UPDATE assets SET path='../outside.png' WHERE id=?",unsafe.id);r=await req('/api/assets/delete-many',{ids:[unsafe.id],confirm:true});assert.match(r.value.failed[0].reason,/путь файла/);
  const noConfirm=await upload('Preview only');r=await req('/api/assets/delete-many',{ids:[noConfirm.id],confirm:'true'});assert.equal(r.value.deletable,1);assert.ok(existsSync(file(noConfirm.id)));
  assert.equal((await req('/api/assets/delete-many',{ids:[]})).status,400);
 }finally{await app.close();assert.ok(dir.startsWith(join(process.cwd(),'work','test-cleanup-')));rmSync(dir,{recursive:true,force:true});}
});

test('cleanup shows individual variants and a complete confirmation including protected files',()=>{
 const E=x=>String(x).replaceAll('<','&lt;'),assets=['a','b'].map(id=>({id,group_id:'same',user_id:'owner',mime:'image/png',title:'Вариант '+id,url:'/media/'+id,file_size:1024}));
 const html=cleanupGrid(assets,new Set(['b']),'owner',E);assert.equal((html.match(/data-library-delete-choice/g)||[]).length,2);assert.match(html,/value="b" checked/);
 const confirmation=cleanupConfirmation({deletable:1,bytes:1024,items:[{id:'a',title:'<image>',file_size:1024,dependencies:[],deletable:true},{id:'b',title:'Keep',file_size:0,dependencies:[],deletable:false,reason:'Используется'}]},E);
 assert.match(confirmation,/&lt;image>/);assert.match(confirmation,/Останется: Используется/);assert.match(confirmation,/Отменить удаление нельзя/);assert.match(confirmation,/Удалить выбранные \(1\)/);
});
