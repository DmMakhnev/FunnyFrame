import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {MediaVariants} from '../lib/media-variants.mjs';
import {imageInfo} from '../lib/media.mjs';

test('concurrent thumbnail requests share one generated file, retain aspect and leave the original intact',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','media-variants-')),source=fileURLToPath(new URL('../public/samples/fox.png',import.meta.url)),original=readFileSync(source),cache=new MediaVariants(dir);
 try{
  const paths=await Promise.all(Array.from({length:6},()=>cache.get({id:'fox',mime:'image/png'},source,'thumb')));
  assert.equal(new Set(paths.map(p=>p.file)).size,1);assert.equal(readdirSync(cache.folder).length,1);
  const bytes=readFileSync(paths[0].file),info=imageInfo(bytes);assert.equal(info.mime,'image/jpeg');assert.ok(info.width<=240&&info.height<=240);assert.ok(bytes.length<original.length);assert.deepEqual(readFileSync(source),original);
  assert.equal((await cache.get({id:'fox',mime:'image/png'},source,'thumb')).file,paths[0].file);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('existing Seedream connection initializes restoration at 2K without replacing ordinary image editing',async()=>{
 const {Store,id}=await import('../lib/store.mjs');const dir=mkdtempSync(join(process.cwd(),'work','restore-policy-'));let store;
 try{
  store=new Store(dir);const seed=id(),other=id(),nano=id();for(const [cid,model] of [[seed,'bytedance-seed/seedream-5-5'],[other,'qa-editor'],[nano,'google/gemini-nano-banana-2.1']])store.run('INSERT INTO connections(id,name,provider,model,base_url,secret,capabilities) VALUES(?,?,?,?,?,?,?)',cid,model,'RouterAI',model,'https://routerai.ru/api/v1',store.encrypt('test-only'),'["image_edit"]');
  store.run("UPDATE assignments SET connection_id=? WHERE operation='image_edit'",other);store.close();store=new Store(dir);
  const restoration=store.one("SELECT * FROM assignments WHERE operation='image_restore'");assert.equal(restoration.connection_id,seed);assert.match(restoration.system_prompt,/ОБРАБОТКА ФОТОГРАФИИ/);assert.ok(restoration.system_prompt.length<400);assert.doesNotMatch(restoration.system_prompt,/Фантазия/);const color=store.one("SELECT * FROM assignments WHERE operation='image_color'");assert.equal(color.connection_id,nano);assert.equal(JSON.parse(color.parameters).defaults.image_sizes,'2K');assert.match(color.system_prompt,/СОХРАНЕНИЕ МЕЛКИХ ДЕТАЛЕЙ/);assert.deepEqual(JSON.parse(restoration.parameters).allowed.image_sizes,['2K']);assert.equal(JSON.parse(restoration.parameters).defaults.image_sizes,'2K');assert.equal(store.one("SELECT connection_id FROM assignments WHERE operation='image_edit'").connection_id,other);
 }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});

test('opening a preview takes priority over queued thumbnails without exceeding two workers',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','media-priority-')),cache=new MediaVariants(dir),order=[];
 try{await cache.acquire('thumb');await cache.acquire('thumb');const thumbnail=cache.acquire('thumb').then(()=>order.push('thumb')),preview=cache.acquire('preview').then(()=>order.push('preview'));assert.equal(cache.active,2);cache.release();await preview;assert.deepEqual(order,['preview']);assert.equal(cache.active,2);cache.release();await thumbnail;assert.deepEqual(order,['preview','thumb']);cache.release();cache.release();assert.equal(cache.active,0);}finally{rmSync(dir,{recursive:true,force:true});}
});


test('video playback is lighter and fast-start, full stream retains encoded video and original stays untouched',async()=>{
 const {execFileSync}=await import('node:child_process'),{statSync}=await import('node:fs');const dir=mkdtempSync(join(process.cwd(),'work','video-playback-')),source=join(dir,'source.mp4'),cache=new MediaVariants(dir);
 try{
 execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=24','-t','1','-c:v','libx264','-preset','ultrafast','-crf','8','-threads','1',source],{windowsHide:true});const original=readFileSync(source);
 const preview=await cache.get({id:'clip',mime:'video/mp4'},source,'playback'),full=await cache.get({id:'clip',mime:'video/mp4'},source,'stream');assert.notEqual(preview.file,source);assert.equal(preview.mime,'video/mp4');assert.ok(statSync(preview.file).size<original.length);assert.deepEqual(readFileSync(source),original);
 for(const path of [preview.file,full.file]){const data=readFileSync(path);assert.ok(data.indexOf(Buffer.from('moov'))<data.indexOf(Buffer.from('mdat')));}
 const encoded=path=>execFileSync('ffmpeg',['-v','error','-i',path,'-map','0:v:0','-c','copy','-f','hash','-hash','sha256','-'],{windowsHide:true}).toString();assert.equal(encoded(source),encoded(full.file));assert.equal((await cache.get({id:'clip',mime:'video/mp4'},source,'playback')).file,preview.file);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
