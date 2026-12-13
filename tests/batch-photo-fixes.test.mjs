import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createApp} from '../server.mjs';
import {id,now} from '../lib/store.mjs';
import {PhotoBatches} from '../lib/photo-batches.mjs';
import {closeBatchExportMenu} from '../public/batch-download.js';

test('ZIP menu closes on an enabled download, without swallowing navigation; unavailable download stays open',()=>{
 const menu={open:true},link={matches:()=>true,getAttribute:()=>null,closest:()=>menu};assert.equal(closeBatchExportMenu(link),true);assert.equal(menu.open,false);
 menu.open=true;link.getAttribute=()=> 'true';assert.equal(closeBatchExportMenu(link),false);assert.equal(menu.open,true);
});

test('batch rotation physically rotates a private copy, retains source bytes and rejects stale, foreign and started changes',async()=>{
 const dir=mkdtempSync(join(process.cwd(),'work','batch-rotate-')),app=createApp({directory:dir,transport:async()=>{throw Error('No paid calls');}});app.jobs.stopped=true;app.workflows.stopped=true;
 const s=app.store,b=new PhotoBatches(s,app.workflows),uid=id(),aid=id(),bid=id();s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',uid,uid,'unused',now());const user={id:uid};
 const ppm=join(dir,'pixels.ppm'),source=join(dir,'media','pixels.png');writeFileSync(ppm,Buffer.concat([Buffer.from('P6\n3 2\n255\n'),Buffer.from([255,0,0,0,255,0,0,0,255,255,255,0,0,255,255,255,0,255])]));
 execFileSync('ffmpeg',['-v','error','-i',ppm,'-threads','1',source],{windowsHide:true});const original=readFileSync(source),initialFiles=readdirSync(join(dir,'media')).length;
 s.run('INSERT INTO assets(id,user_id,kind,title,group_id,path,mime,ratio,created) VALUES(?,?,?,?,?,?,?,?,?)',aid,uid,'illustration','Pixels',aid,'pixels.png','image/png','3:2',now());
 try{
 b.create(user,{id:bid});const item=b.add(user,bid,{asset_ids:[aid]}).items[0];
 await assert.rejects(b.rotate({id:id()},bid,{item_id:item.id,revision:item.revision}),/не найден/);
 const rotated=await b.rotate(user,bid,{item_id:item.id,revision:item.revision}),next=rotated.items[0],asset=s.one('SELECT * FROM assets WHERE id=?',next.source_id);assert.notEqual(asset.id,aid);assert.equal(asset.parent_id,aid);assert.equal(asset.user_id,uid);assert.equal(asset.ratio,'2:3');assert.equal(next.revision,item.revision+1);assert.deepEqual(readFileSync(source),original);
 const pixels=execFileSync('ffmpeg',['-v','error','-i',join(dir,'media',asset.path),'-f','rawvideo','-pix_fmt','rgb24','-'],{windowsHide:true});assert.deepEqual([...pixels],[255,255,0,255,0,0,0,255,255,0,255,0,255,0,255,0,0,255]);
 await assert.rejects(b.rotate(user,bid,{item_id:item.id,revision:item.revision}),/другой вкладке/);
 s.run('UPDATE photo_batches SET started=? WHERE id=?',now(),bid);await assert.rejects(b.rotate(user,bid,{item_id:item.id,revision:next.revision}),/до запуска/);
 assert.equal(readdirSync(join(dir,'media')).length,initialFiles+1);assert.equal(s.one('SELECT COUNT(*) n FROM jobs').n,0);
 }finally{await app.close();rmSync(dir,{recursive:true,force:true});}
});
