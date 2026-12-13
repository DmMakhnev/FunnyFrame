import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {routerImageRequest,routerImageBytes} from '../lib/router-images.mjs';
import {executable,operationById} from '../lib/operations.mjs';
const image=readFileSync(new URL('../public/samples/fox.png',import.meta.url));
test('Images builds a native request and rejects unsupported reference counts and malformed results',()=>{
 const c={model:'flux',catalog:'{"max_image_references":1}'},p={ratio:'1:1',image_size:'768',operation_settings:{request_options:{temperature:1,seed:42}}},ref={type:'image_url',image_url:{url:'data:image/png;base64,AA=='}};
 const b=routerImageRequest(c,p,'prompt',[{type:'text',text:'prompt'},ref]);assert.equal(b.resolution,'768');assert.equal(b.n,1);assert.equal(b.seed,42);assert.equal(b.temperature,undefined);assert.deepEqual(b.input_references,[ref]);assert.equal(b.messages,undefined);
 assert.throws(()=>routerImageRequest(c,p,'prompt',[ref,ref]),/до 1/);
 assert.deepEqual(routerImageBytes({data:[{b64_json:image.toString('base64')}]}),image);
 assert.throws(()=>routerImageBytes({data:[{url:'https://example.com/image'}]}));assert.throws(()=>routerImageBytes({data:[{b64_json:'bad!'}]}));
 assert.throws(()=>routerImageBytes({error:{code:400,message:'Seedream blocked this request through content moderation.'}}),e=>/Провайдер отклонил запрос/.test(e.message)&&!e.message.includes('base64')&&e.imageResponseSummary.error_code==='400');
 assert.equal(executable({protocol:'routerai-images'},operationById('character')),true);assert.equal(executable({protocol:'routerai-images'},operationById('plan')),false);
});
test('Images executes and accounts a native response; 503 and malformed results are never retried',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','test-images-'));let mode='ok',calls=[];
 const app=createApp({directory:dir,transport:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return mode==='chat-empty'?Response.json({choices:[{message:{content:'No image test-key data:image/png;base64,AAAA'},finish_reason:'error'}],error:{message:'Upstream failed test-key'},usage:{cost:0}}):mode==='503'?Response.json({error:{message:'No available providers'}},{status:503}):Response.json({data:[mode==='bad'?{}:{b64_json:image.toString('base64')}],usage:{cost:0.85}});}});app.jobs.stopped=true;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));let cookie='';const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
 try{
  await req('/api/setup',{login:'images-owner',password:'images-test-password'});
  let c=await req('/api/admin/connection',{name:'FLUX Images',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',model:'flux',key:'test-key',capabilities:['image','image_edit']});
  // Same RouterAI key is retained when switching the API variant.
  await req('/api/admin/connection',{id:c.id,name:'FLUX Images',provider:'RouterAI Images',base_url:'https://routerai.ru/api/v1',model:'flux',capabilities:['image','image_edit'],catalog_override:{image_sizes:['768']}});
  await req('/api/admin/assignment',{operation:'character',connection_id:c.id,estimate:1,parameters:{}});app.store.set('paid_enabled','true');
  const source=await req('/api/upload',{data:image.toString('base64'),title:'Reference'});const story=app.store.one('SELECT * FROM stories LIMIT 1')||await req('/api/stories',{title:'Images test'});const user=app.store.one('SELECT * FROM users LIMIT 1');
  for(const state of ['ok','503','bad']){
   mode=state;const j=app.jobs.create(user,{operation:'character',story_id:story.id,description:'Простой персонаж',references:[source.id],image_size:'768'},'images-request-'+state);await app.jobs.execute(j);const done=app.store.one('SELECT * FROM jobs WHERE id=?',j.id);
   assert.equal(calls.at(-1).url,'https://routerai.ru/api/v1/images');assert.equal(calls.at(-1).body.resolution,'768');assert.equal(calls.at(-1).body.input_references.length,1);
   if(state==='ok'){assert.equal(done.state,'completed');assert.equal(done.cost,850);assert.ok(existsSync(join(dir,'media',app.store.one('SELECT path FROM assets WHERE id=?',done.asset_id).path)));}
   else {assert.equal(done.state,'unknown');assert.equal(done.cost_state,state==='bad'?'confirmed':'reserved');if(state==='bad'){const diagnostic=JSON.parse(done.payload).diagnostic;assert.equal(diagnostic.response_summary.data_count,1);assert.deepEqual(diagnostic.response_summary.first_image_keys,[]);}}
  }
  assert.equal(calls.length,3);await app.jobs.tick();assert.equal(calls.length,3);
  await req('/api/admin/connection',{id:c.id,name:'Chat image',provider:'RouterAI',base_url:'https://routerai.ru/api/v1',model:'chat-image',capabilities:['image','image_edit']});
  mode='chat-empty';const empty=app.jobs.create(user,{operation:'character',story_id:story.id,description:'Test empty response',references:[source.id]},'chat-empty-response-test');await app.jobs.execute(empty);const failed=app.store.one('SELECT * FROM jobs WHERE id=?',empty.id),diagnostic=JSON.parse(failed.payload).diagnostic;
  assert.equal(failed.state,'unknown');assert.equal(failed.cost_state,'confirmed');assert.equal(failed.cost,0);assert.equal(diagnostic.response_summary.image_count,0);assert.equal(diagnostic.response_summary.finish_reason,'error');assert.ok(!JSON.stringify(diagnostic).includes('test-key'));assert.ok(!JSON.stringify(diagnostic).includes('base64,AAAA'));assert.match(failed.error,/Upstream failed/);
  await app.jobs.tick();assert.equal(calls.length,4);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});


