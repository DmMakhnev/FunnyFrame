import {PhotoBatches} from '../lib/photo-batches.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {crc32} from 'node:zlib';
import {createApp} from '../server.mjs';
import {id,now} from '../lib/store.mjs';
import {batchFinalResults} from '../public/batch-results.js';
import {batchDownloadTools} from '../public/batch-download.js';
import {zipPlan} from '../lib/zip-stream.mjs';

function unpack(zip){
 const end=zip.length-22;assert.equal(zip.readUInt32LE(end),0x06054b50);
 const files=[];let pos=zip.readUInt32LE(end+16);
 for(let i=0;i<zip.readUInt16LE(end+10);i++){
  assert.equal(zip.readUInt32LE(pos),0x02014b50);assert.equal(zip.readUInt16LE(pos+10),0);
  const size=zip.readUInt32LE(pos+24),nameLength=zip.readUInt16LE(pos+28),name=zip.subarray(pos+46,pos+46+nameLength).toString('utf8'),local=zip.readUInt32LE(pos+42);
  const start=local+30+zip.readUInt16LE(local+26),data=zip.subarray(start,start+size);
  assert.equal(zip.readUInt32LE(local),0x04034b50);assert.equal(zip.readUInt32LE(pos+16),crc32(data));
  assert.equal(zip.readUInt32LE(start+size),0x08074b50);files.push({name,data});pos+=46+nameLength;
 }
 assert.equal(pos,end);return files;
}
test('batch ZIP serves only existing owned final files, including final review; download is read-only and owner scoped',async()=>{
 const directory=mkdtempSync(join(process.cwd(),'work','batch-export-')),app=createApp({directory,transport:async()=>{throw Error('No paid calls');}});app.jobs.stopped=true;app.workflows.stopped=true;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
  const setup=await fetch(base+'/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'export-owner',password:'test-password-for-export'})});const cookie=setup.headers.get('set-cookie').split(';')[0],s=app.store,user=s.one('SELECT * FROM users WHERE login=?','export-owner'),other=id();s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',other,other,'unused',now());
  const asset=(title,body,{missing=false,owner=user.id,mime='image/png'}={})=>{const aid=id(),path=aid+(mime.startsWith('video/')?'.mp4':'.png');s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,owner,'illustration',title,aid,path,mime,'4:3',now());if(!missing)writeFileSync(join(directory,'media',path),body);return aid;};
  const sources=Array.from({length:5},()=>asset('Исходник','source'));
  const image=asset('../Лес: поляна','123456789'),video=asset('Видео','video-content',{mime:'video/mp4'}),intermediate=asset('Промежуточный','not-final'),missing=asset('Удалён с диска','',{missing:true}),foreign=asset('Чужой результат','private',{owner:other});
  const batches=new PhotoBatches(s,app.workflows),bid=id();batches.create(user,{id:bid});batches.add(user,bid,{asset_ids:sources});
  const items=batches.get(user,bid).items;
  for(let n=0;n<items.length;n++){
   const wid=id(),state=n===1?'step_review':n===2?'running':'completed';
   s.run('INSERT INTO workflows(id,user_id,source_id,request,state,settings,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?)',wid,user.id,sources[n],'test',state,'{}',now(),now(),id());
   s.run('UPDATE photo_batch_items SET workflow_id=? WHERE id=?',wid,items[n].id);
   if(n===1||n===2)s.run('INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction,state,output_id) VALUES(?,?,?,?,?,?,?,?)',id(),wid,10,'image_edit','intermediate','{}','completed',intermediate);
   s.run('INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction,state,output_id) VALUES(?,?,?,?,?,?,?,?)',id(),wid,20,n===1||n===2?'video':'image_edit','Final','{}',n===1?'review':n===2?'running':'completed',[image,video,null,missing,foreign][n]);
  }
  // A later batch may continue a source workflow. Its products and shared story assets are not part of this archive.
  const root=batches.get(user,bid).items[0].workflow_id,child=id(),newBatch=id(),unrelated=asset('Другой пакет','DO-NOT-EXPORT'),story=id();
  s.run('INSERT INTO stories(id,user_id,title,created,updated) VALUES(?,?,?,?,?)',story,user.id,'Shared history',now(),now());s.run('UPDATE workflows SET story_id=? WHERE id=?',story,root);s.run('INSERT INTO story_assets VALUES(?,?)',story,unrelated);
  batches.create(user,{id:newBatch});const nextItem=batches.add(user,newBatch,{asset_ids:[image]}).items[0];
  s.run('INSERT INTO workflows(id,user_id,parent_id,story_id,source_id,request,state,context,settings,created,updated,idempotency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',child,user.id,root,story,image,'Other batch','completed',JSON.stringify({batch_id:newBatch,batch_item_id:nextItem.id}),'{}',now(),now(),id());s.run('UPDATE photo_batch_items SET workflow_id=? WHERE id=?',child,nextItem.id);
  s.run('INSERT INTO workflow_steps(id,workflow_id,position,operation,title,instruction,state,output_id) VALUES(?,?,?,?,?,?,?,?)',id(),child,10,'image_edit','Other batch result','{}','completed',unrelated);
  const headers={Cookie:cookie},before=s.one('SELECT COUNT(*) n FROM jobs').n;
  const infoResponse=await fetch(base+'/api/photo-batches/'+bid+'/download-info',{headers});assert.equal(infoResponse.status,200);assert.deepEqual(await infoResponse.json(),{files:2,bytes:22});
  const response=await fetch(base+'/api/photo-batches/'+bid+'/download',{headers});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/application\/zip/);assert.match(response.headers.get('content-disposition'),/attachment/);
  const zip=Buffer.from(await response.arrayBuffer());assert.equal(Number(response.headers.get('content-length')),zip.length);const files=unpack(zip);assert.equal(files.length,2);assert.equal(files[0].data.toString(),'123456789');assert.equal(files[1].data.toString(),'video-content');assert.match(files[0].name,/Лес_ поляна\.png$/);assert.doesNotMatch(files[0].name,/[\\/]/);assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,before);
  const fullInfo=await fetch(base+'/api/photo-batches/'+bid+'/download-info?contents=all',{headers});assert.deepEqual(await fullInfo.json(),{files:8,bytes:61});
  const fullResponse=await fetch(base+'/api/photo-batches/'+bid+'/download?contents=all',{headers});assert.match(fullResponse.headers.get('content-disposition'),/all-materials/);
  const fullFiles=unpack(Buffer.from(await fullResponse.arrayBuffer()));assert.equal(fullFiles.length,8);assert.ok(fullFiles.every(f=>f.name.split('/').length===2));assert.equal(fullFiles.filter(f=>f.data.toString()==='not-final').length,1);assert.ok(fullFiles.some(f=>f.name.includes('000 — Исходник')));assert.ok(!fullFiles.some(f=>f.data.toString()==='private'));assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,before);
  assert.equal((await fetch(base+'/api/photo-batches/'+bid+'/download?contents=invalid',{headers})).status,400);
  assert.equal((await fetch(base+'/api/photo-batches/'+bid+'/download')).status,401);
  const otherBatch=id();batches.create({id:other},{id:otherBatch});for(const suffix of ['download','download-info'])assert.equal((await fetch(base+'/api/photo-batches/'+otherBatch+'/'+suffix,{headers})).status,404);
  const empty=id();batches.create(user,{id:empty});assert.equal((await fetch(base+'/api/photo-batches/'+empty+'/download',{headers})).status,409);
 }finally{await app.close();rmSync(directory,{recursive:true,force:true});}
});
test('final result selection follows successful recovery without exporting intermediate stages or duplicates',()=>{
 const items=[{id:'one',workflow_id:'old'},{id:'two',workflow_id:'same'},{id:'three',workflow_id:'running'}],workflows=[{id:'old',state:'failed',steps:[]},{id:'retry',parent_id:'old',context:{recovery_of:'old'},state:'completed',steps:[{operation:'video',state:'completed',output_id:'final'}]},{id:'same',state:'completed',steps:[{operation:'image_edit',state:'completed',output_id:'final'}]},{id:'running',state:'running',steps:[{operation:'image_edit',state:'completed',output_id:'intermediate'},{operation:'video',state:'running'}]}];
 assert.deepEqual(batchFinalResults(items,workflows),[{item_id:'one',index:1,asset_id:'final'}]);
 assert.throws(()=>zipPlan([]),/готовых/);assert.throws(()=>zipPlan([{name:'large.mp4',size:2**32,path:'unused'}]),/4 ГБ/);
 const html=batchDownloadTools('packet',String,()=>'<svg></svg>');assert.equal((html.match(/<summary/g)||[]).length,2);assert.equal((html.match(/<a /g)||[]).length,1);assert.doesNotMatch(html,/фото|исходник/i);
});
