import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,copyFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {Store,id,now} from '../lib/store.mjs';
import {Jobs} from '../lib/jobs.mjs';
import {clientAddress,maintenanceBlocks} from '../lib/server-runtime.mjs';
import {pilotBackup,verifyPilotBackup,restorePilotBackup} from '../lib/pilot-backup.mjs';
import {ownerInvite} from '../lib/owner-invite.mjs';
import {importModelSettings} from '../lib/model-settings-transfer.mjs';

const temp=()=>mkdtempSync(join(process.cwd(),'work','pilot-test-'));
const cleanup=dir=>{assert.ok(dir.startsWith(join(process.cwd(),'work','pilot-test-')));rmSync(dir,{recursive:true,force:true});};
test('public pilot does not expose first-admin setup and maintenance rejects new work while keeping reads and storage choices',async()=>{
 const dir=temp(),app=createApp({directory:dir,publicMode:true});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
 assert.equal((await (await fetch(base+'/api/session')).json()).setup,false);
 assert.equal((await fetch(base+'/api/setup',{method:'POST',body:'{}'})).status,403);
 writeFileSync(join(dir,'maintenance.flag'),'');
 const response=await fetch(base+'/api/workflows',{method:'POST',body:'{}'});assert.equal(response.status,503);assert.equal(response.headers.get('retry-after'),'15');
 assert.equal((await (await fetch(base+'/api/health')).json()).maintenance,true);
 assert.equal(maintenanceBlocks('POST','/api/assets/storage'),false);assert.equal(maintenanceBlocks('GET','/api/state'),false);
 }finally{await app.close();cleanup(dir);}
});
test('client address accepts only the configured proxy token and a valid explicit address',()=>{
 const req={headers:{'x-forwarded-for':'spoof','x-funnyframe-client-ip':'203.0.113.1','x-funnyframe-proxy':'private'},socket:{remoteAddress:'172.18.0.2'}};
 assert.equal(clientAddress(req,'private'),'203.0.113.1');assert.equal(clientAddress(req,'wrong'),req.socket.remoteAddress);
 req.headers['x-funnyframe-client-ip']='not-an-ip';assert.equal(clientAddress(req,'private'),req.socket.remoteAddress);
});
test('only a root-prepared, unexpired, single-use invitation can initialize the public owner',async()=>{
 const dir=temp(),app=createApp({directory:dir,publicMode:true});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
 const first=new URL(ownerInvite(app.store,'https://funnyframe.ru')).searchParams.get('invite');
 const token=new URL(ownerInvite(app.store,'https://funnyframe.ru')).searchParams.get('invite');
 const join=token=>fetch(base+'/api/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,login:'owner',password:'test-owner-password-2026'})});
 assert.equal((await join(first)).status,403);assert.equal((await join(token)).status,200);
 const owner=app.store.one("SELECT role,expires FROM users WHERE login='owner'");assert.equal(owner.role,'admin');assert.equal(owner.expires,null);
 assert.equal((await join(token)).status,403);assert.throws(()=>ownerInvite(app.store,'https://funnyframe.ru'),/already exists/);
 }finally{await app.close();cleanup(dir);}
});
test('model settings transfer re-encrypts keys and never imports user data or enables paid requests',()=>{
 const dir=temp(),source=new Store(join(dir,'source')),target=new Store(join(dir,'target'));
 try{
 const cid=id(),secret=source.encrypt('test-provider-secret'),bundle={version:1,connections:[{id:cid,name:'test',provider:'RouterAI',model:'test-image',base_url:'https://routerai.ru/api/v1',protocol:'routerai',secret,enabled:1,capabilities:'["image"]'}],assignments:[{operation:'image',connection_id:cid,estimate:10,parameters:'{}',system_prompt:'test',revision:1}]};
 const r=importModelSettings(target,bundle,source.key);assert.equal(r.paid_enabled,false);
 const imported=target.one('SELECT secret FROM connections WHERE id=?',cid).secret;assert.equal(target.decrypt(imported),'test-provider-secret');assert.notEqual(imported,secret);
 assert.equal(target.one('SELECT COUNT(*) n FROM users').n,0);assert.equal(target.one('SELECT COUNT(*) n FROM assets').n,0);assert.equal(target.setting('paid_enabled'),'false');
 assert.throws(()=>importModelSettings(target,bundle,source.key),/already exist/);
 }finally{source.close();target.close();cleanup(dir);}
});
test('graceful shutdown waits for in-flight work before closing the database and is idempotent',async()=>{
 const dir=temp(),app=createApp({directory:dir});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 try{
 app.jobs.running.add('pending-test');let closed=false;const first=app.close().then(()=>{closed=true;});assert.equal(app.close(),app.close());
 await new Promise(r=>setTimeout(r,60));assert.equal(closed,false);assert.ok(app.store.one('SELECT COUNT(*) n FROM assets').n);
 app.jobs.running.delete('pending-test');await first;assert.equal(closed,true);
 }finally{app.jobs.running.clear();await app.close();cleanup(dir);}
});
test('one user cannot occupy both generation slots, even behind more than 100 older queued jobs; maintenance only polls submitted videos',async()=>{
 const dir=temp(),s=new Store(dir),users=[id(),id()],jobs=new Jobs(s),released=[];
 try{
 for(const u of users)s.run('INSERT INTO users(id,login,password,created) VALUES(?,?,?,?)',u,u,'unused',now());
 for(let i=0;i<106;i++)s.run("INSERT INTO jobs(id,user_id,operation,state,prompt,payload,connection,estimate,created,updated,idempotency) VALUES(?,?,'image','queued','','{}','{}',0,?,?,?)",id(),i<105?users[0]:users[1],String(i).padStart(4,'0'),now(),id());
 const seen=[];jobs.execute=j=>{seen.push(j);return new Promise(r=>released.push(r));};await jobs.tick();assert.deepEqual(new Set(seen.map(j=>j.user_id)),new Set(users));
 released.splice(0).forEach(r=>r());await new Promise(r=>setImmediate(r));
 jobs.paused=()=>true;seen.length=0;await jobs.tick();assert.equal(seen.length,0);
 const j=s.one('SELECT id FROM jobs LIMIT 1');s.run("UPDATE jobs SET state='processing' WHERE id=?",j.id);await jobs.tick();assert.equal(seen.length,1);assert.equal(seen[0].state,'processing');
 released.splice(0).forEach(r=>r());await new Promise(r=>setImmediate(r));
 }finally{s.close();cleanup(dir);}
});
test('backup waits for maintenance and restores a verified database, media and encryption key into a new directory',async()=>{
 const dir=temp(),data=join(dir,'data'),target=join(dir,'snapshot'),s=new Store(data);
 try{
 const sealed=s.encrypt('test-secret');s.set('sealed-test',sealed);const aid=id(),filename=aid+'.png';copyFileSync(new URL('../public/samples/fox.png',import.meta.url),join(data,'media',filename));
 await assert.rejects(pilotBackup(data,target),/maintenance/);writeFileSync(join(data,'maintenance.flag'),'');await pilotBackup(data,target);assert.equal(verifyPilotBackup(target).ok,true);
 const restored=join(dir,'restored');restorePilotBackup(target,restored);const r=new Store(restored);try{assert.equal(r.decrypt(r.setting('sealed-test')),'test-secret');assert.deepEqual(readFileSync(join(restored,'media',filename)),readFileSync(join(data,'media',filename)));}finally{r.close();}
 assert.throws(()=>restorePilotBackup(target,restored),/new directory/);
 writeFileSync(join(target,'media',filename),'corrupt');assert.throws(()=>verifyPilotBackup(target),/verification failed/);
 }finally{s.close();cleanup(dir);}
});
