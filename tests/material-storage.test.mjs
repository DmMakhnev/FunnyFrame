import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {Store,id,now} from '../lib/store.mjs';
import {materialStorage,setMaterialStorage,storageUsage} from '../lib/material-storage.mjs';
import {deleteAssets} from '../lib/asset-deletion.mjs';
import {storyMaterials,workMaterialsView} from '../public/work-materials.js';
import {libraryAssets} from '../public/character-library.js';
import {storageIcons,storageMeter} from '../public/material-storage.js';

test('defaults keep accepted final output, all accepted character angles and standalone results; explicit statuses survive progression',()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','test-storage-')),s=new Store(dir),uid=id(),user={id:uid};
 try{
 s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,'storage','unused',now());
 const sid=id();s.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',sid,uid,'Work',now(),now());
 const make=()=>{const aid=id();s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,created) VALUES(?,?,?,?,?,?,?,?)',aid,uid,'illustration','Image',aid,aid+'.png','image/png',now());return aid;};
 const source=make(),intermediate=make(),final=make(),frame=make(),portrait=make(),angle=make();
 const wid=id();s.run("INSERT INTO workflows(id,user_id,story_id,source_id,request,state,settings,created,updated,idempotency) VALUES(?,?,?,?,?,'running','{}',?,?,?)",wid,uid,sid,source,'test',now(),now(),id());
 const step=(position,operation,output)=>s.run("INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction,state,output_id) VALUES(?,?,?,?,?,?,'completed',?)",id(),wid,position,operation,'step','{}',output);
 step(1,'image_edit',intermediate);step(2,'prepare_frame',frame);step(3,'video',final);
 const read=()=>materialStorage(s,uid,s.all('SELECT * FROM assets WHERE user_id=?',uid));const status=a=>read().find(x=>x.id===a).storage_status;
 assert.equal(status(final),'trash');setMaterialStorage(s,user,[source],'favorite');setMaterialStorage(s,user,[intermediate],'saved');
 s.run("UPDATE workflows SET state='completed' WHERE id=?",wid);
 assert.equal(status(final),'saved');assert.equal(status(frame),'trash');assert.equal(status(source),'favorite');assert.equal(status(intermediate),'saved');
 setMaterialStorage(s,user,[final],'trash');assert.equal(status(final),'trash');
 const cid=id(),jid=id();s.run('INSERT INTO character_cards(id,user_id,story_id,title,approved_id,created,updated) VALUES(?,?,?,?,?,?,?)',cid,uid,sid,'Character',portrait,now(),now());
 s.run("INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,asset_id,created,updated,idempotency) VALUES(?,?,?,'character','completed','','{}','{}',0,?,?,?,?)",jid,uid,sid,angle,now(),now(),id());
 s.run('INSERT INTO character_renders(id,card_id,view,base_id,job_id,accepted,created) VALUES(?,?,?,?,?,1,?)',id(),cid,'profile',portrait,jid,now());
 assert.equal(status(portrait),'saved');assert.equal(status(angle),'saved');
 assert.throws(()=>setMaterialStorage(s,{id:id()},[source],'trash'),/недоступен/);
 assert.throws(()=>setMaterialStorage(s,user,[source,id()],'saved'),/недоступен/);
 assert.equal(status(source),'favorite');
 const usage=storageUsage(read().map(a=>({...a,file_size:100})),uid,1000);assert.equal(usage.total_bytes,600);assert.equal(usage.favorite_bytes,100);assert.equal(usage.automatic_cleanup,false);
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});

test('cleanup rechecks status and leaves a deleted-material placeholder without removing work or journal',()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','test-storage-delete-')),s=new Store(dir),uid=id(),user={id:uid};
 try{
 s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,'delete','unused',now());const sid=id(),aid=id();
 s.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',sid,uid,'Work',now(),now());
 s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,created) VALUES(?,?,?,?,?,?,?,?)',aid,uid,'illustration','Image',aid,aid+'.png','image/png',now());
 s.run('INSERT INTO story_assets VALUES(?,?)',sid,aid);writeFileSync(join(dir,'media',aid+'.png'),readFileSync(new URL('../public/samples/fox.png',import.meta.url)));
 setMaterialStorage(s,user,[aid],'favorite');const workflows={guardsAsset:()=>false};
 assert.equal(deleteAssets(s,workflows,user,[aid],{trashOnly:true}).deleted_ids.length,0);assert.ok(existsSync(join(dir,'media',aid+'.png')));
 setMaterialStorage(s,user,[aid],'trash');assert.equal(deleteAssets(s,workflows,user,[aid],{trashOnly:true}).deleted_ids.length,1);
 const removed=JSON.parse(s.one('SELECT snapshot FROM deleted_materials WHERE id=?',aid).snapshot);assert.deepEqual(removed.story_ids,[sid]);assert.ok(s.one('SELECT id FROM stories WHERE id=?',sid));
 const assets=storyMaterials({assets:[],links:[],deleted_assets:[removed]},sid);const html=workMaterialsView({assets,E:String,I:()=>''});assert.match(html,/Материал удалён/);assert.doesNotMatch(html,/src="undefined"/);
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});

test('library and controls distinguish saved, favorites and trash; meter accounts for all private bytes',()=>{
 const assets=['trash','saved','favorite'].map((storage_status,i)=>({id:String(i),user_id:'u',storage_status,file_size:100}));
 assert.deepEqual(libraryAssets(assets).map(a=>a.storage_status),['favorite','saved']);
 const controls=storageIcons(assets[2],String);assert.match(controls,/data-storage-status="favorite"[^>]*aria-pressed="true"/);assert.equal((controls.match(/data-storage-status=/g)||[]).length,2);assert.doesNotMatch(controls,/data-storage-status="trash"/);
 const usage=storageUsage(assets,'u',1000);assert.equal(usage.total_bytes,300);assert.equal(usage.trash_bytes,100);const meter=storageMeter(usage);assert.match(meter,/storage-trash/);assert.match(meter,/width="10"/);assert.doesNotMatch(meter,/style=/);
});
