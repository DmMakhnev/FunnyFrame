import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {id,hash,now} from '../lib/store.mjs';
import {directCreation} from '../public/direct-creation.js';
import {workItems as galleryItems} from '../public/work-gallery-data.js';
import {workItems as attentionItems} from '../public/work-in-progress.js';
import {creationWorkspace} from '../public/creation-workspace.js';
import {processView} from '../public/process-view.js';

test('acceptance survives draft changes, old jobs remain reviewable, and another user cannot accept',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','accept-result-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid requests');}});app.jobs.stopped=true;app.workflows.stopped=true;await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const own=id(),other=id(),token=id()+id(),foreign=id()+id();for(const [uid,t] of [[own,token],[other,foreign]]){app.store.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,uid,'unused',now());app.store.run('INSERT INTO sessions VALUES(?,?,?)',hash(t),uid,'2099-01-01');}
 const request=async(path,body,t=token,method=body?'POST':'GET')=>{const r=await fetch(base+path,{method,headers:{Cookie:'workshop_session='+t,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,value:await r.json()};};
 try{
 const bytes=readFileSync(new URL('../public/samples/fox.png',import.meta.url)),asset=(await request('/api/upload',{title:'Result',data:bytes.toString('base64')})).value;
 const sid=(await request('/api/stories',{title:'Old result'})).value.id,jid=id(),draft={mode:'image',description:'Original',creation_phase:'running',creation_job_id:jid};
 app.store.run('UPDATE stories SET draft=? WHERE id=?',JSON.stringify(draft),sid);app.store.run('INSERT INTO story_assets VALUES(?,?)',sid,asset.id);
 app.store.run("INSERT INTO jobs(id,user_id,story_id,operation,state,prompt,payload,connection,estimate,cost_state,asset_id,created,updated,idempotency) VALUES(?,?,?,'image','completed','',?,'{}',0,'confirmed',?,'2020-01-01','2020-01-01',?)",jid,own,sid,JSON.stringify({description:'Original'}),asset.id,id());
 let initial=(await request('/api/state')).value;const story=initial.stories.find(s=>s.id===sid);assert.equal(story.latest_media_job.id,jid);initial.jobs=[];assert.equal(directCreation(initial,story).awaiting,true);assert.equal(galleryItems(initial)[0].status,'Примите результат');assert.equal(attentionItems(initial).length,1);
 const html=creationWorkspace({state:initial,draft,mode:'image',step:3,storyId:sid,E:String,I:()=>'',money:String,jobsHTML:()=>''});assert.match(html,/Принять и завершить/);assert.doesNotMatch(html,/data-action="review"/);
 assert.equal((await request('/api/stories/'+sid+'/accept',{asset_id:asset.id},foreign)).status,404);assert.equal((await request('/api/stories/'+sid,undefined,foreign)).status,404);
 assert.equal((await request('/api/stories/'+sid+'/accept',{asset_id:asset.id})).status,200);assert.equal((await request('/api/stories/'+sid+'/accept',{asset_id:asset.id})).status,200);
 await request('/api/stories/'+sid,{draft:{mode:'image',description:'Changed draft',creation_phase:'running',creation_job_id:jid}},token,'PATCH');
 initial=(await request('/api/state')).value;assert.equal(initial.stories.find(s=>s.id===sid).accepted_result_id,asset.id);assert.equal(galleryItems(initial)[0].status,'');assert.equal(attentionItems(initial).length,0);
 const detail=(await request('/api/stories/'+sid)).value;assert.equal(detail.jobs[0].id,jid);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});

test('ordinary video users get intermediate acceptance before the expandable plan',()=>{
 const w={id:'w',state:'step_review',source_id:'',story_id:'s',context:{entry:'video'},settings:{},stats:{confirmed:0,reserved:0},steps:[{id:'i',operation:'image',position:10,state:'review',output_id:'a',title:'Иллюстрация'},{id:'v',operation:'video',position:20,state:'waiting',title:'Видео'}]};
 const state={user:{role:'user'},assets:[{id:'a',mime:'image/png',url:'/media/a',title:'Image'}],jobs:[],workflows:[w],quotes:{},paid_enabled:true};const html=processView({state,draft:{workflow_id:'w',video_intent:true,references:[]},E:String,I:()=>'',money:String});
 assert.match(html,/Принять и создать видео/);assert.match(html,/data-step-id="i"/);assert.ok(html.indexOf('data-action="process-approve-step"')<html.indexOf('data-operation-plan='));
});
